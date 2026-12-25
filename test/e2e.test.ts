// The plugin end to end: a real Pi Roam server with this plugin and a faux model. A session's agent schedules a task
// due at once with its tools; the server sends the task to the session as the plugin's input, the agent answers it,
// and the schedule moves to its next slot. A one-off runs once at its time and stays done; run now runs it again, a
// resume is refused, and the agent's change moves it or makes it repeat. The owners' overview lists it and runs, pauses,
// resumes and deletes it; a person who is no owner is refused; another session's agent can't touch it. One server per
// case.

import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { AutomationOverview, type ScheduleRow } from "../own.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const MINUTE = 60_000;

/**
 * The plugin's own files in a folder of their own: the repository can't be a test server's plugin, as Pi Roam's
 * built-in plugins under its `node_modules` would lie inside it.
 */
async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "automation-plugin-"));
	for (const name of await readdir(ROOT))
		if (/\.(ts|tsx|css|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(ROOT, name), join(copy, name));
	// Its one dependency, which the server bundles.
	await cp(join(ROOT, "node_modules/croner"), join(copy, "node_modules/croner"), { recursive: true });
	return copy;
}

/** A code mode answer running `code`. */
function script(code: string): string {
	return callAnswer("codemode", { code });
}

/** The first session's agent: schedules "News" every hour, due a minute ago, then answers each run. */
const FIRST_SCRIPT = [
	script(
		"return await tools.dbachelder__automation__tools__schedule({ name: 'News', prompt: 'Check the news', " +
			"every: '1h', first: new Date(Date.now() - 60000).toISOString() });",
	),
	"Scheduled.",
	"Report: nothing new.",
];

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let plugin: string;

/** Runs `fn` as `who`, over a link signed in as them. */
async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** New sessions in Pi start on a faux model answering `script`. */
async function sessionsAnswer(script: readonly string[]): Promise<void> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const defaults = await until(
		(await t.host.get(OneThing, { kind: SessionDefaultsKind.name }, context)).thing,
		(id) => id !== "",
		within("Pi's session defaults", context),
	);
	await as(owner, async (ctx) => {
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: pi,
			thing: ids.thing(defaults, SessionDefaultsKind),
		});
		await withTicks(ref, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
	});
}

/** A new session in Pi, made by the owner. */
function newSession(name: string): Promise<SessionId> {
	return t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{ workspace: pi, name, input: {}, by: { kind: "person", person: owner.person } },
			ctx,
		);
		return sessionOf(workspace);
	}, context);
}

