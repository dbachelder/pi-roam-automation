// The automation tools kind (`dbachelder.automation.tools`): whether the session's agents get the schedule tools
// (`dbachelder__automation__tools__schedule`, `__list`, `__change`, `__pause`, `__resume`, `__run`, `__remove`,
// `__wait`, `__gates`), one switch each. The plugin seeds one in Pi, so every session has them unless a place hides it or a nearer one overrides
// it. Data only: every facet imports it.

import type { IdOf } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { automationPlugin } from "./plugin.ts";

/** The schedule tools' switches, in the order Settings shows them. */
export const AUTOMATION_SWITCHES = [
	"schedule",
	"list",
	"change",
	"pause",
	"resume",
	"run",
	"remove",
	"wait",
	"gates",
] as const;

/** The automation tools: one switch per tool; Use gives the agents those switched on. */
export const AutomationToolsKind = automationPlugin.thing("tools", toolSwitches(AUTOMATION_SWITCHES, "Automation"));

/** An automation tools thing's id. */
export type AutomationToolsId = IdOf<typeof AutomationToolsKind>;
