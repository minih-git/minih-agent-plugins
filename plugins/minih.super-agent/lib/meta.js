"use strict";

/**
 * What this plugin keeps of its own, and what it deliberately does not.
 *
 * The app's task ledger is the only record of a task: its title, stage, ids and
 * timestamps come from there on every read. This file holds the four things the
 * ledger has no field for and that belong to the person using the plugin:
 *
 *   draft     the dispatch form as it was left, so a reload does not eat it
 *   tasks     a highlight flag and a one-line note per task id
 *   columns   which board columns are collapsed
 *   endings   when this plugin first saw a task end, which is the only way it
 *             can say "finished today" — the task row has `createdAt` and
 *             `archivedAt`, no completion time
 *
 * `endings` is an approximation and the page says so: a task that ended while
 * the app was closed was never seen ending, and a task that was already over
 * when this plugin first ran is not counted at all. Recording every
 * already-finished task on first sight would claim work this plugin never
 * watched. The file stays small: bounded string lengths, at most 500 task
 * entries, and endings older than a week are dropped.
 */

const FILE = "super-agent.json";
const VERSION = 1;

/** A draft older than this is no longer something a teardown would destroy. */
const DRAFT_ACTIVE_MS = 24 * 60 * 60 * 1000;
const ENDING_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const LIMITS = {
  title: 200,
  prompt: 100_000,
  note: 280,
  employeeId: 256,
  projectId: 32,
  taskId: 256,
  taskEntries: 500,
  columns: 8,
};

const MAX_PERMISSIONS = ["read-only", "accept-edits"];

