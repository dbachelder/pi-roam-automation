// The README's screenshots, from a real Pi Roam server with this plugin and a faux model: four sessions' agents make
// five schedules and a wait (one runs at once and is answered, one is paused, a one-off reminder in two hours, a one-off
// follow-up that ran and is done, a wait on a gate that says no), then the coding rail's Automations section, the
// follow-up's, the cron schedule's and the wait's sheets on a desktop, the reminder's on a phone, and the session the
// tweets' run arrived in. A browser test: it runs only with `CHROMIUM_BIN` and `AUTOMATION_SHOTS` naming the folder the
// PNGs go to (`docs/`).

import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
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
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	callAnswer,
	ids,
	owner as machineOwner,
	openPage,
	type PagePerson,
	PHONE,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { AutomationOverview, type ScheduleRow } from "../own.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = process.env.AUTOMATION_SHOTS;

/** Builds a server and a page: about 10 s alone, far more under load. */
const BROWSER = {
	timeout: 600_000,
	skip:
		process.env.CHROMIUM_BIN === undefined ? "no CHROMIUM_BIN" : SHOTS === undefined ? "no AUTOMATION_SHOTS" : false,
};

/** A desktop smaller than the testing default: the README's images stay readable at GitHub's width. */
const DESKTOP: Viewport = { width: 1100, height: 720, phone: false };

/** A code mode answer running `code`. */
function script(code: string): string {
	return callAnswer("codemode", { code });
}

const TOOLS = "tools.dbachelder__automation__tools__";

/** The first session's agent: schedules the tweets every 13 hours, due a minute ago, then answers its run. */
const TWEETS_SCRIPT = [
	script(
		`return await ${TOOLS}schedule({ name: 'Tweets from @badlogicgames', every: '13h', ` +
			"prompt: 'Read the new posts of @badlogicgames on X since the last run and tell me what is new, in a few lines.', " +
			"first: new Date(Date.now() - 60000).toISOString() });",
	),
	"Done: Tweets from @badlogicgames runs every 13 hours, the first time right now.",
	[
		"2 new posts from @badlogicgames since the last run:",
		"",
		"1. A thread on running coding agents on a home server, with a screenshot of the session rail.",
		"2. A reply about turning agent tools on and off per project.",
		"",
		"Nothing that needs an answer from you.",
	].join("\n"),
];

/**
 * The second session's agent: the morning news every day at 7 tomorrow, a weekly audit it pauses, and a one-off
 * reminder in two hours.
 */
const NEWS_SCRIPT = [
	script(
		`await ${TOOLS}schedule({ name: 'Morning news', cron: '0 7 * * *', zone: 'Europe/Vienna', ` +
			"prompt: 'Summarize the morning news: tech, Austria, the world. Five bullet points at most.' });\n" +
			`const audit = await ${TOOLS}schedule({ name: 'Dependency audit', every: '7d', ` +
			"prompt: 'Run npm audit in the project and report new advisories.' });\n" +
			`await ${TOOLS}pause({ schedule: audit.schedule });\n` +
			`return await ${TOOLS}schedule({ name: 'Call the dentist', ` +
			"prompt: 'Remind me to call the dentist about moving the appointment on Thursday.', " +
			"first: new Date(Date.now() + 2 * 3600000 + 60000).toISOString() });",
	),
	"Scheduled Morning news daily at 7:00. Dependency audit is made but paused, as you asked. I'll remind you to call " +
		"the dentist in two hours.",
];

/** The third session's agent: a one-off follow-up on a review, due at once (the test's lead), then its answer. */
const REVIEW_SCRIPT = [
	script(
		`return await ${TOOLS}schedule({ name: 'Review of PR #412', ` +
			"prompt: 'Check whether Armin reviewed PR #412 and tell me what he asked for.', " +
			"first: new Date(Date.now() + 1500).toISOString() });",
	),
	"I'll check back on PR #412's review once, shortly.",
	"Armin approved PR #412 with two nits: a missing test for the empty list, and a typo in the changelog.",
];

/** The fourth session's agent: waits on a pull request with a gate that says it is open. */
const GATE_SCRIPT = [
	script(
		`return await ${TOOLS}wait({ name: 'PR #7 merged', gate: 'gh-pr-merged.sh', args: ['dbachelder/web', '7'], ` +
			"prompt: 'The PR is merged: rebase the follow-up branch and open its PR.', " +
			"until: new Date(Date.now() + 3 * 86400000).toISOString() });",
	),
	"I'll go on with the follow-up once PR #7 is merged.",
];