/** Runs `fn` on session `session`'s main conversation, as the owner. */
function onMain<T>(
	session: SessionId,
	fn: (feed: Awaited<ReturnType<typeof mainFeed>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(owner, async (ctx) => fn(await mainFeed(session, ctx), ctx));
}

/** Session `session`'s main conversation. */
async function mainFeed(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("A's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("A's main", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Sends `text` to session `session`'s agent as the owner. */
function say(session: SessionId, text: string): Promise<void> {
	return onMain(session, async (feed, ctx) => {
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** Waits until session `session`'s main conversation holds `count` inputs from the plugin, each answered. */
function pluginInputs(session: SessionId, count: number): Promise<readonly EntryRecord[]> {
	return onMain(session, async (feed, ctx) => {
		const read = withTicks(feed, "read")!;
		const ofPlugin = (view: ConversationView | null) =>
			(view?.entries ?? []).filter((entry) => {
				const author = inputAuthor(entry);
				return author?.kind === "plugin" && author.plugin === "dbachelder.automation";
			});
		const view = (await until(
			read.view,
			(value) => {
				const view = value as ConversationView | null;
				const inputs = ofPlugin(view);
				const last = view?.entries.at(-1);
				return inputs.length >= count && last?.kind === "pi.assistant";
			},
			within(`${count} runs`, ctx),
		)) as ConversationView | null;
		return ofPlugin(view);
	});
}

/** The owners' overview's rows, once `test` holds. */
function overview(test: (rows: readonly ScheduleRow[]) => boolean, what: string): Promise<readonly ScheduleRow[]> {
	return as(owner, async (ctx) => {
		const ref = await ctx.get(AutomationOverview, {});
		return (await until(ref.schedules, (value) => test(value.rows), within(what, ctx))).rows;
	});
}

beforeEach(async () => {
	plugin = await pluginCopy();
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
});

afterEach(async () => {
	delete process.env.AUTOMATION_ONCE_LEAD_MS;
	delete process.env.AUTOMATION_CHECK_MS;
	await t?.close(context);
	if (plugin !== undefined) await rm(plugin, { recursive: true, force: true });
});

it("runs a schedule the agent made: its task reaches the session as the plugin's input, then its next slot", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const session = await newSession("News desk");
	const before = Date.now();
	await say(session, "Check the news every hour");
	const [input] = await pluginInputs(session, 1);
	const text = JSON.stringify(input!.model);
	assert.match(text, /Scheduled task \\"News\\"/);
	assert.match(text, /Check the news/);
	assert.match(text, /run 1, previous run none/);
	assert.match(text, /nothing worth reporting, answer with exactly NO_REPLY/);
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the run written");
	assert.equal(row!.session, session);
	assert.equal(row!.lastError, "");
	// Due a minute before it was made: the next slot is that slot plus one hour.
	assert.ok(row!.nextAt > before + 58 * MINUTE && row!.nextAt < Date.now() + 60 * MINUTE, `nextAt ${row!.nextAt}`);
});

it("lets the owners run, pause, resume and delete any schedule", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const session = await newSession("News desk");
	await say(session, "Check the news every hour");
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the first run");
	const schedule = row!.schedule;
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).run({ schedule }, ctx));
	await pluginInputs(session, 2);
	// Run now keeps the next slot.
	const [ran] = await overview((rows) => rows[0]?.runs === 2, "the second run");
	assert.equal(ran!.nextAt, row!.nextAt);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).pause({ schedule }, ctx));
	await overview((rows) => rows[0]?.paused === true, "paused");
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).resume({ schedule }, ctx));
	const [resumed] = await overview((rows) => rows[0]?.paused === false, "resumed");
	assert.equal(resumed!.nextAt, row!.nextAt);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).remove({ schedule }, ctx));
	await overview((rows) => rows.length === 0, "deleted");
});

/** A code mode answer making the one-off "Reminder", due 1.5 s from when it runs. */
const REMINDER = script(
	"return await tools.dbachelder__automation__tools__schedule({ name: 'Reminder', prompt: 'Remind me to call Ann', " +
		"first: new Date(Date.now() + 1500).toISOString() });",
);

/** Session `session`'s main conversation once `test` holds of its entries. */
function entriesOf(session: SessionId, test: (entries: readonly EntryRecord[]) => boolean, what: string) {
	return onMain(session, async (feed, ctx) => {
		const read = withTicks(feed, "read")!;
		const view = (await until(
			read.view,
			(value) => test((value as ConversationView | null)?.entries ?? []),
			within(what, ctx),
		)) as ConversationView | null;
		return view?.entries ?? [];
	});
}

