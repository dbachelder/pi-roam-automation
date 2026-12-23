// The automation plugin's server object its own server files share: the store, which keeps the schedules and runs
// them (`store.ts`).

import {
	arr,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Gate, Overview, ScheduleId, ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";

/**
 * Whose schedules a call may act on: one session's (the agents' tools: another session's is refused as unknown) or
 * any (the owner's overview).
 */
export const Scope = union([obj({ kind: lit("session"), session: SessionId }), obj({ kind: lit("any") })]);

/** Whose schedules a call may act on (see `Scope`). */
export type Scope = Static<typeof Scope>;

/** When a schedule runs, already checked (see `Timing` in `slots.ts`). */
const TimingValue = obj({ every: int(), cron: str(), zone: str() });

/** One schedule within a scope. */
const InScope = obj({ schedule: ScheduleId, scope: Scope });

/**
 * The schedules, one store per Pi (empty params: it lives as long as the server), and their runs: each due schedule's
 * task is sent to its session's main conversation (`store.ts`). `all` lists every schedule live; `make` makes one in
 * a session (at most `SCHEDULES_MAX` each; `every` `ONCE` for a one-off at `first`), `ofSession` answers a session's;
 * `change` sets what it is given (a new timing without a new next run: the next run one interval from now, or the cron
 * expression's next slot; a new next run of a cron schedule: its first slot from then on; of a one-off that is done:
 * it runs again then); `pause` and `resume` (its next run the first slot after now)
 * act on one, refusing a one-off that is done; `run` (now, once, its next run kept: a done one-off stays done) and
 * `remove` act on one. A one-off's run set by `make` or `change` is at `soonest` or later. A schedule made with `gate` is a wait:
 * its runs are checks until one ends it (`waits.ts`), and `change` sets only its name and task. It checks no caller: `AutomationAgents`
 * scopes the agents' calls to their session, `AutomationOverview` admits owners.
 */
export const AutomationStore = automationPlugin.local("store", {
	version: 3,
	params: {},
	members: {
		all: Overview,
		make: method(
			obj({
				session: SessionId,
				name: str(),
				prompt: str(),
				timing: TimingValue,
				first: EpochMs,
				soonest: EpochMs,
				gate: opt(Gate),
			}),
			ScheduleRow,
		),
		ofSession: method(obj({ session: SessionId }), arr(ScheduleRow)),
		change: method(
			obj({
				schedule: ScheduleId,
				scope: Scope,
				name: opt(str()),
				prompt: opt(str()),
				timing: opt(TimingValue),
				next: opt(EpochMs),
				soonest: EpochMs,
			}),
			ScheduleRow,
		),
		pause: method(InScope, ScheduleRow),
		resume: method(InScope, ScheduleRow),
		run: method(InScope, ScheduleRow),
		remove: method(InScope, nul()),
	},
});
