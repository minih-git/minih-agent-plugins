import assert from "node:assert/strict";
import { test } from "node:test";

import { install } from "./helpers/dom-shim.mjs";
import { strings } from "../view/strings.js";
import * as home from "../view/home.js";

/**
 * The sidebar page, run against the same stand-in for the browser the board uses.
 *
 * The one thing this page gained is the "open the conversation" button on every
 * task row, and the one thing it lost is the note saying "finished today" counted
 * from this plugin's own install date — the count comes from the app's stage clock
 * now, so the page says where the number comes from instead.
 */

const t = strings("en");

function snapshot(tasks) {
  return {
    pluginId: "minih.super-agent",
    version: 1,
    generatedAt: 1_700_000_000_000,
    refreshedAt: 1_700_000_000_000,
    error: null,
    counts: { running: 1, waiting: 0, queued: 0, doneToday: 1 },
    employees: [
      { employeeId: "emp-1", name: "Ada", duty: "Builds things", busy: true, openTasks: 1, waitingOnYou: 0 },
    ],
    tasks,
    flags: {},
    columns: {},
    draft: null,
    cadenceMs: 60_000,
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
    createdAt: Date.now() - 3 * 86_400_000,
    archivedAt: null,
    waiting: [],
    blocker: null,
    result: null,
    mine: true,
    ...overrides,
  };
}

function page(tasks, options = {}) {
  const root = install();
  const calls = [];
  const jumps = [];
  const surface = home.create(root);
  surface.render(snapshot(tasks), {
    locale: "en",
    t,
    describe: (error) => `code:${error?.code ?? "UNKNOWN"}`,
    call: async (channel, payload) => {
      calls.push({ channel, payload });
      return { ok: true };
    },
    clientId: "test",
    refresh: async () => undefined,
    openSession: async (target) => {
      jumps.push(target.sessionId);
      if (options.sessionRefused) throw Object.assign(new Error("gone"), { code: options.sessionRefused });
    },
    openView: async () => undefined,
  });
  return { root, calls, jumps };
}

test("every task row opens that task's conversation", async () => {
  const { root, jumps, calls } = page([
    task({ taskId: "a", sessionId: "session-a" }),
    task({ taskId: "b", sessionId: "session-b", mine: false, pluginId: null }),
  ]);
  const opens = root.querySelectorAll("button.task-open");
  assert.equal(opens.length, 2, "one per row, whoever started the task");
  assert.equal(opens[0].text, t.card.openSession);
  opens[1].dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(jumps, ["session-b"]);
  assert.deepEqual(calls, [], "the jump is not a plugin channel call");
});

test("a conversation that is gone is reported on the page's banner", async () => {
  const { root } = page([task()], { sessionRefused: "NOT_FOUND" });
  root.querySelector("button.task-open").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(root.querySelector(".banner").text, t.card.openSessionMissing);
});

test("the finished count says it comes from the app, not from this plugin's install date", () => {
  const { root } = page([]);
  const done = root.querySelectorAll(".stat").find((tile) => tile.dataset.tone === "doneToday");
  assert.equal(done.title, t.counts.doneTodayNote);
  assert.equal(root.querySelector(".head-sub").text, t.counts.doneTodayNote);
  // The old sentence is gone from the page entirely.
  assert.equal(root.querySelectorAll(".head-sub").some((node) => /install/i.test(node.text)), false);
});

test("a row's clock is the stage clock, not the creation time", () => {
  const { root } = page([task({ createdAt: Date.now() - 3 * 86_400_000, stageChangedAt: Date.now() - 12 * 60_000 })]);
  assert.equal(root.querySelector(".task-time").text, "12 min in this stage");
});
