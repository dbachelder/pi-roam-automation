// Which automations the tab shows and in what order: a filter by how they stand, words anywhere in them, and a sort.
// Pure.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ScheduleRow } from "./own.ts";
import { isDone } from "./slots.ts";
import { gateText } from "./waits.ts";

/** What the tab can show; `waiting`: on a gate, `failed`: whose last run or check failed. */
export const FILTERS = ["all", "on", "paused", "waiting", "failed", "done"] as const;
export type Filter = (typeof FILTERS)[number];

/** What the tab can sort by: the next to run, the last to have run, the last made, or the name. */
export const SORTS = ["next", "last", "newest", "name"] as const;
export type Sort = (typeof SORTS)[number];

const SHOWN: Record<Filter, (row: ScheduleRow) => boolean> = {
	all: () => true,
	on: (row) => !row.paused && !isDone(row.nextAt),
	paused: (row) => row.paused && !isDone(row.nextAt),
	waiting: (row) => row.gate !== undefined && !row.paused && !isDone(row.nextAt),
	failed: (row) => row.lastError !== "",
	done: (row) => isDone(row.nextAt),
};

/** Those that run come first, then the paused ones, then the done ones, the last to end first. */
const rank = (row: ScheduleRow) => (isDone(row.nextAt) ? 2 : row.paused ? 1 : 0);

const ORDER: Record<Sort, (a: ScheduleRow, b: ScheduleRow) => number> = {
	next: (a, b) => rank(a) - rank(b) || (isDone(a.nextAt) ? b.lastAt - a.lastAt : a.nextAt - b.nextAt),
	last: (a, b) => b.lastAt - a.lastAt,
	newest: (a, b) => b.madeAt - a.madeAt,
	name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
};

/** What `listed` is asked for; `sessionOf` names the session a row wakes. */
export type Asked = {
	readonly filter: Filter;
	readonly sort: Sort;
	readonly search: string;
	readonly sessionOf: (row: ScheduleRow) => string;
};

/** The `rows` asked for, in the order asked for: every word of `search` is in the name, task, session, timing or gate. */
export function listed(
	rows: readonly ScheduleRow[],
	{ filter, sort, search, sessionOf }: Asked,
): readonly ScheduleRow[] {
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const found = (row: ScheduleRow) => {
		if (words.length === 0) return true;
		const gate = row.gate === undefined ? "" : gateText(row.gate);
		const text = [row.name, row.prompt, sessionOf(row), row.cron, gate].join("\n").toLowerCase();
		return words.every((word) => text.includes(word));
	};
	return rows
		.filter((row) => SHOWN[filter](row) && found(row))
		.sort((a, b) => ORDER[sort](a, b) || b.madeAt - a.madeAt);
}

/** The sessions with a wait still going, each once, in a fixed order. */
export function waitingSessions(rows: readonly ScheduleRow[]): readonly SessionId[] {
	return [...new Set(rows.filter(SHOWN.waiting).map(({ session }) => session))].sort();
}
