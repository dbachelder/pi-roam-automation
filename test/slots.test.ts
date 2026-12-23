// When a schedule runs (`slots.ts`): intervals as the agents write them, the next slot after a time (a late run runs
// once, never once per missed slot), ISO times with their zone, and one-offs: run once, then done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AHEAD_MAX_MS,
	afterRun,
	everyText,
	isDone,
	NO_RUN,
	nextSlot,
	ONCE,
	ONCE_LEAD_MS,
	onceTime,
	parseEvery,
	parseTime,
	whenText,
} from "../slots.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("intervals", () => {
	it("reads minutes, hours and days, and writes them back in their largest unit", () => {
		assert.deepEqual(parseEvery("90m"), { kind: "every", minutes: 90 });
		assert.deepEqual(parseEvery("13h"), { kind: "every", minutes: 13 * 60 });
		assert.deepEqual(parseEvery(" 1D "), { kind: "every", minutes: 24 * 60 });
		assert.equal(everyText(90), "90m");
		assert.equal(everyText(13 * 60), "13h");
		assert.equal(everyText(2 * 24 * 60), "2d");
	});

	it("refuses less than 15 minutes, more than a year, and anything else", () => {
		assert.equal(parseEvery("14m").kind, "refused");
		assert.equal(parseEvery("366d").kind, "refused");
		assert.equal(parseEvery("1.5h").kind, "refused");
		assert.equal(parseEvery("every hour").kind, "refused");
		assert.equal(parseEvery("15m").kind, "every");
	});
});

describe("the next slot", () => {
	const due = 1_000 * HOUR;

	it("is one interval after the slot when the run is on time or early", () => {
		assert.equal(nextSlot(due, 60, due), due + HOUR);
		assert.equal(nextSlot(due, 60, due + 5 * MINUTE), due + HOUR);
		assert.equal(nextSlot(due, 60, due - 5 * MINUTE), due + HOUR);
	});

	it("is the first slot after now when the run is late by several intervals: missed slots run once", () => {
		assert.equal(nextSlot(due, 60, due + 3 * HOUR + MINUTE), due + 4 * HOUR);
		// Exactly on a later slot: that slot counts as run, the next one is after it.
		assert.equal(nextSlot(due, 60, due + 2 * HOUR), due + 3 * HOUR);
		assert.equal(nextSlot(due, 13 * 60, due + 40 * HOUR), due + 52 * HOUR);
	});
});

describe("times", () => {
	const now = Date.parse("2027-01-05T09:00:00Z");

	it("reads ISO date-times with a zone", () => {
		assert.deepEqual(parseTime("2027-01-05T10:00:00Z", now), { kind: "time", at: now + HOUR });
		assert.deepEqual(parseTime("2027-01-05T10:00+01:00", now), { kind: "time", at: now });
	});

	it("refuses a time without a zone, a date alone, and more than a year ahead", () => {
		assert.equal(parseTime("2027-01-05T10:00:00", now).kind, "refused");
		assert.equal(parseTime("2027-01-05", now).kind, "refused");
		// The epoch is a done one-off's next run (`NO_RUN`): no schedule is set to it.
		assert.equal(parseTime("1970-01-01T00:00:00Z", now).kind, "refused");
		assert.equal(parseTime(new Date(now + AHEAD_MAX_MS + HOUR).toISOString(), now).kind, "refused");
	});
});

describe("one-offs", () => {
	const now = Date.parse("2027-01-05T09:00:00Z");

	it("have no next run after their slot ran: done, never due again", () => {
		assert.equal(afterRun(now, ONCE, now + 5 * MINUTE), NO_RUN);
		assert.equal(isDone(afterRun(now, ONCE, now)), true);
		// A repeating schedule still moves to its next slot.
		assert.equal(afterRun(now, 60, now), now + HOUR);
		assert.equal(isDone(now), false);
	});

	it("say when they run: once at a time, or that they ran", () => {
		const none = { cron: "", zone: "" };
		assert.equal(whenText({ ...none, every: ONCE, nextAt: now, lastAt: 0 }), "once at 2027-01-05T09:00:00.000Z");
		assert.equal(
			whenText({ ...none, every: ONCE, nextAt: NO_RUN, lastAt: now }),
			"ran once at 2027-01-05T09:00:00.000Z",
		);
		assert.equal(whenText({ ...none, every: 13 * 60, nextAt: now, lastAt: 0 }), "every 13h");
	});

	it("run no sooner than the soonest time given: a minute ahead for the agents", () => {
		const soonest = now + ONCE_LEAD_MS;
		assert.deepEqual(onceTime(soonest, soonest), { kind: "time", at: soonest });
		assert.deepEqual(onceTime(now + HOUR, soonest), { kind: "time", at: now + HOUR });
		assert.equal(onceTime(now + 30_000, soonest).kind, "refused");
		assert.equal(onceTime(now - HOUR, soonest).kind, "refused");
	});
});
