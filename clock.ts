// The clock times a person picks ("weekdays at 9:00") as cron expressions and back, a gate's arguments as one line of
// text, and a date field's value. Pure.

/** The days a clock time comes on: every day, Monday to Friday, or one day of the week. */
export type Days = "daily" | "weekdays" | "weekly";

/** A clock time: its days, the day of the week for `weekly` (0: Sunday) and its hour and minute as "HH:MM". */
export type Clock = { readonly days: Days; readonly weekday: number; readonly time: string };

/** The cron expression of clock time `clock`; `undefined` while its time isn't whole. */
export function cronOf({ days, weekday, time }: Clock): string | undefined {
	const match = /^(\d\d):(\d\d)/.exec(time);
	if (match === null) return undefined;
	const on = { daily: "*", weekdays: "1-5", weekly: String(weekday) }[days];
	return `${Number(match[2])} ${Number(match[1])} * * ${on}`;
}

/** The clock time expression `cron` is; `undefined` for any other expression. */
export function clockOf(cron: string): Clock | undefined {
	const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|MON-FRI|[0-7])$/i.exec(cron);
	if (match === null) return undefined;
	const [, minute, hour, on] = match as unknown as readonly [string, string, string, string];
	const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
	if (on === "*") return { days: "daily", weekday: 1, time };
	if (on.length > 1) return { days: "weekdays", weekday: 1, time };
	return { days: "weekly", weekday: Number(on) % 7, time };
}

/** The arguments in `text`, apart by spaces, as `gateText` writes them: one with spaces or none at all stands in quotes. */
export function splitArgs(text: string): readonly string[] {
	return [...text.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map(
		([, double, single, bare]) => double?.replace(/\\(.)/g, "$1") ?? single ?? bare ?? "",
	);
}

/** Time `at` as a `datetime-local` field holds it, in the reader's zone. */
export function fieldValue(at: number): string {
	const date = new Date(at);
	return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The time a `datetime-local` field holds, as the server reads one; `undefined` while it isn't whole. */
export function isoOfField(value: string): string | undefined {
	const at = new Date(value).getTime();
	return Number.isNaN(at) ? undefined : new Date(at).toISOString();
}
