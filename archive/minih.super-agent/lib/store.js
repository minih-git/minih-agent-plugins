"use strict";

/**
 * The one place task state lives: a resident service that keeps a snapshot of
 * the app's redacted task ledger and answers every page from it.
 *
 * Four rules shape this file.
 *
 * 1. The app owns the truth. Nothing here writes a task row anywhere: the
 *    snapshot is rebuilt from `pi.tasks.list` on every refresh, and the stage
 *    change the app pushes is merged into the cached row, then confirmed by the
 *    next read.
 * 2. The app's event is the main path. `tasks:changed` reaches this plugin for
 *    every task, not only the ones it created, and carries the stage and the
 *    moment the stage moved. A row this plugin has not seen before is the one
 *    case the event cannot answer by itself — it has no title, ids or archive
 *    state — so that case, and only that case, schedules a read.
 * 3. The pages never poll the app. A page or the orb asks this store for a
 *    snapshot and nothing else, so the number of open surfaces does not multiply
 *    the load on the host. Polling is the fallback: the ledger is read once a
 *    minute while something is open and every five minutes when nothing is — a
 *    page counts as open for 30 seconds after its last request, so a closed page
 *    needs no unload hook to be noticed.
 * 4. Only a task this plugin created can be driven. `send`, `stop` and `archive`
 *    check that here and the host checks it again, because the second check is
 *    the one that counts.
 */

const stages = require("./stages");
const metaFile = require("./meta");
const { coded } = require("./errors");

/** Fallback ledger read interval while a page or the orb is open. */
const POLL_OPEN_MS = 60_000;
/** Fallback ledger read interval once nothing has asked for 30 seconds. */
const POLL_IDLE_MS = 300_000;
/** How long a page counts as open after its last snapshot request. */
const CLIENT_TTL_MS = 30_000;
/** How soon a stage change for a task this plugin has not seen is read. */
const CHANGED_REFRESH_MS = 1_500;
/** `tasks.list` clamps one page to this many rows. */
const PAGE_SIZE = 200;
/** Hard stop on paging: 2,000 rows is far past any single plugin's quota. */
const MAX_PAGES = 10;

/** `waiting` is a list of open questions; each one is a question and its options. */
function waitingOf(row) {
  const raw = Array.isArray(row?.waiting) ? row.waiting : [];
  const questions = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const question = typeof entry.question === "string" ? entry.question : "";
    if (!question) continue;
    const options = Array.isArray(entry.options)
      ? entry.options.filter((option) => typeof option === "string")
      : [];
    questions.push({ question, options });
  }
  return questions;
}

/** `blocker` is a code, never the employee's prose. */
function blockerOf(row) {
  const reason = row?.blocker?.reason;
  return typeof reason === "string" && reason ? { reason } : null;
}

/** `result` exists at the review stage only: one summary, no body. */
function resultOf(row) {
  const summary = row?.result?.summary;
  return typeof summary === "string" && summary ? { summary } : null;
}

/**
 * The one field each stage owns beside its name.
 *
 * Three stages say something a stage word cannot: `person/answer` carries the
 * open questions, `blocked` carries why, and `person/accept` carries what the
 * employee delivered. That content arrives in the ledger and never in a
 * `tasks:changed` event, so the stage-to-field table is what tells the merge
 * that an event is not enough.
 */
const CONTENT_OF = {
  "person/answer": "waiting",
  blocked: "blocker",
  "person/accept": "result",
};

/** What a content field reads as when the stage that owned it is gone. */
function emptyContent(field) {
  if (field === "waiting") return [];
  return null;
}

