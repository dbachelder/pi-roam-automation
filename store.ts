// The schedules' store on the server (`AutomationStore`, one per Pi: empty params, so it lives as long as the server)
// and their runs. One table keeps every schedule; a live query of the earliest due ones arms one timer, and each
// schedule due runs (`runs.ts`): its task sent to its session's main conversation. The store checks no caller: a call
// names its scope (`Scope`), the agents' object the calling session, the owners' object any.
//
// A one-off needs no column of its own: its interval is `ONCE` (0) and it has no cron expression (`isOnce`), and once
// its slot ran its next run is `NO_RUN` (0, no time a schedule is set to): done is "no next run", kept out of the due
// queries by `nextAt > NO_RUN`.

import {
	and,
	bool,
	type Ctx,
	type EpochMs,
	EpochMs as EpochMsSchema,
	epochNow,
	epochOf,
	eq,
	evolveTable,
	type FacetHost,
	gt,
	int,
	invalid,
	json,
	lte,
	opt,
	type PiRoamPrincipal,
	query,
	SessionId,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { cronFirst, nextAfter } from "./cron.ts";
import { AutomationStore, type Scope } from "./own.server.ts";
import { Gate, OVERVIEW_MAX, SCHEDULES_MAX, type ScheduleId, type ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { type RunKind, type RunOutcome, runSchedule } from "./runs.ts";
import { isDone, isOnce, NO_RUN, onceTime } from "./slots.ts";
import { nextCheck } from "./waits.ts";

/** A schedule's id as a column: a column takes no bounds (the schema's are the arguments'). */
const ScheduleColumn = str<ScheduleId>();

/** One row per schedule (see `ScheduleRow`). */
const SchedulesV1 = automationPlugin.table("schedules", {
	version: 1,
	columns: {
		schedule: ScheduleColumn,
		session: SessionId,
		name: str(),
		prompt: str(),
		every: int(),
		cron: str(),
		zone: str(),
		paused: bool(),
		nextAt: EpochMsSchema,
		lastAt: EpochMsSchema,
		runs: int(),
		lastError: str(),
		madeAt: EpochMsSchema,
	},
	key: ["schedule"],
	indexes: { by_due: ["paused", "nextAt"], by_next: ["nextAt"], by_session: ["session", "madeAt"] },
});

/** Version 2: what a wait waits on. */
const Schedules = evolveTable(SchedulesV1, (t) => t.add("gate", opt(json(Gate, { version: 1 }))));

/** How many of the earliest due schedules the timer looks at: one more than may be running at once is never needed. */
const DUE_WINDOW = 50;

/** How many due schedules one wake runs at most; the rest at the next wake, right after. */
const DUE_PAGE = 100;

/** A timer's longest delay: `setTimeout` takes at most a signed 32-bit number of milliseconds. */
const TIMER_MAX_MS = 2 ** 31 - 1;

/** Serves `AutomationStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AutomationStore, (_params, self) => {
		const schedules = self.table(Schedules);
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		// Index `by_session`: the session fixed, then `madeAt`.
		const ofSession = (session: SessionId) =>
			query(Schedules)
				.where((row) => eq(row.session, session))
				.orderBy((row) => row.madeAt, "asc");
		// Index `by_due`: not paused and not done, the earliest first.
		const dueQuery = query(Schedules)
			.where((row) => and(eq(row.paused, false), gt(row.nextAt, epochOf(NO_RUN))))
			.orderBy((row) => row.nextAt, "asc");
		const due = self.query(schedules, dueQuery, DUE_WINDOW);
		// Index `by_next`: every schedule, the next to run first; one more than shown says there are more.
		const all = self.query(
			schedules,
			query(Schedules).orderBy((row) => row.nextAt, "asc"),
			OVERVIEW_MAX + 1,
		);
		/** The schedules running now: one runs once at a time. */
		const running = new Set<ScheduleId>();
		const timer = self.open(
			async () => ({ handle: undefined as ReturnType<typeof setTimeout> | undefined }),
			(slot) => clearTimeout(slot.handle),
		);
		/** The attempt's context, for work no call carries (a timer's wake), once live. */
		const live = new Promise<Ctx<PiRoamPrincipal>>((resolve) =>
			self.onLive(async (ctx) => {
				resolve(ctx);
				await untilAborted(ctx);
			}),
		);

		/** Arms the timer for the earliest of `rows` not running now (none: no timer). */
		const arm = (rows: readonly ScheduleRow[]) => {
			const slot = timer.value;
			clearTimeout(slot.handle);
			slot.handle = undefined;
			const next = rows.find((row) => !running.has(row.schedule));
			if (next === undefined) return;
			const delay = Math.min(Math.max(next.nextAt - Date.now(), 0), TIMER_MAX_MS);
			slot.handle = setTimeout(() => void wake(), delay);
		};

		/** Runs every schedule due now that isn't running, each on its own; the timer follows the due rows again. */
		const wake = async () => {
			const ctx = await live;
			if (ctx.abortSignal?.aborted === true) return;
			const now = epochNow();
			const page = await self.tx(
				(tx) =>
					tx.page(
						schedules,
						query(Schedules).where((row) =>
							and(eq(row.paused, false), gt(row.nextAt, epochOf(NO_RUN)), lte(row.nextAt, now)),
						),
						DUE_PAGE,
					),
				ctx,
			);
			for (const row of page.items) start(row, { kind: "slot", due: row.nextAt }, ctx);
			arm(due.value);
		};

		/** Runs `row` once (`kind`), unless it runs now; the timer is armed again when it ends. */
		const start = (row: ScheduleRow, kind: RunKind, ctx: Ctx<PiRoamPrincipal>) => {
			if (running.has(row.schedule)) return;
			running.add(row.schedule);
			const now = (schedule: ScheduleId, ctx: Ctx<PiRoamPrincipal>) =>
				self.tx((tx) => tx.get(schedules, { schedule }), ctx);
			void runSchedule(row, kind, { runtime: runtime.value, keep: machines.value, now, ran }, ctx).finally(() => {
				running.delete(row.schedule);
				// An attempt that ended (a reload) closed its timer: its successor arms its own.
				if (ctx.abortSignal?.aborted !== true) arm(due.value);
			});
		};

		/**
		 * Writes how run `kind` of `schedule` went (`error`: `""` for sent), at `at`: its count and times, and for a slot's
		 * run the next slot after `at` (a one-off: none, it is done), unless the schedule's next run changed meanwhile (a
		 * change, a resume). `gone`: the session is no more, the schedule goes with it; `skipped`: nothing was sent, only
		 * the next slot is written. `gate`: the check a wait's slot made; unless that ended the wait, the next slot is its
		 * next check and nothing counts as a run.
		 */
		const ran = (schedule: ScheduleId, kind: RunKind, outcome: RunOutcome, ctx: Ctx<PiRoamPrincipal>) =>
			self.tx(async (tx) => {
				const row = await tx.get(schedules, { schedule });
				if (row === undefined) return;
				if (outcome.gone) {
					tx.delete(schedules, { schedule });
					return;
				}
				const at = epochNow();
				const moved = kind.kind === "slot" && row.nextAt === kind.due;
				if (outcome.gate !== undefined && !outcome.gate.over) {
					const { value } = outcome.gate;
					tx.update(
						schedules,
						{ schedule },
						{
							gate: value,
							lastError: outcome.error,
							...(moved ? { nextAt: epochOf(nextCheck(value, at)) } : {}),
						},
					);
					return;
				}
				tx.update(
					schedules,
					{ schedule },
					{
						...(outcome.skipped ? {} : { lastAt: at, runs: row.runs + 1, lastError: outcome.error }),
						...(outcome.gate === undefined ? {} : { gate: outcome.gate.value }),
						...(moved ? { nextAt: epochOf(nextAfter(row, kind.due, at)) } : {}),
					},
				);
			}, ctx);

		// Its current rows first, then each change: a schedule made, changed, paused or run moves the timer.
		self.on(due, ({ value }) => arm(value));

		/** Schedule `schedule` within `scope`, in `tx`; refused as unknown outside it. */
		const inScope = async (tx: Tx, schedule: ScheduleId, scope: Scope): Promise<ScheduleRow> => {
			const row = await tx.get(schedules, { schedule });
			if (row === undefined || (scope.kind === "session" && row.session !== scope.session))
				throw noSchedule(schedule);
			return row;
		};

		/** Sets `fields` of schedule `schedule` within `scope`; answers the row as it is then. */
		const update = (
			schedule: ScheduleId,
			scope: Scope,
			fields: (row: ScheduleRow, now: EpochMs) => Partial<ScheduleRow>,
			ctx: Ctx<PiRoamPrincipal>,
		) =>
			self.tx(async (tx) => {
				const row = await inScope(tx, schedule, scope);
				const changed = fields(row, epochNow());
				tx.update(schedules, { schedule }, changed);
				return { ...row, ...changed };
			}, ctx);

		return {
			all: self.derive([all], ([rows]) => ({ rows: rows.slice(0, OVERVIEW_MAX), more: rows.length > OVERVIEW_MAX })),
			make: ({ session, name, prompt, timing, first, soonest, gate }, ctx) =>
				self.tx(async (tx) => {
					if (isOnce(timing) && gate === undefined) soonEnough(first, soonest);
					const own = await tx.page(schedules, ofSession(session), SCHEDULES_MAX);
					if (own.items.length >= SCHEDULES_MAX)
						throw invalid(
							"args",
							`automation: this session has ${SCHEDULES_MAX} schedules already, the most it may have: remove one first`,
						);
					const row: ScheduleRow = {
						schedule: uuidv7() as ScheduleId,
						session,
						name,
						prompt,
						...timing,
						paused: false,
						nextAt: first,
						lastAt: epochOf(0),
						runs: 0,
						lastError: "",
						madeAt: epochNow(),
						...(gate === undefined ? {} : { gate }),
					};
					tx.put(schedules, row);
					return row;
				}, ctx),
			ofSession: ({ session }, ctx) =>
				self.tx(async (tx) => (await tx.page(schedules, ofSession(session), SCHEDULES_MAX)).items, ctx),
			change: ({ schedule, scope, name, prompt, timing, next, soonest }, ctx) =>
				update(
					schedule,
					scope,
					(row, now) => {
						if (row.gate !== undefined && (timing !== undefined || next !== undefined)) throw WAIT_FIXED;
						const { every, cron, zone } = timing ?? row;
						// A one-off staying one gets its run moved (done or not: it runs again then), no sooner than `soonest`.
						if (next !== undefined && isOnce({ every, cron })) soonEnough(next, soonest);
						const moved = next !== undefined || timing !== undefined;
						return {
							...(name === undefined ? {} : { name }),
							...(prompt === undefined ? {} : { prompt }),
							...(timing ?? {}),
							// A new interval without a new next run: the next run one new interval from now.
							...(!moved
								? {}
								: cron !== ""
									? { nextAt: epochOf(cronFirst(cron, zone, next, now)) }
									: { nextAt: next ?? epochOf(now + every * 60_000) }),
						};
					},
					ctx,
				),
			pause: ({ schedule, scope }, ctx) =>
				update(
					schedule,
					scope,
					(row) => {
						if (isDone(row.nextAt)) throw done(schedule, "pause");
						return { paused: true };
					},
					ctx,
				),
			// Its runs missed while paused aren't caught up: the next one is the first slot after now. A one-off whose time
			// passed meanwhile runs at once: its one run never happened.
			resume: ({ schedule, scope }, ctx) =>
				update(
					schedule,
					scope,
					(row, now) => {
						if (isDone(row.nextAt)) throw done(schedule, "resume");
						const missed = row.nextAt <= now && !isOnce(row);
						return {
							paused: false,
							...(missed ? { nextAt: epochOf(nextAfter(row, row.nextAt, now)) } : {}),
						};
					},
					ctx,
				),
			run: async ({ schedule, scope }, ctx) => {
				const row = await self.tx((tx) => inScope(tx, schedule, scope), ctx);
				// Not waited for: the agents asking run in the session it wakes, and their run must not wait on its next.
				start(row, { kind: "now", at: epochNow() }, await live);
				return row;
			},
			remove: ({ schedule, scope }, ctx) =>
				self.tx(async (tx) => {
					await inScope(tx, schedule, scope);
					tx.delete(schedules, { schedule });
					return null;
				}, ctx),
		};
	});
}

