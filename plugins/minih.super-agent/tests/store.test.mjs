import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const metaFile = require("../lib/meta.js");
const { STAGES } = require("../lib/stages.js");
const {
  CHANGED_REFRESH_MS,
  CLIENT_TTL_MS,
  POLL_IDLE_MS,
  POLL_OPEN_MS,
  createTaskStore,
} = require("../lib/store.js");

/**
 * The resident store, wired to a fake ledger and a fake clock.
 *
 * Nothing here waits for a real minute: the timers are recorded and fired by hand,
 * so "polling went quiet because the event carries the change" is one assertion
 * instead of five minutes of waiting. The store is the only thing under test — no
 * host, no page — which is why the refusals it must produce can be checked at all.
 *
 * The fake ledger speaks the v1.13.0 row: `stageChangedAt` on every task and the
 * card's `waiting` / `blocker` / `result` fields when the task is asking something.
 */

const flush = () => new Promise((resolve) => setImmediate(resolve));

const NOW = 1_700_000_000_000;

function row(overrides = {}) {
  return {
    taskId: "task-1",
    title: "Fix the flaky test",
    stage: "working",
    stageChangedAt: NOW - 60_000,
    origin: "direct",
    pluginId: "minih.super-agent",
    sessionId: "session-1",
    employeeId: "emp-1",
    projectId: null,
    createdAt: 1_000,
    archivedAt: null,
    waiting: [],
    blocker: null,
    result: null,
    ...overrides,
  };
}

function employee(overrides = {}) {
  return {
    employeeId: "emp-1",
    name: "Ada",
    duty: "Builds things",
    projectId: null,
    permissionMode: "accept-edits",
    busy: true,
    openTasks: 1,
    waitingOnYou: 0,
    ...overrides,
  };
}

/** Midnight-to-midnight helper in this machine's own time zone. */
function localDay(offsetDays, hour, minute) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
}

function harness(options = {}) {
  let clock = options.start ?? 10_000;
  const timers = [];
  const cleared = [];
  const calls = { list: [], roster: 0, create: [], send: [], stop: [], archive: [] };
  const ledger = { tasks: options.tasks ?? [row()], employees: options.employees ?? [employee()] };
  /** Rows per page; 0 answers everything in one page without a cursor. */
  const pageSize = options.pageSize ?? 0;

  const api = {
    roster: async () => {
      calls.roster += 1;
      return { employees: ledger.employees };
    },
    list: async (input = {}) => {
      calls.list.push(input);
      if (!pageSize) return { tasks: ledger.tasks, nextCursor: null };
      const offset = Number(input.cursor ?? 0);
      const page = ledger.tasks.slice(offset, offset + pageSize);
      const next = offset + pageSize < ledger.tasks.length ? String(offset + pageSize) : null;
      return { tasks: page, nextCursor: next };
    },
    create: async (input) => {
      calls.create.push(input);
      ledger.tasks = [...ledger.tasks, row({ taskId: "task-new", title: input.title, stage: "queued" })];
      return { taskId: "task-new", sessionId: "session-new" };
    },
    send: async (input) => {
      calls.send.push(input);
      ledger.tasks = ledger.tasks.map((task) =>
        task.taskId === input.taskId ? { ...task, stage: "working" } : task,
      );
    },
    stop: async (input) => {
      calls.stop.push(input);
      ledger.tasks = ledger.tasks.map((task) =>
        task.taskId === input.taskId
          ? { ...task, stage: "blocked", blocker: { reason: "stopped" } }
          : task,
      );
    },
    archive: async (input) => {
      calls.archive.push(input);
      // The app files the row away: archived and still on its stage.
      ledger.tasks = ledger.tasks.map((task) =>
        task.taskId === input.taskId ? { ...task, archivedAt: clock } : task,
      );
    },
  };

  const meta = metaFile.emptyMeta();
  const store = createTaskStore({
    api,
    meta,
    pluginId: "minih.super-agent",
    now: () => clock,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: (handle) => cleared.push(handle),
  });

  return {
    store,
    meta,
    ledger,
    calls,
    timers,
    cleared,
    get lastTimer() {
      return timers[timers.length - 1];
    },
    setClock(value) {
      clock = value;
    },
    advance(ms) {
      clock += ms;
    },
    countTimers(ms) {
      return timers.filter((timer) => timer.ms === ms).length;
    },
    async fire() {
      const timer = timers[timers.length - 1];
      assert.ok(timer, "nothing was scheduled");
      timer.fn();
      await flush();
      await flush();
    },
  };
}

