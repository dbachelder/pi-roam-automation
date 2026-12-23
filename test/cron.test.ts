// Cron schedules (`cron.ts`): what is taken and refused, the next slot in a time zone and across its clock changes, and
// a run's slot skipped while the session works only when the next one is close.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, epochOf, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { cronFirst, isCrowded, nextAfter, parseCron } from "../cron.ts";
import type { ScheduleRow } from "../own.ts";
import { type RunDeps, type RunKind, type RunOutcome, runSchedule } from "../runs.ts";
import { ONCE } from "../slots.ts";

const NEW_YORK = "America/New_York";
const at = (iso: string) => Date.parse(iso);
const cron = (expression: string, zone = NEW_YORK) => ({ every: ONCE, cron: expression, zone });

/** The next `count` slots of `expression` in New York after `from`. */
function slots(expression: string, from: string, count: number): string[] {
	const found: string[] = [];
	for (let last = at(from); found.length < count; ) {
		last = nextAfter(cron(expression), last, last);
		found.push(new Date(last).toISOString().slice(0, 16));
	}
	return found;
}

describe("cron expressions", () => {
	const now = at("2027-01-05T14:00:00Z");

	it("are taken with names, lists, steps, L, W, # and nicknames, tidied, in a known zone", () => {
		assert.deepEqual(parseCron("  0  9 * * MON-FRI ", "america/new_york", now), {
			kind: "cron",
			cron: "0 9 * * MON-FRI",
			zone: NEW_YORK,
		});
		for (const text of ["* * * * *", "*/5 9-17 * * 1-5", "0 9 L * *", "0 9 15W * *", "0 9 * JAN,JUL 5#2", "@daily"])
			assert.equal(parseCron(text, "UTC", now).kind, "cron", text);
	});

	it("are refused with other than five fields, a value out of range, no such zone, or no date that comes", () => {
		for (const text of ["", "0 9 * *", "0 0 9 * * *", "61 * * * *", "2027-01-05T09:00:00", "@reboot", "0 0 31 2 *"])
			assert.equal(parseCron(text, "UTC", now).kind, "refused", text);
		assert.equal(parseCron("0 9 * * *", "Mars/Olympus", now).kind, "refused");
	});
});

describe("a cron schedule's next slot", () => {
	it("is after the one that ran, and after now when that one was late or missed", () => {
		const due = at("2027-01-05T14:00:00Z");
		const daily = cron("0 9 * * *");
		assert.equal(nextAfter(daily, due, due), at("2027-01-06T14:00:00Z"));
		assert.equal(nextAfter(daily, due, at("2027-01-08T20:00:00Z")), at("2027-01-09T14:00:00Z"));
	});

	it("is the first at or after the time asked for, never one in the past", () => {
		const now = at("2027-01-05T14:00:00Z");
		const first = (from?: string) => cronFirst("0 9 * * *", NEW_YORK, from === undefined ? from : at(from), now);
		assert.equal(first(), at("2027-01-06T14:00:00Z"));
		assert.equal(first("2027-02-01T14:00:00Z"), at("2027-02-01T14:00:00Z"));
		assert.equal(first("2026-01-01T00:00:00Z"), at("2027-01-06T14:00:00Z"));
	});

	it("takes a day of month and a weekday together as either, as crontab does", () => {
		assert.deepEqual(slots("0 0 13 * 5", "2027-01-01T06:00:00Z", 3), [
			"2027-01-08T05:00",
			"2027-01-13T05:00",
			"2027-01-15T05:00",
		]);
	});

	it("keeps its clock time across clock changes", () => {
		assert.deepEqual(slots("0 9 * * *", "2027-03-13T00:00:00Z", 2), ["2027-03-13T14:00", "2027-03-14T13:00"]);
		// 2:30 doesn't come on March 14: right after the gap instead, in a list too.
		assert.deepEqual(slots("30 2 * * *", "2027-03-14T00:00:00Z", 2), ["2027-03-14T07:00", "2027-03-15T06:30"]);
		assert.deepEqual(slots("30 2,14 * * *", "2027-03-14T00:00:00Z", 2), ["2027-03-14T07:00", "2027-03-14T18:30"]);
		// 1:30 comes twice on November 7: once for a fixed time, both for a step.
		assert.deepEqual(slots("30 1 * * *", "2027-11-07T00:00:00Z", 2), ["2027-11-07T05:30", "2027-11-08T06:30"]);
		assert.deepEqual(slots("*/30 * * * *", "2027-11-07T05:00:00Z", 3), [
			"2027-11-07T05:30",
			"2027-11-07T06:00",
			"2027-11-07T06:30",
		]);
	});
});

describe("a slot while the session works", () => {
	/** How a run of `expression` goes in a session that is `state`, and whether its task was sent. */
	async function run(expression: string, state: "working" | "idle", kind: RunKind) {
		let sent = false;
		let went: RunOutcome | undefined;
		const things = { archivedOf: async () => [{ archived: false }] };
		const control = {
			answer: async () => ({ state, answers: [] }),
			send: async () => {
				sent = true;
				return null;
			},
		};
		const root = { get: async (contract: unknown) => (contract === Things ? things : control) };
		// Cast: a run uses these members alone.
		const deps = {
			runtime: { host: { root: (fn: (root: unknown) => unknown) => fn(root) } },
			ran: async (_schedule: unknown, _kind: unknown, outcome: RunOutcome) => {
				went = outcome;
			},
		} as unknown as RunDeps;
		const row = { ...cron(expression), schedule: "s", session: "x", name: "N", prompt: "P", lastAt: 0, runs: 0 };
		await runSchedule(row as unknown as ScheduleRow, kind, deps, context as Ctx<PiRoamPrincipal>);
		return { sent, skipped: went?.skipped, error: went?.error };
	}
	const slot: RunKind = { kind: "slot", due: epochOf(0) };

	it("is skipped when the next one is close, else waits its turn; run now is never skipped", async () => {
		assert.deepEqual(await run("* * * * *", "working", slot), { sent: false, skipped: true, error: "" });
		assert.deepEqual(await run("* * * * *", "idle", slot), { sent: true, skipped: false, error: "" });
		assert.equal((await run("* * * * *", "working", { kind: "now", at: epochOf(1) })).sent, true);
		// Once a year: never close.
		const far = `0 0 1 ${((new Date().getUTCMonth() + 6) % 12) + 1} *`;
		assert.deepEqual(await run(far, "working", slot), { sent: true, skipped: false, error: "" });
	});

	it("counts as close under 15 minutes only", () => {
		const now = at("2027-01-05T14:00:00Z");
		assert.equal(isCrowded(cron("*/14 * * * *"), now), true);
		assert.equal(isCrowded(cron("*/15 * * * *"), now), false);
		assert.equal(isCrowded({ every: 15, cron: "", zone: "" }, now), false);
	});
});
