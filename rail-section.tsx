// The coding rail's Automations section, for the Pi's owners: every schedule (`AutomationOverview`), the next to run
// first and one-offs that are done last (muted), each a link to the session it wakes with when it runs next ("in 3h",
// "once, in 2h", "waiting" on a gate, "done"), and a button opening its sheet (`ScheduleSheet`).
// Nothing at all, its label neither, while there is no schedule or the reader is no owner (the overview refuses them):
// so it draws its own label, as Pinned does, rather than the registry's title, which is drawn whatever a section draws.
// The hold is the rail's for the app's life: the rail stays mounted, also in a phone's closed drawer.

import { IconButton, SideNavigation } from "@earendil-works/elanor-react";
import type { MessageData, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	ErrorLine,
	MoreHorizIcon,
	type Target,
	useHeld,
	useLinks,
	useMessages,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComponentType, memo, useEffect, useId } from "react";
import { waitingSessions } from "./listing.ts";
import { AutomationsTab } from "./manage.tsx";
import { messages } from "./messages.ts";
import { AutomationOverview, type ScheduleRow } from "./own.ts";
import { automationPlugin } from "./plugin.ts";
import { untilText, useMinuteClock } from "./row-text.ts";
import { type OverviewCalls, ScheduleSheet } from "./schedule-sheet.tsx";
import { isDone, isOnce } from "./slots.ts";

/** What the section reads of the overview. */
const READ = ["schedules"] as const;

/**
 * A rail section a rail with tabs draws as a tab of its own instead: under its title, by its own component. The coding
 * app's rail has no tabs and draws the section. A shape rather than a registry, so neither plugin needs the other: the
 * Threads plugin reads the same field (`rail.tsx` there).
 */
type RailTab = CodingRailSection & {
	readonly tab: { readonly title: MessageData; readonly component: ComponentType<{ readonly root: WorkspaceId }> };
};

/**
 * What a sidebar that groups sessions by what they are at reads too (the Threads plugin, `rail.tsx` there): `waits` is
 * mounted, showing nothing, and tells `onChange` which sessions' agents wait on a gate, each time that changes.
 */
type RailWaits = CodingRailSection & {
	readonly waits: ComponentType<{ readonly onChange: (sessions: ReadonlySet<WorkspaceId>) => void }>;
};

/** The section's entry in `CodingRailSections`: below Pinned (10), above Places (50). */
export const AUTOMATIONS_SECTION: RailTab & RailWaits = {
	slot: "body",
	part: automationPlugin.id("automations"),
	order: 20,
	component: AutomationsSection,
	tab: { title: messages.message("automations"), component: AutomationsTab },
	waits: Waits,
};

/** Tells which sessions wait (see `RailWaits`); none where the reader is no owner. */
function Waits({ onChange }: { readonly onChange: (sessions: ReadonlySet<WorkspaceId>) => void }) {
	const hold = useHeld(AutomationOverview, {}, READ);
	const rows = hold.kind === "ready" ? hold.held.data.schedules.rows : undefined;
	// Told anew only when another session waits: every check changes the rows. Cast: a session is a workspace, by the
	// same id, which has no space.
	const waiting = waitingSessions(rows ?? []).join(" ");
	useEffect(() => {
		onChange(new Set(waiting === "" ? [] : (waiting.split(" ") as unknown as WorkspaceId[])));
	}, [onChange, waiting]);
	return null;
}

/** The section (see the file's head). */
function AutomationsSection(_props: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const label = useId();
	const hold = useHeld(AutomationOverview, {}, READ);
	const now = useMinuteClock();
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { rows, more } = hold.held.data.schedules;
	if (rows.length === 0) return null;
	// The overview's order is the next run's; a done one-off has none (0), so it would come first.
	const shown = [...rows.filter((row) => !isDone(row.nextAt)), ...rows.filter((row) => isDone(row.nextAt))];
	return (
		<SideNavigation.Root aria-labelledby={label} data-automation-section="">
			<SideNavigation.Group aria-labelledby={label} role="group">
				<SideNavigation.GroupLabel id={label}>{t("automations")}</SideNavigation.GroupLabel>
				<SideNavigation.List>
					{shown.map((row) => (
						<ScheduleItem key={row.schedule} now={now} overview={hold.held.plain} row={row} />
					))}
				</SideNavigation.List>
				{more ? <ErrorLine text={t("more")} /> : null}
			</SideNavigation.Group>
		</SideNavigation.Root>
	);
}

/** One schedule's row: a link to its session, when it runs next, and its sheet's button. */
const ScheduleItem = memo(function ScheduleItem({
	row,
	now,
	overview,
}: {
	readonly row: ScheduleRow;
	readonly now: number;
	readonly overview: OverviewCalls;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const sheet = useSheet();
	// Cast: a session is a workspace, by the same id.
	const target: Target = { kind: "workspace", workspace: row.session as unknown as WorkspaceId };
	const done = isDone(row.nextAt);
	return (
		<SideNavigation.Item data-automation-done={done ? "" : undefined} data-automation-row={row.schedule}>
			<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
				<SideNavigation.Link
					href={links.href(target)}
					iconStart={<CalendarMonthIcon />}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
						event.preventDefault();
						links.open(target);
					}}
					style={{ flex: 1, minWidth: 0, ...(done ? { opacity: 0.55 } : {}) }}
				>
					<span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
					<span data-automation-when="" style={{ marginInlineStart: "auto", opacity: 0.6, paddingInlineStart: 8 }}>
						<When now={now} row={row} />
					</span>
				</SideNavigation.Link>
				<IconButton
					aria-label={t("manage", row.name)}
					data-automation-manage={row.schedule}
					hierarchy="tertiary"
					onClick={() => sheet.open("schedule")}
				>
					<MoreHorizIcon />
				</IconButton>
			</div>
			{sheet.isOpen("schedule") ? (
				<ScheduleSheet onClose={sheet.close} overview={overview} row={row} target={target} />
			) : null}
		</SideNavigation.Item>
	);
});

/** When schedule `row` runs as of `now`: "done", "paused", "waiting" (on a gate), "in 3h", or for a one-off "once, in 3h". */
function When({ row, now }: { readonly row: ScheduleRow; readonly now: number }) {
	const { t } = useMessages(messages);
	if (isDone(row.nextAt)) return t("done");
	if (row.paused) return t("paused");
	if (row.gate !== undefined) return t("waiting");
	const until = untilText(row.nextAt - now, t);
	return isOnce(row) ? t("once", until) : until;
}
