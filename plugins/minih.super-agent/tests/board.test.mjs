import assert from "node:assert/strict";
import { test } from "node:test";

import { install } from "./helpers/dom-shim.mjs";
import { strings } from "../view/strings.js";
import * as board from "../view/board.js";

/**
 * The board, run for real against a stand-in for the browser.
 *
 * A card is the surface people act through, so the parts worth pinning are the
 * ones a screenshot cannot prove: what a card says about a task that is asking
 * something, which buttons exist and which are disabled, and exactly what a click
 * sends over the bridge. The plugin answers are stubbed; nothing here is the
 * plugin process itself, which `panel.test.mjs` covers.
 */

const t = strings("en");

/** A snapshot shaped exactly like the one `lib/store.js` answers with. */
function snapshot(tasks, overrides = {}) {
  return {
    pluginId: "minih.super-agent",
    version: 1,
    generatedAt: 1_700_000_000_000,
    refreshedAt: 1_700_000_000_000,
    error: null,
    counts: { running: 0, waiting: 0, queued: 0, doneToday: 0 },
    employees: [{ employeeId: "emp-1", name: "Ada", duty: "", busy: true, openTasks: 1, waitingOnYou: 0 }],
    tasks,
    flags: {},
    columns: {},
    draft: null,
    cadenceMs: 60_000,
    ...overrides,
  };
}

function task(overrides = {}) {
  return {
    taskId: "task-1",
    title: "Fix the flaky test",
    stage: "working",
    stageChangedAt: Date.now() - 12 * 60_000,
    column: "active",
    origin: "direct",
    pluginId: "minih.super-agent",
    sessionId: "session-1",
    employeeId: "emp-1",
    projectId: null,
    createdAt: Date.now() - 3_600_000,
    archivedAt: null,
    waiting: [],
    blocker: null,
    result: null,
    mine: true,
    ...overrides,
  };
}

/**
 * A board with one snapshot rendered, and a record of every call it made.
 *
 * `openSession` and `openView` are the host's page jump, not a plugin channel, so
 * they are recorded separately: a page that forwarded them to the plugin would
 * pass every other assertion here and fail nothing at all.
 */
function boardWith(tasks, options = {}) {
  const root = install();
  const calls = [];
  const jumps = [];
  const surface = board.create(root);
  surface.render(snapshot(tasks, options.snapshot), {
    locale: "en",
    t,
    describe: (error) => `code:${error?.code ?? "UNKNOWN"}`,
    call: async (channel, payload) => {
      calls.push({ channel, payload });
      if (options.fail?.(channel, payload)) {
        throw Object.assign(new Error("refused"), { code: options.fail(channel, payload) });
      }
      return { ok: true };
    },
    clientId: "test",
    refresh: async () => undefined,
    openSession: async (target) => {
      jumps.push({ kind: "session", sessionId: target.sessionId });
      if (options.sessionRefused) {
        throw Object.assign(new Error("no such task"), { code: options.sessionRefused });
      }
    },
    openView: async (viewId) => jumps.push({ kind: "view", viewId }),
  });
  return { root, calls, jumps, surface };
}

const button = (root, className) => root.querySelector(`button.${className}`);

test("a task waiting for an answer shows the question and its options", () => {
  const { root } = boardWith([
    task({
      stage: "person/answer",
      column: "waiting",
      waiting: [{ question: "Ship the release from main?", options: ["Yes", "Not yet"] }],
    }),
  ]);
  const asked = root.querySelector(".card-question");
  assert.ok(asked, "the question is on the card");
  assert.equal(asked.text, "Ship the release from main?");
  // The tooltip has the whole text, the visible block is cut to two lines by CSS.
  assert.equal(asked.getAttribute("title"), "Ship the release from main?");
  assert.deepEqual(
    root.querySelectorAll(".card-option").map((node) => node.text),
    ["Yes", "Not yet"],
  );
  assert.ok(button(root, "card-answer"), "a free answer is offered beside the options");
});

