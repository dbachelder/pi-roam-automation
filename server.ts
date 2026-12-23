// The automation plugin on the server: the schedules' store and their runs (`store.ts`), the agents' object their tools
// call (`agents.ts`), the owners' overview the coding rail holds, and the tools kind's switches (`serveToolSwitches`).

import { defineFacet, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { serveAgents } from "./agents.ts";
import { AUTOMATION_SWITCHES, AutomationToolsKind } from "./contract.ts";
import { AutomationStore } from "./own.server.ts";
import { AutomationOverview } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { serveStore } from "./store.ts";

/** The automation tools' switches, a value per thing (`switchesValue`). */
const AutomationSwitches = automationPlugin.thingValue(
	AutomationToolsKind,
	"switches",
	// Version 2 has the switches of wait and gates: those switched off before stay off.
	{ ...switchesValue(AUTOMATION_SWITCHES), version: 2, migrate: (old) => old as string[] },
);

export default defineFacet((host) => {
	serveToolSwitches(host, AutomationToolsKind, AUTOMATION_SWITCHES, AutomationSwitches);
	serveStore(host);
	serveAgents(host);
	serveOverview(host);
});

/** Serves `AutomationOverview` for the Pi's owners: every schedule, and Pause, Resume, Run now and Delete on any. */
function serveOverview(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		AutomationOverview,
		(_params, _principal, _admitted, self) => {
			const store = self.get(AutomationStore, {});
			const scope = { kind: "any" } as const;
			return {
				schedules: store.all,
				pause: async ({ schedule }, ctx) => {
					await store.pause({ schedule, scope }, ctx);
					return null;
				},
				resume: async ({ schedule }, ctx) => {
					await store.resume({ schedule, scope }, ctx);
					return null;
				},
				run: async ({ schedule }, ctx) => {
					await store.run({ schedule, scope }, ctx);
					return null;
				},
				remove: ({ schedule }, ctx) => store.remove({ schedule, scope }, ctx),
			};
		},
		{ admit: admitOwner },
	);
}
