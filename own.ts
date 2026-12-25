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
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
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

/** The longest name of a gate, the longest argument and the most of them. */
export const GATE_MAX = 100;
export const ARG_MAX = 4000;
export const ARGS_MAX = 30;

/** The most schedules one session has, its waits among them. */
export const SCHEDULES_MAX = 20;

/**
 * What a wait waits on: a gate of the library (`gates.ts`) and its arguments, the machine and folder it runs in, the
 * minutes between checks, its deadline, how often and when it was checked last, that check's output, and
 * since when it has been broken (0: it isn't).
 */
export const Gate = obj({
	script: str(),
	args: arr(str()),
	machine: MachineId,
	folder: str(),
	every: int(),
	until: int(),
	checks: int(),
	checkedAt: int(),
	said: str(),
	brokenSince: int(),
});

/** What a wait waits on (see `Gate`). */
export type Gate = Static<typeof Gate>;

/** A gate of the library: its file's name and its leading comment. */
export const GateScript = obj({ script: str(), about: str() });

/** A gate of the library (see `GateScript`). */
export type GateScript = Static<typeof GateScript>;

/**
 * A schedule as the store keeps it: the session it wakes, its name and task (`prompt`), its interval in minutes
 * (`ONCE`, 0: a one-off, or a cron schedule), its cron expression and time zone (`""`: none), whether it is paused, its next run's time (`NO_RUN`, 0: none, a one-off that ran and is
 * done), its last run's (0: never), how many runs it made, why its last run failed (`""`: it didn't) and when it was
 * made. A wait is a one-off with a `gate`: its next run is the gate's next check.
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
	gate: opt(Gate),
});

/** A schedule as the store keeps it (see `ScheduleRow`). */
export type ScheduleRow = Static<typeof ScheduleRow>;

/**
 * A schedule as the agents see it: when it runs in words (`when`: "every 13h", "cron 0 9 * * 1-5 (<zone>)", "once at
 * <time>", "ran once at <time>"),
 * its times as ISO date-times (`next` null: none, a one-off that is done; `last` null: never run), its interval as they
 * write it ("13h"; null: none), its cron expression and time zone (null: none), whether it is a one-off that ran (`done`), its last failure (null: none), and
 * the gate a wait waits on (null: none; `next` is then its next check).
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
	gate: union([
		obj({
			script: str(),
			args: arr(str()),
			every: str(),
			until: str(),
			checks: int(),
			lastCheck: str(),
			lastOutput: str(),
		}),
		nul(),
	]),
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

/** What `wait` answers: a gate that passed already makes no wait (`schedule` null). */
export const WaitAnswer = obj({ passed: bool(), output: str(), schedule: union([AgentSchedule, nul()]) });

/** What `gates` answers: the library's folder and its gates. */
export const GatesAnswer = obj({ folder: str(), gates: arr(GateScript) });

/** One schedule, by id. */
const OneSchedule = obj({ schedule: ScheduleId });

/** What a new schedule is asked for with (`requests.ts`). */
export const ScheduleWords = obj({
	name: Name,
	prompt: Prompt,
	every: opt(EveryText),
	cron: opt(CronText),
	zone: opt(ZoneText),
	first: opt(TimeText),
});

/** What a schedule is changed with: what is left out stays. */
export const ChangeWords = obj({
	schedule: ScheduleId,
	name: opt(Name),
	prompt: opt(Prompt),
	every: opt(EveryText),
	cron: opt(CronText),
	zone: opt(ZoneText),
	next: opt(TimeText),
});

/** What a new wait is asked for with; its gate runs at `location`. */
export const WaitWords = obj({
	name: Name,
	prompt: Prompt,
	gate: str({ min: 1, max: GATE_MAX }),
	args: arr(str({ max: ARG_MAX }), { max: ARGS_MAX }),
	every: opt(EveryText),
	until: TimeText,
	location: LocationInput,
});

/**
 * The schedules of the calling session, for its own worker alone (the agents' tools; admitted with the session):
 * `schedule` makes one (with `every` its first run at `first`, else one interval from now; with `cron` at its first
 * slot, no sooner than `first`; with neither, a one-off at `first`), `list` answers them, `change` sets what it is given, `pause`, `resume` and `run` (now, once, its next run
 * kept) act on one, `remove` deletes one. Another session's schedule is refused as unknown.
 * `wait` checks a gate and, unless it passed, makes a wait on it; `gates` lists the library. Both on the machine at
 * `location`, where the calling conversation works, which its agents must hold Work on.
 */
export const AutomationAgents = automationPlugin.remote("agents", {
	version: 3,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		schedule: method(ScheduleWords, AgentSchedule),
		list: method(obj({}), obj({ schedules: arr(AgentSchedule) })),
		change: method(ChangeWords, AgentSchedule),
		pause: method(OneSchedule, AgentSchedule),
		resume: method(OneSchedule, AgentSchedule),
		run: method(OneSchedule, AgentSchedule),
		remove: method(OneSchedule, nul()),
		wait: method(WaitWords, WaitAnswer),
		gates: method(obj({ location: LocationInput }), GatesAnswer),
	},
});

/** The most schedules the overview lists: every one of a Pi, in practice. */
export const OVERVIEW_MAX = 500;

/** Every schedule of the Pi, the next to run first (at most `OVERVIEW_MAX`; `more`: there are others). */
export const Overview = obj({ rows: arr(ScheduleRow), more: bool() });

/** Every schedule of the Pi (see `Overview`). */
export type Overview = Static<typeof Overview>;

/**
 * Every schedule of the Pi for its owners (the coding app's rail): `schedules`, live; `schedule` and `wait` make one in
 * a session (a gate that passed already makes no wait), `gates` lists the library that session's agents reach at
 * `location`, `change` sets what it is given; `pause`, `resume`, `run` (now, once) and `remove` one by id.
 */
export const AutomationOverview = automationPlugin.remote("overview", {
	version: 3,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { schedules: Overview },
	methods: {
		schedule: method(obj({ session: SessionId, words: ScheduleWords }), nul()),
		wait: method(obj({ session: SessionId, words: WaitWords }), obj({ passed: bool(), output: str() })),
		gates: method(obj({ session: SessionId, location: LocationInput }), GatesAnswer),
		change: method(ChangeWords, nul()),
		pause: method(OneSchedule, nul()),
		resume: method(OneSchedule, nul()),
		run: method(OneSchedule, nul()),
		remove: method(OneSchedule, nul()),
	},
});
