// One schedule's sheet, from its row in the rail's Automations section: its task, interval or cron expression and next run (a one-off:
// "Runs once at …", or "Ran once at …" once done), last run and its last failure, and Open session, Pause or Resume
// (none for a one-off that is done), Run now and Delete (asked in place). The owners' overview makes the
// calls; each refusal shows in the sheet.

import { Button, KeyValue, Stack, Text } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ConfirmPopover,
	ErrorLine,
	SheetFrame,
	type Target,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { ScheduleId, ScheduleRow } from "./own.ts";
import { everyText, isDone, isOnce } from "./slots.ts";
import { gateText } from "./waits.ts";

/** The overview's calls on one schedule (`AutomationOverview`'s methods, as the page's reference gives them). */
type Call = (args: { readonly schedule: ScheduleId }, ctx: Context) => Promise<null>;

/** What the sheet calls: the overview's methods. */
export type OverviewCalls = {
	readonly pause: Call;
	readonly resume: Call;
	readonly run: Call;
	readonly remove: Call;
};

/** The sheet (see the file's head); `target` is the schedule's session. */
export function ScheduleSheet({
	row,
	target,
	overview,
	onClose,
}: {
	readonly row: ScheduleRow;
	readonly target: Target;
	readonly overview: OverviewCalls;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const schedule = row.schedule;
	const done = isDone(row.nextAt);
	return (
		<SheetFrame onClose={onClose} title={row.name}>
			<Stack data-automation-sheet={schedule} gap="medium">
				<KeyValue.Grid>
					<KeyValue.Key>{t("task")}</KeyValue.Key>
					<KeyValue.Value style={{ whiteSpace: "pre-wrap" }}>{row.prompt}</KeyValue.Value>
					{row.gate !== undefined ? (
						<>
							<KeyValue.Key>{t("waitsFor")}</KeyValue.Key>
							<KeyValue.Value data-automation-gate="" style={{ overflowWrap: "anywhere" }}>
								<code>{gateText(row.gate)}</code>
							</KeyValue.Value>
							<KeyValue.Key>{t("checked")}</KeyValue.Key>
							<KeyValue.Value>
								{t("checkedEvery", everyText(row.gate.every), row.gate.checks, timeText(row.gate.checkedAt))}
							</KeyValue.Value>
							{row.gate.said === "" ? null : (
								<>
									<KeyValue.Key>{t("lastOutput")}</KeyValue.Key>
									<KeyValue.Value style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
										{row.gate.said}
									</KeyValue.Value>
								</>
							)}
							<KeyValue.Key>{done ? t("ended") : t("until")}</KeyValue.Key>
							<KeyValue.Value>
								{done
									? timeText(row.lastAt)
									: row.paused
										? `${timeText(row.gate.until)} (${t("paused")})`
										: timeText(row.gate.until)}
							</KeyValue.Value>
						</>
					) : isOnce(row) ? (
						<>
							<KeyValue.Key>{t("when")}</KeyValue.Key>
							<KeyValue.Value data-automation-once="">
								{done
									? t("ranOnce", timeText(row.lastAt))
									: row.paused
										? `${t("runsOnce", timeText(row.nextAt))} (${t("paused")})`
										: t("runsOnce", timeText(row.nextAt))}
							</KeyValue.Value>
						</>
					) : (
						<>
							{row.cron === "" ? (
								<>
									<KeyValue.Key>{t("every")}</KeyValue.Key>
									<KeyValue.Value>{everyText(row.every)}</KeyValue.Value>
								</>
							) : (
								<>
									<KeyValue.Key>{t("cron")}</KeyValue.Key>
									<KeyValue.Value data-automation-cron="">
										<code>{row.cron}</code>
									</KeyValue.Value>
									<KeyValue.Key>{t("zone")}</KeyValue.Key>
									<KeyValue.Value>{row.zone}</KeyValue.Value>
								</>
							)}
							<KeyValue.Key>{t("next")}</KeyValue.Key>
							<KeyValue.Value>{row.paused ? t("paused") : timeText(row.nextAt)}</KeyValue.Value>
						</>
					)}
					<KeyValue.Key>{t("last")}</KeyValue.Key>
					<KeyValue.Value>{row.lastAt === 0 ? t("never") : timeText(row.lastAt)}</KeyValue.Value>
					<KeyValue.Key>{t("runs")}</KeyValue.Key>
					<KeyValue.Value>{row.runs}</KeyValue.Value>
				</KeyValue.Grid>
				{row.lastError === "" ? null : (
					<Text data-automation-last-error="">{`${t("lastError")}: ${row.lastError}`}</Text>
				)}
				<Stack direction="row" gap="small" wrap="wrap">
					<Button
						hierarchy="secondary"
						onClick={() => {
							onClose();
							links.open(target);
						}}
					>
						{t("openSession")}
					</Button>
					{done ? null : (
						<Button
							data-automation-toggle=""
							hierarchy="secondary"
							onClick={() =>
								action.run((ctx) => (row.paused ? overview.resume : overview.pause)({ schedule }, ctx))
							}
							pending={action.pending}
						>
							{row.paused ? t("resume") : t("pause")}
						</Button>
					)}
					<Button
						data-automation-run=""
						hierarchy="secondary"
						onClick={() => action.run((ctx) => overview.run({ schedule }, ctx))}
						pending={action.pending}
					>
						{t("runNow")}
					</Button>
					<ConfirmPopover
						act={t("remove")}
						onConfirm={async (ctx) => {
							await overview.remove({ schedule }, ctx);
							onClose();
						}}
						text={t("removeConfirm")}
						title={t("remove")}
						trigger={
							<Button data-automation-remove="" hierarchy="secondary" semantic="negative">
								{t("remove")}
							</Button>
						}
					/>
				</Stack>
				<ErrorLine text={action.error} />
			</Stack>
		</SheetFrame>
	);
}

/** Time `at` in the reader's locale and zone, to the minute. */
function timeText(at: number): string {
	return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
