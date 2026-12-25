// When an automation runs, in the reader's words: "in 3h", "Weekdays at 9:00 AM", "Every 13h".

import type { MessagesOf, Translator } from "@earendil-works/pi-roam/v1";
import { useEffect, useState } from "react";
import { type Clock, clockOf } from "./clock.ts";
import type { messages } from "./messages.ts";
import type { ScheduleRow } from "./own.ts";
import { everyText, isDone, isOnce } from "./slots.ts";

export type Words = Translator<typeof messages.namespace, MessagesOf<typeof messages>>;

/** How long until a run `ms` from now, in its largest whole unit; "due now" once it is due. */
export function untilText(ms: number, t: Words): string {
	if (ms <= 0) return t("dueNow");
	const minutes = Math.ceil(ms / 60_000);
	if (minutes < 60) return t("inMinutes", minutes);
	const hours = Math.round(minutes / 60);
	if (hours < 48) return t("inHours", hours);
	return t("inDays", Math.round(hours / 24));
}

/** Time `at` in the reader's locale and zone, to the minute. */
export function timeText(at: number): string {
	return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Time `at` as a narrow row has room for it: without its year, a run being at most one ahead. */
function shortTime(at: number): string {
	return new Date(at).toLocaleString(undefined, {
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

/** What makes an automation run: its gate, its interval, its clock times (else its expression), or once at a time. */
export function repeats(row: ScheduleRow, t: Words): string {
	if (row.gate !== undefined) return t("waitsOn", row.gate.script);
	if (isOnce(row))
		return isDone(row.nextAt) ? t("ranOnce", shortTime(row.lastAt)) : t("onceAt", shortTime(row.nextAt));
	if (row.cron === "") return t("everyInterval", everyText(row.every));
	const clock = clockOf(row.cron);
	const text = clock === undefined ? row.cron : clockText(clock, t);
	// The clock's hour is its zone's: another one than the reader's is named, by its city.
	const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return row.zone === here ? text : `${text} (${row.zone.split("/").at(-1)!.replaceAll("_", " ")})`;
}

function clockText({ days, weekday, time }: Clock, t: Words): string {
	const [hour, minute] = time.split(":").map(Number) as [number, number];
	const at = new Date(2024, 0, 1, hour, minute).toLocaleTimeString(undefined, { timeStyle: "short" });
	return days === "weekly"
		? t("weeklyAt", weekdayName(weekday), at)
		: t(days === "daily" ? "dailyAt" : "weekdaysAt", at);
}

/** The name of day `weekday` of the week (0: Sunday). */
export function weekdayName(weekday: number): string {
	// January 7th, 2024 was a Sunday.
	return new Date(2024, 0, 7 + weekday).toLocaleDateString(undefined, { weekday: "long" });
}

/** The time now, renewed each half minute while the component is mounted: "in 3h" stays current. */
export function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}
