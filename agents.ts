// `AutomationAgents` on the server: the agents' tools' object, admitted for a session's own worker alone, with that
// session as its scope. Their words are read in `requests.ts`; the store does the rest; schedules are answered in the
// agents' own words.

import {
	type Admission,
	allow,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { AutomationStore } from "./own.server.ts";
import { type AgentSchedule, AutomationAgents, type ScheduleRow } from "./own.ts";
import { changeSchedule, gatesFor, makeSchedule, makeWait } from "./requests.ts";
import { everyText, isDone, ONCE, whenText } from "./slots.ts";
import { gateText } from "./waits.ts";

const NOT_WORKER: Admission<never> = deny("automation: a session's agents only");

/** Serves `AutomationAgents` on `host`. */
export function serveAgents(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AutomationAgents,
		(_params, _principal, { session }, self) => {
			const store = self.get(AutomationStore, {});
			const machines = self.registry(MachineConnections);
			const scope = { kind: "session", session } as const;
			return {
				schedule: async (words, ctx) => agentSchedule(await makeSchedule(store, session, words, ctx)),
				list: async (_args, ctx) => ({
					schedules: (await store.ofSession({ session }, ctx)).map(agentSchedule),
				}),
				change: async (words, ctx) => {
					const row = (await store.ofSession({ session }, ctx)).find((own) => own.schedule === words.schedule);
					return agentSchedule(await changeSchedule(store, scope, row, words, ctx));
				},
				pause: async ({ schedule }, ctx) => agentSchedule(await store.pause({ schedule, scope }, ctx)),
				resume: async ({ schedule }, ctx) => agentSchedule(await store.resume({ schedule, scope }, ctx)),
				run: async ({ schedule }, ctx) => agentSchedule(await store.run({ schedule, scope }, ctx)),
				remove: async ({ schedule }, ctx) => store.remove({ schedule, scope }, ctx),
				wait: async (words, ctx) => {
					const { output, row } = await makeWait(store, machines.value, session, words, ctx);
					return { passed: row === undefined, output, schedule: row === undefined ? null : agentSchedule(row) };
				},
				gates: ({ location }, ctx) => gatesFor(machines.value, session, location, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : NOT_WORKER),
		},
	);
}

function isoOf(at: number): string {
	return new Date(at).toISOString();
}

/** Schedule `row` as the agents see it (see `AgentSchedule`). */
function agentSchedule(row: ScheduleRow): AgentSchedule {
	return {
		schedule: row.schedule,
		name: row.name,
		prompt: row.prompt,
		when:
			row.gate !== undefined && !isDone(row.nextAt)
				? `when ${gateText(row.gate)} passes, or at ${isoOf(row.gate.until)}`
				: whenText(row),
		every: row.every === ONCE ? null : everyText(row.every),
		cron: row.cron === "" ? null : row.cron,
		zone: row.zone === "" ? null : row.zone,
		paused: row.paused,
		done: isDone(row.nextAt),
		next: isDone(row.nextAt) ? null : new Date(row.nextAt).toISOString(),
		last: row.lastAt === 0 ? null : new Date(row.lastAt).toISOString(),
		runs: row.runs,
		lastError: row.lastError === "" ? null : row.lastError,
		gate:
			row.gate === undefined
				? null
				: {
						script: row.gate.script,
						args: row.gate.args,
						every: everyText(row.gate.every),
						until: isoOf(row.gate.until),
						checks: row.gate.checks,
						lastCheck: isoOf(row.gate.checkedAt),
						lastOutput: row.gate.said,
					},
	};
}