test("clicking an option sends that option as the next instruction", async () => {
  const { root, calls, jumps } = boardWith([
    task({
      stage: "person/answer",
      column: "waiting",
      waiting: [{ question: "Ship it?", options: ["Yes", "No"] }],
    }),
  ]);
  const [yes] = root.querySelectorAll(".card-option");
  yes.dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ channel: "super-agent.send", payload: { taskId: "task-1", prompt: "Yes" } }]);
  // Answering is a plugin action, not a jump.
  assert.deepEqual(jumps, []);
});

test("a free answer goes through the same channel, and an empty one is not sent", async () => {
  const { root, calls } = boardWith([
    task({ stage: "person/answer", column: "waiting", waiting: [{ question: "Ship it?", options: [] }] }),
  ]);
  button(root, "card-answer").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  const area = root.querySelector("textarea.control-area");
  assert.ok(area, "the answer editor opened");
  // Nothing typed: the send button keeps the page quiet instead of sending "".
  button(root, "btn-primary").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  area.dispatch("input", { target: { value: "Ship it after the tests pass" } });
  button(root, "btn-primary").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    { channel: "super-agent.send", payload: { taskId: "task-1", prompt: "Ship it after the tests pass" } },
  ]);
});

test("somebody else's question is shown but cannot be answered from here", () => {
  const { root } = boardWith([
    task({
      mine: false,
      pluginId: null,
      stage: "person/answer",
      column: "waiting",
      waiting: [{ question: "Ship it?", options: ["Yes"] }],
    }),
  ]);
  // Another plugin's question is readable here, and nothing can be sent to it.
  assert.equal(root.querySelector(".card-question").text, "Ship it?");
  assert.deepEqual(root.querySelectorAll(".card-option"), [], "no option button on a task this plugin did not create");
  assert.equal(button(root, "card-answer"), null);
  assert.equal(button(root, "card-open").getAttribute("disabled"), null, "the conversation jump is offered on every card");
  // The instruction and stop buttons are still there, disabled, saying why.
  const disabled = root
    .querySelectorAll(".card-actions button")
    .filter((node) => node.getAttribute("disabled") !== null)
    .map((node) => node.text);
  assert.deepEqual(disabled, [t.card.instruct, t.card.stop]);
});

test("a blocked task says why, and a stopped one offers archive", async () => {
  const { root, calls } = boardWith([
    task({ taskId: "stopped", stage: "blocked", column: "waiting", blocker: { reason: "stopped" } }),
  ]);
  assert.equal(root.querySelector(".card-blocked").text, t.card.blocked.stopped);
  const archiveButton = button(root, "card-archive");
  assert.ok(archiveButton, "a stopped task can be filed away");
  assert.equal(archiveButton.text, t.card.archive);
  archiveButton.dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ channel: "super-agent.archive", payload: { taskId: "stopped" } }]);
});

test("a failed task offers archive and a blocked-for-another-reason task does not", () => {
  const failed = boardWith([task({ taskId: "f", stage: "failed", column: "done" })]).root;
  assert.ok(button(failed, "card-archive"), "a failed task is archivable");

  for (const reason of ["error", "delivery", "interrupted", "blocked"]) {
    const other = boardWith([
      task({ stage: "blocked", column: "waiting", blocker: { reason } }),
    ]).root;
    assert.equal(button(other, "card-archive"), null, `${reason} is not the app's archive case`);
    assert.equal(
      other.querySelector(".card-blocked").text,
      t.card.blocked[reason],
      `the card says why for ${reason}`,
    );
  }
});

test("a task waiting for review shows the summary and accepts in one click", async () => {
  const summary = "Fixed twelve flaky tests and left the suite green.";
  const { root, calls } = boardWith([
    task({ taskId: "review", stage: "person/accept", column: "waiting", result: { summary } }),
  ]);
  assert.equal(root.querySelector(".card-result").text, summary);
  const accept = button(root, "card-archive");
  assert.equal(accept.text, t.card.accept);
  accept.dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ channel: "super-agent.archive", payload: { taskId: "review" } }]);
});

