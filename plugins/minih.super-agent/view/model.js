/**
 * The rules a page can be held to without a document.
 *
 * Everything here is a pure function over the snapshot the plugin answers with:
 * which label a stage gets, how a task is grouped and filtered, how a time reads.
 * Keeping them out of the rendering code is what lets the tests check the parts
 * that are actually wrong when a board "looks off" — a task under the wrong
 * employee, a filter that hides a row nobody meant to hide, a stage with no name.
 */

/** How many milliseconds each relative unit covers. */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A short, human time: "just now", "12 min ago", "3 h ago", "2 d ago".
 *
 * A clock that went backwards (a task the app reports with a later timestamp than
 * this computer thinks it is) reads as "just now" instead of a negative number.
 */
export function relativeTime(ms, now, t) {
  const delta = Number(now) - Number(ms);
  if (!Number.isFinite(delta) || delta < MINUTE) return t.time.justNow;
  if (delta < HOUR) return t.time.minutes(Math.floor(delta / MINUTE));
  if (delta < DAY) return t.time.hours(Math.floor(delta / HOUR));
  return t.time.days(Math.floor(delta / DAY));
}

/**
 * Which label a task's state gets.
 *
 * An archived task is "finished" whatever stage it stopped in — the person filed
 * it away, and showing "failed" under a task they already dealt with would be a
 * second alarm. A stage this table does not have reads as "unknown state" plus
 * the raw word, never as a plausible guess.
 */
export function stageId(task) {
  if (!task) return "unknown";
  if (task.archivedAt !== null && task.archivedAt !== undefined) return "archived";
  return typeof task.stage === "string" && task.stage ? task.stage : "unknown";
}

export function stageLabel(task, t) {
  const id = stageId(task);
  return t.stages[id] ?? `${t.stages.unknown} (${id})`;
}

/** The employee a task belongs to, or a stand-in name the page can print. */
export function employeeName(employees, employeeId, fallback) {
  const found = employees.find((employee) => employee.employeeId === employeeId);
  return found?.name || fallback;
}

/**
 * The four board columns, in reading order.
 *
 * A row whose column this plugin could not resolve is not placed anywhere: the
 * store keeps it in the snapshot so it is still counted somewhere honest, but the
 * board will not invent a fifth column for a state it does not understand.
 */
export const COLUMN_ORDER = ["queued", "active", "waiting", "done"];

export function columnsOf(tasks) {
  const columns = { queued: [], active: [], waiting: [], done: [] };
  for (const task of tasks) {
    if (task.column && columns[task.column]) columns[task.column].push(task);
  }
  return columns;
}

/**
 * Apply the home page's filters, all of them together.
 *
 * `column` filters on the board's grouping rather than the raw stage, so the
 * picker and the board never disagree about which tasks are "in progress".
 */
export function filterTasks(tasks, filters = {}) {
  const query = String(filters.query ?? "").trim().toLowerCase();
  const employeeId = filters.employeeId ?? "";
  const column = filters.column ?? "";
  const onlyMine = filters.onlyMine === true;
  return tasks.filter((task) => {
    if (onlyMine && !task.mine) return false;
    if (employeeId && task.employeeId !== employeeId) return false;
    if (column && task.column !== column) return false;
    if (query && !String(task.title ?? "").toLowerCase().includes(query)) return false;
    return true;
  });
}

/**
 * Tasks grouped by employee, in roster order.
 *
 * A task whose employee is not in the roster any more still gets a group at the
 * end under a stand-in name: an employee the person deleted must not take their
 * task rows off the page with them.
 */
export function groupByEmployee(tasks, employees, unassigned) {
  const groups = employees.map((employee) => ({
    employee,
    tasks: tasks.filter((task) => task.employeeId === employee.employeeId),
  }));
  const known = new Set(employees.map((employee) => employee.employeeId));
  const orphans = tasks.filter((task) => !known.has(task.employeeId));
  if (orphans.length) {
    groups.push({
      employee: { employeeId: "", name: unassigned, busy: false, openTasks: orphans.length, waitingOnYou: 0 },
      tasks: orphans,
    });
  }
  return groups;
}

/**
 * The orb's two numbers, and whether the second one is an alarm.
 *
 * Zero running with zero waiting is the quiet state the orb paints grey; waiting
 * above zero is the only thing that colours it, because that is the only one that
 * needs the person.
 */
export function orbState(counts) {
  const running = Number(counts?.running ?? 0);
  const waiting = Number(counts?.waiting ?? 0);
  return { running, waiting, alarmed: waiting > 0, idle: running === 0 && waiting === 0 };
}

/** The number the orb paints, bounded so a three-digit count cannot overflow it. */
export function orbNumber(value) {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count) || count < 0) return "0";
  return count > 99 ? "99+" : String(count);
}
