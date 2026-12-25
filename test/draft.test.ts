// The form's fields (`draft.ts`, `clock.ts`): clock times as cron expressions and back, a gate's arguments, and what a
// change sends of when a schedule runs.

import assert from "node:assert/strict";
import { it } from "node:test";
import { clockOf, cronOf, splitArgs } from "../clock.ts";
import { changeOf, draftOf, newDraft, waitOf, whenOf } from "../draft.ts";
import type { ScheduleRow } from "../own.ts";

const NOW = Date.UTC(2026, 5, 1, 12);
const HOUR = 60 * 60_000;
const ZONE = "Europe/Vienna";

const row = (fields: Partial<Record<keyof ScheduleRow, unknown>>): ScheduleRow =>
	({ name: "N", prompt: "P", every: 0, cron: "", zone: "", nextAt: NOW + HOUR, ...fields }) as unknown as ScheduleRow;

it("writes a clock time as a cron expression and reads it back, but no other expression", () => {
	for (const clock of [
		{ days: "daily", weekday: 1, time: "07:05" },
		{ days: "weekdays", weekday: 1, time: "09:00" },
		{ days: "weekly", weekday: 0, time: "23:30" },
	] as const)
		assert.deepEqual(clockOf(cronOf(clock)!), clock);
	assert.equal(cronOf({ days: "weekdays", weekday: 1, time: "09:00" }), "0 9 * * 1-5");
	assert.equal(cronOf({ days: "daily", weekday: 1, time: "" }), undefined);
	for (const cron of ["*/5 9 * * *", "0 9 1 * *", "0 9 * * 1,3", "@daily"]) assert.equal(clockOf(cron), undefined);
});

it("splits arguments at spaces, except in quotes", () => {
	assert.deepEqual(splitArgs(`dbachelder/web 7 "two words" 'it is' "a \\"b\\"" ""`), [
		"dbachelder/web",
		"7",
		"two words",
		"it is",
		'a "b"',
		"",
	]);
	assert.deepEqual(splitArgs("  "), []);
});

it("asks for each kind in the server's words, and refuses a time that is over", () => {
	const draft = newDraft(NOW, ZONE);
	assert.deepEqual(whenOf({ ...draft, kind: "weekdays" }, NOW), {
		kind: "when",
		when: { cron: "0 9 * * 1-5", zone: ZONE },
	});
	assert.deepEqual(whenOf({ ...draft, kind: "every", every: "13h" }, NOW), { kind: "when", when: { every: "13h" } });
	assert.deepEqual(whenOf({ ...draft, kind: "once" }, NOW), {
		kind: "when",
		when: { at: new Date(NOW + HOUR).toISOString() },
	});
	assert.equal(whenOf({ ...draft, kind: "once" }, NOW + 2 * HOUR).kind, "refused");
	assert.equal(whenOf({ ...draft, kind: "every", every: "5m" }, NOW).kind, "refused");
	assert.equal(whenOf({ ...draft, kind: "cron", cron: "nonsense" }, NOW).kind, "refused");
	const wait = waitOf({ ...draft, kind: "gate", gate: "x.sh", args: "a b" }, NOW);
	assert.deepEqual(wait.kind === "wait" && wait.wait.args, ["a", "b"]);
});

it("changes only when it runs where those fields changed, so a new name leaves the next run alone", () => {
	for (const each of [
		row({}),
		row({ every: 60 }),
		row({ cron: "0 9 * * 1-5", zone: ZONE }),
		row({ cron: "*/20 * * * *", zone: ZONE }),
	]) {
		const before = draftOf(each, NOW, ZONE);
		assert.deepEqual(changeOf(each, before, { ...before, name: "New" }, NOW), { kind: "when", when: {} });
	}
	const hourly = row({ every: 60 });
	const before = draftOf(hourly, NOW, ZONE);
	assert.deepEqual(changeOf(hourly, before, { ...before, kind: "daily", time: "08:00" }, NOW), {
		kind: "when",
		when: { cron: "0 8 * * *", zone: ZONE },
	});
	// A new interval keeps the next run the form shows.
	assert.deepEqual(changeOf(hourly, before, { ...before, every: "2h" }, NOW), {
		kind: "when",
		when: { every: "2h", at: new Date(NOW + HOUR).toISOString() },
	});
});
