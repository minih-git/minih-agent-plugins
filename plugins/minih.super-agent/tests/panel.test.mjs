import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);

/**
 * The plugin process, asked the way a page asks it.
 *
 * `main.js` is loaded against a fake app: the same channels, the same answers,
 * the same file on disk. What is checked here is the part a page cannot see — that
 * the form becomes exactly one `tasks.create` call with the ceiling clamped, that a
 * host refusal keeps its code, that a card this plugin did not create cannot be
 * driven even if the page asked anyway, and that the plugin's own file holds only
 * what it promises to hold.
 */

const TASK = {
  taskId: "task-1",
  title: "Fix the flaky test",
  stage: "working",
  stageChangedAt: 1_000,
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
};

function createApp(overrides = {}) {
  const calls = { create: [], send: [], stop: [], archive: [], list: [], complete: [], models: [] };
  const listeners = new Map();
  const commands = [];
  const services = new Map();
  const state = {
    ledger: overrides.ledger ?? [TASK, { ...TASK, taskId: "task-2", pluginId: null, title: "Theirs" }],
    failure: null,
    opened: 0,
    dataDir: null,
    // The one-sentence dispatch: what the model says, and what the settings hold.
    settings: overrides.settings ?? {},
    models: overrides.models ?? [
      { key: "openai/gpt-5", isDefault: false, thinkingLevels: ["off", "low"] },
      { key: "openai/gpt-5-mini", isDefault: true, thinkingLevels: ["off"] },
    ],
    answer: overrides.answer ?? JSON.stringify({
      employeeId: "emp-2",
      title: "Add the 0.9 changelog entry",
      prompt: "Add the 0.9 entries to CHANGELOG.md. Read only.",
      maxPermission: "read-only",
      projectId: 7,
      reason: "Grace writes documentation and is free",
      confidence: "high",
    }),
    completeFailure: null,
  };

  const fail = () => {
    if (!state.failure) return null;
    const error = Object.assign(new Error(state.failure.message), { code: state.failure.code });
    state.failure = null;
    return error;
  };

  const app = {
    app: {
      getVersion: async () => "1.12.1",
      getLocale: async () => overrides.locale ?? "zh-CN",
      getAppearance: async () => ({ base: "dark", locale: overrides.locale ?? "zh-CN" }),
    },
    plugin: {
      getId: () => "minih.super-agent",
      getManifest: () => ({ id: "minih.super-agent" }),
      getSettings: async () => state.settings,
      setSettings: async () => undefined,
      getDataPath: async () => state.dataDir,
    },
    commands: {
      register: async (command) => {
        commands.push(command);
      },
      unregister: async () => undefined,
    },
    services: {
      register: (service) => {
        services.set(service.id, service);
      },
      unregister: async () => undefined,
    },
    events: {
      on: (event, handler) => {
        const list = listeners.get(event) ?? [];
        list.push(handler);
        listeners.set(event, list);
      },
      off: (event, handler) => {
        const list = (listeners.get(event) ?? []).filter((entry) => entry !== handler);
        listeners.set(event, list);
      },
    },
    ui: {
      openPanel: async () => {
        state.opened += 1;
      },
      closePanel: async () => undefined,
      showToast: async () => undefined,
      notify: async () => undefined,
    },
    tasks: {
      roster: async () => {
        const refusal = fail();
        if (refusal) throw refusal;
        return {
          employees: [
            {
              employeeId: "emp-1",
              name: "Ada",
              duty: "Builds things",
              projectId: 4,
              permissionMode: "accept-edits",
              busy: true,
              openTasks: 2,
              waitingOnYou: 1,
            },
            {
              employeeId: "emp-2",
              name: "Grace",
              duty: "Writes documentation",
              projectId: 7,
              permissionMode: "read-only",
              busy: false,
              openTasks: 0,
              waitingOnYou: 0,
            },
          ],
        };
      },
      list: async (input = {}) => {
        calls.list.push(input);
        if (state.failure) throw fail();
        return { tasks: state.ledger, nextCursor: null };
      },
      create: async (input) => {
        calls.create.push(input);
        if (state.failure) throw fail();
        return { taskId: "task-new", sessionId: "session-new" };
      },
      send: async (input) => {
        calls.send.push(input);
        if (state.failure) throw fail();
      },
      stop: async (input) => {
        calls.stop.push(input);
        if (state.failure) throw fail();
      },
      archive: async (input) => {
        calls.archive.push(input);
        if (state.failure) throw fail();
      },
    },
    // The one model surface. `complete` answers with whatever the test seeded, so
    // the plugin's own parsing and its refusal to create anything can be checked
    // against answers it does not control.
    agent: {
      complete: async (input) => {
        calls.complete.push(input);
        if (state.completeFailure) {
          const error = Object.assign(new Error(state.completeFailure.message), { code: state.completeFailure.code });
          throw error;
        }
        if (typeof state.answer === "function") return state.answer(input);
        return { text: state.answer, modelKey: input.modelKey, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } };
      },
    },
    models: {
      list: async (input) => {
        calls.models.push(input);
        return state.models;
      },
    },
  };

  return { app, calls, listeners, commands, services, state };
}

