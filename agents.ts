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
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { cronFirst, parseCron, serverZone } from "./cron.ts";
import { checkGate, GATES_FOLDER, isGateName, listGates } from "./gates.ts";
import { AutomationStore } from "./own.server.ts";
import { type AgentSchedule, AutomationAgents, type ScheduleRow } from "./own.ts";
import { everyText, isDone, ONCE, ONCE_LEAD_MS, parseEvery, parseTime, type Timing, whenText } from "./slots.ts";
import { CHECK_DEFAULT, CHECK_MAX, CHECK_MIN, gateText, nextCheck } from "./waits.ts";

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
			const machines = self.registry(MachineConnections);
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
				wait: async ({ name, prompt, gate: script, args, every, until, location }, ctx) => {
					if (!isGateName(script))
						throw invalid("args", `automation: "${script}" is no gate's name: gates lists them`);
					const now = epochNow();
					const deadline = timeOf(until, now);
					if (deadline <= now) throw invalid("args", "automation: `until` is over already: give a later time");
					const called = {
						script,
						args,
						...location,
						every: every === undefined ? CHECK_DEFAULT : minutesOf(every, CHECK_MIN, CHECK_MAX),
						until: deadline,
					};
					// Checked now: a wrong name or argument shows here, not at three in the morning.
					const check = await checkGate(called, { keep: machines.value, session }, ctx);
					if (check.kind === "passed") return { passed: true, output: check.said, schedule: null };
					if (check.kind !== "waiting")
						throw invalid("args", `automation: the gate ${gateText(called)} doesn't work: ${check.said}`);
					const at = epochNow();
					const gate = { ...called, checks: 1, checkedAt: at, said: check.said, brokenSince: 0 };
					const row = await store.make(
						{ session, name, prompt, timing: ONE_OFF, first: epochOf(nextCheck(gate, at)), soonest: at, gate },
						ctx,
					);
					return { passed: false, output: check.said, schedule: agentSchedule(row) };
				},
				gates: async ({ location }, ctx) => {
					const gates = await listGates(location.machine, { keep: machines.value, session }, ctx);
					if (typeof gates === "string") throw invalid("args", `automation: can't list the gates: ${gates}`);
					return { folder: `~/${GATES_FOLDER}`, gates: [...gates] };
				},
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
function minutesOf(text: string, least?: number, most?: number): number {
	const every = parseEvery(text, least, most);
	if (every.kind === "refused") throw invalid("args", `automation: ${every.why}`);
	return every.minutes;
}

/** ISO date-time `text` as a time, or the refusal saying how to write one. */
function timeOf(text: string, now: number): EpochMs {
	const time = parseTime(text, now);
	if (time.kind === "refused") throw invalid("args", `automation: ${time.why}`);
	return epochOf(time.at);
}

function isoOf(at: number): string {
	return new Date(at).toISOString();
}

/** Schedule `row` as the agents see it (see `AgentSchedule`). */
function agentSchedule(row: ScheduleRow): AgentSchedule {
	return {
		schedule: row.schedule,
		name: row.name,
		prompt: row.prompt,
		when:
			row.gate !== undefined && !isDone(row.nextAt)
				? `when ${gateText(row.gate)} passes, or at ${isoOf(row.gate.until)}`
				: whenText(row),
		every: row.every === ONCE ? null : everyText(row.every),
		cron: row.cron === "" ? null : row.cron,
		zone: row.zone === "" ? null : row.zone,
		paused: row.paused,
		done: isDone(row.nextAt),
		next: isDone(row.nextAt) ? null : new Date(row.nextAt).toISOString(),
		last: row.lastAt === 0 ? null : new Date(row.lastAt).toISOString(),
		runs: row.runs,
		lastError: row.lastError === "" ? null : row.lastError,
		gate:
			row.gate === undefined
				? null
				: {
						script: row.gate.script,
						args: row.gate.args,
						every: everyText(row.gate.every),
						until: isoOf(row.gate.until),
						checks: row.gate.checks,
						lastCheck: isoOf(row.gate.checkedAt),
						lastOutput: row.gate.said,
					},
	};
}
