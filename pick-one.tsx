// The library's dropdown over a few choices: the tab's filter and sort, and the form's.

import { Dropdown } from "@earendil-works/elanor-react";
import { usePopup } from "@earendil-works/pi-roam/v1/web";

/** The dropdown; `data` names it for the tests, `label` or the element `labelledBy` for its reader. */
export function PickOne<V extends string>({
	options,
	value,
	onPick,
	labelledBy,
	label,
	placeholder,
	data,
	variant = "default",
}: {
	readonly options: readonly { readonly value: V; readonly label: string }[];
	readonly value: V | null;
	readonly onPick: (value: V) => void;
	readonly labelledBy?: string;
	readonly label?: string;
	readonly placeholder?: string | undefined;
	readonly data: string;
	readonly variant?: "default" | "ghost";
}) {
	const popup = usePopup();
	return (
		<Dropdown.Root<V>
			items={options}
			onOpenChange={popup.onOpenChange}
			onValueChange={(next) => {
				if (next !== null && next !== value) onPick(next);
			}}
			open={popup.open}
			value={value}
		>
			<Dropdown.Trigger
				data-automation-choice={data}
				density={variant === "ghost" ? "compact" : "default"}
				variant={variant}
				{...(labelledBy === undefined ? { "aria-label": label } : { "aria-labelledby": labelledBy })}
			>
				<Dropdown.Value placeholder={placeholder} />
				<Dropdown.Icon />
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Positioner>
					<Dropdown.Popup>
						<Dropdown.List>
							{options.map((option) => (
								<Dropdown.Item data-automation-option={option.value} key={option.value} value={option.value}>
									<Dropdown.ItemText>{option.label}</Dropdown.ItemText>
									<Dropdown.ItemIndicator />
								</Dropdown.Item>
							))}
						</Dropdown.List>
					</Dropdown.Popup>
				</Dropdown.Positioner>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