async function load(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "super-agent-"));
  const fake = createApp(options);
  fake.state.dataDir = dir;
  if (options.seed) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "super-agent.json"), JSON.stringify(options.seed), "utf8");
  }
  globalThis.pi = fake.app;
  delete require.cache[require.resolve("../main.js")];
  const main = require("../main.js");
  await main.onLoad();
  const readState = async () => JSON.parse(await readFile(join(dir, "super-agent.json"), "utf8"));
  const cleanup = async () => {
    await main.onUnload();
    delete globalThis.pi;
    await rm(dir, { recursive: true, force: true });
  };
  return { main, fake, dir, readState, cleanup };
}

test("the snapshot channel answers with the roster and the ledger", async () => {
  const session = await load();
  const answer = await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  assert.equal(answer.ok, true);
  assert.equal(answer.snapshot.employees[0].name, "Ada");
  assert.equal(answer.snapshot.tasks.length, 2);
  assert.equal(answer.snapshot.tasks.find((task) => task.taskId === "task-1").mine, true);
  assert.equal(answer.snapshot.tasks.find((task) => task.taskId === "task-2").mine, false);
  assert.equal(answer.snapshot.counts.running, 2);
  await session.cleanup();
});

test("an unknown channel is refused, not guessed at", async () => {
  const session = await load();
  const answer = await session.main.onPanelInvoke("super-agent.invent", {});
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "UNSUPPORTED");
  await session.cleanup();
});

test("the form becomes exactly one tasks.create call, with the ceiling clamped", async () => {
  const session = await load();
  const answer = await session.main.onPanelInvoke("super-agent.create", {
    employeeId: "emp-1",
    title: "  Ship the release  ",
    prompt: "Start with the changelog",
    projectId: "7",
    maxPermission: "accept-edits",
  });
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.taskId, "task-new");
  assert.deepEqual(session.fake.calls.create, [
    {
      employeeId: "emp-1",
      title: "Ship the release",
      prompt: "Start with the changelog",
      maxPermission: "accept-edits",
      projectId: 7,
    },
  ]);
  await session.cleanup();
});

test("a page cannot ask for auto, and the two ceilings map to the app's own names", async () => {
  const session = await load();
  for (const requested of ["auto", "accept-edits", "read-write"]) {
    await session.main.onPanelInvoke("super-agent.create", {
      employeeId: "emp-1",
      title: "T",
      prompt: "P",
      maxPermission: requested,
    });
  }
  await session.main.onPanelInvoke("super-agent.create", {
    employeeId: "emp-1",
    title: "T",
    prompt: "P",
    maxPermission: "read-only",
  });
  // `pi.tasks.create` accepts `ask | accept-edits | auto` (spec 07-plugins/03
  // §tasks); the form's own "read only" is the app's `ask`, which is what stops
  // edits without asking. `auto` is never sent, whatever the page asks for.
  assert.deepEqual(
    session.fake.calls.create.map((call) => call.maxPermission),
    ["accept-edits", "accept-edits", "accept-edits", "ask"],
  );
  await session.cleanup();
});

