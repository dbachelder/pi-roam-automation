// The automation plugin on a session's worker: the schedule tools (`tools.ts`) through the automation tools thing in
// effect, each while its switch is on (`switchedTools`), in the kind's namespace `dbachelder__automation__tools` with its
// own make, config and switch. Code mode lists the namespace in every request in one line; how to use it comes on
// demand (`api("dbachelder__automation__tools")`).

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionHarness, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { AUTOMATION_SWITCHES, AutomationToolsKind } from "./contract.ts";
import { automationPlugin } from "./plugin.ts";
import { AUTOMATION_DESCRIPTION, AUTOMATION_INSTRUCTIONS, automationTools } from "./tools.ts";

export default defineFacet((host, self) => {
	// The tools read a registry (the open harness, for where a gate runs): they come from an object of their own.
	contribute(host, automationPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		switchedTools(
			part,
			AutomationToolsKind,
			automationTools(async (conversation, context) =>
				harness.value?.location(conversationKey(conversation), context),
			),
		);
	});
	switchesTools(self, AutomationToolsKind, {
		description: AUTOMATION_DESCRIPTION,
		instructions: AUTOMATION_INSTRUCTIONS,
		names: AUTOMATION_SWITCHES,
		seed: "Automation",
		scope: "main",
	});
});
