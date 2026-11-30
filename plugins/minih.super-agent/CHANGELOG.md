# Changelog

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
