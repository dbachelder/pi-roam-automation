// When a schedule runs: its interval as the agents write it ("90m", "13h", "1d") and back, and the next slot after a
// time. A schedule's slots are its next run's time plus whole intervals: a run late by several intervals (Pi was down,
// the schedule waited behind a busy one) runs once, and the next one is the first slot after it. A one-off (interval
// `ONCE`) runs once, at its next run; after that run it has none (`NO_RUN`): it is done. Pure: every facet and the
// tests import it. Cron schedules' slots are `cron.ts`'s, the server's alone.

/** The shortest interval, in minutes: a schedule wakes a model at most four times an hour. */
export const EVERY_MIN = 15;

/** The longest interval, in minutes: a year. */
export const EVERY_MAX = 365 * 24 * 60;

/** How far ahead a schedule's first or next run may be set, in milliseconds: a year. */
export const AHEAD_MAX_MS = 365 * 24 * 60 * 60_000;

/** A one-off's interval: it runs once, at its next run. A cron schedule has it too (`isOnce` tells them apart). */
export const ONCE = 0;

/** What says when a schedule runs: a cron expression in a time zone (both `""`: none), else an interval or `ONCE`. */
export type Timing = { readonly every: number; readonly cron: string; readonly zone: string };

/** Whether a schedule is a one-off: neither an interval nor a cron expression. */
export function isOnce(timing: Pick<Timing, "every" | "cron">): boolean {
	return timing.every === ONCE && timing.cron === "";
}

/** The next run of a schedule that has none: a one-off after its run (done). */
export const NO_RUN = 0;

/** How far ahead a one-off's run must be set at least, in milliseconds: a minute (a time just past is a mistake). */
export const ONCE_LEAD_MS = 60_000;

/** An interval's minutes per unit as the agents write it. */
const UNITS: Readonly<Record<string, number>> = { m: 1, h: 60, d: 24 * 60 };

/** What `parseEvery` answers: the interval's minutes, or why the text is none. */
export type Every =
	| { readonly kind: "every"; readonly minutes: number }
	| { readonly kind: "refused"; readonly why: string };

/** Interval `text` ("90m", "13h", "1d", whole numbers of one unit) in minutes, from `least` to `most`. */
export function parseEvery(text: string, least = EVERY_MIN, most = EVERY_MAX): Every {
	const match = /^\s*(\d+)\s*([mhd])\s*$/i.exec(text);
	if (match === null)
		return {
			kind: "refused",
			why: `"${text}" is no interval: write a whole number and m, h or d ("90m", "13h", "1d")`,
		};
	const minutes = Number(match[1]) * UNITS[match[2]!.toLowerCase()]!;
	if (minutes < least) return { kind: "refused", why: `the shortest interval is ${everyText(least)}` };
	if (minutes > most) return { kind: "refused", why: `the longest interval is ${everyText(most)}` };
	return { kind: "every", minutes };
}

/** Interval `minutes` in its largest whole unit, as `parseEvery` reads it ("90m", "13h", "1d"). */
export function everyText(minutes: number): string {
	if (minutes % UNITS.d! === 0) return `${minutes / UNITS.d!}d`;
	if (minutes % UNITS.h! === 0) return `${minutes / UNITS.h!}h`;
	return `${minutes}m`;
}

/**
 * The slot after `now` of a schedule whose next run was due at `due`, every `minutes`: `due` plus the fewest whole
 * intervals that pass `now` (at least one).
 */
export function nextSlot(due: number, minutes: number, now: number): number {
	const every = minutes * 60_000;
	const behind = now < due ? 0 : Math.floor((now - due) / every);
	return due + (behind + 1) * every;
}

/** Whether a schedule whose next run is `nextAt` is done: a one-off that ran, never to run again by itself. */
export function isDone(nextAt: number): boolean {
	return nextAt === NO_RUN;
}

/**
 * The next run after a slot's run at `now` of a schedule due at `due`, every `minutes`: the next slot (`nextSlot`), or
 * `NO_RUN` for a one-off, which is done then.
 */
export function afterRun(due: number, minutes: number, now: number): number {
	return minutes === ONCE ? NO_RUN : nextSlot(due, minutes, now);
}

/**
 * When a schedule runs, in the agents' words: "every 13h", "cron 0 9 * * 1-5 (America/Los_Angeles)", "once at <ISO
 * time>", or "ran once at <ISO time>" (its last run) for a one-off that is done.
 */
export function whenText(row: Timing & { readonly nextAt: number; readonly lastAt: number }): string {
	if (!isOnce(row)) return repeatText(row);
	if (isDone(row.nextAt)) return `ran once at ${new Date(row.lastAt).toISOString()}`;
	return `once at ${new Date(row.nextAt).toISOString()}`;
}

/** How a repeating schedule repeats: "every 13h" or "cron 0 9 * * 1-5 (America/Los_Angeles)". */
export function repeatText(timing: Timing): string {
	return timing.cron === "" ? `every ${everyText(timing.every)}` : `cron ${timing.cron} (${timing.zone})`;
}

/** What `parseTime` answers: the time in milliseconds, or why the text is none. */
export type Time = { readonly kind: "time"; readonly at: number } | { readonly kind: "refused"; readonly why: string };

/** ISO date-time `text` ("2027-01-05T09:00:00Z", or with an offset) as a time, at most `AHEAD_MAX_MS` after `now`. */
export function parseTime(text: string, now: number): Time {
	// Only a full date-time with its zone: a date alone or a local time would be the server's zone's, a guess.
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i.test(text.trim()))
		return { kind: "refused", why: `"${text}" is no ISO date-time with a zone ("2027-01-05T09:00:00Z")` };
	const at = Date.parse(text.trim());
	if (Number.isNaN(at)) return { kind: "refused", why: `"${text}" is no date-time` };
	// 0 is `NO_RUN`: a schedule set to it would read as done.
	if (at <= NO_RUN) return { kind: "refused", why: `"${text}" is too long ago` };
	if (at - now > AHEAD_MAX_MS) return { kind: "refused", why: "a run may be set at most a year ahead" };
	return { kind: "time", at };
}

/** A one-off's run `at` if it is `soonest` or later (`ONCE_LEAD_MS` from now, for the agents), else why not. */
export function onceTime(at: number, soonest: number): Time {
	if (at < soonest) return { kind: "refused", why: "a one-off runs at least a minute from now: give it a later time" };
	return { kind: "time", at };
}
