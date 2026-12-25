// The form of a new automation, or of a change to one: its name and task, the session it wakes and when it runs. What
// the fields get wrong is said before anything is made (`draft.ts`), so a new session is made only for an automation
// that takes. What a wait waits for and when it ends are fixed once made, as the store has it.

import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Context, SessionId, Static, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
	changeOf,
	type Draft,
	draftOf,
	firstRun,
	isDays,
	KINDS,
	type Kind,
	newDraft,
	waitOf,
	whenOf,
} from "./draft.ts";
import styles from "./manage.module.css";
import { messages } from "./messages.ts";
import {
	type ChangeWords,
	type GatesAnswer,
	NAME_MAX,
	PROMPT_MAX,
	type ScheduleRow,
	type ScheduleWords,
	type WaitWords,
} from "./own.ts";
import { PickOne } from "./pick-one.tsx";
import { timeText, weekdayName } from "./row-text.ts";
import { type Pick, SessionPicker, useNewSession } from "./session-picker.tsx";
import { isOnce } from "./slots.ts";

type Location = Static<typeof LocationInput>;
type Library = Static<typeof GatesAnswer>;

/** What the forms call: the overview's methods. */
export type FormCalls = {
	readonly schedule: (
		args: { readonly session: SessionId; readonly words: Static<typeof ScheduleWords> },
		ctx: Context,
	) => Promise<null>;
	readonly wait: (
		args: { readonly session: SessionId; readonly words: Static<typeof WaitWords> },
		ctx: Context,
	) => Promise<{ readonly passed: boolean; readonly output: string }>;
	readonly gates: (
		args: { readonly session: SessionId; readonly location: Location },
		ctx: Context,
	) => Promise<Library>;
	readonly change: (args: Static<typeof ChangeWords>, ctx: Context) => Promise<null>;
};

const KIND_LABELS = {
	once: "kindOnce",
	every: "kindEvery",
	daily: "kindDaily",
	weekdays: "kindWeekdays",
	weekly: "kindWeekly",
	cron: "kindCron",
	gate: "kindGate",
} as const satisfies Record<Kind, string>;

const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A refusal without the plugin's name, which the agents' tools need and a form doesn't. */
const plain = (error: string | undefined) => error?.replace(/^automation: /, "");

/** The fields and how they change. */
type Fields = { readonly draft: Draft; readonly set: (fields: Partial<Draft>) => void };

function useDraft(start: () => Draft): Fields {
	const [draft, setDraft] = useState(start);
	const [set] = useState(() => (fields: Partial<Draft>) => setDraft((before) => ({ ...before, ...fields })));
	return { draft, set };
}

