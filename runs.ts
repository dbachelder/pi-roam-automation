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
import { SAID_MAX, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { isCrowded } from "./cron.ts";
import type { ScheduleId, ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { isOnce, repeatText } from "./slots.ts";

/** Which run: a slot's (`due`: the slot's time) or one asked now (`at`: when it was asked). */
export type RunKind = { readonly kind: "slot"; readonly due: EpochMs } | { readonly kind: "now"; readonly at: EpochMs };

/**
 * How a run went: `error` `""` for sent, else why not; `gone`: the session is no more; `skipped`: a slot left to the
 * next one, close by, as the session works.
 */
export type RunOutcome = { readonly error: string; readonly gone: boolean; readonly skipped: boolean };

/** What a run needs of its store: the server's runtime (to act as the server) and where it writes how it went. */
export type RunDeps = {
	readonly runtime: ServerRuntime;
	readonly ran: (schedule: ScheduleId, kind: RunKind, outcome: RunOutcome, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
};

/** Runs schedule `row` once (`kind`) and writes how it went; never throws (a failure is the run's `lastError`). */
export async function runSchedule(row: ScheduleRow, kind: RunKind, deps: RunDeps, ctx: Ctx<PiRoamPrincipal>) {
	let outcome: RunOutcome;
	try {
		outcome = await deliver(row, kind, deps.runtime, ctx);
	} catch (error) {
		outcome = { error: messageOf(error), gone: false, skipped: false };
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

/** Sends `row`'s task to its session as the server, unless the session is archived or gone. */
function deliver(row: ScheduleRow, kind: RunKind, runtime: ServerRuntime, ctx: Ctx<PiRoamPrincipal>) {
	return runtime.host.root(async (root): Promise<RunOutcome> => {
		const things = await root.get(Things, {});
		// Cast: a session is a workspace, by the same id.
		const workspace = row.session as unknown as WorkspaceId;
		const [state] = await things.archivedOf({ workspaces: [workspace] }, root);
		if (state === undefined) return GONE;
		if (state.archived) return ARCHIVED;
		const control = await root.get(SessionControl, { session: row.session });
		if (kind.kind === "slot" && isCrowded(row, Date.now()) && (await control.answer({}, root)).state === "working")
			return SKIPPED;
		await control.send(
			{
				text: taskText(row).slice(0, SAID_MAX),
				author: { kind: "plugin", plugin: automationPlugin.name, name: `Schedule: ${row.name}` },
				requestId: `automation:${row.schedule}:${kind.kind === "slot" ? kind.due : `now-${kind.at}`}`,
				whenBusy: "followUp",
			},
			root,
		);
		return SENT;
	}, ctx);
}

/** What a run asks the agent (English: prompts are never translated). */
export function taskText(row: ScheduleRow): string {
	const previous = row.lastAt === 0 ? "none" : new Date(row.lastAt).toISOString();
	const kind = isOnce(row) ? "one-off task" : `${repeatText(row)}; run ${row.runs + 1}`;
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
