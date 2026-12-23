// The agents' schedule tools (`dbachelder__automation__tools__<verb>`), behind code mode in the tools kind's namespace,
// the main conversation's only: each call holds the server's `AutomationAgents` for its call scope (`chord`), which
// acts on the calling session's schedules alone. `list` is a read; the others write.

import { agentTool, arr, type Context, described, invalid, nul, obj, opt, str } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { AutomationToolsKind } from "./contract.ts";
import {
	AgentSchedule,
	ARG_MAX,
	ARGS_MAX,
	AutomationAgents,
	CRON_MAX,
	GATE_MAX,
	GatesAnswer,
	NAME_MAX,
	PROMPT_MAX,
	ScheduleId,
	WaitAnswer,
	ZONE_MAX,
} from "./own.ts";

/** The namespace's one line in every request's `codemode` section. */
export const AUTOMATION_DESCRIPTION =
	"Schedules: wake yourself in this session once at a time (reminders, follow-ups) or on a timer (an interval or a cron expression) with a task, or when a gate passes (a PR is merged, a service is healthy: a script checks while you sleep); each run's final answer is its report.";

/**
 * What every schedule tool needs, on demand (`api("dbachelder__automation__tools")`): what a run is, and where its report
 * goes. Under code mode's 400 characters.
 */
export const AUTOMATION_INSTRUCTIONS =
	"A run sends the prompt to this session's main conversation; your final answer is its report. Write it for a later " +
	'you. Once ("in 2 hours"): `first` alone. Clock times ("weekdays at 9"): `cron` with the person\'s `zone`. ' +
	'"When X happens": `gates`, then `wait`, never a schedule that polls. Ids: from schedule, wait or list.';

const Every = described(
	str({ min: 1, max: 20 }),
	'How often: a whole number and m, h or d ("90m", "13h", "1d"); at least 15m. Leave it out for a one-off or with `cron`.',
);

const CronExpression = described(
	str({ min: 1, max: CRON_MAX }),
	'Five cron fields, minute hour day month weekday ("0 9 * * 1-5"), or @hourly, @daily, @weekly, @monthly, @yearly. ' +
		"Names, lists, ranges, steps, L, W and # work. Not with `every`.",
);

const Zone = described(
	str({ min: 1, max: ZONE_MAX }),
	"The IANA time zone `cron` is read in (\"America/Los_Angeles\"): the person's. Left out: the server's.",
);

const Time = described(
	str({ min: 1, max: 40 }),
	'An ISO date-time with its zone ("2027-01-05T09:00:00+01:00"), at most a year ahead.',
);

const Name = described(str({ min: 1, max: NAME_MAX }), "A short name people see in the list.");

const Prompt = described(str({ min: 1, max: PROMPT_MAX }), "The task each run asks you, written for a later you.");

const Schedule = described(ScheduleId, "The schedule's id, from list's or schedule's answer.");

/** One schedule of this session, by id. */
const OneSchedule = obj({ schedule: Schedule });

/** A schedule tool's installed name: its verb under the tools kind (`dbachelder__automation__tools__<verb>`). */
function toolName(verb: string): string {
	return agentTool(AutomationToolsKind.name, verb);
}

/** Where a conversation works now; none when it works nowhere. */
export type LocationOf = (conversation: ConversationId, context: Context) => Promise<Location | undefined>;

/** The schedule tools, by verb; `locationOf` says where a gate runs. */
export function automationTools(locationOf: LocationOf) {
	return [
		scheduleTool(),
		listTool(),
		changeTool(),
		pauseTool(),
		resumeTool(),
		runTool(),
		removeTool(),
		waitTool(locationOf),
		gatesTool(locationOf),
	];
}

function scheduleTool() {
	return defineTool({
		name: toolName("schedule"),
		description:
			"Makes a schedule in this session that sends you `prompt` as a task. With `every` it repeats, the first run at " +
			"`first` (else one interval from now). With `cron` it runs at those clock times in `zone`, also across clock " +
			"changes, from `first` on if given; each run costs a model call, so more often than every 15 minutes only when " +
			"asked to. A slot less than 15 minutes before the next is skipped while you work. With neither it is a " +
			"one-off: it runs once at `first` (then required, " +
			'a minute to a year ahead): for reminders, follow-ups and waiting on others ("in 2 hours", "tomorrow at 9": ' +
			"work the time out in the person's zone). At most 20 per session. Answers the schedule.",
		parameters: obj({
			name: Name,
			prompt: Prompt,
			every: opt(Every),
			cron: opt(CronExpression),
			zone: opt(Zone),
			first: opt(Time),
		}),
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).schedule(args, ctx), context)),
	});
}

function listTool() {
	return defineTool({
		name: toolName("list"),
		description:
			"Lists this session's schedules, the oldest first: each its id, name, prompt, when it runs (`when`: " +
			'"every 13h", "cron 0 9 * * 1-5 (<zone>)", "once at <time>", or "ran once at <time>" for a ' +
			"one-off that is done), its interval, cron expression and zone (null: none), whether paused or done, its next " +
			"and last run (ISO times; next null: none, done; last null: never), " +
			"how many runs it made and its last run's failure (null: none).",
		parameters: obj({}),
		structuredOutputSchema: obj({ schedules: arr(AgentSchedule) }),
		replay: "safe",
		scope: "main",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).list({}, ctx), context)),
	});
}