test("a long summary is folded until the person asks for it", () => {
  const long = "x".repeat(400);
  const { root } = boardWith([
    task({ taskId: "review", stage: "person/accept", column: "waiting", result: { summary: long } }),
  ]);
  const result = root.querySelector(".card-result");
  assert.equal(result.dataset.folded, "true");
  assert.equal(button(root, "card-expand").text, t.card.expand);
  button(root, "card-expand").dispatch("click");
  const unfolded = root.querySelector(".card-result");
  assert.equal(unfolded.dataset.folded, "false");
  // A short summary is never folded: there is nothing to expand.
  const short = boardWith([
    task({ taskId: "s", stage: "person/accept", column: "waiting", result: { summary: "Done." } }),
  ]).root;
  assert.equal(button(short, "card-expand"), null);
});

test("every card opens the task's own conversation through the plugin bridge", async () => {
  const { root, jumps, calls } = boardWith([task({ mine: false, pluginId: null })]);
  const open = button(root, "card-open");
  assert.equal(open.text, t.card.openSession);
  open.dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(jumps, [{ kind: "session", sessionId: "session-1" }]);
  assert.deepEqual(calls, [], "the jump is not a plugin channel call");
});

test("a conversation the app no longer has says so", async () => {
  const { root, surface } = boardWith([task()], { sessionRefused: "NOT_FOUND" });
  button(root, "card-open").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  const banner = root.querySelector(".banner");
  assert.equal(banner.text, t.card.openSessionMissing);
  assert.equal(banner.classList.contains("is-error"), true);
  assert.ok(surface, "the surface answered rather than throwing");
});

test("a stage clock on the card is time in the current stage, not since creation", () => {
  const { root } = boardWith([
    task({ createdAt: Date.now() - 3 * 86_400_000, stageChangedAt: Date.now() - 12 * 60_000 }),
  ]);
  assert.equal(root.querySelector(".card-time").text, "12 min in this stage");
});

test("the four count tabs sit above the columns and jump to one", () => {
  const { root } = boardWith([
    task({ taskId: "a", column: "queued", stage: "queued" }),
    task({ taskId: "b", column: "active" }),
  ]);
  const tabs = root.querySelectorAll(".board-tab");
  assert.deepEqual(
    tabs.map((tab) => tab.text),
    [`${t.columns.queued} 1`, `${t.columns.active} 1`, `${t.columns.waiting} 0`, `${t.columns.done} 0`],
  );
  tabs[1].dispatch("click");
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");
  assert.equal(tabs[0].getAttribute("aria-selected"), "false");
  // The columns are still four columns: the tabs move the view, they do not filter.
  assert.equal(root.querySelectorAll(".column").length, 4);
});

test("the finished column files away everything it may, and counts what it could not", async () => {
  const { root, calls } = boardWith(
    [
      task({ taskId: "failed", stage: "failed", column: "done" }),
      task({ taskId: "theirs", stage: "failed", column: "done", mine: false, pluginId: null }),
      task({ taskId: "archived", stage: "failed", column: "done", archivedAt: 5 }),
    ],
    {
      fail: (channel, payload) => (channel === "super-agent.archive" && payload.taskId === "failed" ? "INVALID_STATE" : null),
    },
  );
  const bulk = button(root, "column-archive");
  assert.ok(bulk, "the finished column has the bulk button");
  assert.equal(bulk.disabled, false, "one card in it may be filed");
  bulk.dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  // Only the card this plugin may file was attempted, and its refusal is counted.
  assert.deepEqual(calls, [{ channel: "super-agent.archive", payload: { taskId: "failed" } }]);
  assert.equal(root.querySelector(".banner").text, t.card.archiveFailed(1));
});
test("the bulk button is disabled when nothing in the column may be filed", () => {
  const { root } = boardWith([task({ taskId: "theirs", stage: "failed", column: "done", mine: false, pluginId: null })]);
  const bulk = button(root, "column-archive");
  assert.equal(bulk.getAttribute("disabled"), "disabled");
  assert.equal(bulk.title, t.card.archiveNothing);
});

test("a refused archive keeps its code on the banner", async () => {
  const { root } = boardWith([task({ taskId: "review", stage: "person/accept", column: "waiting" })], {
    fail: () => "INVALID_STATE",
  });
  button(root, "card-archive").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(root.querySelector(".banner").text, "code:INVALID_STATE");
});
