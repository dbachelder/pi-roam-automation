# Automation

A fork of [badlogic/pi-roam-automation](https://github.com/badlogic/pi-roam-automation) by Mario Zechner that adds cron
schedules and [gates](#gates): "go on once the PR is merged", checked by a script while the agent sleeps.

Schedules that wake a session's agent on a timer, or once at a time. You ask the agent ("check my tweets every 13
hours and tell me what's new", "remind me to call the dentist in 2 hours"); it makes a schedule in its session with its
schedule tools; at each run the plugin sends the schedule's task to the session's main conversation, and the agent's
final answer is the run's report. The Pi's owners see every schedule in the coding app's rail, under **Automations**.

<img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/1-rail.png" width="384" alt="The coding rail's Automations section: five schedules and a wait, when each runs next, one paused, a one-off due in 2 hours and one done">

## Install

Into a running Pi (Pi Roam 1.11 or newer): **Add plugin** on the Plugins page with
`npm:@dbachelder/pi-roam-automation`, or from a terminal on the Pi's machine:

```sh
pi-roam plugin install npm:@dbachelder/pi-roam-automation
```

Or from git: `pi-roam plugin install git:github.com/dbachelder/pi-roam-automation`.

Its one runtime dependency is [croner](https://github.com/Hexagon/croner), which reads the cron expressions and has
none of its own. Don't run it beside the original: an agent would get both sets of schedule tools.

It works on its own. With the [Threads](#with-threads) sidebar, automations get a tab of their own, and a session you
snoozed comes back when its wait is over.

## How it works

- **Tools** (`dbachelder__automation__tools__<verb>`, behind code mode, the main conversation's only): `schedule({ name,
  prompt, every?, cron?, zone?, first? })`, `list()`, `change({ schedule, name?, prompt?, every?, cron?, zone?, next? })`, `pause`, `resume`,
  `run` (once now, its next run kept) and `remove` (`{ schedule }`), and `wait` and `gates` ([Gates](#gates)). They act on the calling session's schedules alone;
  another session's is refused as unknown. `every` is a whole number and `m`, `h` or `d` (`"90m"`, `"13h"`, `"1d"`),
  15 minutes to 365 days; `first` and `next` are ISO date-times with a zone. At most 20 schedules a session. Each
  answer says when a schedule runs: `"every 13h"`, `"cron 0 9 * * 1-5 (America/Los_Angeles)"`, `"once at <time>"` or `"ran once at <time>"`.
- **Cron:** `cron` instead of `every` runs at clock times: "weekdays at 9" is `cron: "0 9 * * 1-5"` with
  `zone: "America/Los_Angeles"` (the server's zone when left out). [Cron expressions](#cron-expressions) has the rules.
- **One-offs:** `schedule` with `first` alone (no `every` or `cron`) runs once at that time, a minute to a year ahead. For
  reminders ("remind me to call the dentist in 2 hours", "tomorrow at 9, tell me to send the invoice"), follow-ups
  ("look at the deploy again tonight and tell me whether the errors are gone") and waiting on others ("check back on
  Armin's review of PR #412 this afternoon"). After its run a one-off is done: kept and shown with the time it ran, it
  never runs again by itself. Run now runs it once more and leaves it done; resume is refused; `change` with a new
  `next` runs it again then, with `every` or `cron` it repeats from then on. Remove deletes it.
- **The tools kind** (`dbachelder.automation.tools`, one of the agent tools): seeded in Pi, one switch per tool, in a
  place's Settings under Agent tools.
- **A run** sends, as the plugin (author `Schedule: <name>`), to the session's main conversation of the moment (a
  handoff's new one too): the schedule's name, interval and run number (a one-off: "one-off task") and previous run,
  then its task. It waits behind a
  run under way (`followUp`). Its request id is the schedule's and the slot's, so a run sent again after a restart is
  placed once.

  ![A run in its session: the schedule's input and the agent's report](https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/4-run.png)

- **Timing:** one timer on the server, armed for the earliest due schedule. A schedule's slots are its next run plus
  whole intervals; a run late by several (Pi was down) runs once, and the next is the first slot after it. A resumed
  schedule doesn't catch up either; a one-off whose time passed while it was paused runs when resumed.
- **Sessions archived or removed:** an archived session's runs are skipped (its schedule says "the session is
  archived"); a removed session's schedule goes at its next run.
- **The rail** (owners only, everyone else sees nothing): each schedule with when it runs next ("in 13h", a one-off
  "once, in 2h"), linking to its session, done one-offs last and muted; its "…" opens a sheet with its task, interval
  and next run (a one-off: "Runs once at …", "Ran once at …"), last run and last failure, and Edit, Pause or
  Resume (none of them for a done one-off), Run now and Delete. With Threads, a [tab](#the-automations-tab) takes its
  place.

  ![A done one-off's sheet](https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/2-sheet.png)

  On a phone the rail is in the drawer, and the sheet fills the screen:

  <img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/3-sheet-phone.png" width="390" alt="A one-off's sheet on a phone: runs once at a time">

## Cron expressions

Five fields: minute, hour, day of month, month, day of week (0 and 7 are Sunday).

| Write | For |
| --- | --- |
| `0 9 * * 1-5`, `0 9 * * MON-FRI` | weekdays at 9:00 |
| `*/20 8-18 * * *` | every 20 minutes from 8:00 to 18:40 |
| `30 8,17 * * *` | 8:30 and 17:30 |
| `0 9 L * *`, `0 9 LW * *` | the month's last day, its last weekday |
| `0 9 15W * *` | the weekday nearest the 15th |
| `0 9 * * 5#2`, `0 9 * * 5L` | the second Friday, the last one |
| `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly` | at the start of each |

- A day of month and a day of week together mean either, as in crontab; `+` before the weekday means both
  (`0 9 13 * +5`: Friday the 13th).
- When clocks go forward, a fixed time that is skipped runs right after the gap. When they go back, a fixed time that
  comes twice runs once. A `*` or a step in the minutes or hours runs through both.
- `first` or `next` with a cron schedule means its first slot from then on.
- Down to every minute is allowed, and each run is a model call. A slot less than 15 minutes before the next is skipped
  while the session is working, whatever it is working on; other slots wait their turn.
- Not taken: seconds, years, `@reboot`, Jenkins' `H`, ranges that wrap (`22-2`: write `22,23,0-2`).

<img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/5-sheet-cron.png" alt="A cron schedule's sheet: its task, expression, time zone and next run">

## Gates

"Go on once PR 412 is merged", "tell me when the service is healthy again": the agent calls `wait({ name, prompt, gate,
args?, every?, until })` and ends its turn. The server runs the gate every `every` (1 minute to 1 day, 5 minutes when left
out), and the agent isn't woken until the wait is over:

- **It passes:** the agent gets `prompt`, with what the gate printed.
- **`until` comes first:** the agent is woken and told that the gate has not passed.
- **It has been failing for an hour on end:** the agent is woken to repair it. A machine that can't be reached (a laptop
  asleep) doesn't count.

A wait ends once. It is a schedule like the others: listed, paused, resumed and removed the same way, one of the 20 a
session may have. Run now sends its prompt without asking the gate and leaves the wait as it is.

<img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/6-sheet-gate.png" alt="A wait's sheet: the gate and its arguments, how often it was checked, its last answer and the deadline">

### Writing one

A gate is an executable file in `~/.agents/gates` on the machine the session works on, shared by every session there.
`gates` lists them with their leading comments, so agents find what exists before they write another:

```sh
#!/usr/bin/env bash
# Waits for a pull request to be merged; a closed one counts as an error, as it never will be.
# Usage: gh-pr-merged.sh <owner/repo> <number>
#   gh-pr-merged.sh dbachelder/pi-roam-automation 1
# Exit 0 = merged, 1 = still open, 2 = usage error, 3 = gh failed or the PR was closed.
set -uo pipefail
[[ $# -eq 2 ]] || { sed -n '2,5p' "$0" >&2; exit 2; }
state=$(gh pr view "$2" --repo "$1" --json state --jq .state) || exit 3
echo "$1#$2 is $state"
case $state in MERGED) exit 0 ;; OPEN) exit 1 ;; *) exit 3 ;; esac
```

- **Exit codes:** 0 passed, 1 not yet, anything else: it couldn't tell. `wait` runs the gate once at the start: one that
  can't tell is refused with its output, and one that passed already makes no wait.
- It gets 10 minutes, works in the session's folder, and the last 2000 characters it prints are kept.
- It should only read: it runs unattended, again and again.
- Prefer a plain script. What only an MCP server can answer (Slack, a calendar) may take a gate that asks a small model,
  such as one running `claude -p --model haiku` with only the tools it needs. Each check then costs a model call, so
  give it an `every` of 10 minutes or more.

### What may run

Only a file of that folder, by its name, with its arguments passed as they are (no shell). Each check asks again whether
the session's agents hold Work on the machine, as their own tools need. A gate runs as the account Pi uses there, so an
agent that can write executable files there can have them run; to keep a place's agents from that, switch `wait` off in
its Settings under Agent tools. What a gate printed reaches the agent marked as data, not instructions.

## With Threads

Optional: [Threads](https://github.com/dbachelder/pi-roam-threads) is a sidebar that groups sessions into Inbox, Working,
Snoozed and Settled. There is nothing to set up, and neither plugin needs the other.

```sh
pi-roam plugin install npm:@dbachelder/pi-roam-threads
```

### The Automations tab

With Threads 0.7.0 or newer, the Pi's owners manage every automation in a tab between Threads and Projects:

<img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/7-tab.png" width="384" alt="The Automations tab: a search field, a filter and a sort above five automations, each with a switch and a second line saying when it runs and in which session">

- The second line says what makes it run, when it runs next and which session it wakes, and "Failed" if its last run
  did. A click opens the session, the switch pauses and resumes, and "…" opens the sheet with Edit, Run now and Delete.
- Search looks in names, tasks, sessions, cron expressions and scripts. Filter by enabled, paused, waiting on a script,
  failed or done; sort by next run, last run, newest or name. The device remembers both.
- **+** makes one: once, at an interval, every day, on weekdays, every week, by a cron expression, or when a
  [script](#gates) passes. It wakes a session there is or a new one. A wait needs one there is, as its script runs in
  that session's folder.
- Edit changes the name, the task and when it runs. A wait's script, checks and deadline stay as they were made.

<img src="https://raw.githubusercontent.com/dbachelder/pi-roam-automation/main/docs/8-form.png" alt="The form of a new automation: its name, its task, weekdays at 9:00, the time zone and the next run">

### Snoozing until a wait is over

With Threads 0.8.0 or newer, the Pi's owners see a session whose agent waits in Working, and in the Inbox once the agent
is done. To put it out of sight until then:

1. Tell the agent: "snooze this until PR 412 is merged, then deploy". It calls `wait`, snoozes the session until the
   wait's deadline and ends its turn. With an older Threads, snooze it yourself.
2. When the gate passes, the agent goes on and the session leaves Snoozed. The same happens at the wait's deadline, and
   when its gate has been failing for an hour.

Only a wait does that: an interval, a cron schedule or a reminder leaves the snooze alone.

## With Discord

A schedule made in a Discord channel's session (`badlogic.discord`) reports to the channel: the Discord plugin posts
the answer of every run whose input isn't only from people writing in Pi, and a schedule's input is the automation
plugin's. Ask for the schedule in the channel itself (or in the channel's session in Pi). To report to Discord from
another session, the scheduled task can message the channel's session through agent to agent: that agent's answer is
posted. A run with nothing worth reporting is told to answer with exactly `NO_REPLY`, which the Discord plugin never
posts: a check that finds nothing new stays quiet in the channel.

## Limits

- Schedules wake their own session's main conversation; a subagent (a Discord thread's) can't make one.
- The overview is the owners'; other people see a session's schedules only through its agent.

## Develop

```sh
npm install --ignore-scripts
npm run check
npm test
# the README's screenshots, from a real server and page (a Chromium at CHROMIUM_BIN):
CHROMIUM_BIN=<chromium> AUTOMATION_SHOTS=docs THREADS_DIR=<a checkout of Threads> npm test
```

To release, raise the version in `package.json` (and its lockfile) and `plugin.json`, and add its section to
`CHANGELOG.md`. Once that is on `main` and the checks pass, `.github/workflows/ci.yml` publishes it to npm and makes the
GitHub release.
