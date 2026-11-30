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

/**
 * The one-sentence box.
 *
 * These tests start at the box a person types into and end at the call the page
 * makes, because the rule this feature lives or dies by is that the second thing
 * is the form's own submit button and never the model's answer.
 */

const CARD = {
  employeeId: "emp-1",
  title: "Add the 0.9 changelog entry",
  prompt: "Add the 0.9 entries to CHANGELOG.md.",
  maxPermission: "read-only",
  projectId: 7,
  reason: "Ada builds things and is free",
  confidence: "high",
};

/** A page whose one-sentence channel answers with `card` (or refuses with `code`). */
function quickPage(card, options = {}) {
  const root = install();
  const calls = [];
  const surface = home.create(root);
  surface.render(snapshot([]), {
    locale: "en",
    t,
    describe: (error) => `code:${error?.code ?? "UNKNOWN"}`,
    call: async (channel, payload) => {
      calls.push({ channel, payload });
      if (channel === "super-agent.draft-from-text") {
        if (options.refused) throw Object.assign(new Error("nope"), { code: options.refused });
        return { draft: card };
      }
      if (channel === "super-agent.create") return { taskId: "task-new", sessionId: "session-new" };
      return { ok: true };
    },
    clientId: "test",
    refresh: async () => undefined,
    openSession: async () => undefined,
    openView: async () => undefined,
  });
  return { root, calls, surface };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the sentence box fills the existing form and creates nothing", async () => {
  const { root, calls } = quickPage(CARD);
  const box = root.querySelector("#field-quick");
  box.value = "让 Ada 补上 0.9 的更新日志，只读";
  root.querySelector(".quick").querySelectorAll("button").find((button) => button.textContent === t.form.quick.generate).dispatch("click");
  await settle();

  const draftCall = calls.find((entry) => entry.channel === "super-agent.draft-from-text");
  assert.deepEqual(draftCall.payload, { text: "让 Ada 补上 0.9 的更新日志，只读" });
  assert.equal(
    calls.some((entry) => entry.channel === "super-agent.create"),
    false,
    "a card is not a task",
  );
  // Every field the form owns was written from the card.
  assert.equal(root.querySelector("#field-title").value, CARD.title);
  assert.equal(root.querySelector("#field-prompt").value, CARD.prompt);
  assert.equal(root.querySelector("#field-project").value, "7");
  assert.equal(root.querySelector("#field-permission").value, "read-only");
  assert.equal(root.querySelector("#field-employee").value, "emp-1");
  // The line saying why, in the model's own words.
  const suggest = root.querySelector(".quick-suggest");
  assert.equal(suggest.classList.contains("is-hidden"), false);
  assert.equal(suggest.classList.contains("is-warn"), false);
  assert.equal(suggest.textContent, t.form.quick.suggested(CARD.reason));
});

test("a card the model flagged as a guess is drawn as one", async () => {
  const { root } = quickPage({ ...CARD, confidence: "low" });
  root.querySelector("#field-quick").value = "让某个人补一下日志";
  root.querySelector(".quick").querySelectorAll("button").find((button) => button.textContent === t.form.quick.generate).dispatch("click");
  await settle();
  const suggest = root.querySelector(".quick-suggest");
  assert.equal(suggest.classList.contains("is-warn"), true);
  assert.match(suggest.textContent, /check it/);
});

test("a card naming nobody leaves the picker empty and says why", async () => {
  const { root, calls } = quickPage({ ...CARD, employeeId: null });
  root.querySelector("#field-quick").value = "让张三补一下日志";
  root.querySelector(".quick").querySelectorAll("button").find((button) => button.textContent === t.form.quick.generate).dispatch("click");
  await settle();
  assert.equal(root.querySelector("#field-employee").value, "");
  const suggest = root.querySelector(".quick-suggest");
  assert.equal(suggest.textContent, t.form.quick.noEmployee);
  assert.equal(suggest.classList.contains("is-warn"), true);
  // And the form refuses to send: nothing was created.
  root.querySelector("form").dispatch("submit");
  await settle();
  assert.equal(calls.some((entry) => entry.channel === "super-agent.create"), false);
  assert.equal(root.querySelector(".banner").text, t.form.employeePick);
});