test("an empty form field is refused before the app is asked", async () => {
  const session = await load();
  for (const payload of [
    { employeeId: "emp-1", title: "", prompt: "P" },
    { employeeId: "emp-1", title: "T", prompt: "   " },
    { title: "T", prompt: "P" },
    { employeeId: "emp-1", title: "T", prompt: "P", projectId: "abc" },
  ]) {
    const answer = await session.main.onPanelInvoke("super-agent.create", payload);
    assert.equal(answer.ok, false, JSON.stringify(payload));
    assert.equal(answer.code, "INVALID_ARGUMENT");
  }
  assert.deepEqual(session.fake.calls.create, []);
  await session.cleanup();
});

test("a refusal from the app keeps its own code", async () => {
  const session = await load();
  for (const code of ["PERMISSION_DENIED", "NOT_FOUND", "LIMIT_EXCEEDED", "RATE_LIMITED", "INTERNAL"]) {
    session.fake.state.failure = { code, message: `the app said ${code}` };
    const answer = await session.main.onPanelInvoke("super-agent.create", {
      employeeId: "emp-1",
      title: "T",
      prompt: "P",
    });
    assert.equal(answer.ok, false);
    assert.equal(answer.code, code);
    assert.match(answer.message, new RegExp(code));
  }
  await session.cleanup();
});

test("an instruction or a stop only reaches a task this plugin created", async () => {
  const session = await load();
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });

  for (const channel of ["super-agent.send", "super-agent.stop"]) {
    const answer = await session.main.onPanelInvoke(channel, { taskId: "task-2", prompt: "go" });
    assert.equal(answer.ok, false);
    assert.equal(answer.code, "NOT_MINE");
  }
  const ghost = await session.main.onPanelInvoke("super-agent.stop", { taskId: "ghost" });
  assert.equal(ghost.code, "NOT_FOUND");
  assert.deepEqual(session.fake.calls.send, []);
  assert.deepEqual(session.fake.calls.stop, []);

  const sent = await session.main.onPanelInvoke("super-agent.send", { taskId: "task-1", prompt: "also this" });
  assert.equal(sent.ok, true);
  assert.deepEqual(session.fake.calls.send, [{ taskId: "task-1", prompt: "also this" }]);
  const stopped = await session.main.onPanelInvoke("super-agent.stop", { taskId: "task-1" });
  assert.equal(stopped.ok, true);
  assert.deepEqual(session.fake.calls.stop, [{ taskId: "task-1" }]);
  await session.cleanup();
});

test("the plugin's file holds the draft, the flags and the collapsed columns", async () => {
  const session = await load();
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  await session.main.onPanelInvoke("super-agent.draft", {
    draft: { employeeId: "emp-1", title: "Half typed", prompt: "", maxPermission: "read-only" },
  });
  await session.main.onPanelInvoke("super-agent.flags", { taskId: "task-1", priority: "high" });
  await session.main.onPanelInvoke("super-agent.flags", { taskId: "task-1", note: "watch the CI" });
  await session.main.onPanelInvoke("super-agent.columns", { column: "done", collapsed: true });

  const stored = await session.readState();
  assert.equal(stored.draft.title, "Half typed");
  assert.equal(stored.draft.maxPermission, "read-only");
  assert.equal(stored.tasks["task-1"].priority, "high");
  assert.equal(stored.tasks["task-1"].note, "watch the CI");
  assert.equal(stored.columns.done, true);
  // Nothing the app owns is copied into this file.
  assert.equal(JSON.stringify(stored).includes("Fix the flaky test"), false);
  assert.equal("ledger" in stored, false);
  assert.equal(JSON.stringify(stored).includes("session-1"), false);
  await session.cleanup();
});

