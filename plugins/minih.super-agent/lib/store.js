"use strict";

/**
 * The one place task state lives: a resident service that keeps a snapshot of
 * the app's redacted task ledger and answers every page from it.
 *
 * Three rules shape this file.
 *
 * 1. The app owns the truth. Nothing here writes a task row anywhere: the
 *    snapshot is rebuilt from `pi.tasks.list` on every refresh, and a stage
 *    change that arrives as an event is merged into the cached row, then
 *    confirmed by the next refresh.
 * 2. The pages never poll the app. A page or the orb asks this store for a
 *    snapshot and nothing else, so the number of open surfaces does not multiply
 *    the load on the host. The store reads the ledger every 15 seconds while
 *    something is open and every 60 seconds when nothing is — a page counts as
 *    open for 30 seconds after its last request, so a closed page needs no
 *    unload hook to be noticed.
 * 3. Only a task this plugin created can be driven. `send` and `stop` check
 *    that here and the host checks it again, because the second check is the one
 *    that counts.
 */

const stages = require("./stages");
const metaFile = require("./meta");
const { coded } = require("./errors");

/** Ledger poll interval while a page or the orb is open. */
const POLL_OPEN_MS = 15_000;
/** Ledger poll interval once nothing has asked for 30 seconds. */
const POLL_IDLE_MS = 60_000;
/** How long a page counts as open after its last snapshot request. */
const CLIENT_TTL_MS = 30_000;
/** How soon a confirmed stage change is followed by a full refresh. */
const CHANGED_REFRESH_MS = 1_500;
/** `tasks.list` clamps one page to this many rows. */
const PAGE_SIZE = 200;
/** Hard stop on paging: 2,000 rows is far past any single plugin's quota. */
const MAX_PAGES = 10;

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
  /** Tasks this plugin has seen before they ended; the rest were over already. */
  const everOpen = new Set();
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

  /** Where a row goes on the board, from the host's stage vocabulary. */
  function project(row) {
    return {
      taskId: String(row?.taskId ?? ""),
      title: String(row?.title ?? ""),
      stage: String(row?.stage ?? ""),
      column: stages.columnOf(row),
      origin: row?.origin === "steward" ? "steward" : "direct",
      pluginId: typeof row?.pluginId === "string" ? row.pluginId : null,
      sessionId: typeof row?.sessionId === "string" ? row.sessionId : "",
      employeeId: typeof row?.employeeId === "string" ? row.employeeId : "",
      projectId: typeof row?.projectId === "number" ? row.projectId : null,
      createdAt: Number.isFinite(row?.createdAt) ? row.createdAt : 0,
      archivedAt: Number.isFinite(row?.archivedAt) ? row.archivedAt : null,
      mine: row?.pluginId === pluginId,
    };
  }

  function sameRow(a, b) {
    if (!a || !b) return false;
    for (const key of Object.keys(b)) {
      if (a[key] !== b[key]) return false;
    }
    return true;
  }

  /**
   * Merge one ledger read into the cache, and note the endings it produced.
   *
   * A task that is already over the first time this plugin sees it is left out
   * of `endings`: this plugin did not watch it finish, and counting the whole
   * back catalogue on install day would make "finished today" a lie.
   */
  function mergeRows(rows) {
    let changed = false;
    for (const row of rows) {
      const next = project(row);
      if (!next.taskId) continue;
      const previous = tasks.get(next.taskId);
      if (!sameRow(previous, next)) changed = true;
      tasks.set(next.taskId, next);
      if (next.column === "done") {
        if (!meta.endings[next.taskId] && everOpen.has(next.taskId)) {
          metaFile.recordEnding(meta, next.taskId, now());
          changed = true;
        }
      } else {
        everOpen.add(next.taskId);
      }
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
    // The ledger is authoritative: a task it no longer lists is gone from here
    // too, along with the ending recorded for it.
    const live = new Set(rows.map((row) => String(row?.taskId ?? "")).filter(Boolean));
    for (const taskId of [...tasks.keys()]) {
      if (!live.has(taskId)) {
        tasks.delete(taskId);
        everOpen.delete(taskId);
      }
    }
    metaFile.pruneEndings(meta, live, now());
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

  /** A confirmed stage change is merged now, and the ledger is read shortly after. */
  function noteStageChange(event) {
    const taskId = typeof event?.taskId === "string" ? event.taskId : "";
    const stage = typeof event?.stage === "string" ? event.stage : "";
    if (!taskId || !stage) return;
    const current = tasks.get(taskId);
    if (current && current.stage !== stage) {
      const next = { ...current, stage, column: stages.columnOf({ stage, archivedAt: current.archivedAt }) };
      if (next.column === "done") {
        if (!meta.endings[taskId] && everOpen.has(taskId)) metaFile.recordEnding(meta, taskId, now());
      } else {
        everOpen.add(taskId);
      }
      tasks.set(taskId, next);
      version += 1;
    }
    // `tasks:changed` carries only `{ taskId, stage }`: the moment a task ended,
    // its `archivedAt`, its title and everything else still need one read.
    if (changedTimer !== null) return;
    changedTimer = setTimer(() => {
      changedTimer = null;
      void refresh();
    }, CHANGED_REFRESH_MS);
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

  function counts() {
    let running = 0;
    let waiting = 0;
    let queued = 0;
    for (const task of tasks.values()) {
      if (task.column === "active") running += 1;
      else if (task.column === "waiting") waiting += 1;
      else if (task.column === "queued") queued += 1;
    }
    const today = now();
    let doneToday = 0;
    for (const at of Object.values(meta.endings)) {
      if (sameLocalDay(at, today)) doneToday += 1;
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
      endings: meta.endings,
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
    activeClients,
    cadence,
    // Refresh
    start,
    stop,
    refresh,
    noteStageChange,
    // Write: the only three calls that change anything on the host. `stop` is the
    // service's own lifetime, so the task action is named for what it stops.
    create,
    send,
    stopTask,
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