it("runs a one-off once at its time and keeps it done: run now runs it again, resume is refused", async () => {
	// The tests' lead: a one-off may be set half a second ahead (the agents' is a minute).
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	await sessionsAnswer([REMINDER, "Scheduled.", "Reminder: call Ann.", "Reminder again: call Ann."]);
	const session = await newSession("Reminders");
	await say(session, "Remind me in a bit to call Ann");
	const [made] = await overview((rows) => rows.length === 1, "the one-off made");
	assert.equal(made!.every, 0);
	assert.equal(made!.runs, 0);
	const [input] = await pluginInputs(session, 1);
	const text = JSON.stringify(input!.model);
	assert.match(text, /Scheduled task \\"Reminder\\"/);
	assert.match(text, /one-off task, previous run none/);
	assert.doesNotMatch(text, /every|run 1/);
	const [ran] = await overview((rows) => rows[0]?.runs === 1, "the one-off's run");
	// Done: no next run, and it ran at its time, not when it was made.
	assert.equal(ran!.nextAt, 0);
	assert.equal(ran!.lastError, "");
	assert.ok(ran!.lastAt >= made!.madeAt + 1000, `ran ${ran!.lastAt - made!.madeAt} ms after it was made`);
	// The schedule tool's answer said when it runs.
	const entries = await entriesOf(session, (all) => all.length > 0, "the schedule tool's answer");
	assert.match(JSON.stringify(entries), /once at 20\d\d-/);
	const schedule = ran!.schedule;
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).run({ schedule }, ctx));
	await pluginInputs(session, 2);
	const [again] = await overview((rows) => rows[0]?.runs === 2, "run now on the done one-off");
	assert.equal(again!.nextAt, 0);
	await assert.rejects(
		as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).resume({ schedule }, ctx)),
		/one-off that ran and is done/,
	);
	await assert.rejects(
		as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).pause({ schedule }, ctx)),
		/one-off that ran and is done/,
	);
	// Still done, run twice: nothing ran it by itself.
	assert.equal((await pluginInputs(session, 2)).length, 2);
	const [after] = await overview((rows) => rows.length === 1, "the one-off kept");
	assert.equal(after!.runs, 2);
	assert.equal(after!.nextAt, 0);
	assert.equal(after!.paused, false);
});

it("moves a done one-off to a new time, where it runs again, and makes it repeat with an interval", async () => {
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	const tools = "tools.dbachelder__automation__tools__";
	const mine = `(await ${tools}list({})).schedules[0].schedule`;
	await sessionsAnswer([
		REMINDER,
		"Scheduled.",
		script(`return await ${tools}change({ schedule: ${mine}, next: new Date(Date.now() + 1500).toISOString() });`),
		"Moved.",
		script(`return await ${tools}change({ schedule: ${mine}, every: '1h' });`),
		"Repeats now.",
	]);
	const session = await newSession("Reminders");
	await say(session, "Remind me in a bit to call Ann");
	await pluginInputs(session, 2);
	const before = Date.now();
	const [repeating] = await overview((rows) => rows[0]?.every === 60, "the one-off repeating");
	assert.equal(repeating!.runs, 2);
	assert.ok(repeating!.nextAt > before + 58 * MINUTE, `nextAt ${repeating!.nextAt}`);
	const entries = await entriesOf(
		session,
		(all) => JSON.stringify(all).includes("Repeats now."),
		"the agent's last answer",
	);
	assert.match(JSON.stringify(entries), /every 1h/);
});

it("makes a cron schedule, changes its zone alone, and turns it into an interval", async () => {
	const tools = "tools.dbachelder__automation__tools__";
	const mine = `(await ${tools}list({})).schedules[0].schedule`;
	await sessionsAnswer([
		script(
			`return await ${tools}schedule({ name: 'Brief', prompt: 'The morning brief', cron: '0 9 * * MON-FRI', ` +
				"zone: 'America/New_York' });",
		),
		"Scheduled.",
		script(`return await ${tools}change({ schedule: ${mine}, zone: 'America/Los_Angeles' });`),
		"Moved west.",
		script(`return await ${tools}change({ schedule: ${mine}, every: '1h' });`),
		"Hourly.",
		script(
			`try { return await ${tools}schedule({ name: 'Bad', prompt: 'x', cron: '0 9 * *' }); } ` +
				"catch (error) { return 'refused: ' + error.message; }",
		),
		"Refused.",
	]);
	const hourIn = (zone: string, at: number) =>
		new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23" }).format(
			at,
		);
	const session = await newSession("Brief");
	await say(session, "Brief me on weekdays at 9");
	const [made] = await overview((rows) => rows.length === 1, "the cron schedule");
	assert.equal(made!.cron, "0 9 * * MON-FRI");
	assert.match(hourIn("America/New_York", made!.nextAt), /^(Mon|Tue|Wed|Thu|Fri), 09$/);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).pause({ schedule: made!.schedule }, ctx));
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).resume({ schedule: made!.schedule }, ctx));
	const [resumed] = await overview((rows) => rows[0]?.paused === false, "resumed");
	assert.equal(resumed!.nextAt, made!.nextAt);
	await say(session, "I moved to the west coast");
	const [west] = await overview((rows) => rows[0]?.zone === "America/Los_Angeles", "the new zone");
	assert.equal(west!.cron, "0 9 * * MON-FRI");
	assert.match(hourIn("America/Los_Angeles", west!.nextAt), /^(Mon|Tue|Wed|Thu|Fri), 09$/);
	await say(session, "Every hour instead");
	const [hourly] = await overview((rows) => rows[0]?.every === 60, "the interval");
	assert.equal(hourly!.cron, "");
	assert.equal(hourly!.zone, "");
	await say(session, "And a bad one");
	const entries = await entriesOf(session, (all) => JSON.stringify(all).includes("Refused."), "the refusal");
	assert.match(JSON.stringify(entries), /cron 0 9 \* \* MON-FRI \(America\/New_York\)/);
	assert.match(JSON.stringify(entries), /refused: .*write five fields/);
	assert.equal((await overview((rows) => rows.length > 0, "one schedule")).length, 1);
});