test("sending the form clears the draft, and a successful send unsaved nothing", async () => {
  const session = await load({
    seed: { version: 1, draft: { employeeId: "emp-1", title: "Half typed", prompt: "", savedAt: 1_000 } },
  });
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const answer = await session.main.onPanelInvoke("super-agent.create", {
    employeeId: "emp-1",
    title: "Ship it",
    prompt: "Details",
  });
  assert.equal(answer.ok, true);
  const stored = await session.readState();
  assert.equal(stored.draft, null, "a sent form is not an unsaved draft");
  await session.cleanup();
});

test("the teardown report only mentions work that would actually be lost", async () => {
  const withDraft = await load({
    seed: {
      version: 1,
      draft: { employeeId: "emp-1", title: "Half typed", prompt: "", savedAt: Date.now() },
    },
  });
  assert.match(await withDraft.main.onActiveWork(), /派活表单/);
  await withDraft.cleanup();

  const withoutDraft = await load();
  assert.equal(await withoutDraft.main.onActiveWork(), null);
  await withoutDraft.cleanup();

  const stale = await load({
    seed: {
      version: 1,
      draft: { employeeId: "emp-1", title: "Half typed", prompt: "", savedAt: Date.now() - 3 * 24 * 3600_000 },
    },
  });
  assert.equal(await stale.main.onActiveWork(), null, "a two-day-old draft is not work in progress");
  await stale.cleanup();
});

test("the orb command opens the plugin's own panel", async () => {
  const session = await load();
  const command = session.fake.commands.find((entry) => entry.id === "super-agent.orb");
  assert.ok(command, "the orb needs an entry point in the command palette");
  await command.run();
  assert.equal(session.fake.state.opened, 1);
  await session.cleanup();
});

test("the service is declared, started by the host, and stopped before unload", async () => {
  const session = await load();
  const service = session.fake.services.get("task-store");
  assert.ok(service, "the manifest declares one resident service");
  await service.start();
  assert.equal(session.fake.calls.list.length, 1, "starting the service reads the ledger once");
  await service.start();
  assert.equal(session.fake.calls.list.length, 1, "a second start is a no-op");
  await session.main.onUnload();
  assert.equal(session.fake.listeners.get("tasks:changed")?.length ?? 0, 0, "the event is unsubscribed");
  delete globalThis.pi;
  await rm(session.dir, { recursive: true, force: true });
});

test("a stage change from the app moves the card in the next snapshot", async () => {
  const session = await load();
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const [handler] = session.fake.listeners.get("tasks:changed");
  assert.ok(handler, "the plugin subscribes to its own tasks' stage changes");
  handler({ taskId: "task-1", stage: "person/answer" });
  const answer = await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const task = answer.snapshot.tasks.find((entry) => entry.taskId === "task-1");
  assert.equal(task.stage, "person/answer");
  assert.equal(task.column, "waiting");
  await session.cleanup();
});

test("a read failure is reported to the page instead of thrown", async () => {
  const session = await load();
  session.fake.state.failure = { code: "TIMEOUT", message: "the app did not answer" };
  const answer = await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  assert.equal(answer.ok, true);
  assert.equal(answer.snapshot.error.code, "TIMEOUT");
  await session.cleanup();
});