test("the task that is created carries what the form says, not what the model said", async () => {
  const { root, calls } = quickPage(CARD);
  root.querySelector("#field-quick").value = "让 Ada 补更新日志";
  root.querySelector(".quick").querySelectorAll("button").find((button) => button.textContent === t.form.quick.generate).dispatch("click");
  await settle();

  // The person changes their mind about two fields, then sends.
  root.querySelector("#field-title").value = "Edited by hand";
  root.querySelector("#field-permission").value = "accept-edits";
  root.querySelector("form").dispatch("submit");
  await settle();

  const created = calls.find((entry) => entry.channel === "super-agent.create");
  assert.ok(created, "the form's own submit button is the create path");
  assert.equal(created.payload.title, "Edited by hand");
  assert.equal(created.payload.maxPermission, "accept-edits");
  assert.equal(created.payload.employeeId, "emp-1");
  // The model's answer is not a channel of its own: there is exactly one create.
  assert.equal(calls.filter((entry) => entry.channel === "super-agent.create").length, 1);
});

test("a refusal from the sentence channel is reported, and the form is left alone", async () => {
  const { root, calls } = quickPage(CARD, { refused: "MODEL_UNAVAILABLE" });
  root.querySelector("#field-title").value = "Typed by hand";
  root.querySelector("#field-quick").value = "让 Ada 补更新日志";
  root.querySelector(".quick").querySelectorAll("button").find((button) => button.textContent === t.form.quick.generate).dispatch("click");
  await settle();
  assert.equal(root.querySelector(".banner").text, "code:MODEL_UNAVAILABLE");
  // Nothing the person had typed is replaced by a failure.
  assert.equal(root.querySelector("#field-title").value, "Typed by hand");
  assert.equal(calls.some((entry) => entry.channel === "super-agent.create"), false);
  // The button is usable again.
  const button = root.querySelector(".quick").querySelectorAll("button").find((b) => b.textContent === t.form.quick.generate);
  assert.equal(button.disabled, false);
});

test("while a card is being drafted the box says so and cannot be sent twice", async () => {
  const root = install();
  const calls = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const surface = home.create(root);
  surface.render(snapshot([]), {
    locale: "en",
    t,
    describe: (error) => `code:${error?.code ?? "UNKNOWN"}`,
    call: async (channel, payload) => {
      calls.push({ channel, payload });
      if (channel === "super-agent.draft-from-text") {
        await gate;
        return { draft: CARD };
      }
      return { ok: true };
    },
    clientId: "test",
    refresh: async () => undefined,
    openSession: async () => undefined,
    openView: async () => undefined,
  });
  root.querySelector("#field-quick").value = "让 Ada 补更新日志";
  const button = () => root.querySelector(".quick").querySelectorAll("button").find((b) => b.textContent === t.form.quick.generating || b.textContent === t.form.quick.generate);
  button().dispatch("click");
  await settle();
  assert.equal(button().disabled, true);
  assert.equal(button().textContent, t.form.quick.generating);
  button().dispatch("click");
  await settle();
  assert.equal(calls.filter((entry) => entry.channel === "super-agent.draft-from-text").length, 1);
  release();
  await settle();
  assert.equal(button().disabled, false);
  assert.equal(button().textContent, t.form.quick.generate);
});

test("Enter drafts the sentence and Shift+Enter does not", async () => {
  const { root, calls } = quickPage(CARD);
  const box = root.querySelector("#field-quick");
  box.value = "让 Ada 补更新日志";
  box.dispatch("keydown", { key: "Enter", shiftKey: true });
  await settle();
  assert.equal(calls.length, 0, "Shift+Enter is a newline, not a submit");
  box.dispatch("keydown", { key: "Enter", shiftKey: false });
  await settle();
  assert.equal(calls.filter((entry) => entry.channel === "super-agent.draft-from-text").length, 1);
});

test("the sentence is saved with the form's draft, and refilled on the next open", async () => {
  const { root, calls } = quickPage(CARD);
  const box = root.querySelector("#field-quick");
  box.value = "让 Ada 补更新日志";
  box.dispatch("input");
  await new Promise((resolve) => setTimeout(resolve, 900));
  const saved = calls.filter((entry) => entry.channel === "super-agent.draft").pop();
  assert.equal(saved.payload.draft.quick, "让 Ada 补更新日志");

  // A page reopened on that draft puts the sentence back in the box.
  const reopened = install();
  const surface = home.create(reopened);
  surface.render({ ...snapshot([]), draft: { employeeId: "", title: "", prompt: "", quick: "让 Ada 补更新日志", projectId: null, maxPermission: "accept-edits", savedAt: 1 } }, {
    locale: "en",
    t,
    describe: () => "",
    call: async () => ({ ok: true }),
    clientId: "test",
    refresh: async () => undefined,
    openSession: async () => undefined,
    openView: async () => undefined,
  });
  assert.equal(reopened.querySelector("#field-quick").value, "让 Ada 补更新日志");
});
