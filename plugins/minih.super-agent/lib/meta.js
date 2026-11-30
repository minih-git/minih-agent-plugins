"use strict";

/**
 * What this plugin keeps of its own, and what it deliberately does not.
 *
 * The app's task ledger is the only record of a task: its title, stage, ids and
 * timings come from there on every read. This file holds the three things the
 * ledger has no field for and that belong to the person using the plugin:
 *
 *   draft     the dispatch form as it was left, so a reload does not eat it
 *   tasks     a highlight flag and a one-line note per task id
 *   columns   which board columns are collapsed
 *
 * 0.1.0 also kept `endings` — when it first saw each task end — because that was
 * the only way it could say "finished today". Desktop v1.13.0 puts the stage
 * clock on the task row itself (`stageChangedAt`), so the count comes from the
 * app now and this file no longer has an opinion about time. A file written by
 * 0.1.0 still carries the key; it is dropped here, on the next write, without a
 * migration step: nothing reads it and nothing depends on it.
 *
 * The file stays small: bounded string lengths, at most 500 task entries.
 */

const FILE = "super-agent.json";
const VERSION = 1;

/** A draft older than this is no longer something a teardown would destroy. */
const DRAFT_ACTIVE_MS = 24 * 60 * 60 * 1000;

const LIMITS = {
  title: 200,
  prompt: 100_000,
  note: 280,
  employeeId: 256,
  projectId: 32,
  taskId: 256,
  taskEntries: 500,
  columns: 8,
  // 0.3.0's one-sentence box: the sentence that produced the form is kept with
  // it, at the same bound the plugin process accepts.
  quick: 2000,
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
  return { version: VERSION, draft: null, tasks: {}, columns: {} };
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
      quick: text(draft.quick, LIMITS.quick),
      savedAt: Number.isFinite(draft.savedAt) ? draft.savedAt : 0,
    };
    // A draft with nothing typed into it is not a draft: it is the empty form.
    // Whitespace counts as nothing, because a field somebody tabbed through is
    // not an instruction waiting to be sent. The one-sentence box counts as
    // something typed, so a sentence whose card has not arrived yet survives.
    if (candidate.title.trim() || candidate.prompt.trim() || candidate.quick.trim()) meta.draft = candidate;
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
  // Nothing else is read: an `endings` key from 0.1.0 is simply not copied into
  // the shape this version writes back.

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
    quick: text(draft.quick, LIMITS.quick),
    savedAt: now,
  };
  meta.draft =
    next.title.trim() || next.prompt.trim() || next.quick.trim() ? next : null;
  return meta;
}

/**
 * Whether a stored draft holds anything a person typed.
 *
 * The one-sentence box counts: a sentence whose card has not arrived yet is work
 * in progress, and a reload should not eat it.
 */
function hasTypedDraft(draft) {
  if (!draft || typeof draft !== "object") return false;
  return Boolean(
    String(draft.title ?? "").trim() ||
      String(draft.prompt ?? "").trim() ||
      String(draft.quick ?? "").trim(),
  );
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
  if (!hasTypedDraft(draft)) return false;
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

module.exports = {
  DRAFT_ACTIVE_MS,
  FILE,
  LIMITS,
  MAX_PERMISSIONS,
  VERSION,
  emptyMeta,
  hasActiveDraft,
  normalizeMeta,
  pruneTaskEntries,
  readDraft,
  setColumnCollapsed,
  setTaskFlags,
  writeDraft,
};