test("the first read builds the snapshot from the roster and the ledger", async () => {
  const h = harness();
  await h.store.start();
  const snapshot = h.store.snapshot();
  assert.equal(snapshot.employees.length, 1);
  assert.equal(snapshot.employees[0].name, "Ada");
  assert.equal(snapshot.tasks.length, 1);
  assert.equal(snapshot.tasks[0].column, "active");
  assert.equal(snapshot.tasks[0].mine, true);
  assert.equal(snapshot.tasks[0].stageChangedAt, NOW - 60_000);
  assert.deepEqual(snapshot.counts, { running: 1, waiting: 0, queued: 0, doneToday: 0 });
  assert.equal(snapshot.refreshedAt, 10_000);
  assert.equal(snapshot.error, null);
  // The stage clock belongs to the app now: this plugin keeps no endings of its own.
  assert.equal("endings" in snapshot, false);
  assert.equal("endings" in h.meta, false);
  h.store.stop();
});

test("every page of the ledger is read, not just the first", async () => {
  const tasks = Array.from({ length: 5 }, (_, index) => row({ taskId: `task-${index}`, createdAt: index }));
  const h = harness({ tasks, pageSize: 2 });
  await h.store.start();
  assert.equal(h.store.snapshot().tasks.length, 5);
  assert.deepEqual(
    h.calls.list.map((call) => call.cursor ?? null),
    [null, "2", "4"],
  );
  h.store.stop();
});

test("a task is counted per the column the board shows it in", async () => {
  const h = harness({
    tasks: [
      row({ taskId: "a", stage: "queued" }),
      row({ taskId: "b", stage: "working" }),
      row({ taskId: "c", stage: "waiting" }),
      row({ taskId: "d", stage: "person/answer" }),
      row({ taskId: "e", stage: "person/accept" }),
      row({ taskId: "f", stage: "blocked" }),
      row({ taskId: "g", stage: "failed" }),
      row({ taskId: "h", stage: "working", archivedAt: 1_500 }),
    ],
  });
  await h.store.start();
  assert.deepEqual(h.store.snapshot().counts, { running: 2, queued: 1, waiting: 3, doneToday: 0 });
  const columns = Object.fromEntries(h.store.snapshot().tasks.map((task) => [task.taskId, task.column]));
  assert.deepEqual(columns, {
    a: "queued",
    b: "active",
    c: "active",
    d: "waiting",
    e: "waiting",
    f: "waiting",
    g: "done",
    h: "done",
  });
  h.store.stop();
});

test("the card's own fields are projected as the app sent them", async () => {
  const question = { question: "Ship the release from main?", options: ["Yes", "No"] };
  const h = harness({
    tasks: [
      row({ taskId: "asks", stage: "person/answer", waiting: [question, { question: "Which branch?", options: ["main"] }] }),
      row({ taskId: "stuck", stage: "blocked", blocker: { reason: "stopped" } }),
      row({ taskId: "review", stage: "person/accept", result: { summary: "Twelve tests fixed." } }),
    ],
  });
  await h.store.start();
  const byId = Object.fromEntries(h.store.snapshot().tasks.map((task) => [task.taskId, task]));
  assert.deepEqual(byId.asks.waiting, [question, { question: "Which branch?", options: ["main"] }]);
  assert.deepEqual(byId.stuck.blocker, { reason: "stopped" });
  assert.deepEqual(byId.review.result, { summary: "Twelve tests fixed." });
  assert.deepEqual(byId.stuck.result, null);
  assert.deepEqual(byId.asks.blocker, null);
  // A malformed entry is dropped rather than rendered as half a question.
  const rough = harness({
    tasks: [row({ stage: "person/answer", waiting: [{ options: ["x"] }, { question: "ok", options: "nope" }, null] })],
  });
  await rough.store.start();
  assert.deepEqual(rough.store.snapshot().tasks[0].waiting, [{ question: "ok", options: [] }]);
  rough.store.stop();
  h.store.stop();
});

test("a row without a stage clock reads as its creation time", async () => {
  const h = harness({ tasks: [row({ stageChangedAt: undefined, createdAt: 4_000 })] });
  await h.store.start();
  assert.equal(h.store.snapshot().tasks[0].stageChangedAt, 4_000);
  h.store.stop();
});

