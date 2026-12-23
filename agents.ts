// `AutomationAgents` on the server: the agents' tools' object, admitted for a session's own worker alone, with that
// session as its scope. It reads the agents' words (an interval, a cron expression, an ISO time) and answers schedules in
// theirs; the store does the rest. A one-off's run is at least `ONCE_LEAD_MS` ahead; the end-to-end tests set it
// shorter through the environment (`AUTOMATION_ONCE_LEAD_MS`, read per call: the tests run the server in their own
// process).

import {
	type Admission,
	allow,
	constant,
	deny,
	type EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { cronFirst, parseCron, serverZone } from "./cron.ts";
import { AutomationStore } from "./own.server.ts";
import { type AgentSchedule, AutomationAgents, type ScheduleRow } from "./own.ts";
import { everyText, isDone, ONCE, ONCE_LEAD_MS, parseEvery, parseTime, type Timing, whenText } from "./slots.ts";

const NOT_WORKER: Admission<never> = deny("automation: a session's agents only");

const NO_WHEN = invalid(
	"args",
	"automation: give `first` alone for a one-off (it runs once then), or `every` or `cron` for a schedule that repeats",
);

const BOTH = invalid("args", "automation: give `every` or `cron`, not both");

const ZONE_ALONE = invalid("args", "automation: `zone` is a cron schedule's: give `cron` with it");

/** Serves `AutomationAgents` on `host`. */
export function serveAgents(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AutomationAgents,
		(_params, _principal, { session }, self) => {
			const store = self.get(AutomationStore, {});
			const scope = { kind: "session", session } as const;
			return {
				schedule: async ({ name, prompt, every, cron, zone, first }, ctx) => {
					const now = epochNow();
					const timing = timingOf({ every, cron, zone }, undefined, now) ?? ONE_OFF;
					if (timing === ONE_OFF && first === undefined) throw NO_WHEN;
					const from = first === undefined ? undefined : timeOf(first, now);
					const at =
						timing.cron === ""
							? (from ?? epochOf(now + timing.every * 60_000))
							: epochOf(cronFirst(timing.cron, timing.zone, from, now));
					return agentSchedule(
						await store.make({ session, name, prompt, timing, first: at, soonest: soonest(now) }, ctx),
					);
				},
				list: async (_args, ctx) => ({
					schedules: (await store.ofSession({ session }, ctx)).map(agentSchedule),
				}),
				change: async ({ schedule, name, prompt, every, cron, zone, next }, ctx) => {
					const now = epochNow();
					// A cron schedule's zone, or its expression, stays where only the other changes.
					const row = (await store.ofSession({ session }, ctx)).find((own) => own.schedule === schedule);
					const timing = timingOf({ every, cron, zone }, row, now);
					return agentSchedule(
						await store.change(
							{
								schedule,
								scope,
								soonest: soonest(now),
								...(name === undefined ? {} : { name }),
								...(prompt === undefined ? {} : { prompt }),
								...(timing === undefined ? {} : { timing }),
								...(next === undefined ? {} : { next: timeOf(next, now) }),
							},
							ctx,
						),
					);
				},
				pause: async ({ schedule }, ctx) => agentSchedule(await store.pause({ schedule, scope }, ctx)),
				resume: async ({ schedule }, ctx) => agentSchedule(await store.resume({ schedule, scope }, ctx)),
				run: async ({ schedule }, ctx) => agentSchedule(await store.run({ schedule, scope }, ctx)),
				remove: async ({ schedule }, ctx) => store.remove({ schedule, scope }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : NOT_WORKER),
		},
	);
}

/** The soonest a one-off made or moved at `now` may run: `ONCE_LEAD_MS` later, or the tests' lead. */
function soonest(now: EpochMs): EpochMs {
	const lead = process.env.AUTOMATION_ONCE_LEAD_MS;
	return epochOf(now + (lead === undefined ? ONCE_LEAD_MS : Number(lead)));
}

/** A one-off's timing. */
const ONE_OFF: Timing = { every: ONCE, cron: "", zone: "" };

/**
 * The timing the agents' words give (`undefined`: none of them given). What a cron schedule's words leave out is
 * `row`'s, the schedule changed; a zone neither has is the server's.
 */
function timingOf(
	{ every, cron, zone }: { readonly [word in "every" | "cron" | "zone"]: string | undefined },
	row: Timing | undefined,
	now: number,
): Timing | undefined {
	if (every !== undefined && cron !== undefined) throw BOTH;
	if (every !== undefined) {
		if (zone !== undefined) throw ZONE_ALONE;
		return { every: minutesOf(every), cron: "", zone: "" };
	}
	if (cron === undefined && zone === undefined) return undefined;
	const expression = cron ?? row?.cron ?? "";
	if (expression === "") throw ZONE_ALONE;
	const parsed = parseCron(expression, zone ?? (row?.zone || serverZone()), now);
	if (parsed.kind === "refused") throw invalid("args", `automation: ${parsed.why}`);
	return { every: ONCE, cron: parsed.cron, zone: parsed.zone };
}

/** Interval `text` in minutes, or the refusal saying how to write one. */
function minutesOf(text: string): number {
	const every = parseEvery(text);
	if (every.kind === "refused") throw invalid("args", `automation: ${every.why}`);
	return every.minutes;
}

/** ISO date-time `text` as a time, or the refusal saying how to write one. */
function timeOf(text: string, now: number): EpochMs {
	const time = parseTime(text, now);
	if (time.kind === "refused") throw invalid("args", `automation: ${time.why}`);
	return epochOf(time.at);
}

/** Schedule `row` as the agents see it (see `AgentSchedule`). */
function agentSchedule(row: ScheduleRow): AgentSchedule {
	return {
		schedule: row.schedule,
		name: row.name,
		prompt: row.prompt,
		when: whenText(row),
		every: row.every === ONCE ? null : everyText(row.every),
		cron: row.cron === "" ? null : row.cron,
		zone: row.zone === "" ? null : row.zone,
		paused: row.paused,
		done: isDone(row.nextAt),
		next: isDone(row.nextAt) ? null : new Date(row.nextAt).toISOString(),
		last: row.lastAt === 0 ? null : new Date(row.lastAt).toISOString(),
		runs: row.runs,
		lastError: row.lastError === "" ? null : row.lastError,
	};
}
