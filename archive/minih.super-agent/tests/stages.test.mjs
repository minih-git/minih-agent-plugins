import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const stages = require("../lib/stages.js");

/**
 * The board's columns, held to the host's stage vocabulary.
 *
 * `crates/host-core/src/tasks.rs` publishes seven stages and refuses an eighth, so
 * every one of them has to land in exactly one column — a stage the board forgot
 * would be a task nobody can see. The three cases that are easy to get wrong are
 * here on purpose: `waiting` is in flight, `blocked` waits on the person, and an
 * archived task is finished whatever stage it stopped in.
 */

test("the seven host stages are the seven this plugin knows", () => {
  const host = ["person/answer", "person/accept", "blocked", "failed", "queued", "waiting", "working"];
  assert.deepEqual([...stages.STAGES].sort(), [...host].sort());
  assert.equal(stages.STAGES.length, 7);
  // The column map has no key the host cannot report, and no gap.
  assert.deepEqual(Object.keys(stages.STAGE_COLUMN).sort(), [...host].sort());
});

test("every stage lands in exactly one column", () => {
  assert.equal(stages.columnOf({ stage: "queued", archivedAt: null }), "queued");
  assert.equal(stages.columnOf({ stage: "working", archivedAt: null }), "active");
  assert.equal(stages.columnOf({ stage: "waiting", archivedAt: null }), "active");
  assert.equal(stages.columnOf({ stage: "person/answer", archivedAt: null }), "waiting");
  assert.equal(stages.columnOf({ stage: "person/accept", archivedAt: null }), "waiting");
  assert.equal(stages.columnOf({ stage: "blocked", archivedAt: null }), "waiting");
  assert.equal(stages.columnOf({ stage: "failed", archivedAt: null }), "done");
  for (const stage of stages.STAGES) {
    assert.ok(stages.COLUMNS.includes(stages.columnOf({ stage, archivedAt: null })), stage);
  }
});

test("archiving wins over the stage a task stopped in", () => {
  assert.equal(stages.isEnded({ stage: "working", archivedAt: 1700 }), true);
  assert.equal(stages.columnOf({ stage: "failed", archivedAt: 1700 }), "done");
  assert.equal(stages.columnOf({ stage: "person/answer", archivedAt: 1700 }), "done");
  assert.equal(stages.isEnded({ stage: "working", archivedAt: null }), false);
});

test("a stage this plugin does not know is not guessed at", () => {
  assert.equal(stages.columnOf({ stage: "inventing", archivedAt: null }), null);
  assert.equal(stages.columnOf({}), null);
  assert.equal(stages.columnOf(null), null);
});

test("the two totals the person reads are the columns they mean", () => {
  // "Running" is the in-flight column, and "waiting on you" is the column that
  // needs a person: the orb and the overview both read these two lists.
  assert.deepEqual(stages.RUNNING_STAGES, ["working", "waiting"]);
  assert.deepEqual(stages.WAITING_ON_YOU_STAGES, ["person/answer", "person/accept", "blocked"]);
  for (const stage of stages.RUNNING_STAGES) {
    assert.equal(stages.columnOf({ stage, archivedAt: null }), "active");
  }
  for (const stage of stages.WAITING_ON_YOU_STAGES) {
    assert.equal(stages.columnOf({ stage, archivedAt: null }), "waiting");
  }
});