/** A new automation's form; `root`: the place whose sessions it may wake. */
export function NewSchedule({
	root,
	overview,
	onDone,
}: {
	readonly root: WorkspaceId;
	readonly overview: FormCalls;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const fields = useDraft(() => newDraft(Date.now(), zoneHere()));
	const { draft } = fields;
	const [pick, setPick] = useState<Pick>({ kind: "new", place: root });
	const [location, setLocation] = useState<Location>();
	const makeSession = useNewSession(pick.kind === "new" ? pick.place : root);
	/** The session made by a try that failed after it: the next one takes it. */
	const made = useRef<{ readonly place: WorkspaceId; readonly session: SessionId }>(undefined);
	const label = useId();
	const session = pick.kind === "session" ? pick.session : undefined;
	const waits = draft.kind === "gate";
	const ready = waits
		? session !== undefined && location !== undefined && draft.gate !== ""
		: session !== undefined || typeof makeSession === "function";

	/** The session picked, made now if it is a new one. */
	const target = async (name: string, ctx: Context): Promise<SessionId | undefined> => {
		if (pick.kind === "session") return pick.session;
		if (made.current?.place === pick.place) return made.current.session;
		if (typeof makeSession !== "function") return undefined;
		const fresh = await makeSession(name, ctx);
		made.current = { place: pick.place, session: fresh };
		return fresh;
	};
	const save = async (ctx: Context) => {
		const words = { name: draft.name.trim(), prompt: draft.prompt.trim() };
		if (waits) {
			if (session === undefined || location === undefined) return;
			const asked = waitOf(draft, Date.now());
			if (asked.kind === "refused") throw new Error(asked.why);
			const { args, ...wait } = asked.wait;
			const answer = await overview.wait({ session, words: { ...words, ...wait, args: [...args], location } }, ctx);
			if (answer.passed) throw new Error(t("passedAlready", answer.output));
			return onDone();
		}
		const asked = whenOf(draft, Date.now());
		if (asked.kind === "refused") throw new Error(asked.why);
		const { at, ...repeat } = asked.when;
		const wakes = await target(words.name, ctx);
		if (wakes === undefined) return;
		const first = at === undefined ? {} : { first: at };
		await overview.schedule({ session: wakes, words: { ...words, ...repeat, ...first } }, ctx);
		onDone();
	};
	return (
		<Form {...fields} act={t("create")} onCancel={onDone} ready={ready} save={save}>
			<When {...fields} kinds={KINDS} />
			<div className={styles.field}>
				<span className={styles.label} id={label}>
					{t("session")}
				</span>
				<SessionPicker labelledBy={label} onPick={setPick} root={root} value={pick} />
				<Text className={styles.hint}>{t(waits && session === undefined ? "waitSession" : "sessionHint")}</Text>
				{pick.kind === "new" && typeof makeSession === "string" ? <ErrorLine text={makeSession} /> : null}
			</div>
			{waits && session !== undefined ? (
				<Gate {...fields} key={session} onLocation={setLocation} overview={overview} session={session} />
			) : null}
		</Form>
	);
}

/** The form that changes `row`. */
export function EditSchedule({
	row,
	overview,
	onDone,
}: {
	readonly row: ScheduleRow;
	readonly overview: FormCalls;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const [before] = useState(() => draftOf(row, Date.now(), zoneHere()));
	const fields = useDraft(() => before);
	const { draft } = fields;
	// One that repeats can't be made a one-off, nor anything a wait: the store has no such change.
	const kinds = KINDS.filter((kind) => kind !== "gate" && (kind !== "once" || isOnce(row)));
	const save = async (ctx: Context) => {
		const asked = changeOf(row, before, draft, Date.now());
		if (asked.kind === "refused") throw new Error(asked.why);
		const { at, ...repeat } = asked.when;
		const next = at === undefined ? {} : { next: at };
		const words = { name: draft.name.trim(), prompt: draft.prompt.trim() };
		await overview.change({ schedule: row.schedule, ...words, ...repeat, ...next }, ctx);
		onDone();
	};
	return (
		<Form {...fields} act={t("save")} onCancel={onDone} ready save={save}>
			{row.gate === undefined ? <When {...fields} kinds={kinds} /> : null}
		</Form>
	);
}

/** The name and task, the other fields, why it wasn't saved, and the buttons. */
function Form({
	draft,
	set,
	act,
	ready,
	save,
	onCancel,
	children,
}: Fields & {
	readonly act: string;
	readonly ready: boolean;
	readonly save: (ctx: Context) => Promise<void>;
	readonly onCancel: () => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	return (
		<form
			className={styles.form}
			data-automation-form=""
			onSubmit={(event) => {
				event.preventDefault();
				void action.run(save);
			}}
		>
			<Field.Root>
				<Field.Label>{t("name")}</Field.Label>
				<Input
					data-automation-name=""
					maxLength={NAME_MAX}
					onValueChange={(name) => set({ name })}
					value={draft.name}
				/>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("task")}</Field.Label>
				<TextArea
					data-automation-prompt=""
					maxLength={PROMPT_MAX}
					onValueChange={(prompt) => set({ prompt })}
					rows={4}
					value={draft.prompt}
				/>
				<Field.Description>{t(draft.kind === "gate" ? "waitHint" : "taskHint")}</Field.Description>
			</Field.Root>
			{children}
			<ErrorLine text={plain(action.error)} />
			<Stack className={styles.buttons} direction="row" gap="small">
				<Button hierarchy="tertiary" onClick={onCancel} type="button">
					{t("cancel")}
				</Button>
				<Button
					data-automation-save=""
					disabled={!ready || draft.name.trim() === "" || draft.prompt.trim() === ""}
					pending={action.pending}
					type="submit"
				>
					{act}
				</Button>
			</Stack>
		</form>
	);
}

/** When it runs: which kind, one of `kinds`, and that kind's own fields. */
function When({ draft, set, kinds }: Fields & { readonly kinds: readonly Kind[] }) {
	const { t } = useMessages(messages);
	const { kind } = draft;
	return (
		<>
			<div className={styles.columns}>
				<Choice
					data="kind"
					label={t("runsWhen")}
					onPick={(next) => set({ kind: next })}
					options={kinds.map((each) => ({ value: each, label: t(KIND_LABELS[each]) }))}
					value={kind}
				/>
				{kind === "weekly" ? (
					<Choice
						data="weekday"
						label={t("day")}
						onPick={(day) => set({ weekday: Number(day) })}
						options={[1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: String(day), label: weekdayName(day) }))}
						value={String(draft.weekday)}
					/>
				) : null}
				{isDays(kind) ? (
					<Native label={t("at")} onChange={(time) => set({ time })} type="time" value={draft.time} />
				) : null}
				{kind === "once" ? (
					<Native label={t("at")} onChange={(at) => set({ at })} type="datetime-local" value={draft.at} />
				) : null}
				{kind === "every" ? (
					<>
						<Words
							data="every"
							hint={t("intervalHint")}
							label={t("interval")}
							onChange={(every) => set({ every })}
							value={draft.every}
						/>
						<Native
							hint={t("firstRunHint")}
							label={t("next")}
							onChange={(next) => set({ next })}
							optional
							type="datetime-local"
							value={draft.next}
						/>
					</>
				) : null}
				{kind === "cron" ? (
					<Words
						data="cron"
						hint={t("cronHint")}
						label={t("cron")}
						onChange={(cron) => set({ cron })}
						value={draft.cron}
					/>
				) : null}
			</div>
			{isDays(kind) || kind === "cron" ? <Zone draft={draft} set={set} /> : null}
		</>
	);
}

