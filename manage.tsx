// The Automations tab: every automation of the Pi, for its owners. A sidebar with tabs draws it (the Threads plugin, by
// `RailTab`); the coding app's own rail draws the shorter section instead (`rail-section.tsx`). Search, a filter and a
// sort stand above the rows, and New automation. A row is a link to the session it wakes: its name, a switch that pauses
// and resumes it and its sheet's button (`ScheduleSheet`), then what makes it run, when it runs next and its session.

import { Button, IconButton, SideNavigation, Switch, Text } from "@earendil-works/elanor-react";
import { oneOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ErrorLine,
	MoreHorizIcon,
	SearchField,
	SheetFrame,
	type Target,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	usePageSlot,
	useSheet,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useMemo, useState } from "react";
import { FILTERS, type Filter, listed, SORTS, type Sort } from "./listing.ts";
import styles from "./manage.module.css";
import { messages } from "./messages.ts";
import { AutomationOverview, type ScheduleRow } from "./own.ts";
import { PickOne } from "./pick-one.tsx";
import { repeats, untilText, useMinuteClock } from "./row-text.ts";
import { NewSchedule } from "./schedule-form.tsx";
import { type OverviewCalls, ScheduleSheet } from "./schedule-sheet.tsx";
import { isDone, isOnce } from "./slots.ts";
import { automationWeb } from "./web-plugin.ts";

/** What the tab reads of the overview. */
const READ = ["schedules"] as const;

/** The filter and the sort the person chose on this device. */
const Filtered = automationWeb.pageSlot<Filter>("filter", {
	initial: "all",
	stored: { version: 1, schema: oneOf(...FILTERS) },
});
const Sorted = automationWeb.pageSlot<Sort>("sort", {
	initial: "next",
	stored: { version: 1, schema: oneOf(...SORTS) },
});

const FILTER_LABELS = {
	all: "filterAll",
	on: "filterOn",
	paused: "filterPaused",
	waiting: "filterWaiting",
	failed: "filterFailed",
	done: "filterDone",
} as const satisfies Record<Filter, string>;

const SORT_LABELS = {
	next: "sortNext",
	last: "sortLast",
	newest: "sortNewest",
	name: "sortName",
} as const satisfies Record<Sort, string>;

/** Cast: a session is a workspace, by the same id. */
const placeOf = (row: ScheduleRow) => row.session as unknown as WorkspaceId;

