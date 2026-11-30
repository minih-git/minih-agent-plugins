import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

/**
 * The manifest this plugin publishes, checked against the host's own rules.
 *
 * The desktop's `validateManifest` is the authority, but a plugin checkout can be
 * ahead of the devkit it is tested with, so the rules this manifest relies on are
 * pinned here: which permission a contribution needs, which ceiling `tasks.manage`
 * may declare, where a widget's minimum size is, and that every file named in the
 * manifest is really in the tree. A drift between the manifest and the code — a
 * view removed, an entry renamed — would otherwise only show up as a plugin that
 * loads and then has nothing to show.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const exists = (file) => statSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true;
const localized = (value) =>
  Boolean(value && typeof value === "object" && value.en && value["zh-CN"]);
const CONTRIB_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

test("the plugin is published as minih.super-agent 0.3.0, versioned with its package", () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.id, "minih.super-agent");
  assert.equal(manifest.version, "0.3.0");
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.name, "Super Agent");
  assert.equal(manifest.author, "minih-git");
  assert.equal(manifest.license, "MIT");
  assert.equal(manifest.main, "main.js");
  assert.ok(exists(manifest.main));
  assert.deepEqual(manifest.activationEvents, ["onStartup"]);
  assert.ok(exists("README.md"), "a plugin a person installs needs its own README");
});

test("it declares the one host version whose task API it uses", () => {
  // `pi.ui.openSession` / `openView` from a page, `tasks.archive`, the richer
  // `PluginTaskSummary` and a `tasks:changed` event for every readable task are
  // all published by 1.13.0; nothing here needs a slice of the host that is
  // still unmerged.
  assert.equal(manifest.engines.minihAgent, ">=1.13.0");
});

test("it asks for exactly the capabilities it uses", () => {
  assert.deepEqual([...manifest.permissions].sort(), [
    "agent.complete",
    "background.service",
    "models.list",
    "tasks.manage",
    "tasks.read",
    "ui.panel",
    "ui.view",
  ]);
  // The resident store is what makes one read serve every page.
  assert.deepEqual(manifest.contributes.services.map((service) => service.id), ["task-store"]);
  assert.ok(CONTRIB_ID.test(manifest.contributes.services[0].id));
  // 0.3.0 adds the one model surface it uses — a single completion, and the model
  // list that completion has to be chosen from — and nothing else: no digest, no
  // timer, no notification of its own, no filesystem write and no network.
  for (const absent of ["notify", "scheduler", "fs.write", "net.domains", "embeddings.run", "clipboard.write"]) {
    assert.equal(manifest.permissions.includes(absent), false, `${absent} is not a capability this plugin uses`);
  }
});

test("the two settings are the model a sentence is drafted with", () => {
  const settings = manifest.contributes.settings;
  assert.deepEqual(settings.map((entry) => entry.key), ["dispatchModel", "dispatchThinkingLevel"]);
  const model = settings[0];
  // A `model` setting carries no enum: the installed-plugin sheet fills its options
  // from the live ready-model list, and empty means the app's default model.
  assert.equal(model.type, "model");
  assert.equal("enum" in model, false);
  assert.equal(model.default, "");
  const thinking = settings[1];
  assert.equal(thinking.type, "select");
  assert.equal(thinking.default, "off");
  assert.ok(thinking.enum.some((option) => option.value === "off"));
  // Both titles and descriptions are readable in both languages.
  for (const entry of settings) {
    assert.match(entry.title, /[\u4e00-\u9fff]/u, `${entry.key} title is bilingual`);
    assert.match(entry.description, /[\u4e00-\u9fff]/u, `${entry.key} description is bilingual`);
  }
});

test("the task ceiling it may request stops at accept-edits", () => {
  assert.equal(manifest.tasks.manage.maxPermission, "accept-edits");
  // Never `auto`: the host refuses it for plugin-created tasks anyway, and asking
  // would tell the person this plugin can remove their approval step.
  assert.notEqual(manifest.tasks.manage.maxPermission, "auto");
  assert.equal("tasks" in manifest, true);
  // The two quotas 1.13.0 lets a manifest raise, at their ceiling: the board is
  // meant to watch many employees at once, and fifty open tasks is the host's cap.
  assert.equal(manifest.tasks.manage.maxOpenTasks, 50);
  assert.equal(manifest.tasks.manage.maxCreatesPerHour, 100);
});

test("the two views and the orb are declared, and every file they name exists", () => {
  const views = manifest.contributes.views;
  assert.equal(views.length, 2);
  const byId = Object.fromEntries(views.map((view) => [view.id, view]));
  assert.deepEqual(Object.keys(byId).sort(), ["board", "home"]);
  for (const view of views) {
    assert.ok(CONTRIB_ID.test(view.id), view.id);
    assert.ok(localized(view.title), `${view.id} title is in both languages`);
    assert.ok(view.icon, `${view.id} names one of the host's icons`);
    assert.ok(exists(view.entry), `${view.entry} must be in the tree`);
    assert.ok(["panel", "sidebar"].includes(view.placement), view.placement);
  }
  // The home page owns the centre pane; the board follows a conversation.
  assert.equal(byId.home.placement, "sidebar");
  assert.equal(byId.board.placement, "panel");

  assert.equal(manifest.ui.shape, "widget");
  assert.ok(exists(manifest.ui.panel), "the widget entry must be in the tree");
  // The host's floor for a widget, and the shape a plugin wants here.
  assert.ok(manifest.ui.width >= 120 && manifest.ui.height >= 120);
  assert.equal(manifest.ui.resizable, false);
  assert.ok(localized(manifest.ui.title));

  // A widget is opened by the user: the palette entry is its only door, because a
  // contributed view cannot be brought to the front from the plugin process.
  const command = manifest.contributes.commands.find((entry) => entry.id === "super-agent.orb");
  assert.ok(command, "the orb needs a command");
  assert.ok(typeof command.title === "string" && command.title.length > 0);
  assert.ok(Array.isArray(command.keywords) && command.keywords.length > 0);
});

test("the three surfaces are three documents, because a view is never told which one it is", () => {
  // A contributed view gets its entry URL and a location, never its own view id,
  // so one document cannot serve both pages. Each names itself instead, and the
  // widget placement overrides that in `view/app.js`.
  for (const [file, surface] of [
    ["view/home.html", "home"],
    ["view/board.html", "board"],
    ["view/orb.html", "orb"],
  ]) {
    const html = readFileSync(join(root, file), "utf8");
    assert.match(html, new RegExp(`data-surface="${surface}"`), file);
    assert.match(html, /Content-Security-Policy/, `${file} carries its own policy`);
    assert.match(html, /<script type="module" src="\.\/app\.js"><\/script>/, `${file} loads the shared bundle`);
  }
});

test("both languages describe the plugin, its notes and what it does not do", () => {
  for (const locale of ["en", "zh-CN"]) {
    const entry = manifest.i18n[locale];
    assert.ok(entry, locale);
    assert.ok(entry.name && entry.name.length > 0);
    assert.ok(entry.description.length > 200, `${locale} description explains the plugin`);
    assert.ok(entry.safetyNotes.length > 500, `${locale} safety notes explain the boundaries`);
    assert.match(entry.description, /task|任务/i);
  }
  assert.ok(manifest.safetyNotes.length > 500);
  assert.equal(manifest.i18n.en.name, manifest.i18n["zh-CN"].name);
});

test("the entry point exports the hooks the host calls", () => {
  const main = require("../main.js");
  assert.equal(typeof main.onLoad, "function");
  assert.equal(typeof main.onUnload, "function");
  assert.equal(typeof main.onPanelInvoke, "function");
  assert.equal(typeof main.onActiveWork, "function");
  // Every channel the pages use is one the plugin answers.
  assert.deepEqual(Object.values(main.CHANNEL).sort(), [
    "super-agent.archive",
    "super-agent.columns",
    "super-agent.create",
    "super-agent.draft",
    "super-agent.draft-from-text",
    "super-agent.flags",
    "super-agent.send",
    "super-agent.snapshot",
    "super-agent.stop",
  ]);
  // The two page-only jumps are not channels: the host refuses them here, so this
  // process has nothing to answer with.
  assert.equal(Object.values(main.CHANNEL).some((channel) => channel.startsWith("ui.")), false);
});
