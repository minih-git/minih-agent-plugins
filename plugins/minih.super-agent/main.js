"use strict";

/**
 * Super Agent: a dispatch desk and a monitoring wall over the app's own task
 * ledger. No model, no conversation, no copy of a task row.
 *
 * The plugin process does three things and nothing else:
 *
 * - runs one resident service (`lib/store.js`) that keeps a snapshot of the
 *   redacted task list and the employee roster, merged live from the stage
 *   changes the app pushes for every task and rounded out by a fallback read;
 * - answers the three page surfaces — the sidebar home, the work-panel board and
 *   the floating orb — on one fixed channel with that snapshot, and performs the
 *   explicit actions they ask for (`tasks.create`, `tasks.send`, `tasks.stop`,
 *   `tasks.archive`);
 * - keeps one small JSON file of its own: the unsent dispatch form, a highlight
 *   and a note per task, and which columns are collapsed.
 *
 * Everything else belongs to the app. The two jumps a page can make — opening a
 * task's conversation and opening this plugin's sidebar page — are deliberately
 * absent here: they stand for a click in a page, the page makes them through the
 * host's own bridge, and the host refuses them from this process.
 */

const fs = require("node:fs/promises");
const path = require("node:path");

const metaFile = require("./lib/meta");
const { POLL_OPEN_MS, createTaskStore } = require("./lib/store");
const { answer, coded } = require("./lib/errors");

/** The one contribution this plugin registers as a resident service. */
const SERVICE_ID = "task-store";
const COMMAND_ID = "super-agent.orb";
const MAX_TITLE = 200;

/** Every channel a page may ask for. Anything else is `UNSUPPORTED`. */
const CHANNEL = {
  snapshot: "super-agent.snapshot",
  create: "super-agent.create",
  send: "super-agent.send",
  stop: "super-agent.stop",
  archive: "super-agent.archive",
  flags: "super-agent.flags",
  columns: "super-agent.columns",
  draft: "super-agent.draft",
};

let host = null;
let pluginId = "minih.super-agent";
let store = null;
let meta = metaFile.emptyMeta();
let metaPath = null;
let writing = Promise.resolve();
let subscriptions = [];

/** One line on stderr at most: the host owns the log surface. */
function log(message) {
  console.warn(`[super-agent] ${message}`);
}

async function readMeta(file) {
  try {
    return metaFile.normalizeMeta(JSON.parse(await fs.readFile(file, "utf8")));
  } catch {
    // No file yet, or one this plugin cannot read: its own annotations are worth
    // less than a working plugin, and nothing the app owns lives here.
    return metaFile.emptyMeta();
  }
}

/**
 * Save the whole file, one writer at a time.
 *
 * A draft and a highlight can be saved within milliseconds of each other, and a
 * whole-document write that lets the older snapshot win would silently undo the
 * newer one. The write goes beside the target and is renamed over it, so a crash
 * in the middle leaves the previous file intact instead of half a JSON document.
 */
function persist() {
  if (!metaPath) return writing;
  writing = writing
    .then(async () => {
      await fs.mkdir(path.dirname(metaPath), { recursive: true });
      const temporary = `${metaPath}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(meta, null, 2), "utf8");
      await fs.rename(temporary, metaPath);
    })
    .catch((error) => {
      log(`could not write the plugin's own state: ${error?.message ?? error}`);
    });
  return writing;
}

function requireText(value, field, max) {
  if (typeof value !== "string" || !value.trim()) {
    throw coded("INVALID_ARGUMENT", `${field} is required`);
  }
  return value.trim().slice(0, max);
}

function projectIdOf(value) {
  if (value === null || value === undefined || value === "") return null;
  const id = typeof value === "string" ? Number(value) : value;
  if (!Number.isInteger(id) || id <= 0) throw coded("INVALID_ARGUMENT", "projectId must be a positive integer");
  return id;
}

/** The service keeps the snapshot; without it there is nothing to answer with. */
async function startService() {
  await store?.start();
}

function stopService() {
  store?.stop();
}

/**
 * Bring the cache up to date before answering a page.
 *
 * The timer already refreshes on its own, so this only matters when the cache is
 * older than one open interval — a page that was closed for a while, or the first
 * request after startup. Concurrent pages share the store's single in-flight read.
 */
async function ensureFresh() {
  const stamp = store.snapshot().refreshedAt;
  if (!stamp || Date.now() - stamp >= POLL_OPEN_MS) await store.refresh();
}

async function createTask(payload) {
  const employeeId = requireText(payload?.employeeId, "employeeId", metaFile.LIMITS.employeeId);
  const title = requireText(payload?.title, "title", MAX_TITLE);
  const prompt = requireText(payload?.prompt, "prompt", metaFile.LIMITS.prompt);
  // `auto` is never requested: the host refuses it for plugin-created tasks, and
  // the manifest ceiling is `accept-edits` anyway.
  const maxPermission = payload?.maxPermission === "read-only" ? "read-only" : "accept-edits";
  const projectId = projectIdOf(payload?.projectId);
  const created = await store.create({
    employeeId,
    title,
    prompt,
    maxPermission,
    ...(projectId === null ? {} : { projectId }),
  });
  // The form was sent, so nothing unsaved is left to protect or to refill.
  metaFile.writeDraft(meta, null);
  await persist();
  return created;
}

function knownTask(taskId) {
  const id = typeof taskId === "string" ? taskId : "";
  if (!id) throw coded("INVALID_ARGUMENT", "taskId is required");
  const task = store.snapshot().tasks.find((candidate) => candidate.taskId === id);
  if (!task) throw coded("NOT_FOUND", "no such task");
  return task;
}

