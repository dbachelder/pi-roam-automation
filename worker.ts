// The automation plugin on a session's worker: the schedule tools (`tools.ts`) through the automation tools thing in
// effect, each while its switch is on (`switchedTools`), in the kind's namespace `dbachelder__automation__tools` with its
// own make, config and switch. Code mode lists the namespace in every request in one line; how to use it comes on
// demand (`api("dbachelder__automation__tools")`).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { AUTOMATION_SWITCHES, AutomationToolsKind } from "./contract.ts";
import { AUTOMATION_DESCRIPTION, AUTOMATION_INSTRUCTIONS, automationTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	switchedTools(self, AutomationToolsKind, automationTools());
	switchesTools(self, AutomationToolsKind, {
		description: AUTOMATION_DESCRIPTION,
		instructions: AUTOMATION_INSTRUCTIONS,
		names: AUTOMATION_SWITCHES,
		seed: "Automation",
		scope: "main",
	});
});