it("leaves the README's screenshots", BROWSER, async () => {
	const plugin = await pluginCopy();
	const page = await openPage(
		{
			plugins: [plugin, TEST_MODEL_PROVIDER],
			as: (server, ctx) => machineOwner(server, ctx),
			viewport: DESKTOP,
		},
		context,
	);
	const b = page.browser;
	// The follow-up runs 1.5 s after it is made: the agents' least lead is a minute.
	process.env.AUTOMATION_ONCE_LEAD_MS = "500";
	try {
		const world = { t: page.server, owner: page.as, pi: await piOf(page.server) };
		await sessionsAnswer(world, TWEETS_SCRIPT);
		const tweets = await newSession(world, "Badlogic tweets");
		await say(world, tweets, "Check @badlogicgames' tweets every 13 hours and tell me what's new");
		await sessionsAnswer(world, NEWS_SCRIPT);
		const news = await newSession(world, "News desk");
		await say(world, news, "Give me the morning news every day at 7, and a weekly dependency audit, paused for now");
		await sessionsAnswer(world, REVIEW_SCRIPT);
		const review = await newSession(world, "PR #412");
		await say(world, review, "Check back on Armin's review of PR #412 in a bit");
		const gates = join(world.t.home, ".agents/gates");
		await mkdir(gates, { recursive: true });
		await writeFile(join(gates, "gh-pr-merged.sh"), '#!/bin/sh\necho "$1#$2 is OPEN"\nexit 1\n', { mode: 0o755 });
		await sessionsAnswer(world, GATE_SCRIPT);
		const waiting = await newSession(world, "Follow-up branch");
		await say(world, waiting, "Rebase the follow-up and open its PR once PR #7 is merged");
		const rows = await overview(
			world,
			(rows) => rows.length === 6 && rows.filter((row) => row.runs === 1 && row.lastAt > 0).length === 2,
		);
		const manage = (name: string) =>
			`[data-automation-row="${rows.find((row) => row.name === name)!.schedule}"] [data-automation-manage]`;

		await sharp(b, DESKTOP);
		await page.open("/?app=pi.coding.app");
		await b.wait(`document.querySelectorAll("[data-automation-row]").length === 6`);
		await b.wait(`document.querySelector("[data-automation-section]")?.textContent.includes("in 13h")`);
		await b.wait(`document.querySelector("[data-automation-section]")?.textContent.includes("once, in 2h")`);
		await b.wait(`document.querySelector("[data-automation-done]") !== null`);
		// A wider rail, as a person drags its border: the longest name fits on its line.
		const splitter = await b.box("[data-coding-splitter]");
		await b.drag("[data-coding-splitter]", splitter.x + splitter.width / 2 + 80, splitter.y + splitter.height / 2);
		await shot(b, "1-rail", await railClip(b));

		await b.click(manage("Review of PR #412"));
		await b.wait(`document.querySelector("[data-automation-sheet]") !== null`);
		await b.settled("[data-automation-sheet]");
		await shot(b, "2-sheet");
		await b.escape();
		await b.wait(`document.querySelector("[data-automation-sheet]") === null`);

		await b.click(manage("Morning news"));
		await b.wait(`document.querySelector("[data-automation-cron]") !== null`);
		await b.settled("[data-automation-sheet]");
		await shot(b, "5-sheet-cron");
		await b.escape();
		await b.wait(`document.querySelector("[data-automation-sheet]") === null`);

		await b.click(manage("PR #7 merged"));
		await b.wait(`document.querySelector("[data-automation-gate]") !== null`);
		await b.settled("[data-automation-sheet]");
		await shot(b, "6-sheet-gate");
		await b.escape();
		await b.wait(`document.querySelector("[data-automation-sheet]") === null`);

		await sharp(b, PHONE);
		await b.reload();
		await b.click("[data-coding-rail-open]");
		await b.settled("[data-coding-drawer]");
		await b.click(`[data-coding-drawer] ${manage("Call the dentist")}`);
		await b.wait(`document.querySelector("[data-automation-sheet]") !== null`);
		await b.settled("[data-automation-sheet]");
		await shot(b, "3-sheet-phone", await phoneClip(b));

		await sharp(b, DESKTOP);
		await page.open("/?app=pi.coding.app");
		await b.click(`[data-automation-row] a[href*="${tweets}"]`);
		await b.wait(`document.body.textContent.includes("Nothing that needs an answer from you.")`);
		await b.wait(`document.body.textContent.includes("Schedule: Tweets from @badlogicgames")`);
		await shot(b, "4-run");
	} finally {
		delete process.env.AUTOMATION_ONCE_LEAD_MS;
		await page.close(context);
		await rm(plugin, { recursive: true, force: true });
	}
});

