// What the automation plugin's own facets share and nobody else uses: a schedule's id and rows, the server object the
// agents' tools call (`AutomationAgents`) and the one the owner's page holds (`AutomationOverview`).

import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { automationPlugin } from "./plugin.ts";

/** A schedule's id (a UUIDv7 the store mints). */
export type ScheduleId = Brand<string, "dbachelder.automation.schedule">;

/** A schedule's id as a schema (see `ScheduleId`). */
export const ScheduleId = str<ScheduleId>({ min: 1, max: 64 });

/** The longest name of a schedule. */
export const NAME_MAX = 100;

/** The longest task of a schedule (what each run is asked). */
export const PROMPT_MAX = 20_000;

/** The longest cron expression of a schedule. */
export const CRON_MAX = 200;

/** The longest name of a time zone. */
export const ZONE_MAX = 64;

/** The most schedules one session has. */
export const SCHEDULES_MAX = 20;

/**
 * A schedule as the store keeps it: the session it wakes, its name and task (`prompt`), its interval in minutes
 * (`ONCE`, 0: a one-off, or a cron schedule), its cron expression and time zone (`""`: none), whether it is paused, its next run's time (`NO_RUN`, 0: none, a one-off that ran and is
 * done), its last run's (0: never), how many runs it made, why its last run failed (`""`: it didn't) and when it was
 * made.
 */
export const ScheduleRow = obj({
	schedule: ScheduleId,
	session: SessionId,
	name: str(),
	prompt: str(),
	every: int(),
	cron: str(),
	zone: str(),
	paused: bool(),
	nextAt: EpochMs,
	lastAt: EpochMs,
	runs: int(),
	lastError: str(),
	madeAt: EpochMs,
});

/** A schedule as the store keeps it (see `ScheduleRow`). */
export type ScheduleRow = Static<typeof ScheduleRow>;

/**
 * A schedule as the agents see it: when it runs in words (`when`: "every 13h", "cron 0 9 * * 1-5 (<zone>)", "once at
 * <time>", "ran once at <time>"),
 * its times as ISO date-times (`next` null: none, a one-off that is done; `last` null: never run), its interval as they
 * write it ("13h"; null: none), its cron expression and time zone (null: none), whether it is a one-off that ran (`done`), its last failure (null: none).
 */
export const AgentSchedule = obj({
	schedule: ScheduleId,
	name: str(),
	prompt: str(),
	when: str(),
	every: union([str(), nul()]),
	cron: union([str(), nul()]),
	zone: union([str(), nul()]),
	paused: bool(),
	done: bool(),
	next: union([str(), nul()]),
	last: union([str(), nul()]),
	runs: int(),
	lastError: union([str(), nul()]),
});

/** A schedule as the agents see it (see `AgentSchedule`). */
export type AgentSchedule = Static<typeof AgentSchedule>;

/** A name as the tools take it. */
const Name = str({ min: 1, max: NAME_MAX });

/** A task as the tools take it. */
const Prompt = str({ min: 1, max: PROMPT_MAX });

/** An interval as the agents write it ("90m", "13h", "1d"; checked by the server). */
const EveryText = str({ min: 1, max: 20 });

/** A cron expression as the agents write it ("0 9 * * 1-5"; checked by the server). */
const CronText = str({ min: 1, max: CRON_MAX });

/** An IANA time zone as the agents write it ("America/Los_Angeles"; checked by the server). */
const ZoneText = str({ min: 1, max: ZONE_MAX });

/** An ISO date-time as the agents write it (checked by the server). */
const TimeText = str({ min: 1, max: 40 });

/** One schedule of the calling session, by id. */
const OneSchedule = obj({ schedule: ScheduleId });

/**
 * The schedules of the calling session, for its own worker alone (the agents' tools; admitted with the session):
 * `schedule` makes one (with `every` its first run at `first`, else one interval from now; with `cron` at its first
 * slot, no sooner than `first`; with neither, a one-off at `first`), `list` answers them, `change` sets what it is given, `pause`, `resume` and `run` (now, once, its next run
 * kept) act on one, `remove` deletes one. Another session's schedule is refused as unknown.
 */
export const AutomationAgents = automationPlugin.remote("agents", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		schedule: method(
			obj({
				name: Name,
				prompt: Prompt,
				every: opt(EveryText),
				cron: opt(CronText),
				zone: opt(ZoneText),
				first: opt(TimeText),
			}),
			AgentSchedule,
		),
		list: method(obj({}), obj({ schedules: arr(AgentSchedule) })),
		change: method(
			obj({
				schedule: ScheduleId,
				name: opt(Name),
				prompt: opt(Prompt),
				every: opt(EveryText),
				cron: opt(CronText),
				zone: opt(ZoneText),
				next: opt(TimeText),
			}),
			AgentSchedule,
		),
		pause: method(OneSchedule, AgentSchedule),
		resume: method(OneSchedule, AgentSchedule),
		run: method(OneSchedule, AgentSchedule),
		remove: method(OneSchedule, nul()),
	},
});

/** The most schedules the overview lists: every one of a Pi, in practice. */
export const OVERVIEW_MAX = 500;

/** Every schedule of the Pi, the next to run first (at most `OVERVIEW_MAX`; `more`: there are others). */
export const Overview = obj({ rows: arr(ScheduleRow), more: bool() });

/** Every schedule of the Pi (see `Overview`). */
export type Overview = Static<typeof Overview>;

/**
 * Every schedule of the Pi for its owners (the coding app's rail): `schedules`, live; `pause`, `resume`, `run` (now,
 * once) and `remove` one by id.
 */
export const AutomationOverview = automationPlugin.remote("overview", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { schedules: Overview },
	methods: {
		pause: method(OneSchedule, nul()),
		resume: method(OneSchedule, nul()),
		run: method(OneSchedule, nul()),
		remove: method(OneSchedule, nul()),
	},
});
