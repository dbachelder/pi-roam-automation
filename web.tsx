// The automation plugin on the page: its tools kind's page (`switchesPage`: its switches in Settings), the coding
// rail's Automations section (`rail-section.tsx`), its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, CheckRow } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { AUTOMATION_SWITCHES, AutomationToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { AUTOMATIONS_SECTION } from "./rail-section.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, AutomationToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: CalendarMonthIcon,
		switches: AUTOMATION_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			schedule: { label: messages.message("toolSchedule") },
			list: { label: messages.message("toolList") },
			change: { label: messages.message("toolChange") },
			pause: { label: messages.message("toolPause") },
			resume: { label: messages.message("toolResume") },
			run: { label: messages.message("toolRun") },
			remove: { label: messages.message("toolRemove") },
			wait: { label: messages.message("toolWait") },
			gates: { label: messages.message("toolGates") },
		},
	});
	self.contribute(CodingRailSections, [AUTOMATIONS_SECTION]);
});
