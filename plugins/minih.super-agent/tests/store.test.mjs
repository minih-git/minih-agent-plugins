import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const metaFile = require("../lib/meta.js");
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
 * so "the poll slows down when nothing is open" is one assertion instead of a
 * minute of waiting. The store is the only thing under test — no host, no page —
 * which is why the refusals it must produce can be checked at all.
 */

const flush = () => new Promise((resolve) => setImmediate(resolve));

function row(overrides = {}) {
  return {
    taskId: "task-1",
    title: "Fix the flaky test",
    stage: "working",
    origin: "direct",
    pluginId: "minih.super-agent",
    sessionId: "session-1",
    employeeId: "emp-1",
    projectId: null,
    createdAt: 1_000,
    archivedAt: null,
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
  const calls = { list: [], roster: 0, create: [], send: [], stop: [] };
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
        task.taskId === input.taskId ? { ...task, stage: "blocked" } : task,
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
  assert.deepEqual(snapshot.counts, { running: 1, waiting: 0, queued: 0, doneToday: 0 });
  assert.equal(snapshot.refreshedAt, 10_000);
  assert.equal(snapshot.error, null);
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

test("a task that is already over on the first read is not counted as finished today", async () => {
  const h = harness({ tasks: [row({ taskId: "old", stage: "failed" })] });
  await h.store.start();
  assert.deepEqual(h.meta.endings, {});
  assert.equal(h.store.snapshot().counts.doneToday, 0);
  h.store.stop();
});

test("a task this plugin watched end is counted once, at the moment it was seen", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "working" })] });
  await h.store.start();
  h.ledger.tasks = [row({ taskId: "a", stage: "failed" })];
  h.advance(5_000);
  await h.store.refresh();
  assert.deepEqual(h.meta.endings, { a: 15_000 });
  assert.equal(h.store.snapshot().counts.doneToday, 1);
  // A second read of the same ended row must not move the timestamp.
  h.advance(5_000);
  await h.store.refresh();
  assert.deepEqual(h.meta.endings, { a: 15_000 });
  h.store.stop();
});

test("today means this computer's calendar day, so yesterday's ending is not counted", async () => {
  const h = harness({ start: localDay(-1, 23, 59), tasks: [row({ taskId: "a", stage: "working" })] });
  await h.store.start();
  h.setClock(localDay(-1, 23, 59) + 60_000);
  h.ledger.tasks = [row({ taskId: "a", stage: "failed" })];
  await h.store.refresh();
  assert.equal(h.store.snapshot().counts.doneToday, 1, "the ending was seen after midnight");
  h.setClock(localDay(0, 23, 59));
  await h.store.refresh();
  assert.equal(h.store.snapshot().counts.doneToday, 1, "and today still includes it");
  h.setClock(localDay(1, 0, 1));
  await h.store.refresh();
  assert.equal(h.store.snapshot().counts.doneToday, 0, "tomorrow it is yesterday's work");
  h.store.stop();
});

test("tasks:changed moves a card at once and schedules one follow-up read", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "working" })] });
  await h.store.start();
  const reads = h.calls.list.length;
  const timers = h.timers.length;

  h.store.noteStageChange({ taskId: "a", stage: "person/answer" });
  const merged = h.store.snapshot();
  assert.equal(merged.tasks[0].stage, "person/answer");
  assert.equal(merged.tasks[0].column, "waiting");
  assert.equal(merged.counts.waiting, 1);
  assert.equal(h.calls.list.length, reads, "the merge itself reads nothing");
  assert.equal(h.timers.length, timers + 1);
  assert.equal(h.lastTimer.ms, CHANGED_REFRESH_MS);

  // Every further event in the same window joins the read already scheduled.
  h.store.noteStageChange({ taskId: "a", stage: "blocked" });
  h.store.noteStageChange({ taskId: "a", stage: "failed" });
  assert.equal(h.countTimers(CHANGED_REFRESH_MS), 1);
  assert.equal(h.store.snapshot().tasks[0].column, "done");

  await h.fire();
  assert.ok(h.calls.list.length > reads, "the follow-up read ran");
  h.store.stop();
});

test("an unknown task in an event only schedules a read", async () => {
  const h = harness();
  await h.store.start();
  const reads = h.calls.list.length;
  h.store.noteStageChange({ taskId: "never-seen", stage: "working" });
  assert.equal(h.store.snapshot().tasks.length, 1, "nothing is invented for an unknown id");
  assert.equal(h.lastTimer.ms, CHANGED_REFRESH_MS);
  await h.fire();
  assert.equal(h.calls.list.length, reads + 1);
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

test("the poll runs at 15 s while a page is open and at 60 s once nothing is", async () => {
  const h = harness();
  await h.store.start();
  assert.equal(h.lastTimer.ms, POLL_IDLE_MS, "nothing has asked yet");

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
  await assert.rejects(() => h.store.send("ghost", "hello"), (error) => error.code === "NOT_FOUND");
  await assert.rejects(() => h.store.send("", "hello"), (error) => error.code === "INVALID_ARGUMENT");
  assert.deepEqual(h.calls.send, []);
  assert.deepEqual(h.calls.stop, []);

  await h.store.send("mine", "keep going");
  assert.deepEqual(h.calls.send, [{ taskId: "mine", prompt: "keep going" }]);
  await h.store.stopTask("mine");
  assert.deepEqual(h.calls.stop, [{ taskId: "mine" }]);
  h.store.stop();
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

test("a task the ledger drops leaves the snapshot and its ending goes with it", async () => {
  const h = harness({ tasks: [row({ taskId: "a", stage: "working" })] });
  await h.store.start();
  h.ledger.tasks = [row({ taskId: "a", stage: "failed" })];
  await h.store.refresh();
  assert.deepEqual(Object.keys(h.meta.endings), ["a"]);
  h.ledger.tasks = [];
  await h.store.refresh();
  assert.equal(h.store.snapshot().tasks.length, 0);
  assert.deepEqual(h.meta.endings, {});
  h.store.stop();
});