test("an archive reaches the app only for a task in a state it files away", async () => {
  const session = await load({
    ledger: [
      { ...TASK, taskId: "stopped", stage: "blocked", blocker: { reason: "stopped" } },
      { ...TASK, taskId: "review", stage: "person/accept", result: { summary: "Done." } },
      { ...TASK, taskId: "failed", stage: "failed" },
      { ...TASK, taskId: "running", stage: "working" },
      { ...TASK, taskId: "theirs", pluginId: null, stage: "failed" },
    ],
  });
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });

  for (const taskId of ["stopped", "review", "failed"]) {
    const answer = await session.main.onPanelInvoke("super-agent.archive", { taskId });
    assert.equal(answer.ok, true, taskId);
  }
  assert.deepEqual(
    session.fake.calls.archive.map((call) => call.taskId),
    ["stopped", "review", "failed"],
  );

  // The page cannot reach a task that is still running, and cannot reach somebody
  // else's task at all: the codes are different because the reasons are.
  const running = await session.main.onPanelInvoke("super-agent.archive", { taskId: "running" });
  assert.equal(running.ok, false);
  assert.equal(running.code, "INVALID_STATE");
  const theirs = await session.main.onPanelInvoke("super-agent.archive", { taskId: "theirs" });
  assert.equal(theirs.ok, false);
  assert.equal(theirs.code, "NOT_MINE");
  const ghost = await session.main.onPanelInvoke("super-agent.archive", { taskId: "ghost" });
  assert.equal(ghost.code, "NOT_FOUND");
  assert.equal(session.fake.calls.archive.length, 3);
  await session.cleanup();
});

test("a refusal from the app during archive keeps its code", async () => {
  const session = await load({
    ledger: [{ ...TASK, taskId: "review", stage: "person/accept" }],
  });
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  session.fake.state.failure = { code: "INVALID_STATE", message: "the workspace still holds unpushed work" };
  const answer = await session.main.onPanelInvoke("super-agent.archive", { taskId: "review" });
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "INVALID_STATE");
  assert.match(answer.message, /unpushed/);
  await session.cleanup();
});

test("a stage change for somebody else's task moves in the next snapshot too", async () => {
  // `tasks:changed` reaches every plugin holding `tasks.read`, for every task.
  const session = await load();
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const [handler] = session.fake.listeners.get("tasks:changed");
  handler({ taskId: "task-2", stage: "person/answer", stageChangedAt: 9_000 });
  const answer = await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const task = answer.snapshot.tasks.find((entry) => entry.taskId === "task-2");
  assert.equal(task.stage, "person/answer");
  assert.equal(task.stageChangedAt, 9_000);
  assert.equal(task.mine, false);
  await session.cleanup();
});

test("one sentence becomes a card through the plugin process, and no task", async () => {
  const session = await load();
  await session.main.onPanelInvoke("super-agent.snapshot", { clientId: "page-1" });
  const answer = await session.main.onPanelInvoke("super-agent.draft-from-text", {
    text: "让 Grace 把 0.9 的更新日志补上，只读，不要动代码",
  });
  assert.equal(answer.ok, true);
  assert.deepEqual(Object.keys(answer.draft).sort(), [
    "confidence",
    "employeeId",
    "maxPermission",
    "projectId",
    "prompt",
    "reason",
    "title",
  ]);
  assert.equal(answer.draft.employeeId, "emp-2");
  assert.equal(answer.draft.maxPermission, "read-only");
  assert.equal(answer.modelKey, "openai/gpt-5-mini", "empty settings use the host's default model");
  assert.deepEqual(answer.usage, { inputTokens: 1, outputTokens: 2, totalTokens: 3 });
  // The model was asked for chat models, and the request carried the sentence.
  assert.deepEqual(session.fake.calls.models, [{ kind: "chat" }]);
  assert.equal(session.fake.calls.complete.length, 1);
  assert.equal(
    session.fake.calls.complete[0].messages[0].content,
    "让 Grace 把 0.9 的更新日志补上，只读，不要动代码",
  );
  // The one thing this channel must never do.
  assert.deepEqual(session.fake.calls.create, []);
  await session.cleanup();
});