test("finished today is the app's stage clock, not when this plugin first looked", async () => {
  const today = localDay(0, 12, 0);
  const yesterday = localDay(-1, 23, 0);
  const h = harness({
    start: today,
    tasks: [
      row({ taskId: "done-today", stage: "failed", stageChangedAt: today - 60_000 }),
      row({ taskId: "done-yesterday", stage: "failed", stageChangedAt: yesterday }),
      row({ taskId: "working-now", stage: "working", stageChangedAt: today }),
    ],
  });
  // Not one of these was watched by this plugin, and that no longer matters: the
  // clock is the app's own, so the very first read is already right.
  await h.store.start();
  assert.equal(h.store.snapshot().counts.doneToday, 1);
  h.store.stop();
});

test("the count follows an event without reading the ledger again", async () => {
  const today = localDay(0, 9, 0);
  const h = harness({ start: today, tasks: [row({ taskId: "a", stage: "working", stageChangedAt: today - 3_600_000 })] });
  await h.store.start();
  assert.equal(h.store.snapshot().counts.doneToday, 0);
  const reads = h.calls.list.length;

  h.store.noteStageChange({ taskId: "a", stage: "failed", stageChangedAt: today + 1_000 });
  const merged = h.store.snapshot();
  assert.equal(merged.tasks[0].stage, "failed");
  assert.equal(merged.tasks[0].column, "done");
  assert.equal(merged.tasks[0].stageChangedAt, today + 1_000);
  assert.equal(merged.counts.doneToday, 1);
  assert.equal(h.calls.list.length, reads, "a task already on screen needs no read");
  assert.equal(h.countTimers(CHANGED_REFRESH_MS), 0, "and schedules none");
  h.store.stop();
});

test("today means this computer's calendar day for the app's clock too", async () => {
  const start = localDay(-1, 23, 59);
  const h = harness({ start, tasks: [row({ taskId: "a", stage: "working", stageChangedAt: start })] });
  await h.store.start();

  h.setClock(start + 120_000);
  h.store.noteStageChange({ taskId: "a", stage: "failed", stageChangedAt: start + 60_000 });
  assert.equal(h.store.snapshot().counts.doneToday, 1, "the stage moved after midnight");

  h.setClock(localDay(0, 23, 59));
  assert.equal(h.store.snapshot().counts.doneToday, 1, "and today still includes it");

  h.setClock(localDay(1, 0, 1));
  assert.equal(h.store.snapshot().counts.doneToday, 0, "tomorrow it is yesterday's work");
  h.store.stop();
});

test("a stage change for a task on screen is merged and reads nothing unless the stage carries content", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "queued" })] });
  await h.store.start();
  const reads = h.calls.list.length;
  const timers = h.timers.length;
  const next = NOW + 5_000;

  // `queued -> working` says everything the event carries: a stage word.
  h.store.noteStageChange({ taskId: "a", stage: "working", stageChangedAt: next });
  const merged = h.store.snapshot();
  assert.equal(merged.tasks[0].stage, "working");
  assert.equal(merged.tasks[0].column, "active");
  assert.equal(merged.tasks[0].stageChangedAt, next);
  assert.equal(merged.counts.running, 1);
  assert.equal(h.calls.list.length, reads, "the merge itself reads nothing");
  assert.equal(h.timers.length, timers, "and schedules nothing");

  // The same facts twice are not a change.
  const version = merged.version;
  h.store.noteStageChange({ taskId: "a", stage: "working", stageChangedAt: next });
  assert.equal(h.store.snapshot().version, version);
  h.store.stop();
});

