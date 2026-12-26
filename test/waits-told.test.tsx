// What the Threads sidebar mounts of the rail section (`waits`): it tells which sessions wait, as the overview says.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { AutomationOverview, type Overview, type ScheduleRow } from "../own.ts";
import { AUTOMATIONS_SECTION } from "../rail-section.tsx";

const pi = ids.workspace("pi");
const GATE = {
	script: "file-exists.sh",
	args: ["x"],
	machine: "m1" as MachineId,
	folder: "/",
	every: 5,
	until: 9e12,
	checks: 1,
	checkedAt: 1,
	said: "",
	brokenSince: 0,
};
const row = (session: string, gate?: typeof GATE) =>
	({
		schedule: `of ${session}`,
		session: ids.session(session),
		name: session,
		prompt: "Go on",
		every: gate === undefined ? 60 : 0,
		cron: "",
		zone: "",
		paused: false,
		nextAt: 8e12,
		lastAt: 0,
		runs: 0,
		lastError: "",
		madeAt: 1,
		...(gate === undefined ? {} : { gate }),
	}) as unknown as ScheduleRow;

let page: PageStandIns;
afterEach(() => page.close(context));

it("tells the sessions that wait on a gate, not those on a timer", async () => {
	const schedules: Overview = { rows: [row("waits", GATE), row("timer")], more: false };
	const no = async () => null;
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) =>
						host.serve(
							AutomationOverview,
							() => ({
								schedules: constant(schedules),
								schedule: no,
								wait: async () => ({ passed: false, output: "" }),
								gates: async () => ({ folder: "", gates: [] }),
								change: no,
								pause: no,
								resume: no,
								run: no,
								remove: no,
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			answers: () => null,
			builtIns: ["things", "preferences"],
		},
		context,
	);
	const told: string[][] = [];
	const onChange = (sessions: ReadonlySet<string>) => void told.push([...sessions]);
	page.render(<AUTOMATIONS_SECTION.waits onChange={onChange} />);
	await waitFor(() => assert.deepEqual(told.at(-1), [ids.session("waits")]));
});
