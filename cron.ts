// Cron schedules, for the server alone (the page only shows the expression): standard five-field expressions read in an
// IANA time zone, over croner. Names (MON-FRI, JAN), lists, ranges, steps, L, W, # and the nicknames (@daily) all work;
// a day of month and a day of week together mean either, as in crontab.
//
// Clock changes follow Vixie cron: a fixed time the clock skips runs right after the gap and one it repeats runs once,
// while a `*` or a step in the minutes or hours keeps running through both.

import { Cron } from "croner";
import { afterRun, NO_RUN, type Timing } from "./slots.ts";

/** A slot this close to the next one is skipped while the session works: a fast schedule never piles up behind a run. */
export const CROWDED_MS = 15 * 60_000;

/** What `parseCron` answers: the expression and its zone as stored, or why they are none. */
export type CronTiming =
	| { readonly kind: "cron"; readonly cron: string; readonly zone: string }
	| { readonly kind: "refused"; readonly why: string };

/** The server's own time zone: a cron schedule's when none is given. */
export function serverZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Expression `text` in time zone `zone`, checked; one that never comes (February 31st) is refused. */
export function parseCron(text: string, zone: string, now: number): CronTiming {
	const cron = text.trim().replace(/\s+/g, " ");
	const known = zoneOf(zone);
	if (known === undefined)
		return { kind: "refused", why: `"${zone}" is no time zone: write an IANA name ("America/Los_Angeles")` };
	// Croner also takes a date as a pattern, which is what `first` is for.
	if (!cron.startsWith("@") && cron.split(" ").length !== 5)
		return {
			kind: "refused",
			why: `"${text}" is no cron expression: write five fields, minute hour day month weekday ("0 9 * * 1-5")`,
		};
	try {
		if (cronAfter(cron, known, now) === undefined)
			return { kind: "refused", why: `"${cron}" never runs: no such date comes` };
	} catch (error) {
		const why = error instanceof Error ? error.message : String(error);
		return { kind: "refused", why: `"${cron}" is no cron expression: ${why.replace(/^CronPattern: /, "")}` };
	}
	return { kind: "cron", cron, zone: known };
}

/** The first time after `after` that `cron` comes in `zone`; `undefined`: never. */
function cronAfter(cron: string, zone: string, after: number): number | undefined {
	const job = new Cron(cron, { timezone: zone, mode: "5-part", fixedTimeRule: "no-wildcard" });
	return job.nextRun(new Date(after))?.getTime();
}

/** A cron schedule's next run as of `now`: its first slot, no sooner than `from` where that is given. */
export function cronFirst(cron: string, zone: string, from: number | undefined, now: number): number {
	return cronAfter(cron, zone, from === undefined ? now : Math.max(from - 1, now)) ?? NO_RUN;
}

/** The next run of a schedule after its slot `due` ran, or was missed, as of `now`; `NO_RUN` for a one-off. */
export function nextAfter(timing: Timing, due: number, now: number): number {
	if (timing.cron === "") return afterRun(due, timing.every, now);
	return cronAfter(timing.cron, timing.zone, Math.max(due, now)) ?? NO_RUN;
}

/** Whether a cron schedule's next slot comes within `CROWDED_MS` of `now`. */
export function isCrowded(timing: Timing, now: number): boolean {
	return timing.cron !== "" && nextAfter(timing, now, now) - now < CROWDED_MS;
}

/** Time zone `zone` under its canonical name, or `undefined` if there is none such. */
function zoneOf(zone: string): string | undefined {
	try {
		return new Intl.DateTimeFormat("en", { timeZone: zone.trim() }).resolvedOptions().timeZone;
	} catch {
		return undefined;
	}
}