export function AutomationsTab({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(AutomationOverview, {}, READ);
	const [filter, setFilter] = usePageSlot(Filtered);
	const [sort, setSort] = usePageSlot(Sorted);
	const [search, setSearch] = useState("");
	const sheet = useSheet();
	const now = useMinuteClock();
	const rows = hold.kind === "ready" ? hold.held.data.schedules.rows : undefined;
	const places = useMemo(() => [...new Set(rows?.map(placeOf))], [rows]);
	const names = useTargetNames({ workspaces: places }).workspaces;
	const sessionOf = useCallback((row: ScheduleRow) => names.get(placeOf(row))?.name ?? "", [names]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <Text className={styles.note}>{t("notOwner")}</Text>;
	if (rows === undefined || hold.kind !== "ready") return null;
	const shown = listed(rows, { filter, sort, search, sessionOf });
	const overview = hold.held.plain;
	return (
		<div className={styles.tab} data-automation-tab="">
			{rows.length === 0 ? (
				<div className={styles.empty}>
					<Text>{t("noneYet")}</Text>
					<Button
						data-automation-new=""
						hierarchy="secondary"
						iconStart={<AddIcon />}
						onClick={() => sheet.open("new")}
					>
						{t("newAutomation")}
					</Button>
				</div>
			) : (
				<>
					<div className={styles.tools}>
						<div className={styles.search}>
							<SearchField
								autoFocus={false}
								clearLabel={t("clearSearch")}
								data={{ "data-automation-search": "" }}
								onChange={setSearch}
								placeholder={t("searchAutomations")}
								value={search}
							/>
						</div>
						<IconButton
							aria-label={t("newAutomation")}
							data-automation-new=""
							hierarchy="tertiary"
							onClick={() => sheet.open("new")}
							title={t("newAutomation")}
						>
							<AddIcon />
						</IconButton>
					</div>
					<div className={styles.choices}>
						<PickOne
							data="filter"
							label={t("filterBy")}
							onPick={setFilter}
							options={FILTERS.map((value) => ({ value, label: t(FILTER_LABELS[value]) }))}
							value={filter}
							variant="ghost"
						/>
						<PickOne
							data="sort"
							label={t("sortBy")}
							onPick={setSort}
							options={SORTS.map((value) => ({ value, label: t(SORT_LABELS[value]) }))}
							value={sort}
							variant="ghost"
						/>
					</div>
					{shown.length === 0 ? <Text className={styles.note}>{t("noneMatch")}</Text> : null}
					<SideNavigation.Root aria-label={t("automations")}>
						<SideNavigation.List className={styles.list}>
							{shown.map((row) => (
								<Row key={row.schedule} now={now} overview={overview} row={row} session={sessionOf(row)} />
							))}
						</SideNavigation.List>
					</SideNavigation.Root>
					{hold.held.data.schedules.more ? <Text className={styles.note}>{t("more")}</Text> : null}
				</>
			)}
			{sheet.isOpen("new") ? (
				<SheetFrame onClose={sheet.close} title={t("newAutomation")}>
					<NewSchedule onDone={sheet.close} overview={overview} root={root} />
				</SheetFrame>
			) : null}
		</div>
	);
}

/** One automation (see the file's head), made again only when what it shows changes. */
const Row = memo(function Row({
	row,
	session,
	now,
	overview,
}: {
	readonly row: ScheduleRow;
	readonly session: string;
	readonly now: number;
	readonly overview: OverviewCalls;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const sheet = useSheet();
	const action = useAction();
	const target: Target = { kind: "workspace", workspace: placeOf(row) };
	const { schedule } = row;
	const done = isDone(row.nextAt);
	// A one-off's time is in what makes it run, and a gate's next check says little.
	const next = done || row.paused || isOnce(row) ? "" : untilText(row.nextAt - now, t);
	const line = [repeats(row, t), next, session].filter(Boolean).join(" · ");
	return (
		<SideNavigation.Item>
			<div
				className={styles.row}
				data-automation-done={done ? "" : undefined}
				data-automation-off={done || row.paused ? "" : undefined}
				data-automation-row={schedule}
			>
				<a
					className={styles.link}
					href={links.href(target)}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
						event.preventDefault();
						links.open(target);
					}}
					title={row.name}
				>
					{row.name}
				</a>
				<span className={styles.controls}>
					{done ? (
						<span className={styles.done}>{t("done")}</span>
					) : (
						<Switch.Root
							aria-label={t("enabled", row.name)}
							checked={!row.paused}
							data-automation-switch=""
							disabled={action.pending}
							onCheckedChange={(on) =>
								void action.run((ctx) => (on ? overview.resume : overview.pause)({ schedule }, ctx))
							}
						>
							<Switch.Thumb />
						</Switch.Root>
					)}
					<IconButton
						aria-label={t("manage", row.name)}
						data-automation-manage={schedule}
						density="compact"
						hierarchy="tertiary"
						onClick={() => sheet.open("schedule")}
					>
						<MoreHorizIcon />
					</IconButton>
				</span>
				<span className={styles.line} data-automation-line="">
					{row.lastError === "" ? null : (
						<span className={styles.failed} title={row.lastError}>
							{t("failed")}
						</span>
					)}
					<span className={styles.words}>{line}</span>
				</span>
			</div>
			<ErrorLine text={action.error} />
			{sheet.isOpen("schedule") ? (
				<ScheduleSheet onClose={sheet.close} overview={overview} row={row} target={target} />
			) : null}
		</SideNavigation.Item>
	);
});