function createTaskStore(options) {
  const api = options.api;
  const meta = options.meta;
  const now = typeof options.now === "function" ? options.now : Date.now;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  const log = typeof options.log === "function" ? options.log : () => {};
  const pluginId = options.pluginId;

  /** taskId -> the row this plugin renders, with its column resolved. */
  const tasks = new Map();
  /** clientId -> last time that page asked for a snapshot. */
  const clients = new Map();

  let employees = [];
  let version = 0;
  let lastRefreshAt = 0;
  let lastError = null;
  let started = false;
  let timer = null;
  let changedTimer = null;
  let refreshing = null;

  /**
   * The row as this plugin renders it.
   *
   * Every field is the host's, projected as it arrived. `stageChangedAt` is the
   * app's own clock for "when the stage last moved"; a build without the column
   * reads as the creation time, which is exactly what the app documents. Nothing
   * here invents a question, a blocker or a summary the row did not carry.
   */
  function project(row) {
    const stage = String(row?.stage ?? "");
    const archivedAt = Number.isFinite(row?.archivedAt) ? row.archivedAt : null;
    const createdAt = Number.isFinite(row?.createdAt) ? row.createdAt : 0;
    return {
      taskId: String(row?.taskId ?? ""),
      title: String(row?.title ?? ""),
      stage,
      stageChangedAt: Number.isFinite(row?.stageChangedAt) ? row.stageChangedAt : createdAt,
      column: stages.columnOf({ stage, archivedAt }),
      origin: row?.origin === "steward" ? "steward" : "direct",
      pluginId: typeof row?.pluginId === "string" ? row.pluginId : null,
      sessionId: typeof row?.sessionId === "string" ? row.sessionId : "",
      employeeId: typeof row?.employeeId === "string" ? row.employeeId : "",
      projectId: typeof row?.projectId === "number" ? row.projectId : null,
      createdAt,
      archivedAt,
      waiting: waitingOf(row),
      blocker: blockerOf(row),
      result: resultOf(row),
      mine: row?.pluginId === pluginId,
    };
  }

  /** One value's identity, so the new nested fields compare by content. */
  function sameValue(a, b) {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function sameRow(a, b) {
    if (!a || !b) return false;
    for (const key of Object.keys(b)) {
      if (!sameValue(a[key], b[key])) return false;
    }
    return true;
  }

  /** Merge one ledger read into the cache. The ledger is the only truth. */
  function mergeRows(rows) {
    let changed = false;
    for (const row of rows) {
      const next = project(row);
      if (!next.taskId) continue;
      if (!sameRow(tasks.get(next.taskId), next)) changed = true;
      tasks.set(next.taskId, next);
    }
    return changed;
  }

  /** Every page of the redacted ledger, bounded. */
  async function listAll() {
    const rows = [];
    let cursor;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await api.list({ limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
      const batch = Array.isArray(answer?.tasks) ? answer.tasks : [];
      rows.push(...batch);
      cursor = typeof answer?.nextCursor === "string" && answer.nextCursor ? answer.nextCursor : null;
      if (!cursor) return rows;
    }
    log(`tasks.list still had a cursor after ${MAX_PAGES} pages; stopping there`);
    return rows;
  }

  async function pull() {
    const roster = await api.roster();
    const list = Array.isArray(roster?.employees) ? roster.employees : [];
    employees = list.map((employee) => ({
      employeeId: String(employee?.employeeId ?? ""),
      name: String(employee?.name ?? ""),
      duty: typeof employee?.duty === "string" ? employee.duty : "",
      projectId: typeof employee?.projectId === "number" ? employee.projectId : null,
      permissionMode: typeof employee?.permissionMode === "string" ? employee.permissionMode : "ask",
      busy: employee?.busy === true,
      openTasks: Number.isFinite(employee?.openTasks) ? employee.openTasks : 0,
      waitingOnYou: Number.isFinite(employee?.waitingOnYou) ? employee.waitingOnYou : 0,
    })).filter((employee) => employee.employeeId);

    const rows = await listAll();
    mergeRows(rows);
    // The ledger is authoritative: a task it no longer lists is gone from here too.
    const live = new Set(rows.map((row) => String(row?.taskId ?? "")).filter(Boolean));
    for (const taskId of [...tasks.keys()]) {
      if (!live.has(taskId)) tasks.delete(taskId);
    }
    lastRefreshAt = now();
    lastError = null;
    version += 1;
  }

  /**
   * Read the ledger once.
   *
   * Concurrent callers share one read: a page opening a moment after a timer
   * fired must not double the host calls, and the second read would only
   * overwrite the first with the same bytes.
   */
  function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        await pull();
      } catch (error) {
        lastError = {
          code: typeof error?.code === "string" ? error.code : "FAILED",
          message: typeof error?.message === "string" ? error.message : String(error),
        };
        log(`task refresh failed: ${lastError.message}`);
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  function activeClients(at = now()) {
    return [...clients.entries()].filter(([, seenAt]) => at - seenAt <= CLIENT_TTL_MS).map(([id]) => id);
  }

  function cadence() {
    return activeClients().length > 0 ? POLL_OPEN_MS : POLL_IDLE_MS;
  }

  function scheduleNext() {
    if (!started) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void refresh().then(scheduleNext);
    }, cadence());
  }

  /** One read, shortly, however many events asked for it in the same window. */
  function scheduleRead() {
    if (changedTimer !== null) return;
    changedTimer = setTimer(() => {
      changedTimer = null;
      void refresh();
    }, CHANGED_REFRESH_MS);
  }

  /**
   * A stage change the app pushed.
   *
   * `tasks:changed` reaches this plugin for every task it may read and carries
   * `{ taskId, stage, stageChangedAt }` — three facts and no prose. A row already
   * in the cache is moved in place, which is the whole point of the event and
   * costs the host nothing. A task this plugin has not seen is the one thing
   * three facts cannot draw: it needs its title, its ids and whether it is
   * archived, so that case schedules one read and nothing else.
   *
   * Three of the seven stages carry content beside them — the open questions of
   * `person/answer`, the blocker of `blocked`, the delivery summary of
   * `person/accept` — and that content lives only in the ledger. So a change
   * into or out of one of them schedules the read the event cannot replace,
   * and the content the previous stage owned is dropped here: a card that says
   * "waiting for your answer" must not keep the question it answered a minute
   * ago, and leaving it up for the 1.5 s before the read lands would be showing
   * a fact the app no longer holds. A stage whose meaning is only its name
   * (`queued` ↔ `working` ↔ `waiting`, and the end of a task in `failed`) is
   * merged with no read at all.
   */
  function noteStageChange(event) {
    const taskId = typeof event?.taskId === "string" ? event.taskId : "";
    const stage = typeof event?.stage === "string" ? event.stage : "";
    if (!taskId || !stage) return;
    const at = Number.isFinite(event?.stageChangedAt) ? event.stageChangedAt : now();
    const current = tasks.get(taskId);
    if (!current) {
      scheduleRead();
      return;
    }
    if (current.stage === stage && current.stageChangedAt === at) return;
    const before = CONTENT_OF[current.stage];
    const after = CONTENT_OF[stage];
    tasks.set(taskId, {
      ...current,
      stage,
      stageChangedAt: at,
      column: stages.columnOf({ stage, archivedAt: current.archivedAt }),
      ...(before && before !== after ? { [before]: emptyContent(before) } : {}),
    });
    version += 1;
    // The content the new stage owns is not in the event; the old stage's is now
    // wrong. One read, shared with every other event in the same window.
    if (before || after) scheduleRead();
  }

  function sameLocalDay(a, b) {
    const left = new Date(a);
    const right = new Date(b);
    return (
      left.getFullYear() === right.getFullYear() &&
      left.getMonth() === right.getMonth() &&
      left.getDate() === right.getDate()
    );
  }

  /**
   * The four numbers the pages show.
   *
   * "Finished today" is the app's own clock: a finished row carries
   * `stageChangedAt`, the moment its stage last moved, which for a row in the
   * finished column is when it got there. Nothing here depends on when this
   * plugin was installed, so the count is the same on the first day as on the
   * hundredth.
   */
  function counts() {
    let running = 0;
    let waiting = 0;
    let queued = 0;
    let doneToday = 0;
    const today = now();
    for (const task of tasks.values()) {
      if (task.column === "active") running += 1;
      else if (task.column === "waiting") waiting += 1;
      else if (task.column === "queued") queued += 1;
      else if (task.column === "done" && sameLocalDay(task.stageChangedAt, today)) doneToday += 1;
    }
    return { running, waiting, queued, doneToday };
  }

  /**
   * The order a page reads: column by column, then within a column a highlight
   * first, then the queue oldest first and finished work newest first.
   *
   * A row whose column could not be resolved sorts last rather than first, so a
   * state this plugin does not understand never pushes real work down the page.
   */
  function ordered() {
    const rank = (task) => {
      const index = stages.COLUMNS.indexOf(task.column);
      return index === -1 ? stages.COLUMNS.length : index;
    };
    const rows = [...tasks.values()];
    rows.sort((a, b) => {
      const byColumn = rank(a) - rank(b);
      if (byColumn !== 0) return byColumn;
      const flagged = (meta.tasks[b.taskId]?.priority === "high" ? 1 : 0) -
        (meta.tasks[a.taskId]?.priority === "high" ? 1 : 0);
      if (flagged !== 0) return flagged;
      if (a.column === "done") return b.createdAt - a.createdAt;
      return a.createdAt - b.createdAt;
    });
    return rows;
  }

  function snapshot(clientId) {
    if (typeof clientId === "string" && clientId) clients.set(clientId, now());
    return {
      pluginId,
      version,
      generatedAt: now(),
      refreshedAt: lastRefreshAt,
      error: lastError,
      counts: counts(),
      employees,
      tasks: ordered(),
      flags: meta.tasks,
      columns: meta.columns,
      draft: metaFile.readDraft(meta),
      cadenceMs: cadence(),
    };
  }

  function taskOf(taskId) {
    const id = typeof taskId === "string" && taskId ? taskId : "";
    if (!id) throw coded("INVALID_ARGUMENT", "taskId is required");
    const task = tasks.get(id);
    if (!task) throw coded("NOT_FOUND", "no such task");
    if (!task.mine) throw coded("NOT_MINE", "this task was not created by this plugin");
    return task;
  }

  /**
   * Whether this task may be filed away.
   *
   * The app accepts an archive on a task that failed, on one waiting for review
   * (accepting it on the way out) and on one the person stopped. This is the
   * same rule the board uses to draw the button, and the host checks it again:
   * a task that is still running is `INVALID_STATE` there whatever this says.
   * An archived row is not offered again — it is already filed.
   */
  function archivable(task) {
    if (!task || !task.mine) return false;
    if (task.archivedAt !== null) return false;
    if (task.column === "done") return true;
    if (task.stage === "person/accept") return true;
    return task.stage === "blocked" && task.blocker?.reason === "stopped";
  }

  async function create(input) {
    const answer = await api.create(input);
    // The new row is read before the answer returns, so the page that submitted
    // the form renders the task it just created instead of a stale list.
    await refresh();
    return { taskId: String(answer?.taskId ?? ""), sessionId: String(answer?.sessionId ?? "") };
  }

  async function send(taskId, prompt) {
    const task = taskOf(taskId);
    await api.send({ taskId: task.taskId, prompt });
    await refresh();
    return { taskId: task.taskId };
  }

  async function stopTask(taskId) {
    const task = taskOf(taskId);
    await api.stop({ taskId: task.taskId });
    await refresh();
    return { taskId: task.taskId };
  }

  /**
   * File one of this plugin's own tasks away.
   *
   * The refusal this plugin makes is the one the page has to explain before the
   * person presses the button; the app's `INVALID_STATE` (a workspace still
   * holding unpushed work, say) travels back unchanged, because it knows
   * something this plugin cannot.
   */
  async function archive(taskId) {
    const task = taskOf(taskId);
    if (!archivable(task)) {
      throw coded("INVALID_STATE", "this task is not in a state the app lets archive");
    }
    await api.archive({ taskId: task.taskId });
    await refresh();
    return { taskId: task.taskId };
  }

  async function start() {
    if (started) return;
    started = true;
    await refresh();
    scheduleNext();
  }

  function stop() {
    started = false;
    if (timer !== null) clearTimer(timer);
    if (changedTimer !== null) clearTimer(changedTimer);
    timer = null;
    changedTimer = null;
    clients.clear();
  }

  return {
    // Read
    snapshot,
    counts,
    taskOf,
    archivable,
    activeClients,
    cadence,
    // Refresh
    start,
    stop,
    refresh,
    noteStageChange,
    // Write: the four calls that change anything on the host. `stop` is the
    // service's own lifetime, so the task action is named for what it stops.
    create,
    send,
    stopTask,
    archive,
  };
}

module.exports = {
  CHANGED_REFRESH_MS,
  CLIENT_TTL_MS,
  MAX_PAGES,
  PAGE_SIZE,
  POLL_IDLE_MS,
  POLL_OPEN_MS,
  createTaskStore,
};
