# Changelog

## 0.2.0

Desktop v1.13.0 gives a plugin page three things this plugin was built without, and
this release uses them:

- **A card now says what a task is asking.** A task waiting for an answer shows the
  question and its own option buttons (a click sends that option as the next turn),
  a blocked task says why in one sentence — stopped by hand, run error, failed
  delivery, interrupted by an app restart, or reported stuck by the employee — and a
  task waiting for review shows the employee's summary, three lines at first, with
  one button that accepts and files it away.
- **Every card and sidebar row opens the task's own conversation.** The page asks
  the app directly through its page bridge; the app refuses the same call from the
  plugin's background process, and only a conversation the task ledger owns can be
  named. A task whose conversation is gone reports that instead of moving the app.
- **The orb opens the sidebar page** on a click, and its tooltip says so.
- **Finished work can be archived from the board** — one card at a time, or every
  archivable card in the finished column at once. Only tasks this plugin created can
  be archived, and the app still refuses one that is running.
- **Stage changes are the main path, polling is the fallback.** The app now pushes
  `{ taskId, stage, stageChangedAt }` for every task, so a card moves as it happens;
  the ledger is read every 60 seconds while a surface is open and every 5 minutes
  when nothing is, plus once immediately for a task the plugin has not seen yet.
- **"Finished today" is the app's own clock.** Those rows carry `stageChangedAt`,
  which is when the stage last moved, so the count no longer depends on when this
  plugin happened to be installed, and the note saying it did is gone. The
  `endings` key this plugin used to keep is dropped; a file that still has one is
  read and the key is ignored.
- The board's narrow default width is handled by scrolling the columns sideways and
  four count tabs at the top that bring a column into view, so every column keeps a
  readable width at any panel size.
- The manifest declares the larger quotas Desktop v1.13.0 allows (50 open tasks, 100
  creations per rolling hour) and requires `>=1.13.0`.

## 0.1.0

The first release: a dispatch desk and a monitoring wall over the app's own task
ledger, built on the task API Desktop v1.12.1 already publishes.

- Sidebar page **Super Agent**: running / waiting-on-you / queued / finished-today
  counts, a form that starts a task for one employee (employee, title,
  instructions, optional project, permission ceiling up to `accept-edits`), every
  task grouped by employee with a state filter, an employee filter, an only-this-
  plugin filter and a title search, and the employee roster with each employee's
  busy state, open tasks and how many tasks wait on you.
- Work-panel **Task Board**: four columns (Queued / In Progress / Waiting on You /
  Finished) with cards showing title, employee, state, age and whether this plugin
  created the task. Add an instruction, stop (after confirming), copy the title,
  highlight a card and leave a note. Columns collapse and remember it.
- Floating **orb**: running and waiting-on-you, the second one amber when it is not
  zero.
- One resident service feeds all three surfaces, so the ledger is read every 15
  seconds while a surface is open and every 60 seconds when nothing is; a stage
  change of a task this plugin created is merged immediately.
- The plugin's own data folder holds only the unsent form, a highlight and a note
  per task, the collapsed columns, and when it first saw each task end. Task rows
  are never copied: the app's ledger is the only truth.
- No model, no notification of its own, no network, no credential. Tasks are
  created, continued and stopped only by an explicit click, and only for tasks this
  plugin created.