/** The time zone of a clock time, and when it comes next. */
function Zone({ draft, set }: Fields) {
	const { t } = useMessages(messages);
	const zones = useId();
	const next = firstRun(draft, Date.now());
	return (
		<>
			<Words
				data="zone"
				hint={next === undefined ? undefined : t("nextAt", timeText(next))}
				label={t("zone")}
				list={zones}
				onChange={(zone) => set({ zone })}
				value={draft.zone}
			/>
			<datalist id={zones}>
				{Intl.supportedValuesOf("timeZone").map((zone) => (
					<option key={zone} value={zone} />
				))}
			</datalist>
		</>
	);
}

/** What a wait waits for: a script of the library where `session` works, its arguments, how often and until when. */
function Gate({
	session,
	overview,
	draft,
	set,
	onLocation,
}: Fields & {
	readonly session: SessionId;
	readonly overview: FormCalls;
	readonly onLocation: (location: Location | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, undefined);
	const chosen = where.kind === "ready" ? where.chosen : undefined;
	const machine = chosen?.machine;
	const folder = chosen?.folder;
	const { overlap, error } = useAction();
	const [library, setLibrary] = useState<Library>();
	useEffect(() => {
		if (machine === undefined || folder === undefined) return;
		const location = { machine, folder };
		onLocation(location);
		let current = true;
		void overlap((ctx) => overview.gates({ session, location }, ctx)).then((answer) => {
			if (current && answer.kind === "done") setLibrary(answer.value);
		});
		return () => {
			current = false;
			onLocation(undefined);
		};
	}, [machine, folder, session, overview, overlap, onLocation]);
	if (where.kind === "ready" && where.chosen === null) return <Text className={styles.hint}>{t("noFolder")}</Text>;
	const gates = library?.gates ?? [];
	const about = gates.find(({ script }) => script === draft.gate)?.about ?? "";
	return (
		<>
			<ErrorLine text={plain(error)} />
			{library !== undefined && gates.length === 0 ? (
				<Text className={styles.hint}>{t("noScripts", library.folder)}</Text>
			) : (
				<Choice
					data="gate"
					label={t("script")}
					onPick={(gate) => set({ gate })}
					options={gates.map(({ script }) => ({ value: script, label: script }))}
					placeholder={t("pickScript")}
					value={draft.gate}
				/>
			)}
			{about === "" ? null : <pre className={styles.about}>{about}</pre>}
			<Words
				data="args"
				hint={t("argsHint")}
				label={t("args")}
				onChange={(args) => set({ args })}
				value={draft.args}
			/>
			<div className={styles.columns}>
				<Words data="checks" label={t("checkEvery")} onChange={(checks) => set({ checks })} value={draft.checks} />
				<Native
					hint={t("giveUpHint")}
					label={t("giveUp")}
					onChange={(until) => set({ until })}
					type="datetime-local"
					value={draft.until}
				/>
			</div>
		</>
	);
}

type FieldProps = {
	readonly label: string;
	readonly hint?: string | undefined;
	readonly value: string;
	readonly onChange: (value: string) => void;
};

/** A line of text; `data` names it for the tests, `list` is its suggestions' id. */
function Words({
	label,
	hint,
	value,
	onChange,
	data,
	list,
}: FieldProps & { readonly data: string; readonly list?: string }) {
	return (
		<Field.Root>
			<Field.Label>{label}</Field.Label>
			<Input
				autoCapitalize="none"
				autoComplete="off"
				data-automation-field={data}
				list={list}
				onValueChange={onChange}
				spellCheck={false}
				value={value}
			/>
			{hint === undefined ? null : <Field.Description>{hint}</Field.Description>}
		</Field.Root>
	);
}

/** A date or time, in the browser's own field: the library has none. */
function Native({
	label,
	hint,
	value,
	onChange,
	type,
	optional = false,
}: FieldProps & { readonly type: "time" | "datetime-local"; readonly optional?: boolean }) {
	const id = useId();
	return (
		<div className={styles.field}>
			<label className={styles.label} htmlFor={id}>
				{label}
			</label>
			<input
				className={styles.native}
				id={id}
				onChange={(event) => onChange(event.currentTarget.value)}
				required={!optional}
				type={type}
				value={value}
			/>
			{hint === undefined ? null : <Text className={styles.hint}>{hint}</Text>}
		</div>
	);
}

/** One of a few, under its label. */
function Choice<V extends string>({
	label,
	options,
	value,
	...props
}: {
	readonly label: string;
	readonly data: string;
	readonly options: readonly { readonly value: V; readonly label: string }[];
	readonly value: V;
	readonly placeholder?: string;
	readonly onPick: (value: V) => void;
}) {
	const id = useId();
	const chosen = options.some((option) => option.value === value) ? value : null;
	return (
		<div className={styles.field}>
			<span className={styles.label} id={id}>
				{label}
			</span>
			<PickOne {...props} labelledBy={id} options={options} value={chosen} />
		</div>
	);
}
