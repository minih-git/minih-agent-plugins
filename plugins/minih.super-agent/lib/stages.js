"use strict";

/**
 * The host's stage vocabulary, and the four columns the board shows it in.
 *
 * The host owns seven stages (`crates/host-core/src/tasks.rs`, `STAGES`) and a
 * plugin cannot invent an eighth. The board groups them so a person reads four
 * states instead of seven: one queue, one "in flight", one "waiting for me", one
 * finished. `waiting` stays in flight because it is working on something else,
 * and gets its own mark on the card; `blocked` counts as waiting for the person
 * because that is the only thing that moves it.
 *
 * Nothing here formats a sentence: the labels live in the view's own string
 * table, and this file only decides which column a stage belongs to.
 */

/** Every stage the host may report, in the order the board reads them. */
const STAGES = [
  "queued",
  "working",
  "waiting",
  "person/answer",
  "person/accept",
  "blocked",
  "failed",
];

/** The board's columns, left to right. */
const COLUMNS = ["queued", "active", "waiting", "done"];

/** Stages that count as "running" in the overview numbers and the orb. */
const RUNNING_STAGES = ["working", "waiting"];

/** Stages that count as "waiting on you". */
const WAITING_ON_YOU_STAGES = ["person/answer", "person/accept", "blocked"];

const STAGE_COLUMN = {
  queued: "queued",
  working: "active",
  // Waiting for another task to finish or hand over: still on its way.
  waiting: "active",
  "person/answer": "waiting",
  "person/accept": "waiting",
  // Blocked, interrupted, or stopped by hand: all of them need the person.
  blocked: "waiting",
  failed: "done",
};

/**
 * True when this task is over.
 *
 * Archived wins over stage: the person filed it away, so it belongs in the
 * finished column whatever the stage says. `failed` is over without being
 * archived — the ledger keeps it for its error, not for its work.
 */
function isEnded(task) {
  if (!task) return false;
  if (task.archivedAt !== null && task.archivedAt !== undefined) return true;
  return task.stage === "failed";
}

/**
 * The column this task belongs in, or `null` for a row this file does not know.
 *
 * An unknown stage is not guessed at: the host has never reported one, and
 * inventing a column for it would hide a real task. The store keeps such a task
 * in the snapshot with `column: null` and the board drops it, so the count and
 * the list stay honest about what they do not understand.
 */
function columnOf(task) {
  if (isEnded(task)) return "done";
  return STAGE_COLUMN[task?.stage] ?? null;
}

module.exports = {
  COLUMNS,
  RUNNING_STAGES,
  STAGES,
  STAGE_COLUMN,
  WAITING_ON_YOU_STAGES,
  columnOf,
  isEnded,
};
