// Gates on the server: scripts in the library folder (`GATES_FOLDER`, below the home of the machine the session works
// on) that say whether something has happened yet. A gate exits 0 once it passed, 1 while it hasn't, and anything else
// when it couldn't tell. Its leading comment says what it waits for and how to call it (`list`).
//
// Only a file of the library runs, by its name and without a shell, and only while the session's agents hold Work on
// the machine, asked at each check: what their own bash tool asks for.

import type { Ctx, PiRoamPrincipal, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ExecutionEnv, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	type MachineHost,
	type MachineKeep,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import type { Gate, GateScript } from "./own.ts";

/** The library's folder, below the machine's home: shared by every session and any other tool on it. */
export const GATES_FOLDER = ".agents/gates";

/** How long one check may take: one that asks a small model through an MCP server takes a while. */
const CHECK_TIMEOUT_MS = 10 * 60_000;

/** How much of a check's output is kept: its end. */
const SAID_KEPT = 2000;

/** The most gates `listGates` answers, and how much of each one's comment. */
const LISTED_MAX = 200;
const ABOUT_MAX = 1200;

/**
 * How a check went: `broken` when the gate couldn't tell (it failed, is missing, or may not run), `unreachable` when
 * its machine wasn't there to ask (a laptop asleep).
 */
export type Check = { readonly kind: "passed" | "waiting" | "broken" | "unreachable"; readonly said: string };

/** What a check needs: the connections to machines now (`MachineConnections`' value). */
export type Reach = { readonly keep: MachineKeep; readonly session: SessionId };

/** Runs `gate` once for the session. */
export async function checkGate(
	gate: Pick<Gate, "script" | "args" | "machine" | "folder">,
	reach: Reach,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Check> {
	const at = await hostFor(gate.machine, reach, ctx);
	if ("kind" in at) return at;
	const path = `${at.home}/${GATES_FOLDER}/${gate.script}`;
	const found = await at.env.fileInfo(path, ctx);
	if (!found.ok) return { kind: "broken", said: `no gate ${gate.script} in ~/${GATES_FOLDER}` };
	let said = "";
	const ran = await at.env.exec(
		[path, ...gate.args],
		{
			cwd: gate.folder,
			timeout: CHECK_TIMEOUT_MS,
			env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
			onOutput: (text) => {
				said = (said + text).slice(-SAID_KEPT);
			},
		},
		ctx,
	);
	ctx.abortSignal?.throwIfAborted();
	said = said.trim();
	if (!ran.ok) return { kind: "broken", said: joined(`it couldn't run (${ran.error.message})`, said) };
	if (ran.value.exitCode === 0) return { kind: "passed", said };
	if (ran.value.exitCode === 1) return { kind: "waiting", said };
	return { kind: "broken", said: joined(`it exited with ${ran.value.exitCode}`, said) };
}

/** The library on `machine`, by name: each gate with its leading comment. */
export async function listGates(
	machine: Gate["machine"],
	reach: Reach,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<readonly GateScript[] | string> {
	const at = await hostFor(machine, reach, ctx);
	if ("kind" in at) return at.said;
	const folder = `${at.home}/${GATES_FOLDER}`;
	const files = await at.env.listDir(folder, ctx);
	if (!files.ok) return files.error.code === "not_found" ? [] : files.error.message;
	const names = files.value
		.filter((file) => file.kind !== "directory" && isGateName(file.name))
		.map((file) => file.name)
		.sort()
		.slice(0, LISTED_MAX);
	return Promise.all(
		names.map(async (script) => ({ script, about: await aboutOf(at.env, `${folder}/${script}`, ctx) })),
	);
}

/** Whether `name` names a file of the library itself: no path, no hidden file. */
export function isGateName(name: string): boolean {
	return /^[A-Za-z0-9][\w.-]*$/.test(name);
}

/** The leading comment of a script's `text`, its `#!` line left out. */
export function leadingComment(text: string): string {
	const lines = text.split("\n");
	if (lines[0]?.startsWith("#!")) lines.shift();
	const end = lines.findIndex((line) => !/^\s*(#|\/\/)/.test(line));
	return (end === -1 ? lines : lines.slice(0, end))
		.map((line) => line.replace(/^\s*(#|\/\/) ?/, "").trimEnd())
		.join("\n")
		.trim()
		.slice(0, ABOUT_MAX);
}

async function aboutOf(env: ExecutionEnv, path: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const read = await env.readTextLines(path, { maxLines: 40 }, ctx);
	return read.ok ? leadingComment(read.value.join("\n")) : "";
}

/** The machine's host for the session's agents, or why there is none. */
async function hostFor(
	machine: Gate["machine"],
	{ keep, session }: Reach,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<MachineHost | Check> {
	const things = await ctx.get(Things, {});
	// Cast: a session is a workspace, by the same id.
	const workspace = session as unknown as WorkspaceId;
	const agents = { kind: "agent", session } as const;
	try {
		checkMachine(machine, agents, await machineAnswer(things, workspace, machine, agents, ctx));
	} catch {
		return { kind: "broken", said: "this session's agents may not work on the gate's machine" };
	}
	try {
		const host = await reachMachine(things, keep, workspace, machine, ctx);
		if (host === undefined) return { kind: "broken", said: "the gate's machine is no longer here" };
		if (host.platform === "windows") return { kind: "broken", said: "gates don't run on Windows" };
		return host;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		const why = error instanceof Error ? error.message : String(error);
		return { kind: "unreachable", said: `the gate's machine can't be reached (${why})` };
	}
}

function joined(why: string, said: string): string {
	return said === "" ? why : `${why}: ${said}`;
}
