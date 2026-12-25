// Which session an automation wakes: one there is, or a new one in a place that takes sessions. One searchable list, the
// new ones first, then the sessions, the last active first.

import { SearchableDropdown } from "@earendil-works/elanor-react";
import { type Context, RolePlaces, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages, usePopup, useRolePlaces, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useMemo } from "react";
import { messages } from "./messages.ts";

/** The session picked: one there is, or a new one at `place`. */
export type Pick =
	| { readonly kind: "session"; readonly session: SessionId }
	| { readonly kind: "new"; readonly place: WorkspaceId };

/** One line of the list: its choice, its words and the place it is in. */
type Choice = { readonly pick: Pick; readonly key: string; readonly label: string; readonly where: string };

const LIST = ["list"] as const;
const NO_READ = [] as const;
const MAKES_SESSIONS = { containers: true, makes: SessionWorkspace } as const;

const keyOf = (pick: Pick) => (pick.kind === "session" ? pick.session : `new ${pick.place}`);

export function SessionPicker({
	root,
	value,
	onPick,
	labelledBy,
}: {
	readonly root: WorkspaceId;
	readonly value: Pick;
	readonly onPick: (pick: Pick) => void;
	readonly labelledBy: string;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const places = useRolePlaces(root, MAKES_SESSIONS);
	const sessions = useHeld(
		RolePlaces,
		{ under: root, kind: SessionWorkspace.name, containers: false, makes: "", activity: true },
		LIST,
	);
	const placeRows = places.kind === "ready" ? places.rows : undefined;
	const sessionRows = sessions.kind === "ready" ? sessions.held.data.list.rows : undefined;
	const groups = useMemo(() => {
		// A place's path below the root: the root itself has none.
		const below = (path: readonly { readonly workspace: WorkspaceId; readonly name: string }[]) =>
			path
				.slice(path.findIndex(({ workspace }) => workspace === root) + 1)
				.map(({ name }) => name)
				.join(" / ");
		const fresh = (placeRows ?? [])
			.map(({ workspace, path, name }): Choice => {
				const where = workspace === root ? "" : below(path) || name;
				const pick: Pick = { kind: "new", place: workspace };
				return {
					pick,
					key: keyOf(pick),
					label: where === "" ? t("newSession") : t("newSessionIn", where),
					where: "",
				};
			})
			.sort((a, b) => Number(b.key === `new ${root}`) - Number(a.key === `new ${root}`) || compare(a, b));
		const there = [...(sessionRows ?? [])]
			.sort((a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0))
			.map(({ workspace, name, path }): Choice => {
				const pick: Pick = { kind: "session", session: sessionOf(workspace) };
				// Its path ends with the session itself.
				return { pick, key: keyOf(pick), label: name || t("unnamed"), where: below(path.slice(0, -1)) };
			});
		return [
			{ value: t("newSession"), items: fresh },
			{ value: t("sessions"), items: there },
		].filter(({ items }) => items.length > 0);
	}, [placeRows, sessionRows, root, t]);
	const chosen = groups.flatMap(({ items }) => items).find(({ key }) => key === keyOf(value)) ?? null;
	return (
		<SearchableDropdown.Root<Choice>
			isItemEqualToValue={(a, b) => a.key === b.key}
			items={groups}
			itemToStringLabel={(choice) => `${choice.label} ${choice.where}`}
			onOpenChange={popup.onOpenChange}
			onValueChange={(next) => {
				if (next !== null) onPick(next.pick);
			}}
			open={popup.open}
			value={chosen}
		>
			<SearchableDropdown.Trigger aria-labelledby={labelledBy} data-automation-session="">
				<span data-automation-session-name="">
					{chosen?.label ?? (placeRows === undefined ? "" : t("pickSession"))}
				</span>
				<SearchableDropdown.Icon />
			</SearchableDropdown.Trigger>
			<SearchableDropdown.Portal>
				<SearchableDropdown.Positioner>
					<SearchableDropdown.Popup aria-labelledby={labelledBy}>
						<SearchableDropdown.InputGroup>
							<SearchableDropdown.Input aria-label={t("searchSessions")} placeholder={t("searchSessions")} />
						</SearchableDropdown.InputGroup>
						<SearchableDropdown.Empty>{t("noSessions")}</SearchableDropdown.Empty>
						<SearchableDropdown.List>
							{(group: { readonly value: string; readonly items: readonly Choice[] }) => (
								<SearchableDropdown.Group items={group.items} key={group.value}>
									<SearchableDropdown.GroupLabel>{group.value}</SearchableDropdown.GroupLabel>
									<SearchableDropdown.Collection>
										{(choice: Choice) => (
											<SearchableDropdown.Item
												data-automation-pick={choice.key}
												key={choice.key}
												value={choice}
											>
												{choice.where === "" ? choice.label : `${choice.label} · ${choice.where}`}
												<SearchableDropdown.ItemIndicator />
											</SearchableDropdown.Item>
										)}
									</SearchableDropdown.Collection>
								</SearchableDropdown.Group>
							)}
						</SearchableDropdown.List>
					</SearchableDropdown.Popup>
				</SearchableDropdown.Positioner>
			</SearchableDropdown.Portal>
		</SearchableDropdown.Root>
	);
}

const compare = (a: Choice, b: Choice) => a.label.localeCompare(b.label);

/** Makes a session named `name` at a place. */
export type MakeSession = (name: string, ctx: Context) => Promise<SessionId>;

/**
 * Makes sessions at `place` as the start screen does: with the place's default model, else the first one offered there
 * (a session without one could only fail). `undefined` while what it needs loads; a string: why it can't.
 */
export function useNewSession(place: WorkspaceId): MakeSession | string | undefined {
	const { t } = useMessages(messages);
	const held = useWorkspace(place, NO_READ);
	const offered = useSessionModels(place, "new");
	const nearest = useNearestDefaults(place);
	if (held.kind === "loading" || offered.kind === "loading" || nearest.kind === "loading") return undefined;
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	if (make === undefined) return t("noNewSession");
	const chosen = nearest.kind === "ready" ? nearest.defaults?.model : undefined;
	const model = chosen ?? (offered.kind === "ready" ? firstOffered(offered.rows) : null);
	if (model === null || model === undefined) return t("noModel");
	return async (name, ctx) => {
		const { workspace } = await make.makeWorkspace({ kind: SessionWorkspace.name, name, input: { model } }, ctx);
		return sessionOf(workspace);
	};
}
