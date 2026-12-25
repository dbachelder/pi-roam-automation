// The form's fields for one automation (`schedule-form.tsx`), from a schedule and as the words the server reads
// (`requests.ts`). Pure: what a field gets wrong shows before anything is made.

import { type Clock, clockOf, cronOf, type Days, fieldValue, isoOfField, splitArgs } from "./clock.ts";
import { cronFirst, parseCron } from "./cron.ts";
import type { ScheduleRow } from "./own.ts";
import { everyText, isDone, isOnce, parseEvery, parseTime, type Timing } from "./slots.ts";
import { CHECK_DEFAULT, CHECK_MAX, CHECK_MIN } from "./waits.ts";

/** What makes an automation run, as the form offers it: `gate` waits for a script, the days are clock times. */
export const KINDS = ["once", "every", "daily", "weekdays", "weekly", "cron", "gate"] as const;
export type Kind = (typeof KINDS)[number];

/** Whether `kind` is a clock time, written as a cron expression. */
export const isDays = (kind: Kind): kind is Days => kind === "daily" || kind === "weekdays" || kind === "weekly";

/** The form's fields, each as typed; those another kind uses keep what they held. */
export type Draft = {
	readonly name: string;
	readonly prompt: string;
	readonly kind: Kind;
	/** A one-off's time, and an interval's next run (`""`: one interval from now), as a `datetime-local` field's. */
	readonly at: string;
	readonly next: string;
	readonly every: string;
	readonly time: string;
	readonly weekday: number;
	readonly cron: string;
	readonly zone: string;
	readonly gate: string;
	readonly args: string;
	readonly checks: string;
	readonly until: string;
};

const HOUR = 60 * 60_000;

/** A new automation's fields at `now`, for a reader in time zone `zone`. */
export function newDraft(now: number, zone: string): Draft {
	return {
		name: "",
		prompt: "",
		kind: "daily",
		at: fieldValue(now + HOUR),
		next: "",
		every: "1h",
		time: "09:00",
		weekday: 1,
		cron: "0 9 * * *",
		zone,
		gate: "",
		args: "",
		checks: everyText(CHECK_DEFAULT),
		until: fieldValue(now + 7 * 24 * HOUR),
	};
}

/** Schedule `row`'s fields at `now`, for a reader in time zone `zone`. */
export function draftOf(row: ScheduleRow, now: number, zone: string): Draft {
	const draft = { ...newDraft(now, zone), name: row.name, prompt: row.prompt };
	if (row.gate !== undefined) return { ...draft, kind: "gate", gate: row.gate.script };
	if (isOnce(row)) return { ...draft, kind: "once", ...(isDone(row.nextAt) ? {} : { at: fieldValue(row.nextAt) }) };
	if (row.cron === "") {
		// A paused one's next run may be over: it counts from now then.
		const next = row.nextAt > now ? fieldValue(row.nextAt) : "";
		return { ...draft, kind: "every", every: everyText(row.every), next };
	}
	const clock = clockOf(row.cron);
	const read = { ...draft, cron: row.cron, zone: row.zone };
	return clock === undefined
		? { ...read, kind: "cron" }
		: { ...read, kind: clock.days, time: clock.time, weekday: clock.weekday };
}

/** When it runs, in the server's words. */
export type When = { readonly every?: string; readonly cron?: string; readonly zone?: string; readonly at?: string };

/** What a wait is asked for with, besides where its gate runs. */
export type Wait = {
	readonly gate: string;
	readonly args: readonly string[];
	readonly every: string;
	readonly until: string;
};

type Refused = { readonly kind: "refused"; readonly why: string };

/** The cron expression of `draft`'s fields. */
const cronText = (draft: Draft): string =>
	isDays(draft.kind)
		? (cronOf({ days: draft.kind, weekday: draft.weekday, time: draft.time } satisfies Clock) ?? "")
		: draft.cron;

/** When `draft` runs, checked as the server checks it at `now`. */
export function whenOf(draft: Draft, now: number): { readonly kind: "when"; readonly when: When } | Refused {
	switch (draft.kind) {
		case "once": {
			const at = time(draft.at, now);
			return at.kind === "refused" ? at : { kind: "when", when: { at: at.iso } };
		}
		case "every": {
			const every = parseEvery(draft.every);
			if (every.kind === "refused") return every;
			if (draft.next === "") return { kind: "when", when: { every: everyText(every.minutes) } };
			const at = time(draft.next, now);
			if (at.kind === "refused") return at;
			return { kind: "when", when: { every: everyText(every.minutes), at: at.iso } };
		}
		case "gate":
			return { kind: "refused", why: "a wait has no time of its own" };
		default: {
			const cron = parseCron(cronText(draft), draft.zone, now);
			return cron.kind === "refused" ? cron : { kind: "when", when: { cron: cron.cron, zone: cron.zone } };
		}
	}
}

/** What `draft` waits for, checked as the server checks it at `now`. */
export function waitOf(draft: Draft, now: number): { readonly kind: "wait"; readonly wait: Wait } | Refused {
	const every = parseEvery(draft.checks, CHECK_MIN, CHECK_MAX);
	if (every.kind === "refused") return every;
	const until = time(draft.until, now);
	if (until.kind === "refused") return until;
	const wait = {
		gate: draft.gate,
		args: splitArgs(draft.args),
		every: everyText(every.minutes),
		until: until.iso,
	};
	return { kind: "wait", wait };
}

/**
 * What a change from `before` to `draft` sets of when `row` runs, checked at `now`: nothing where those fields are the
 * same, so a new name alone leaves the next run alone.
 */
export function changeOf(
	row: Timing,
	before: Draft,
	draft: Draft,
	now: number,
): { readonly kind: "when"; readonly when: When } | Refused {
	const same = (...fields: readonly (keyof Draft)[]) => fields.every((field) => before[field] === draft[field]);
	const clock = draft.kind !== "once" && draft.kind !== "every";
	const kept =
		draft.kind === "gate" ||
		(draft.kind === "once" && same("kind", "at")) ||
		(draft.kind === "every" && same("kind", "every", "next")) ||
		(clock && cronText(draft) === row.cron && draft.zone === row.zone);
	return kept ? { kind: "when", when: {} } : whenOf(draft, now);
}

/** The first run of a clock time or cron expression as of `now`; `undefined` for another kind or a wrong field. */
export function firstRun(draft: Draft, now: number): number | undefined {
	if (draft.kind === "once" || draft.kind === "every" || draft.kind === "gate") return undefined;
	const cron = parseCron(cronText(draft), draft.zone, now);
	return cron.kind === "refused" ? undefined : cronFirst(cron.cron, cron.zone, undefined, now);
}

/** A date field's time in the server's words: ahead of `now`, at most a year. */
function time(value: string, now: number): { readonly kind: "time"; readonly iso: string } | Refused {
	const iso = isoOfField(value);
	if (iso === undefined) return { kind: "refused", why: "pick a date and a time" };
	const read = parseTime(iso, now);
	if (read.kind === "refused") return read;
	return read.at <= now
		? { kind: "refused", why: "that time is over already: pick a later one" }
		: { kind: "time", iso };
}
