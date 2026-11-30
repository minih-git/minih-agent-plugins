# Super Agent

A dispatch desk and a monitoring wall for the employees you hired, built only on
the task API the app already publishes (`pi.tasks.*`, Desktop v1.12.1 or newer).

The plugin runs no model, reads no conversation and copies no task row. The app's
task ledger stays the only record of a task; this plugin reads a redacted
projection of it and drives it through the same calls a person's own actions use.

## What you get

| Surface | Where | What it is |
| --- | --- | --- |
| Super Agent | left sidebar, full centre pane | four counts (running / waiting on you / queued / finished today), a form that starts a task for one employee, every task grouped by employee with filters and search, and the roster |
| Task Board | right work panel, as a tab | the same tasks as four columns — Queued, In Progress, Waiting on You, Finished — with the actions a task allows |
| the orb | floating widget | two numbers, running and waiting on you; the waiting number turns amber when it is not zero |

Both pages and the orb are fed by one resident service, so opening three surfaces
does not multiply the load on the app: the ledger is read every 15 seconds while a
surface is open and every 60 seconds when nothing is.

## Sending work

Pick an employee, a title and the instructions, optionally a project and a
permission ceiling (`read-only` or `accept-edits`), and press **Start the task**.
The app starts it immediately — that is the app's behaviour, not this plugin's.
The form keeps what you typed: it is saved to the plugin's own data folder a moment
after you stop typing and refilled the next time you open the page, and disabling
or uninstalling the plugin while it holds an unsent instruction asks you first.

`auto` is never requested. The manifest declares `accept-edits` as its ceiling, so a
plugin-created task still asks you before every risky step.

## Driving a task

Only a task **this plugin created** can be driven. It shows a `Started here` mark,
and its card offers:

- **Add an instruction** — `tasks.send`, one more turn with what you type;
- **Stop** — `tasks.stop`, after a confirmation;
- **Copy the task title** — the one thing this plugin can do about a card it cannot
  open. There is no "open the task's conversation": the plugin surface has no call
  that reaches a session, and a button that pretended to would be worse than none.

A task somebody else started (or a person's own task) is read-only here, and the
card says why. The app refuses the same calls with `NOT_FOUND`, which is the lock
behind the disabled button.

## What it stores, and where

One small JSON file in this plugin's data folder:

| Key | What it is |
| --- | --- |
| `draft` | the dispatch form as you left it |
| `tasks` | one highlight flag and one short note per task id |
| `columns` | which board columns are collapsed |
| `endings` | when this plugin first saw each task end |

`endings` is an approximation, and the page says so. The task row has `createdAt`
and `archivedAt` but no completion time, so "finished today" can only mean tasks
this plugin watched finish since it was installed on this computer: a task that
ended while the app was closed was never seen ending, and a task that was already
over when the plugin first ran is not counted at all.

Nothing else is kept. Task rows are re-read from the app on every refresh, never
copied into this file.

## Limits worth knowing

- "Running" is the in-flight column: `working` and `waiting` together. `waiting`
  means the employee is on another task, and the card says so.
- The app caps one plugin at ten unarchived tasks and twenty new ones per rolling
  hour. Going over is `LIMIT_EXCEEDED` or `RATE_LIMITED`, and the page says which.
- The project field offers the project ids the plugin has already seen on the
  roster and on tasks, and stays typeable besides: the plugin surface has no
  project list to read.
- The orb does not open the sidebar page. The plugin surface has no call that brings
  a contributed view to the front, so the orb shows the numbers and its tooltip says
  where the page is.

## For the next slice

Things this plugin wanted and the host does not publish yet:

- a plugin → panel push channel (a page polls the plugin instead; the host's own
  `pluginBridge.on` events are a fixed list, and none of them is "a task changed");
- `pi.ui.openSession` — the gap behind "copy the title instead of opening it";
- richer task summaries — `stageChangedAt`, waiting-on rows, a blocker reason and a
  result summary would let a card say *why* it is stuck, not just that it is;
- `tasks.archive`, so a finished card can be filed from the board;
- the view id a contributed view is showing, which would let one document serve
  both pages.