test("a stage that carries content is merged at once and then read once", async () => {
  // The three stages whose card shows something the event cannot carry: the
  // merge moves the card immediately, and one read brings the question, the
  // blocker or the summary in behind it.
  for (const [from, to, field, empty] of [
    ["working", "person/answer", "waiting", []],
    ["working", "blocked", "blocker", null],
    ["working", "person/accept", "result", null],
  ]) {
    const h = harness({ tasks: [row({ taskId: "a", stage: from })] });
    await h.store.start();
    const reads = h.calls.list.length;
    const next = NOW + 5_000;

    h.store.noteStageChange({ taskId: "a", stage: to, stageChangedAt: next });
    const merged = h.store.snapshot().tasks[0];
    assert.equal(merged.stage, to, `${to} moves the card at once`);
    assert.deepEqual(merged[field], empty, `${to} shows nothing before the read lands`);
    assert.equal(h.calls.list.length, reads, "the merge still answers from the cache");
    assert.equal(h.countTimers(CHANGED_REFRESH_MS), 1, `${to} schedules one read`);

    // The read is what fills the field in.
    h.ledger.tasks = [
      row({
        taskId: "a",
        stage: to,
        stageChangedAt: next,
        waiting: to === "person/answer" ? [{ question: "Which module?", options: ["All"] }] : [],
        blocker: to === "blocked" ? { reason: "stopped" } : null,
        result: to === "person/accept" ? { summary: "Done, in branch x" } : null,
      }),
    ];
    await h.fire();
    const filled = h.store.snapshot().tasks[0];
    assert.equal(h.calls.list.length, reads + 1);
    if (to === "person/answer") assert.equal(filled.waiting[0].question, "Which module?");
    if (to === "blocked") assert.equal(filled.blocker.reason, "stopped");
    if (to === "person/accept") assert.equal(filled.result.summary, "Done, in branch x");
    h.store.stop();
  }
});

test("leaving a stage that carried content drops what it showed", async () => {
  // `person/answer -> working`: the question was answered, so the card must not
  // keep offering it while the read is on its way.
  const h = harness({
    tasks: [
      row({
        taskId: "a",
        stage: "person/answer",
        waiting: [{ question: "Which module?", options: ["All"] }],
      }),
    ],
  });
  await h.store.start();
  const next = NOW + 5_000;

  h.store.noteStageChange({ taskId: "a", stage: "working", stageChangedAt: next });
  const merged = h.store.snapshot().tasks[0];
  assert.equal(merged.stage, "working");
  assert.deepEqual(merged.waiting, [], "the answered question is gone at once");
  assert.equal(h.countTimers(CHANGED_REFRESH_MS), 1, "and one read follows to be sure");

  h.ledger.tasks = [row({ taskId: "a", stage: "working", stageChangedAt: next })];
  await h.fire();
  assert.deepEqual(h.store.snapshot().tasks[0].waiting, []);
  h.store.stop();
});

test("a stage change between names that carry nothing keeps the other fields as they are", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "waiting" })] });
  await h.store.start();
  const timers = h.timers.length;
  h.store.noteStageChange({ taskId: "a", stage: "working", stageChangedAt: NOW + 1_000 });
  assert.equal(h.timers.length, timers, "queued/working/waiting/failed are the event alone");
  h.store.stop();
});

test("a stage change for an unseen task is read once, however many arrive", async () => {
  const h = harness();
  await h.store.start();
  const reads = h.calls.list.length;
  const timers = h.timers.length;

  h.store.noteStageChange({ taskId: "newcomer", stage: "queued", stageChangedAt: NOW });
  assert.equal(h.store.snapshot().tasks.length, 1, "nothing is invented for an unknown id");
  assert.equal(h.timers.length, timers + 1);
  assert.equal(h.lastTimer.ms, CHANGED_REFRESH_MS);

  // Every further newcomer in the same window joins the read already scheduled.
  h.store.noteStageChange({ taskId: "another", stage: "queued", stageChangedAt: NOW });
  assert.equal(h.countTimers(CHANGED_REFRESH_MS), 1);

  h.ledger.tasks = [row(), row({ taskId: "newcomer", stage: "queued" }), row({ taskId: "another", stage: "queued" })];
  await h.fire();
  assert.equal(h.calls.list.length, reads + 1);
  assert.equal(h.store.snapshot().tasks.length, 3, "the read is what brings the new rows in");
  h.store.stop();
});

test("an event with no task id or no stage changes nothing", async () => {
  const h = harness();
  await h.store.start();
  const timers = h.timers.length;
  h.store.noteStageChange({});
  h.store.noteStageChange({ taskId: "task-1" });
  h.store.noteStageChange(null);
  assert.equal(h.timers.length, timers);
  h.store.stop();
});