/**
 * Page -> plugin.
 *
 * Every answer is a value, never a throw: the page maps `code` to a sentence in
 * the user's language, and a rejected bridge call would only hand it a string it
 * cannot translate. The channel names are this plugin's own; the host handles its
 * own reserved ones before this is reached.
 */
async function onPanelInvoke(channel, payload) {
  if (!store) return { ok: false, code: "PLUGIN_NOT_LOADED", message: "the plugin is not loaded" };
  try {
    switch (String(channel)) {
      case CHANNEL.snapshot: {
        await ensureFresh();
        return { ok: true, snapshot: store.snapshot(payload?.clientId) };
      }
      case CHANNEL.create:
        return { ok: true, ...(await createTask(payload)) };
      case CHANNEL.send: {
        const task = knownTask(payload?.taskId);
        // `store.send` is what enforces ownership: a task this plugin did not
        // create is `NOT_MINE` here and `NOT_FOUND` on the host.
        return { ok: true, ...(await store.send(task.taskId, requireText(payload?.prompt, "prompt", metaFile.LIMITS.prompt))) };
      }
      case CHANNEL.stop: {
        const task = knownTask(payload?.taskId);
        return { ok: true, ...(await store.stopTask(task.taskId)) };
      }
      case CHANNEL.archive: {
        const task = knownTask(payload?.taskId);
        // `store.archive` decides whether this task is in a state the app files
        // away, and the app decides again: `INVALID_STATE` from either side
        // travels back with its code.
        return { ok: true, ...(await store.archive(task.taskId)) };
      }
      case CHANNEL.flags: {
        const task = knownTask(payload?.taskId);
        metaFile.setTaskFlags(meta, task.taskId, {
          ...("priority" in (payload ?? {}) ? { priority: payload.priority } : {}),
          ...("note" in (payload ?? {}) ? { note: payload.note } : {}),
        });
        await persist();
        return { ok: true, flags: meta.tasks[task.taskId] ?? null };
      }
      case CHANNEL.columns: {
        const column = typeof payload?.column === "string" ? payload.column : "";
        if (!column) throw coded("INVALID_ARGUMENT", "column is required");
        metaFile.setColumnCollapsed(meta, column, payload?.collapsed === true);
        await persist();
        return { ok: true, columns: meta.columns };
      }
      case CHANNEL.draft: {
        metaFile.writeDraft(meta, payload?.draft ?? null);
        await persist();
        return { ok: true };
      }
      default:
        return { ok: false, code: "UNSUPPORTED", message: `unknown channel: ${String(channel)}` };
    }
  } catch (error) {
    return answer(error, log);
  }
}

/**
 * Read-only report asked before a teardown: an unsent form is the one thing here
 * that would be lost, and only while it is recent enough to still be work in
 * progress (see `lib/meta.js`). Side-effect free by contract.
 */
async function onActiveWork() {
  if (!metaFile.hasActiveDraft(meta)) return null;
  let locale = "en";
  try {
    const value = await host?.app?.getLocale?.();
    if (typeof value === "string" && value.startsWith("zh")) locale = "zh-CN";
  } catch {
    // A locale that cannot be read is not worth failing a teardown report over.
  }
  return locale === "zh-CN"
    ? "派活表单里还有一条没发出去的指令，停用或卸载后会丢掉。"
    : "The dispatch form still holds an instruction you have not sent, and it would be lost.";
}

async function onCommand() {
  if (typeof host?.ui?.openPanel !== "function") {
    throw coded("UNSUPPORTED", "this host does not expose pi.ui.openPanel");
  }
  await host.ui.openPanel();
}

async function onLoad() {
  host = globalThis.pi;
  pluginId = host?.plugin?.getId?.() ?? pluginId;
  metaPath = path.join(await host.plugin.getDataPath(), metaFile.FILE);
  meta = await readMeta(metaPath);
  store = createTaskStore({
    api: host.tasks,
    meta,
    pluginId,
    log,
  });

  if (typeof host.services?.register === "function") {
    host.services.register({ id: SERVICE_ID, start: startService, stop: stopService });
  } else {
    // A host without the service surface still gets a working snapshot: the
    // plugin's own lifetime is then the only lifetime the store has.
    await startService();
  }

  if (typeof host.commands?.register === "function") {
    await host.commands.register({
      id: COMMAND_ID,
      title: "Super Agent: Show the orb",
      category: "Super Agent",
      keywords: ["super agent", "orb", "tasks", "员工", "任务", "小球"],
      run: onCommand,
    });
  }

  subscriptions = [
    {
      // The host delivers `{ taskId, stage, stageChangedAt }` for every task this
      // plugin may read, and only while it is loaded. A row already on screen
      // moves now; a task this plugin has never seen is read once, shortly.
      event: "tasks:changed",
      handler: (event) => store?.noteStageChange(event),
    },
  ];
  for (const { event, handler } of subscriptions) host.events.on(event, handler);
}

async function onUnload() {
  for (const { event, handler } of subscriptions) {
    try {
      host?.events?.off?.(event, handler);
    } catch {
      // A subscription that is already gone needs no cleanup.
    }
  }
  subscriptions = [];
  stopService();
  store = null;
  // Waiting for the queue means a reload, or a test that removes the data
  // folder, cannot catch a write half way.
  await writing;
  host = null;
}

module.exports = { CHANNEL, onActiveWork, onLoad, onPanelInvoke, onUnload };