/** The refusal to set when a wait runs. */
const WAIT_FIXED = invalid(
	"args",
	"automation: a wait's name and prompt can change, not when it runs or what it waits on: remove it and wait again",
);

/** The refusal of a schedule the caller has no such schedule as. */
function noSchedule(schedule: ScheduleId) {
	return invalid("args", `automation: no schedule ${schedule} here (list shows this session's schedules)`);
}

/** Refuses a one-off's run at `at` before `soonest`. */
function soonEnough(at: EpochMs, soonest: EpochMs): void {
	const time = onceTime(at, soonest);
	if (time.kind === "refused") throw invalid("args", `automation: ${time.why}`);
}

/** The refusal to `verb` a one-off that is done: it runs no more by itself, so there is nothing to pause or resume. */
function done(schedule: ScheduleId, verb: "pause" | "resume") {
	return invalid(
		"args",
		`automation: can't ${verb} schedule ${schedule}: it is a one-off that ran and is done. To run it again, change ` +
			"its next run (`next`) or make it repeat (`every`, `cron`), or wait again if it was a wait; run runs it once now.",
	);
}

/** Resolves once `ctx` is aborted (the attempt ended). */
function untilAborted(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const signal = ctx.abortSignal;
	if (signal === undefined) return new Promise(() => {});
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