/** Calls the owners' overview. */
function calls<T>(fn: (ref: Awaited<ReturnType<typeof overviewRef>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) {
	return as(owner, async (ctx) => fn(await overviewRef(ctx), ctx));
}

const overviewRef = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(AutomationOverview, {});

/** Where session `session`'s agents work. */
function locationOf(session: SessionId) {
	return as(owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		return (await until(agent.location, (at) => at !== null, within("the agent's location", ctx)))!;
	});
}

it("lets the owners make and change schedules and waits in any session", async () => {
	const file = await fileGate();
	await sessionsAnswer(["Fine."]);
	const session = await newSession("News desk");
	const daily = { name: "News", prompt: "Read the news", cron: "0 9 * * *", zone: "Europe/Vienna" };
	await calls((ref, ctx) => ref.schedule({ session, words: daily }, ctx));
	const [made] = await overview((rows) => rows.length === 1, "the schedule");
	assert.equal(made!.session, session);
	assert.equal(made!.cron, "0 9 * * *");
	await calls((ref, ctx) => ref.change({ schedule: made!.schedule, name: "Papers" }, ctx));
	const [named] = await overview((rows) => rows[0]?.name === "Papers", "its new name");
	assert.equal(named!.nextAt, made!.nextAt);
	await calls((ref, ctx) => ref.change({ schedule: made!.schedule, every: "2h" }, ctx));
	await overview((rows) => rows[0]?.every === 120 && rows[0].cron === "", "its interval");
	await assert.rejects(
		calls((ref, ctx) => ref.schedule({ session, words: { ...daily, cron: "nonsense" } }, ctx)),
		/automation: /,
	);

	const { machine, folder } = await locationOf(session);
	const location = { machine, folder };
	const library = await calls((ref, ctx) => ref.gates({ session, location }, ctx));
	assert.deepEqual(
		library.gates.map(({ script }) => script),
		["file-exists.sh"],
	);
	const words = {
		name: "The file",
		prompt: "Go on",
		gate: "file-exists.sh",
		args: [file, "x"],
		until: new Date(Date.now() + 60 * MINUTE).toISOString(),
		location,
	};
	assert.deepEqual(await calls((ref, ctx) => ref.wait({ session, words }, ctx)), {
		passed: false,
		output: "not there",
	});
	await overview((rows) => rows.some((row) => row.gate?.script === "file-exists.sh"), "the wait");
	// One that passes already is told and makes nothing.
	await writeFile(file, "");
	const passed = await calls((ref, ctx) => ref.wait({ session, words: { ...words, name: "Again" } }, ctx));
	assert.equal(passed.passed, true);
	assert.equal((await overview((rows) => rows.length > 0, "the rows")).length, 2);
});

it("refuses the overview to a person who is no owner", async () => {
	const ann = await person(t, { name: "Ann", in: [pi], role: "admin" }, context);
	await assert.rejects(
		as(ann, async (ctx) => {
			const ref = await ctx.get(AutomationOverview, {});
			await until(ref.schedules, () => true, within("the overview", ctx));
		}),
	);
});

