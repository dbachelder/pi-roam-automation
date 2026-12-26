## [0.6.0]

### Added

- [Threads](https://github.com/dbachelder/pi-roam-threads) 0.8.0 or newer shows a session whose agent waits on a gate in
  Working, for the Pi's owners, and returns it to the Inbox when the agent is done.

## [0.5.0]

### Added

- An Automations tab in the [Threads](https://github.com/dbachelder/pi-roam-threads) sidebar (0.7.0 or newer), for the
  Pi's owners: search, filter and sort every schedule and wait, and turn them on and off. Without Threads, the short
  list in the coding app's rail stays as it was.
- The owners can make schedules and waits themselves, in a session there is or a new one, and edit them.

## [0.4.0]

### Added

- The input of a wait that is over is named "Wait over: …" instead of "Schedule: …". The Threads plugin (0.6.0) ends the
  session's snooze by it.
- The plugin is on npm as `@dbachelder/pi-roam-automation`. Installs from git keep working.

### Changed

- A gate may take 10 minutes instead of 2, and may ask a small model where only an MCP server has the answer. Agents are
  told to prefer a plain script, and to check such a gate every 10 minutes or slower.

## [0.3.0]

### Added

- Gates: `wait` wakes a session once a script says so (a PR is merged, a service is healthy again). The server runs the
  script every few minutes without a model; the agent is woken when it passes, at the wait's deadline, or once the script
  has been failing for an hour, and is told which. Scripts are shared in `~/.agents/gates`; `gates` lists them, so agents
  use what is there and add what is missing. The rail and the sheet show a wait, its last check and what it said.

## [0.2.0]

### Changed

- This is a fork of [badlogic/pi-roam-automation](https://github.com/badlogic/pi-roam-automation), named
  `dbachelder.automation` as its stored schedules differ. Pi Roam keeps a plugin's data under its name, so schedules made
  with `badlogic.automation` don't come along.

### Added

- Cron schedules: `schedule` and `change` take `cron`, five fields or a nickname such as `@daily`, and the time `zone`
  it is read in. Clock times stay put across clock changes. A slot less than 15 minutes before the next one is skipped
  while the session works, so a fast schedule doesn't pile up. The schedule's sheet shows the expression and its zone.
- One-off schedules: `schedule` with `first` alone runs once at that time (a minute to a year ahead), for reminders,
  follow-ups and waiting on others. After its run it is done: kept, shown with the time it ran, never run again by
  itself; run now runs it once more, resume is refused, `change` moves it (it runs again) or makes it repeat. The tools
  answer when a schedule runs (`when`: "every 13h", "once at …", "ran once at …"); the rail shows "once, in 2h" and
  "done", done ones last.
- A run's input tells the agent to answer with exactly `NO_REPLY` when there is nothing worth reporting: in a Discord
  channel's session nothing is posted.

## [0.1.0]

### Added

- Schedules that wake a session's agent on a timer: each run sends the schedule's task to the session's main
  conversation, and the agent's answer is the report.
- The agents' schedule tools (`dbachelder__automation__tools__*`): schedule, list, change, pause, resume, run and remove,
  on their own session's schedules, one switch each.
- The coding rail's Automations section for the Pi's owners: every schedule, its session, Pause or Resume, Run now and
  Delete.
