import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const meta = require("../lib/meta.js");

/**
 * The plugin's own file, held to what it promises not to hold.
 *
 * Two things matter here and are checked below: nothing unusable survives a read
 * (a corrupt draft must not become a task sent to the wrong employee), and the
 * file cannot grow without bound (one entry per task the person annotated is fine,
 * every task ever seen is not).
 */

test("an empty or foreign file reads as an empty one", () => {
  for (const raw of [null, undefined, 3, "x", [], {}]) {
    assert.deepEqual(meta.normalizeMeta(raw), meta.emptyMeta());
  }
});

test("a draft keeps its fields and loses anything that is not one", () => {
  const read = meta.normalizeMeta({
    draft: {
      employeeId: "emp-1",
      title: "Fix the build",
      prompt: "Start with the flaky test",
      projectId: 7,
      maxPermission: "auto",
      savedAt: 1700,
    },
  });
  assert.equal(read.draft.employeeId, "emp-1");
  assert.equal(read.draft.title, "Fix the build");
  assert.equal(read.draft.projectId, 7);
  // `auto` is never requested by this plugin, so a stored one is not trusted.
  assert.equal(read.draft.maxPermission, "accept-edits");
  assert.equal(read.draft.savedAt, 1700);
});

test("an empty draft is no draft at all", () => {
  assert.equal(meta.normalizeMeta({ draft: { employeeId: "emp-1", title: "", prompt: "" } }).draft, null);
  const written = meta.emptyMeta();
  meta.writeDraft(written, { employeeId: "emp-1", title: "  ", prompt: "" }, 100);
  assert.equal(written.draft, null);
  meta.writeDraft(written, { employeeId: "emp-1", title: "Do it", prompt: "p" }, 100);
  assert.equal(written.draft.title, "Do it");
  meta.writeDraft(written, null, 100);
  assert.equal(written.draft, null);
});

test("a draft stops counting as unsaved work after a day", () => {
  const held = meta.emptyMeta();
  meta.writeDraft(held, { employeeId: "emp-1", title: "Half typed", prompt: "" }, 1_000);
  assert.equal(meta.hasActiveDraft(held, 1_000 + 60_000), true);
  assert.equal(meta.hasActiveDraft(held, 1_000 + meta.DRAFT_ACTIVE_MS + 1), false);
  assert.equal(meta.hasActiveDraft(meta.emptyMeta(), 1_000), false);
});

test("flags are one highlight and one short note per task", () => {
  const held = meta.emptyMeta();
  meta.setTaskFlags(held, "task-1", { priority: "high" }, 10);
  assert.deepEqual(held.tasks["task-1"].priority, "high");
  meta.setTaskFlags(held, "task-1", { note: "x".repeat(400) }, 11);
  assert.equal(held.tasks["task-1"].note.length, meta.LIMITS.note);
  // Clearing both removes the entry instead of leaving an empty object behind.
  meta.setTaskFlags(held, "task-1", { priority: null, note: "" }, 12);
  assert.equal("task-1" in held.tasks, false);
});

test("at most five hundred annotated tasks are kept, newest first", () => {
  const held = meta.emptyMeta();
  for (let index = 0; index < meta.LIMITS.taskEntries + 20; index += 1) {
    meta.setTaskFlags(held, `task-${index}`, { note: `n${index}` }, index + 1);
  }
  assert.equal(Object.keys(held.tasks).length, meta.LIMITS.taskEntries);
  assert.ok("task-519" in held.tasks, "the newest note survives");
  assert.equal("task-0" in held.tasks, false);
});

test("a file from 0.1.0 still reads: its `endings` key is ignored, not repaired", () => {
  const old = {
    version: 1,
    draft: { employeeId: "emp-1", title: "Half typed", prompt: "", savedAt: 1_000 },
    tasks: { "task-1": { priority: "high", updatedAt: 2_000 } },
    columns: { done: true },
    endings: { "task-1": 1_500, "task-2": 1_600 },
  };
  const read = meta.normalizeMeta(old);
  assert.equal(read.draft.title, "Half typed");
  assert.equal(read.tasks["task-1"].priority, "high");
  assert.equal(read.columns.done, true);
  // The app now says when a stage moved, so nothing carries the old key forward.
  assert.equal("endings" in read, false);
  assert.equal(JSON.stringify(read).includes("endings"), false);
});

test("collapsed columns round-trip and are bounded", () => {
  const held = meta.emptyMeta();
  meta.setColumnCollapsed(held, "queued", true);
  meta.setColumnCollapsed(held, "done", true);
  assert.deepEqual(held.columns, { queued: true, done: true });
  meta.setColumnCollapsed(held, "queued", false);
  assert.deepEqual(held.columns, { done: true });
  for (let index = 0; index < 20; index += 1) meta.setColumnCollapsed(held, `c${index}`, true);
  assert.ok(Object.keys(held.columns).length <= meta.LIMITS.columns);
});

test("a stored file survives a round trip through JSON", () => {
  const held = meta.emptyMeta();
  meta.writeDraft(held, { employeeId: "emp-1", title: "T", prompt: "P", projectId: 3 }, 42);
  meta.setTaskFlags(held, "task-1", { priority: "high", note: "watch this" }, 43);
  meta.setColumnCollapsed(held, "waiting", true);
  assert.deepEqual(meta.normalizeMeta(JSON.parse(JSON.stringify(held))), held);
});