it("keeps another session's agent off a schedule: unknown to it, unchanged", async () => {
	await sessionsAnswer(FIRST_SCRIPT);
	const first = await newSession("News desk");
	await say(first, "Check the news every hour");
	const [row] = await overview((rows) => rows[0]?.runs === 1, "the first run");
	await sessionsAnswer([
		script(
			"try { await tools.dbachelder__automation__tools__pause({ schedule: " +
				`${JSON.stringify(row!.schedule)} }); return 'paused'; } catch (error) { return 'refused: ' + error.message; }`,
		),
		"Done.",
	]);
	const second = await newSession("Elsewhere");
	await say(second, "Pause the news");
	const answered = await onMain(second, async (feed, ctx) => {
		const read = withTicks(feed, "read")!;
		return (await until(
			read.view,
			(value) =>
				(value as ConversationView | null)?.entries.some(
					(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done."),
				) ?? false,
			within("the second agent's answer", ctx),
		)) as ConversationView | null;
	});
	assert.match(JSON.stringify(answered?.entries), /refused: [^"]*no schedule/);
	const [after] = await overview((rows) => rows.length === 1, "the schedule");
	assert.equal(after!.paused, false);
});

/** A gate waiting for a file that notes each check in `<file>.log`; exits 3 while `<file>.broken` is there. */
const FILE_GATE = `#!/usr/bin/env bash
# Waits for a file to exist.
# Usage: file-exists.sh <path>
echo x >> "$1.log"
[[ -e "$1.slow" ]] && { touch "$1.asked"; sleep 2; }
[[ -e "$1.broken" ]] && { echo "can't tell"; exit 3; }
[[ -e "$1" ]] && { echo "found it, $2"; exit 0; }
echo "not there"
exit 1
`;

/** The test machine's library with `FILE_GATE`; answers the file it is to wait for. */
async function fileGate(): Promise<string> {
	const folder = join(t.home, ".agents/gates");
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "file-exists.sh"), FILE_GATE);
	await chmod(join(folder, "file-exists.sh"), 0o755);
	return join(t.home, "done.txt");
}

/** How often `FILE_GATE` was run for `file`. */
async function checksOf(file: string): Promise<number> {
	return (await readFile(`${file}.log`, "utf8").catch(() => "")).length / 2;
}

/** A code mode answer waiting with `FILE_GATE` for `file`, until `ms` from now; its second argument is shell syntax. */
function waitFor(file: string, ms: number): string {
	return script(
		"return await tools.dbachelder__automation__tools__wait({ name: 'The file', prompt: 'Go on with the file', " +
			`gate: 'file-exists.sh', args: [${JSON.stringify(file)}, '$(id); a b'], every: '1m', ` +
			`until: new Date(Date.now() + ${ms}).toISOString() });`,
	);
}

it("waits on a gate without waking the agent, then wakes it once when the gate passes", async () => {
	process.env.AUTOMATION_CHECK_MS = "300";
	const file = await fileGate();
	await sessionsAnswer([
		script("return await tools.dbachelder__automation__tools__gates({});"),
		waitFor(file, 60 * MINUTE),
		"Waiting.",
		"Went on.",
	]);
	const session = await newSession("Waiter");
	await say(session, "Go on once the file is there");
	const [checked] = await overview((rows) => (rows[0]?.gate?.checks ?? 0) >= 4, "a few checks");
	assert.equal(checked!.runs, 0);
	assert.equal(checked!.gate!.said, "not there");
	assert.ok((await checksOf(file)) >= 4);
	const before = await entriesOf(session, (all) => JSON.stringify(all).includes("Waiting."), "the agent's answer");
	// The library as the agent read it, and no input of the plugin's while the gate says no.
	assert.match(JSON.stringify(before), /Waits for a file to exist/);
	assert.equal(before.filter((entry) => inputAuthor(entry)?.kind === "plugin").length, 0);
	await writeFile(file, "");
	const [input] = await pluginInputs(session, 1);
	// The Threads plugin ends a snooze by this name.
	const author = inputAuthor(input!);
	assert.match(author?.kind === "plugin" ? author.name : "", /^Wait over: /);
	const text = JSON.stringify(input!.model);
	assert.match(text, /The gate .* passed\./);
	// The argument reached the script as it was: no shell read it.
	assert.match(text, /found it, \$\(id\); a b/);
	assert.match(text, /Go on with the file/);
	const [over] = await overview((rows) => rows[0]?.runs === 1, "the wait over");
	assert.equal(over!.nextAt, 0);
	const checks = await checksOf(file);
	await new Promise((resolve) => setTimeout(resolve, 1000));
	assert.equal(await checksOf(file), checks);
	assert.equal((await pluginInputs(session, 1)).length, 1);
});

it("wakes the agent at a wait's deadline, saying the gate has not passed; a broken check keeps it waiting", async () => {
	process.env.AUTOMATION_CHECK_MS = "300";
	const file = await fileGate();
	await sessionsAnswer([waitFor(file, 6000), "Waiting.", "Too late."]);
	const session = await newSession("Waiter");
	await say(session, "Go on once the file is there");
	await overview((rows) => rows.length === 1, "the wait");
	await writeFile(`${file}.broken`, "");
	const [broken] = await overview((rows) => rows[0]?.lastError !== "", "a broken check");
	assert.match(broken!.lastError, /exited with 3: can't tell/);
	assert.equal(broken!.runs, 0);
	await rm(`${file}.broken`);
	await overview((rows) => rows[0]?.lastError === "" && rows[0]?.runs === 0, "the gate answering again");
	const [input] = await pluginInputs(session, 1);
	assert.match(JSON.stringify(input!.model), /has NOT passed: the wait's deadline came first/);
	const [over] = await overview((rows) => rows[0]?.runs === 1, "the wait over");
	assert.equal(over!.nextAt, 0);
});

it("makes no wait on a gate that passed already, is missing, is broken or lies outside the library", async () => {
	const file = await fileGate();
	const refused = (gate: string, args: readonly string[]) =>
		script(
			"try { return await tools.dbachelder__automation__tools__wait({ name: 'x', prompt: 'x', " +
				`gate: ${JSON.stringify(gate)}, args: ${JSON.stringify(args)}, ` +
				"until: new Date(Date.now() + 3600000).toISOString() }); } catch (error) { return 'refused: ' + error.message; }",
		);
	await writeFile(`${file}.broken`, "");
	await writeFile(join(t.home, "here"), "");
	await sessionsAnswer([
		refused("file-exists.sh", [join(t.home, "here"), "ok"]),
		refused("nothing.sh", []),
		refused("file-exists.sh", [file]),
		refused("../../bin/sh", []),
		"All tried.",
	]);
	const session = await newSession("Waiter");
	await say(session, "Try");
	const text = JSON.stringify(
		await entriesOf(session, (all) => JSON.stringify(all).includes("All tried."), "the end"),
	);
	assert.match(text, /passed\W+true/);
	assert.match(text, /no gate nothing\.sh/);
	assert.match(text, /exited with 3: can't tell/);
	assert.match(text, /is no gate's name/);
	assert.equal((await overview(() => true, "the schedules")).length, 0);
});

it("wakes nobody when the wait was paused while its gate was being asked", async () => {
	process.env.AUTOMATION_CHECK_MS = "300";
	const file = await fileGate();
	await sessionsAnswer([waitFor(file, 60 * MINUTE), "Waiting.", "Went on."]);
	const session = await newSession("Waiter");
	await say(session, "Go on once the file is there");
	const [row] = await overview((rows) => rows.length === 1, "the wait");
	await writeFile(`${file}.slow`, "");
	await writeFile(file, "");
	while (!(await readdir(t.home)).includes("done.txt.asked")) await new Promise((resolve) => setTimeout(resolve, 20));
	const { schedule } = row!;
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).pause({ schedule }, ctx));
	await new Promise((resolve) => setTimeout(resolve, 3000));
	const [paused] = await overview((rows) => rows[0]?.paused === true, "paused");
	assert.equal(paused!.runs, 0);
	assert.notEqual(paused!.nextAt, 0);
	await as(owner, async (ctx) => (await ctx.get(AutomationOverview, {})).resume({ schedule }, ctx));
	assert.equal((await pluginInputs(session, 1)).length, 1);
});