function text(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function optionalId(value) {
  return typeof value === "string" && value && value.length <= LIMITS.employeeId ? value : "";
}

/** `projectId` is a number on the task row and in `tasks.create`. */
function optionalProjectId(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function emptyMeta() {
  return { version: VERSION, draft: null, tasks: {}, columns: {}, endings: {} };
}

/**
 * Read a stored file into the shape the rest of the plugin assumes.
 *
 * Anything unreadable is dropped rather than repaired by guessing: a corrupt
 * note costs a note, while a guessed draft could be sent to the wrong employee.
 */
function normalizeMeta(raw) {
  const meta = emptyMeta();
  if (!raw || typeof raw !== "object") return meta;

  const draft = raw.draft;
  if (draft && typeof draft === "object") {
    const candidate = {
      employeeId: optionalId(draft.employeeId),
      title: text(draft.title, LIMITS.title),
      prompt: text(draft.prompt, LIMITS.prompt),
      projectId: optionalProjectId(draft.projectId),
      maxPermission: MAX_PERMISSIONS.includes(draft.maxPermission)
        ? draft.maxPermission
        : "accept-edits",
      savedAt: Number.isFinite(draft.savedAt) ? draft.savedAt : 0,
    };
    // A draft with nothing typed into it is not a draft: it is the empty form.
    // Whitespace counts as nothing, because a field somebody tabbed through is
    // not an instruction waiting to be sent.
    if (candidate.title.trim() || candidate.prompt.trim()) meta.draft = candidate;
  }

  if (raw.tasks && typeof raw.tasks === "object") {
    for (const [taskId, value] of Object.entries(raw.tasks)) {
      if (!taskId || taskId.length > LIMITS.taskId || !value || typeof value !== "object") continue;
      const entry = {};
      if (value.priority === "high") entry.priority = "high";
      const note = text(value.note, LIMITS.note);
      if (note) entry.note = note;
      if (!entry.priority && !entry.note) continue;
      // The write time is what `pruneTaskEntries` sorts by, so dropping it here
      // would make a restart forget which notes were the recent ones.
      if (Number.isFinite(value.updatedAt)) entry.updatedAt = value.updatedAt;
      meta.tasks[taskId] = entry;
    }
  }

  if (raw.columns && typeof raw.columns === "object") {
    for (const [column, collapsed] of Object.entries(raw.columns)) {
      if (typeof collapsed !== "boolean") continue;
      if (Object.keys(meta.columns).length >= LIMITS.columns) break;
      meta.columns[column] = collapsed;
    }
  }

  if (raw.endings && typeof raw.endings === "object") {
    for (const [taskId, at] of Object.entries(raw.endings)) {
      if (!taskId || taskId.length > LIMITS.taskId || !Number.isFinite(at) || at <= 0) continue;
      meta.endings[taskId] = at;
    }
  }

  return meta;
}

/** The form as the page should refill it, or `null` when there is nothing saved. */
function readDraft(meta) {
  return meta?.draft ? { ...meta.draft } : null;
}

function writeDraft(meta, draft, now = Date.now()) {
  if (!draft || typeof draft !== "object") {
    meta.draft = null;
    return meta;
  }
  const next = {
    employeeId: optionalId(draft.employeeId),
    title: text(draft.title, LIMITS.title),
    prompt: text(draft.prompt, LIMITS.prompt),
    projectId: optionalProjectId(draft.projectId),
    maxPermission: MAX_PERMISSIONS.includes(draft.maxPermission) ? draft.maxPermission : "accept-edits",
    savedAt: now,
  };
  meta.draft = next.title.trim() || next.prompt.trim() ? next : null;
  return meta;
}

/**
 * True while the draft is something a teardown would actually destroy.
 *
 * Asked by `onActiveWork`, which must be side-effect free: this only reads. A
 * draft left for more than a day stops counting — an uninstall a week later
 * should not be blocked by one abandoned sentence.
 */
function hasActiveDraft(meta, now = Date.now()) {
  const draft = meta?.draft;
  if (!draft) return false;
  if (!String(draft.title ?? "").trim() && !String(draft.prompt ?? "").trim()) return false;
  return now - (draft.savedAt ?? 0) <= DRAFT_ACTIVE_MS;
}

function setTaskFlags(meta, taskId, flags, now = Date.now()) {
  if (!taskId || typeof taskId !== "string" || taskId.length > LIMITS.taskId) return meta;
  const entry = { ...(meta.tasks[taskId] ?? {}) };
  if (flags && "priority" in flags) {
    if (flags.priority === "high") entry.priority = "high";
    else delete entry.priority;
  }
  if (flags && "note" in flags) {
    const note = text(flags.note, LIMITS.note);
    if (note) entry.note = note;
    else delete entry.note;
  }
  if (entry.priority || entry.note) {
    entry.updatedAt = now;
    meta.tasks[taskId] = entry;
  } else {
    delete meta.tasks[taskId];
  }
  pruneTaskEntries(meta);
  return meta;
}

/** Keep at most `LIMITS.taskEntries` flags, dropping the least recently touched. */
function pruneTaskEntries(meta) {
  const entries = Object.entries(meta.tasks);
  if (entries.length <= LIMITS.taskEntries) return meta;
  entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
  meta.tasks = Object.fromEntries(entries.slice(0, LIMITS.taskEntries));
  return meta;
}

function setColumnCollapsed(meta, column, collapsed) {
  if (typeof column !== "string" || !column) return meta;
  if (Object.keys(meta.columns).length >= LIMITS.columns && !(column in meta.columns)) return meta;
  if (collapsed) meta.columns[column] = true;
  else delete meta.columns[column];
  return meta;
}

/**
 * Record the moment this plugin first saw a task end, once.
 *
 * Called with the tasks from a refresh; a task already over on its first
 * appearance is skipped by the caller, which is what keeps "finished today"
 * from counting the whole back catalogue on install day.
 */
function recordEnding(meta, taskId, now = Date.now()) {
  if (!taskId || meta.endings[taskId]) return meta;
  meta.endings[taskId] = now;
  return meta;
}

/** Drop endings the ledger no longer has, and any older than a week. */
function pruneEndings(meta, liveTaskIds, now = Date.now()) {
  const live = liveTaskIds ? new Set(liveTaskIds) : null;
  for (const [taskId, at] of Object.entries(meta.endings)) {
    if (now - at > ENDING_KEEP_MS) delete meta.endings[taskId];
    else if (live && !live.has(taskId)) delete meta.endings[taskId];
  }
  return meta;
}

module.exports = {
  DRAFT_ACTIVE_MS,
  ENDING_KEEP_MS,
  FILE,
  LIMITS,
  MAX_PERMISSIONS,
  VERSION,
  emptyMeta,
  hasActiveDraft,
  normalizeMeta,
  pruneEndings,
  pruneTaskEntries,
  readDraft,
  recordEnding,
  setColumnCollapsed,
  setTaskFlags,
  writeDraft,
};