test("an event for a task this plugin may not see is merged like any other", async () => {
  // `tasks:changed` reaches every plugin holding `tasks.read`, for every task: the
  // board watches the whole desk, not only the work it started.
  const h = harness({ tasks: [row({ taskId: "theirs", pluginId: null, stage: "working", originalPluginId: null })] });
  await h.store.start();
  h.store.noteStageChange({ taskId: "theirs", stage: "person/answer", stageChangedAt: NOW + 1_000 });
  const task = h.store.snapshot().tasks[0];
  assert.equal(task.stage, "person/answer");
  assert.equal(task.column, "waiting");
  assert.equal(task.mine, false);
  h.store.stop();
});

test("polling is the fallback: 60 s while a page is open, 5 min once nothing is", async () => {
  const h = harness();
  await h.store.start();
  assert.equal(h.lastTimer.ms, POLL_IDLE_MS, "nothing has asked yet");
  assert.equal(POLL_IDLE_MS, 300_000);
  assert.equal(POLL_OPEN_MS, 60_000);

  h.store.snapshot("panel-1");
  await h.fire();
  assert.equal(h.lastTimer.ms, POLL_OPEN_MS, "a page is asking");

  h.store.snapshot("panel-1");
  h.advance(CLIENT_TTL_MS + 1);
  await h.fire();
  assert.equal(h.lastTimer.ms, POLL_IDLE_MS, "the page stopped asking");
  h.store.stop();
});

test("the snapshot answers the drawing rules: order, flags and the two totals", async () => {
  const h = harness({
    tasks: [
      row({ taskId: "old", createdAt: 100, stage: "queued" }),
      row({ taskId: "new", createdAt: 300, stage: "queued" }),
      row({ taskId: "done-old", createdAt: 50, stage: "failed" }),
      row({ taskId: "done-new", createdAt: 200, stage: "failed" }),
    ],
  });
  await h.store.start();
  metaFile.setTaskFlags(h.meta, "new", { priority: "high" });
  const order = h.store.snapshot().tasks.map((task) => task.taskId);
  assert.deepEqual(order, ["new", "old", "done-new", "done-old"], "flagged first, queue oldest first, finished newest first");
  h.store.stop();
});

test("only a task this plugin created can be driven", async () => {
  const h = harness({
    tasks: [row({ taskId: "mine" }), row({ taskId: "theirs", pluginId: null })],
  });
  await h.store.start();
  assert.equal(h.store.snapshot().tasks.find((task) => task.taskId === "theirs").mine, false);

  await assert.rejects(() => h.store.send("theirs", "keep going"), (error) => error.code === "NOT_MINE");
  await assert.rejects(() => h.store.stopTask("theirs"), (error) => error.code === "NOT_MINE");
  await assert.rejects(() => h.store.archive("theirs"), (error) => error.code === "NOT_MINE");
  await assert.rejects(() => h.store.send("ghost", "hello"), (error) => error.code === "NOT_FOUND");
  await assert.rejects(() => h.store.send("", "hello"), (error) => error.code === "INVALID_ARGUMENT");
  assert.deepEqual(h.calls.send, []);
  assert.deepEqual(h.calls.stop, []);
  assert.deepEqual(h.calls.archive, []);

  await h.store.send("mine", "keep going");
  assert.deepEqual(h.calls.send, [{ taskId: "mine", prompt: "keep going" }]);
  await h.store.stopTask("mine");
  assert.deepEqual(h.calls.stop, [{ taskId: "mine" }]);
  h.store.stop();
});

test("archiving is allowed exactly where the app files work away", async () => {
  const h = harness();
  await h.store.start();
  const reasons = [null, "stopped", "error", "delivery", "interrupted", "blocked"];
  const allowed = (stage, mine, reason, archivedAt) =>
    mine === true && archivedAt === null &&
    (stage === "failed" ||
      stage === "person/accept" ||
      (stage === "blocked" && reason === "stopped"));

  for (const stage of STAGES) {
    for (const mine of [true, false]) {
      for (const reason of reasons) {
        const task = {
          taskId: "t",
          stage,
          mine,
          archivedAt: null,
          column: mine && stage === "failed" ? "done" : "waiting",
          blocker: reason === null ? null : { reason },
        };
        assert.equal(
          h.store.archivable(task),
          allowed(stage, mine, reason, null),
          `${stage} / mine=${mine} / blocker=${reason}`,
        );
      }
    }
  }
  // An archived row is already filed: it is not offered again.
  assert.equal(h.store.archivable({ stage: "failed", mine: true, archivedAt: 1, column: "done" }), false);
  // A running task is refused by the app whatever this says, and refused here too.
  assert.equal(h.store.archivable({ stage: "working", mine: true, archivedAt: null, column: "active" }), false);
  assert.equal(h.store.archivable(null), false);
  h.store.stop();
});

