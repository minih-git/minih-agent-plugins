# Super Agent

A dispatch desk and a monitoring wall for the employees you hired, built only on
the task API the app already publishes (`pi.tasks.*`, Desktop v1.13.0 or newer).

The plugin reads no conversation and copies no task row. The app's task ledger
stays the only record of a task; this plugin reads a redacted projection of it and
drives it through the same calls a person's own actions use. Since 0.3.0 it can
also ask one model, once, to draft that form from a sentence — and that is the
only thing the model is allowed to do.

## One sentence instead of a form

Above the form there is a box that says **Or describe it in one sentence**. Type
what you want — *"Have Grace add the 0.9 changelog entry, read only, do not touch
the code"* — and press **Draft the task card**. The plugin reads the employee
roster, asks the model you picked in the settings for one answer, and fills the
form: the employee, the title, the instructions, the project and the permission
ceiling. A line above the form says why that employee, in the model's own words,
and turns into a warning when the model itself says it is guessing.

**The model never creates a task.** What it returns is a draft — data, not an
instruction — and every field of it is checked against the roster before you see
it: an employee or project id the app does not report becomes empty, a permission
ceiling outside `read-only` and `accept-edits` becomes `accept-edits` (the form's
"read only" is sent as the app's own `ask`), and an
answer that is not a task card is reported as such instead of being guessed at.
You change anything you like and press **Start the task**, which is the same
`tasks.create` call the hand-typed form has always used. There is no second way to
create a task.

The sentence you typed is saved with the form's draft, so a reload does not lose
it. Each draft costs tokens on your own provider account, one at a time; the raw
answer is never stored and the sentence is never logged. Settings → Plugins →
Super Agent holds the two choices this needs: which model drafts the card (empty
means the app's default, and a model that is not ready is reported rather than
silently replaced) and at what thinking level.

## What you get

| Surface | Where | What it is |
| --- | --- | --- |
| Super Agent | left sidebar, full centre pane | four counts (running / waiting on you / queued / finished today), a form that starts a task for one employee, every task grouped by employee with filters and search, and the roster |
| Task Board | right work panel, as a tab | the same tasks as four columns — Queued, In Progress, Waiting on You, Finished — with what each card is asking for and the actions a task allows |
| the orb | floating widget | two numbers, running and waiting on you; the waiting number turns amber when it is not zero, and a click opens the sidebar page |

Both pages and the orb are fed by one resident service, so opening three surfaces
does not multiply the load on the app: the app pushes every stage change to the
plugin, and the ledger is read as a fallback every 60 seconds while a surface is
open and every 5 minutes when nothing is.

## Sending work

Pick an employee, a title and the instructions, optionally a project and a
permission ceiling (`read-only` or `accept-edits`), and press **Start the task**.
The app names those two ceilings `ask` and `accept-edits`; `auto` is never sent.
The app starts it immediately — that is the app's behaviour, not this plugin's.
The form keeps what you typed: it is saved to the plugin's own data folder a moment
after you stop typing and refilled the next time you open the page, and disabling
or uninstalling the plugin while it holds an unsent instruction asks you first.

`auto` is never requested. The manifest declares `accept-edits` as its ceiling, so a
plugin-created task still asks you before every risky step.

## What a card says

A card carries the stage clock — how long the task has been where it is — and, when
the task is asking something, what it is asking:

- **Needs your answer** — the question the task waits on, cut to two lines with the
  whole text in its tooltip, and its own option buttons. Clicking one sends that
  option as the next instruction (`tasks.send`); you can also type a free answer.
- **Blocked** — one sentence for the reason the app reports: you stopped it, the run
  ended in an error, a delivery failed, the app restarted mid-run, or the employee
  reported being stuck.
- **Needs your review** — the employee's summary, three lines until you expand it,
  and **Accept and archive**, which is one `tasks.archive` call: the app accepts the
  task on the way out, exactly as its own accept button does.

## Driving a task

Only a task **this plugin created** can be driven. It shows a `Started here` mark,
and its card offers:

- **Add an instruction** — `tasks.send`, one more turn with what you type;
- **Stop** — `tasks.stop`, after a confirmation;
- **Archive** — `tasks.archive`, on a stopped task, a failed one, or one waiting for
  your review; the finished column also has **Archive everything archivable**, which
  files the cards that allow it and leaves the rest in place with a line saying how
  many it could not;
- **Copy the task title** — for when the conversation needs to be quoted elsewhere.

A task somebody else started (or a person's own task) is read-only here, and the
card says why. The app refuses the same calls with `NOT_FOUND`, which is the lock
behind the disabled button.

## Opening its conversation

Every card and every sidebar row has **Open the conversation**. The page asks the
app directly (`pi.ui.openSession` on the page bridge), so the sidebar switches to
that task's conversation and whatever full page you were on closes — the same jump
the sidebar's own rows make. The app accepts only a conversation a task owns, and
answers `NOT_FOUND` when that conversation is gone; the page then says so instead of
moving you. The plugin's background process cannot make this call at all: it has
nobody's click to act on, and the app refuses it there.

## What it stores, and where

One small JSON file in this plugin's data folder:

| Key | What it is |
| --- | --- |
| `draft` | the dispatch form as you left it, including the sentence you started from |
| `tasks` | one highlight flag and one short note per task id |
| `columns` | which board columns are collapsed |

Nothing else is kept. Task rows are re-read from the app on every refresh, never
copied into this file. A file written by 0.1.0 also had an `endings` key — when that
version first saw each task end — and it is ignored and dropped on the next write:
this version takes "finished today" from the app's own `stageChangedAt`, so the
count no longer depends on when the plugin was installed.

## Limits worth knowing

- "Running" is the in-flight column: `working` and `waiting` together. `waiting`
  means the employee is on another task, and the card says so.
- The app caps one plugin at ten unarchived tasks and twenty new ones per rolling
  hour by default; this manifest asks for the ceiling v1.13.0 offers (50 open tasks,
  100 creations per hour) and the app clamps anything larger. Going over is
  `LIMIT_EXCEEDED` or `RATE_LIMITED`, and the page says which.
- The project field offers the project ids the plugin has already seen on the
  roster and on tasks, and stays typeable besides: the plugin surface has no
  project list to read.
- The board's default panel width shows two columns, so the four columns scroll
  sideways and the count tabs at the top bring one into view.

## For the next slice

Things this plugin still wants and the host does not publish yet:

- a plugin → panel push channel (a page polls the plugin every 5 seconds instead;
  the host's own `pluginBridge.on` events are a fixed list, and none of them is "a
  task changed");
- a project list to fill the picker from;
- a plugin → conversation channel, which would let a sentence be drafted from the
  composer rather than from the sidebar page (0.3.0 drafts it from the page).