/** The plugin's own files in a folder of their own (see `e2e.test.ts`). */
async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "automation-shots-"));
	for (const name of await readdir(ROOT))
		if (/\.(ts|tsx|json|md)$/.test(name) && name !== "package-lock.json")
			await cp(join(ROOT, name), join(copy, name));
	// Its one dependency, which the server bundles.
	await cp(join(ROOT, "node_modules/croner"), join(copy, "node_modules/croner"), { recursive: true });
	return copy;
}

/** The server, its owner and its Pi. */
type World = { readonly t: TestServer; readonly owner: PagePerson; readonly pi: WorkspaceId };

/** The Pi's root place. */
function piOf(t: TestServer): Promise<WorkspaceId> {
	return t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
}

/** Runs `fn` as the owner, over a link signed in as them. */
async function asOwner<T>(world: World, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await world.t.client(world.owner, context)).root(fn, context);
}

/** New sessions in Pi start on a faux model answering `answers`. */
async function sessionsAnswer(world: World, answers: readonly string[]): Promise<void> {
	const provider = await testModelProvider(
		world.t,
		{ workspace: world.pi, by: world.owner, script: answers },
		context,
	);
	const defaults = await until(
		(await world.t.host.get(OneThing, { kind: SessionDefaultsKind.name }, context)).thing,
		(id) => id !== "",
		within("Pi's session defaults", context),
	);
	await asOwner(world, async (ctx) => {
		const ref = await ctx.get(SessionDefaultsKind.contract, {
			workspace: world.pi,
			thing: ids.thing(defaults, SessionDefaultsKind),
		});
		await withTicks(ref, "edit")!.setFields(
			{ model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			ctx,
		);
	});
}

/** A new session in Pi, made by the owner. */
function newSession(world: World, name: string): Promise<SessionId> {
	return world.t.host.root(async (ctx) => {
		const { workspace } = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{ workspace: world.pi, name, input: {}, by: { kind: "person", person: world.owner.person } },
			ctx,
		);
		return sessionOf(workspace);
	}, context);
}

/** Sends `text` to session `session`'s agent as the owner. */
function say(world: World, session: SessionId, text: string): Promise<void> {
	return asOwner(world, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the agent's main", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	});
}

/** The owners' overview's rows, once they pass `test`. */
function overview(world: World, test: (rows: readonly ScheduleRow[]) => boolean): Promise<readonly ScheduleRow[]> {
	return asOwner(world, async (ctx) => {
		const ref = await ctx.get(AutomationOverview, {});
		return (await until(ref.schedules, (value) => test(value.rows), within("the schedules", ctx))).rows;
	});
}

/** Sizes the page as `viewport` at twice its pixels, so the images stay sharp on a high-density screen. */
async function sharp(b: Browser, viewport: Viewport): Promise<void> {
	await b.size(viewport);
	await b.call("Emulation.setDeviceMetricsOverride", {
		width: viewport.width,
		height: viewport.height,
		deviceScaleFactor: 2,
		mobile: viewport.phone,
	});
}

/** A part of the page, in CSS pixels. */
type Clip = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The rail, from its top to a little below the Automations section (the sessions and Archive under it). */
async function railClip(b: Browser): Promise<Clip> {
	const rail = await b.box("[data-coding-sidebar]");
	const section = await b.box("[data-automation-section]");
	return { x: rail.x, y: rail.y, width: rail.width, height: section.y + section.height + 135 - rail.y };
}

/** The phone's screen from its top to a little below the sheet's buttons. */
async function phoneClip(b: Browser): Promise<Clip> {
	const sheet = await b.box("[data-automation-sheet]");
	return { x: 0, y: 0, width: PHONE.width, height: sheet.y + sheet.height + 32 };
}

/** Saves the page (or its part `clip`) as `<name>.png` in `AUTOMATION_SHOTS`. */
async function shot(b: Browser, name: string, clip?: Clip): Promise<void> {
	const { data } = (await b.call("Page.captureScreenshot", {
		format: "png",
		...(clip === undefined ? {} : { clip: { ...clip, scale: 1 } }),
	})) as { readonly data: string };
	await writeFile(join(SHOTS!, `${name}.png`), Buffer.from(data, "base64"));
}