test("archiving a task that may be filed calls the app and re-reads the ledger", async () => {
  const h = harness({
    tasks: [
      row({ taskId: "stopped", stage: "blocked", blocker: { reason: "stopped" } }),
      row({ taskId: "review", stage: "person/accept", result: { summary: "Done." } }),
      row({ taskId: "running", stage: "working" }),
    ],
  });
  await h.store.start();
  const reads = h.calls.list.length;

  const answer = await h.store.archive("stopped");
  assert.deepEqual(answer, { taskId: "stopped" });
  assert.deepEqual(h.calls.archive, [{ taskId: "stopped" }]);
  assert.ok(h.calls.list.length >= reads + 1, "the row is re-read after the app files it");

  await h.store.archive("review");
  assert.deepEqual(h.calls.archive, [{ taskId: "stopped" }, { taskId: "review" }]);

  await assert.rejects(() => h.store.archive("running"), (error) => error.code === "INVALID_STATE");
  assert.equal(h.calls.archive.length, 2);
  h.store.stop();
});

test("a refusal from the app during archive keeps its own code", async () => {
  const h = harness({ tasks: [row({ taskId: "review", stage: "person/accept" })] });
  await h.store.start();
  h.store.stop();
  const failing = createTaskStore({
    api: {
      roster: async () => ({ employees: [employee()] }),
      list: async () => ({ tasks: [row({ taskId: "review", stage: "person/accept" })], nextCursor: null }),
      archive: async () => {
        throw Object.assign(new Error("the workspace still holds unpushed work"), { code: "INVALID_STATE" });
      },
    },
    meta: metaFile.emptyMeta(),
    pluginId: "minih.super-agent",
    now: () => NOW,
    setTimer: () => 1,
    clearTimer: () => undefined,
  });
  await failing.start();
  await assert.rejects(() => failing.archive("review"), (error) => {
    assert.equal(error.code, "INVALID_STATE");
    assert.match(error.message, /unpushed/);
    return true;
  });
  failing.stop();
});

test("creating a task reads the ledger before it answers, so the form's row exists", async () => {
  const h = harness({ tasks: [] });
  await h.store.start();
  const created = await h.store.create({
    employeeId: "emp-1",
    title: "Ship it",
    prompt: "Details",
    maxPermission: "accept-edits",
  });
  assert.deepEqual(created, { taskId: "task-new", sessionId: "session-new" });
  assert.deepEqual(h.calls.create[0], {
    employeeId: "emp-1",
    title: "Ship it",
    prompt: "Details",
    maxPermission: "accept-edits",
  });
  assert.deepEqual(
    h.store.snapshot().tasks.map((task) => task.taskId),
    ["task-new"],
  );
  h.store.stop();
});

test("a failing read is reported in the snapshot instead of thrown", async () => {
  const failing = createTaskStore({
    api: {
      roster: async () => {
        throw Object.assign(new Error("the app is not answering"), { code: "TIMEOUT" });
      },
      list: async () => ({ tasks: [], nextCursor: null }),
    },
    meta: metaFile.emptyMeta(),
    pluginId: "minih.super-agent",
    now: () => 1,
    setTimer: () => 1,
    clearTimer: () => undefined,
  });
  await failing.start();
  assert.deepEqual(failing.snapshot().error, { code: "TIMEOUT", message: "the app is not answering" });
  assert.equal(failing.snapshot().tasks.length, 0);
  failing.stop();
});

test("stopping clears the timers and schedules nothing more", async () => {
  const h = harness();
  await h.store.start();
  const timers = h.timers.length;
  h.store.stop();
  assert.ok(h.cleared.length >= 1, "the pending timer is cleared");
  await h.fire();
  assert.equal(h.timers.length, timers, "a fired timer after stop does not reschedule itself");
  assert.deepEqual(h.store.activeClients(), []);
});

test("a task the ledger drops leaves the snapshot", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "working" })] });
  await h.store.start();
  h.ledger.tasks = [];
  await h.store.refresh();
  assert.equal(h.store.snapshot().tasks.length, 0);
  h.store.stop();
});
