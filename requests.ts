// What a schedule is asked for in words (an interval "13h", a cron expression, an ISO time), read, checked and handed to
// the store: the agents' tools (`agents.ts`) and the owners' page (`server.ts`) ask in the same words. A one-off's run is
// at least `ONCE_LEAD_MS` ahead; the end-to-end tests set it shorter through the environment (`AUTOMATION_ONCE_LEAD_MS`,
// read per call: the tests run the server in their own process).

import {
	type Ctx,
	type EpochMs,
	epochNow,
	epochOf,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import type { MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { cronFirst, parseCron, serverZone } from "./cron.ts";
import { checkGate, GATES_FOLDER, isGateName, listGates } from "./gates.ts";
import type { AutomationStore, Scope } from "./own.server.ts";
import type { ChangeWords, GatesAnswer, ScheduleRow, ScheduleWords, WaitWords } from "./own.ts";
import { ONCE, ONCE_LEAD_MS, parseEvery, parseTime, type Timing } from "./slots.ts";
import { CHECK_DEFAULT, CHECK_MAX, CHECK_MIN, gateText, nextCheck } from "./waits.ts";

type Store = Reference<typeof AutomationStore>;
type Context = Ctx<PiRoamPrincipal>;

const NO_WHEN = invalid(
	"args",
	"automation: give `first` alone for a one-off (it runs once then), or `every` or `cron` for a schedule that repeats",
);

const BOTH = invalid("args", "automation: give `every` or `cron`, not both");

const ZONE_ALONE = invalid("args", "automation: `zone` is a cron schedule's: give `cron` with it");

/** Makes the schedule `words` ask for in `session`. */
export async function makeSchedule(
	store: Store,
	session: SessionId,
	{ name, prompt, every, cron, zone, first }: Static<typeof ScheduleWords>,
	ctx: Context,
): Promise<ScheduleRow> {
	const now = epochNow();
	const timing = timingOf({ every, cron, zone }, undefined, now) ?? ONE_OFF;
	if (timing === ONE_OFF && first === undefined) throw NO_WHEN;
	const from = first === undefined ? undefined : timeOf(first, now);
	const at =
		timing.cron === ""
			? (from ?? epochOf(now + timing.every * 60_000))
			: epochOf(cronFirst(timing.cron, timing.zone, from, now));
	return store.make({ session, name, prompt, timing, first: at, soonest: soonest(now) }, ctx);
}

/**
 * Changes what `words` give of a schedule within `scope`. `row`: the schedule as it is, for a cron schedule whose zone,
 * or expression, stays where only the other changes.
 */
export function changeSchedule(
	store: Store,
	scope: Scope,
	row: ScheduleRow | undefined,
	{ schedule, name, prompt, every, cron, zone, next }: Static<typeof ChangeWords>,
	ctx: Context,
): Promise<ScheduleRow> {
	const now = epochNow();
	const timing = timingOf({ every, cron, zone }, row, now);
	return store.change(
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
	);
}

/** Checks the gate `words` name and, unless it passed (`row` none), makes the wait on it in `session`. */
export async function makeWait(
	store: Store,
	keep: MachineKeep,
	session: SessionId,
	{ name, prompt, gate: script, args, every, until, location }: Static<typeof WaitWords>,
	ctx: Context,
): Promise<{ readonly output: string; readonly row?: ScheduleRow }> {
	if (!isGateName(script)) throw invalid("args", `automation: "${script}" is no gate's name: gates lists them`);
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
	const check = await checkGate(called, { keep, session }, ctx);
	if (check.kind === "passed") return { output: check.said };
	if (check.kind !== "waiting")
		throw invalid("args", `automation: the gate ${gateText(called)} doesn't work: ${check.said}`);
	const at = epochNow();
	const gate = { ...called, checks: 1, checkedAt: at, said: check.said, brokenSince: 0 };
	const row = await store.make(
		{ session, name, prompt, timing: ONE_OFF, first: epochOf(nextCheck(gate, at)), soonest: at, gate },
		ctx,
	);
	return { output: check.said, row };
}

/** The library on the machine at `location`, as `session`'s agents may read it. */
export async function gatesFor(
	keep: MachineKeep,
	session: SessionId,
	location: Static<typeof WaitWords>["location"],
	ctx: Context,
): Promise<Static<typeof GatesAnswer>> {
	const gates = await listGates(location.machine, { keep, session }, ctx);
	if (typeof gates === "string") throw invalid("args", `automation: can't list the gates: ${gates}`);
	return { folder: `~/${GATES_FOLDER}`, gates: [...gates] };
}

/** The soonest a one-off made or moved at `now` may run: `ONCE_LEAD_MS` later, or the tests' lead. */
function soonest(now: EpochMs): EpochMs {
	const lead = process.env.AUTOMATION_ONCE_LEAD_MS;
	return epochOf(now + (lead === undefined ? ONCE_LEAD_MS : Number(lead)));
}

/** A one-off's timing. */
const ONE_OFF: Timing = { every: ONCE, cron: "", zone: "" };

/**
 * The timing the words give (`undefined`: none of them given). What a cron schedule's words leave out is `row`'s, the
 * schedule changed; a zone neither has is the server's.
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
