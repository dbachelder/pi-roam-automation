// One run of a schedule: its task sent as the plugin's input to its session's main conversation (the main one of the
// moment, so a handoff's new conversation gets it), as the server, with a request id per slot so a run sent again
// after a restart is placed once. A cron slot with the next one close by is skipped while the session works, so a fast
// schedule never piles up. A session archived skips the run; a session gone takes its schedule with it. How it
// went is written back through the store (`ran`), which moves the schedule to its next slot.

import {
	type Ctx,
	type EpochMs,
	type PiRoamPrincipal,
	reportError,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { SAID_MAX, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { isCrowded } from "./cron.ts";
import { checkGate } from "./gates.ts";
import type { Gate, ScheduleId, ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { isOnce, repeatText } from "./slots.ts";
import { afterCheck, endText, gateText, type WaitEnd } from "./waits.ts";

/** Which run: a slot's (`due`: the slot's time) or one asked now (`at`: when it was asked). */
export type RunKind = { readonly kind: "slot"; readonly due: EpochMs } | { readonly kind: "now"; readonly at: EpochMs };

/**
 * How a run went: `error` `""` for sent, else why not; `gone`: the session is no more; `skipped`: a slot left to the
 * next one, close by, as the session works; `gate`: a wait's gate after this check, and whether the wait is over.
 */
export type RunOutcome = {
	readonly error: string;
	readonly gone: boolean;
	readonly skipped: boolean;
	readonly gate?: { readonly value: Gate; readonly over: boolean };
};

/**
 * What a run needs of its store: the server's runtime (to act as the server), the machines gates run on, a schedule as
 * it is now, and where it writes how it went.
 */
export type RunDeps = {
	readonly runtime: ServerRuntime;
	readonly keep: MachineKeep;
	readonly now: (schedule: ScheduleId, ctx: Ctx<PiRoamPrincipal>) => Promise<ScheduleRow | undefined>;
	readonly ran: (schedule: ScheduleId, kind: RunKind, outcome: RunOutcome, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
};

/** Runs schedule `row` once (`kind`) and writes how it went; never throws (a failure is the run's `lastError`). */
export async function runSchedule(row: ScheduleRow, kind: RunKind, deps: RunDeps, ctx: Ctx<PiRoamPrincipal>) {
	let outcome: RunOutcome;
	try {
		outcome = await deliver(row, kind, deps, ctx);
	} catch (error) {
		// A wait goes on: its next check tries again.
		const wait = kind.kind === "slot" && row.gate !== undefined ? { gate: { value: row.gate, over: false } } : {};
		outcome = { error: messageOf(error), gone: false, skipped: false, ...wait };
	}
	try {
		await deps.ran(row.schedule, kind, outcome, ctx);
	} catch (error) {
		reportError(`automation: schedule ${row.schedule}'s run`, error, ctx);
	}
}

const SENT: RunOutcome = { error: "", gone: false, skipped: false };
const GONE: RunOutcome = { error: "", gone: true, skipped: false };
const ARCHIVED: RunOutcome = { error: "the session is archived", gone: false, skipped: false };
const SKIPPED: RunOutcome = { error: "", gone: false, skipped: true };

/**
 * Sends `row`'s task to its session as the server, unless the session is archived or gone. A wait's slot checks its gate
 * first, the agent asleep, and sends only once that ends the wait.
 */
function deliver(row: ScheduleRow, kind: RunKind, { runtime, keep, now }: RunDeps, ctx: Ctx<PiRoamPrincipal>) {
	return runtime.host.root(async (root): Promise<RunOutcome> => {
		const things = await root.get(Things, {});
		// Cast: a session is a workspace, by the same id.
		const workspace = row.session as unknown as WorkspaceId;
		const [state] = await things.archivedOf({ workspaces: [workspace] }, root);
		if (state === undefined) return GONE;
		const wait = kind.kind === "slot" ? row.gate : undefined;
		if (state.archived)
			return wait === undefined ? ARCHIVED : { ...ARCHIVED, gate: { value: wait, over: Date.now() >= wait.until } };
		let task = row;
		let ended: { readonly gate: Gate; readonly end: WaitEnd } | undefined;
		if (wait !== undefined) {
			const check = await checkGate(wait, { keep, session: row.session }, root);
			const { gate, end } = afterCheck(wait, check, Date.now());
			const failed = check.kind === "broken" || check.kind === "unreachable";
			if (end === undefined)
				return { ...SENT, error: failed ? check.said.slice(0, 500) : "", gate: { value: gate, over: false } };
			// A check may take minutes: a wait paused or removed meanwhile wakes nobody, one renamed says its new words.
			const current = await now(row.schedule, ctx);
			if (current === undefined || current.paused) return { ...SENT, gate: { value: wait, over: false } };
			task = current;
			ended = { gate, end };
		}
		const control = await root.get(SessionControl, { session: row.session });
		if (kind.kind === "slot" && isCrowded(row, Date.now()) && (await control.answer({}, root)).state === "working")
			return SKIPPED;
		await control.send(
			{
				text: taskText(task, ended).slice(0, SAID_MAX),
				author: {
					kind: "plugin",
					plugin: automationPlugin.name,
					name: `${ended === undefined ? "Schedule:" : WAIT_OVER} ${task.name}`,
				},
				requestId: `automation:${row.schedule}:${kind.kind === "slot" ? kind.due : `now-${kind.at}`}`,
				whenBusy: "followUp",
			},
			root,
		);
		return ended === undefined ? SENT : { ...SENT, gate: { value: ended.gate, over: true } };
	}, ctx);
}

/** What the author's name of a finished wait's input starts with: the Threads plugin ends a snooze by it. */
const WAIT_OVER = "Wait over:";

/** What a run asks the agent (English: prompts are never translated); `ended`: how the wait it ends went. */
export function taskText(row: ScheduleRow, ended?: { readonly gate: Gate; readonly end: WaitEnd }): string {
	if (ended !== undefined)
		return (
			`Your wait "${row.name}" (schedule ${row.schedule}) is over. ${endText(ended.gate, ended.end)}\n\n` +
			`Continue with what you left for this moment:\n\n${row.prompt}`
		);
	const previous = row.lastAt === 0 ? "none" : new Date(row.lastAt).toISOString();
	const kind =
		row.gate !== undefined
			? `run by hand, its gate ${gateText(row.gate)} not asked`
			: isOnce(row)
				? "one-off task"
				: `${repeatText(row)}; run ${row.runs + 1}`;
	return (
		`Scheduled task "${row.name}" (schedule ${row.schedule}, ${kind}, previous run ${previous}). Do the task ` +
		"below now; your final answer is this run's report. If there is nothing worth reporting, answer with exactly " +
		"NO_REPLY (in a Discord channel's session nothing is posted).\n\n" +
		row.prompt
	);
}

/** `error`'s words, at most 500 characters. */
function messageOf(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}