function changeTool() {
	return defineTool({
		name: toolName("change"),
		description:
			"Changes a schedule of this session: only what is given. A new `every` without `next` moves the next run to " +
			"one new interval from now, a new `cron` or `zone` to its next slot; either makes a one-off repeat. `next` on a " +
			"cron schedule means its first slot from then on. `next` on a one-off moves its one run (a minute ahead " +
			"at least); on one that is done it runs once more then. Answers the schedule.",
		parameters: obj({
			schedule: Schedule,
			name: opt(Name),
			prompt: opt(Prompt),
			every: opt(Every),
			cron: opt(CronExpression),
			zone: opt(Zone),
			next: opt(Time),
		}),
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).change(args, ctx), context)),
	});
}

function pauseTool() {
	return defineTool({
		name: toolName("pause"),
		description:
			"Pauses a schedule of this session: it runs no more until resumed (a one-off that is done is refused). " +
			"Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).pause(args, ctx), context)),
	});
}

function resumeTool() {
	return defineTool({
		name: toolName("resume"),
		description:
			"Resumes a paused schedule of this session; runs missed meanwhile aren't caught up: the next is the first " +
			"slot after now (a one-off whose time passed runs at once). A one-off that is done is refused: change its " +
			"`next` instead. Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).resume(args, ctx), context)),
	});
}

function runTool() {
	return defineTool({
		name: toolName("run"),
		description:
			"Runs a schedule of this session once now, its next run kept (a one-off that is done stays done): its task " +
			"reaches you after your current turn. Answers the schedule.",
		parameters: OneSchedule,
		structuredOutputSchema: AgentSchedule,
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).run(args, ctx), context)),
	});
}

function removeTool() {
	return defineTool({
		name: toolName("remove"),
		description: "Deletes a schedule of this session. Answers null.",
		parameters: OneSchedule,
		structuredOutputSchema: nul(),
		scope: "main",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).remove(args, ctx), context)),
	});
}

function waitTool(locationOf: LocationOf) {
	return defineTool({
		name: toolName("wait"),
		description:
			"Wakes you once with `prompt` when a gate passes: a script of the machine's library that the server runs every " +
			"few minutes while you sleep. Checked now first: `passed` true means it passed already, nothing is made, go on; " +
			"a gate that doesn't work is refused with its output. Otherwise end your turn: you are woken when it passes, at " +
			"`until` if it hasn't by then, or once it has been failing for an hour; the input says which. Answers " +
			"{ passed, output, schedule }: the wait is a schedule to list, pause, resume and remove.\n" +
			"Look in `gates` first. No gate fits: write a general one there (arguments for what varies, no ids or secrets " +
			"in it), executable, with a leading comment: what it waits for, `Usage:`, an example, its exit codes. Exit 0: " +
			"passed; 1: not yet; anything else: it couldn't tell. It only reads, takes under 10 minutes, and prints a line on " +
			"what it saw. Prefer a plain script. One that asks a small model is for what only an MCP server can answer: give " +
			"it a question with a clear yes or no and an `every` of 10m or more.",
		parameters: obj({
			name: Name,
			prompt: described(str({ min: 1, max: PROMPT_MAX }), "What to continue with then, written for a later you."),
			gate: described(str({ min: 1, max: GATE_MAX }), "The gate's file name, from gates' answer."),
			args: opt(described(arr(str({ max: ARG_MAX }), { max: ARGS_MAX }), "Its arguments, each as is (no shell).")),
			every: opt(described(str({ min: 1, max: 20 }), 'Between checks: "1m" to "1d", 5m if left out.')),
			until: described(
				str({ min: 1, max: 40 }),
				"The deadline, when you are woken even so: an ISO date-time with its zone, at most a year ahead.",
			),
		}),
		structuredOutputSchema: WaitAnswer,
		scope: "main",
		execute: async ({ args, ...rest }, api, context) => {
			const location = await located(locationOf, api, context);
			return answered(
				await chord(
					async (ctx) => (await ctx.get(AutomationAgents, {})).wait({ ...rest, args: args ?? [], location }, ctx),
					context,
				),
			);
		},
	});
}

function gatesTool(locationOf: LocationOf) {
	return defineTool({
		name: toolName("gates"),
		description:
			"Lists the gates `wait` can use on the machine you work on: the library's folder, and each script with its " +
			"leading comment (what it waits for, its arguments).",
		parameters: obj({}),
		structuredOutputSchema: GatesAnswer,
		replay: "safe",
		scope: "main",
		execute: async (_args, api, context) => {
			const location = await located(locationOf, api, context);
			return answered(
				await chord(async (ctx) => (await ctx.get(AutomationAgents, {})).gates({ location }, ctx), context),
			);
		},
	});
}

/** Where the calling conversation works, or the refusal: a gate runs there. */
async function located(
	locationOf: LocationOf,
	api: { readonly conversationId: ConversationId },
	context: Context,
): Promise<Location> {
	const location = await locationOf(api.conversationId, context);
	if (location === undefined)
		throw invalid("args", "automation: this session works on no machine, so there is nowhere to run a gate");
	return location;
}