test("the sentence channel refuses an empty or over-long sentence before any model is asked", async () => {
  const session = await load();
  for (const payload of [{}, { text: "" }, { text: "   " }, { text: 42 }, { text: "x".repeat(2001) }]) {
    const answer = await session.main.onPanelInvoke("super-agent.draft-from-text", payload);
    assert.equal(answer.ok, false, JSON.stringify(payload).slice(0, 40));
    assert.equal(answer.code, "INVALID_ARGUMENT");
  }
  assert.equal(session.fake.calls.complete.length, 0);
  // The bound itself is accepted, at 2,000 characters.
  const atLimit = await session.main.onPanelInvoke("super-agent.draft-from-text", { text: "x".repeat(2000) });
  assert.equal(atLimit.ok, true);
  await session.cleanup();
});

test("a model answer that is not a card comes back as DRAFT_UNPARSEABLE with its beginning", async () => {
  const session = await load({ answer: "I have created the task for Grace. Anything else?" });
  const answer = await session.main.onPanelInvoke("super-agent.draft-from-text", { text: "do it" });
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "DRAFT_UNPARSEABLE");
  assert.match(answer.message, /I have created the task for Grace/);
  assert.deepEqual(session.fake.calls.create, []);
  await session.cleanup();
});

test("an unavailable model and a provider refusal keep the host's code", async () => {
  const missing = await load({ settings: { dispatchModel: "anthropic/claude-9" } });
  const refused = await missing.main.onPanelInvoke("super-agent.draft-from-text", { text: "do it" });
  assert.equal(refused.code, "MODEL_UNAVAILABLE");
  assert.equal(missing.fake.calls.complete.length, 0, "a stored model that is not ready costs no call");
  await missing.cleanup();

  const failing = await load();
  failing.fake.state.completeFailure = { code: "PROVIDER_RATE_LIMITED", message: "slow down" };
  const answer = await failing.main.onPanelInvoke("super-agent.draft-from-text", { text: "do it" });
  assert.equal(answer.code, "PROVIDER_RATE_LIMITED");
  assert.match(answer.message, /slow down/);
  await failing.cleanup();
});

test("a second sentence while one is in flight is BUSY, and the first still lands", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const session = await load();
  session.fake.state.answer = async (input) => {
    await gate;
    return { text: JSON.stringify({ employeeId: "emp-2", title: "T", prompt: "P" }), modelKey: input.modelKey };
  };
  const first = session.main.onPanelInvoke("super-agent.draft-from-text", { text: "first" });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await session.main.onPanelInvoke("super-agent.draft-from-text", { text: "second" });
  assert.equal(second.ok, false);
  assert.equal(second.code, "BUSY");
  release();
  const landed = await first;
  assert.equal(landed.ok, true);
  assert.equal(session.fake.calls.complete.length, 1, "the refused sentence cost no completion");
  await session.cleanup();
});

test("an empty roster is NO_EMPLOYEE rather than a card for nobody", async () => {
  const session = await load();
  session.fake.app.tasks.roster = async () => ({ employees: [] });
  const answer = await session.main.onPanelInvoke("super-agent.draft-from-text", { text: "do it" });
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "NO_EMPLOYEE");
  assert.equal(session.fake.calls.complete.length, 0);
  await session.cleanup();
});

test("the sentence is kept with the form's draft and never in the log", async () => {
  const session = await load();
  const logged = [];
  const warn = console.warn;
  console.warn = (line) => logged.push(String(line));
  try {
    await session.main.onPanelInvoke("super-agent.draft", {
      draft: { employeeId: "emp-2", title: "", prompt: "", quick: "让 Grace 补更新日志", maxPermission: "read-only" },
    });
  } finally {
    console.warn = warn;
  }
  const stored = await session.readState();
  assert.equal(stored.draft.quick, "让 Grace 补更新日志");
  assert.equal(JSON.stringify(logged).includes("Grace"), false, "the sentence is not logged");
  // The sentence alone is enough to keep the draft: nothing typed yet in the fields.
  assert.ok(stored.draft, "a sentence with no card yet is still work in progress");
  await session.cleanup();
});
