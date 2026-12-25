// What the Automations tab lists (`listing.ts`): each filter, the words a search reads, and the order of each sort.

import assert from "node:assert/strict";
import { it } from "node:test";
import { type Asked, listed } from "../listing.ts";
import type { ScheduleRow } from "../own.ts";

const row = (name: string, fields: Partial<Record<keyof ScheduleRow, unknown>> = {}): ScheduleRow =>
	({
		schedule: name,
		session: `session of ${name}`,
		name,
		prompt: "",
		every: 60,
		cron: "",
		zone: "",
		paused: false,
		nextAt: 100,
		lastAt: 0,
		runs: 0,
		lastError: "",
		madeAt: 0,
		...fields,
	}) as unknown as ScheduleRow;

const ROWS = [
	row("Late", { nextAt: 300, lastAt: 10, madeAt: 5 }),
	row("Off", { nextAt: 50, paused: true, madeAt: 4 }),
	row("Soon", { nextAt: 200, lastAt: 30, madeAt: 3, lastError: "no model", prompt: "Read the News" }),
	row("Old", { every: 0, nextAt: 0, lastAt: 20, madeAt: 2 }),
	row("Older", { every: 0, nextAt: 0, lastAt: 15, madeAt: 1 }),
	row("Gated", { every: 0, nextAt: 400, madeAt: 6, gate: { script: "gh-pr-merged.sh", args: ["web", "7"] } }),
];

const names = (asked: Partial<Asked>) =>
	listed(ROWS, { filter: "all", sort: "next", search: "", sessionOf: () => "", ...asked }).map(({ name }) => name);

it("filters by how an automation stands; a done one is neither enabled nor paused", () => {
	assert.deepEqual(names({ filter: "on" }), ["Soon", "Late", "Gated"]);
	assert.deepEqual(names({ filter: "paused" }), ["Off"]);
	assert.deepEqual(names({ filter: "waiting" }), ["Gated"]);
	assert.deepEqual(names({ filter: "failed" }), ["Soon"]);
	assert.deepEqual(names({ filter: "done" }), ["Old", "Older"]);
});

it("sorts by the next run with paused and done ones last, the last run, the newest and the name", () => {
	assert.deepEqual(names({}), ["Soon", "Late", "Gated", "Off", "Old", "Older"]);
	assert.deepEqual(names({ sort: "last" }).slice(0, 4), ["Soon", "Old", "Older", "Late"]);
	assert.deepEqual(names({ sort: "newest" }), ["Gated", "Late", "Off", "Soon", "Old", "Older"]);
	assert.deepEqual(names({ sort: "name" }), ["Gated", "Late", "Off", "Old", "Older", "Soon"]);
});

it("finds every word anywhere in the name, task, session or gate", () => {
	assert.deepEqual(names({ search: "news SOON" }), ["Soon"]);
	assert.deepEqual(names({ search: "merged 7" }), ["Gated"]);
	assert.deepEqual(names({ search: "desk", sessionOf: ({ name }) => (name === "Off" ? "News desk" : "") }), ["Off"]);
	assert.deepEqual(names({ search: "news nothing" }), []);
});
