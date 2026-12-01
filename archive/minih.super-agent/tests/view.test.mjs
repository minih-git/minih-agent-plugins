import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { codeText, strings, TEXT } from "../view/strings.js";
import {
  COLUMN_ORDER,
  blockerText,
  canArchive,
  cardFacts,
  columnsOf,
  employeeName,
  filterTasks,
  groupByEmployee,
  orbNumber,
  orbState,
  question,
  relativeTime,
  stageId,
  stageLabel,
  stageTime,
} from "../view/model.js";

const require = createRequire(import.meta.url);
const { CODES } = require("../lib/errors.js");

/**
 * The page half, checked where a browser is not needed.
 *
 * Three things are asserted here and nowhere else: every class a page script or an
 * entry document names has a rule in the stylesheet (an unstyled class is how a
 * card ends up broken in one surface only), every sentence the page can print
 * exists in both languages — including one per error code the plugin can answer
 * with — and no page reaches the app's task API directly. The last one is the rule
 * that keeps the resident store the single reader.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(join(root, file), "utf8");
const viewFiles = readdirSync(join(root, "view")).filter((file) => /\.(js|html)$/.test(file));
const viewSources = viewFiles.map((file) => ({ file, source: read(join("view", file)) }));
const css = read("view/styles.css");

/** Class tokens a page names, from a `class` property and from `classList` calls. */
function usedClasses() {
  const tokens = new Set();
  for (const { source } of viewSources) {
    for (const match of source.matchAll(/class:\s*"([^"]+)"/g)) {
      for (const token of match[1].split(/\s+/)) if (token) tokens.add(token);
    }
    for (const match of source.matchAll(/class="([^"]+)"/g)) {
      for (const token of match[1].split(/\s+/)) if (token) tokens.add(token);
    }
    for (const match of source.matchAll(/classList\.(?:add|remove|toggle)\(\s*"([^"]+)"/g)) {
      tokens.add(match[1]);
    }
  }
  return tokens;
}

/**
 * Class tokens the stylesheet styles.
 *
 * The match has to start with a letter, which is what keeps `0.45`, `1.5s` and
 * `rgba(…, 0.16)` out of the set, and it deliberately does not require a delimiter
 * before the dot so that a compound selector such as `.banner.is-error` yields both
 * of its classes.
 */
function styledClasses() {
  const tokens = new Set();
  for (const match of withoutComments(css).matchAll(/\.([a-zA-Z_][\w-]*)/g)) tokens.add(match[1]);
  return tokens;
}

/** A source file with its comments removed, so prose about a rule is not the rule. */
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("every class a page names has a rule in the stylesheet", () => {
  const styled = styledClasses();
  const missing = [...usedClasses()].filter((token) => !styled.has(token)).sort();
  assert.deepEqual(missing, [], `these classes are used but never styled: ${missing.join(", ")}`);
});

test("the stylesheet keeps no rule for a class no page names", () => {
  const used = usedClasses();
  const dead = [...styledClasses()].filter((token) => !used.has(token)).sort();
  assert.deepEqual(dead, [], `these rules style nothing: ${dead.join(", ")}`);
});

test("no page builds HTML from a string", () => {
  for (const { file, source } of viewSources) {
    assert.equal(/innerHTML|insertAdjacentHTML|outerHTML/.test(withoutComments(source)), false, file);
  }
});

test("the only channels a page names are the plugin's own, plus the jobs the host does", () => {
  // A page asks the resident store for a snapshot; it never reads the ledger
  // itself. The host channels it may still use are its own glance-at-the-app jobs
  // and the two page-only jumps, which go through `pluginBridge.invoke` and never
  // through the plugin's channels: the plugin process is refused those two.
  const allowed = new Set([
    "super-agent.snapshot",
    "super-agent.create",
    "super-agent.send",
    "super-agent.stop",
    "super-agent.archive",
    "super-agent.flags",
    "super-agent.columns",
    "super-agent.draft",
    "super-agent.draft-from-text",
    "app.getAppearance",
  ]);
  for (const { file, source } of viewSources) {
    assert.equal(/pi\.tasks|tasks\.list\(|tasks\.roster\(/.test(source), false, `${file} must not poll the app`);
    for (const match of source.matchAll(/call\(\s*"([^"]+)"[^)]*\)/g)) {
      assert.ok(allowed.has(match[1]), `${file} calls an unexpected channel: ${match[1]}`);
    }
    // `ui.openSession` / `ui.openView` exist in a page only as a bridge call.
    assert.equal(/call\(\s*"ui\./.test(source), false, `${file} must not forward a jump through the plugin`);
  }
});

test("the two jumps a page makes are bridge calls, and the orb asks for its own view", () => {
  const app = read("view/app.js");
  assert.match(app, /bridge\.invoke\(channel, payload\)/);
  assert.match(app, /jump\("ui\.openSession", \{ sessionId \}\)/);
  assert.match(app, /jump\("ui\.openView", \{ viewId \}\)/);
  // The id the orb opens is the one the manifest declares for the sidebar page.
  const manifest = JSON.parse(read("manifest.json"));
  const orb = read("view/orb.js");
  const declared = orb.match(/HOME_VIEW_ID = "([^"]+)"/)?.[1];
  assert.ok(declared, "the orb names the view it opens");
  assert.ok(
    manifest.contributes.views.some((view) => view.id === declared && view.placement === "sidebar"),
    `${declared} must be a sidebar view this plugin declares`,
  );
  // A click is the person's gesture: the click and the key both call the jump.
  assert.match(orb, /orb\.addEventListener\("click"/);
  assert.match(orb, /"keydown"/);
  assert.match(orb, /state\.ctx\?\.openView\?\.\(HOME_VIEW_ID\)/);
});

test("every error code the plugin can answer with has a sentence in both languages", () => {
  for (const code of CODES) {
    for (const locale of ["en", "zh-CN"]) {
      const table = strings(locale).codes;
      assert.ok(table[code], `${locale} has no sentence for ${code}`);
      assert.ok(codeText(locale, code).length > 10, `${locale}/${code} is too short to be a sentence`);
    }
  }
  // A code this table does not know is printed as the fallback, not as a guess.
  assert.equal(codeText("en", "SOMETHING_NEW"), strings("en").codes.UNKNOWN);
  assert.equal(codeText("en", undefined), strings("en").codes.UNKNOWN);
});

test("both languages say everything, with the same shape", () => {
  const walk = (left, right, path = "") => {
    assert.deepEqual(Object.keys(left).sort(), Object.keys(right).sort(), `keys differ at ${path || "root"}`);
    for (const key of Object.keys(left)) {
      const a = left[key];
      const b = right[key];
      if (a && typeof a === "object") {
        walk(a, b, `${path}.${key}`);
      } else {
        assert.equal(typeof a, typeof b, `${path}.${key} is a ${typeof a} in en and a ${typeof b} in zh-CN`);
      }
    }
  };
  walk(TEXT.en, TEXT["zh-CN"]);
  // A locale the host may report that this plugin has no table for falls back to
  // English rather than to an empty page.
  assert.equal(strings("de"), TEXT.en);
  assert.equal(strings("zh-TW"), TEXT["zh-CN"]);
});

test("the stage names cover the host's seven stages and the archived row", () => {
  for (const locale of ["en", "zh-CN"]) {
    const table = strings(locale).stages;
    for (const stage of ["queued", "working", "waiting", "person/answer", "person/accept", "blocked", "failed", "archived", "unknown"]) {
      assert.ok(table[stage], `${locale} has no name for ${stage}`);
    }
  }
  const t = strings("zh-CN");
  assert.equal(stageLabel({ stage: "working", archivedAt: null }, t), t.stages.working);
  assert.equal(stageLabel({ stage: "failed", archivedAt: 1 }, t), t.stages.archived);
  // An unknown stage is named as unknown *and* printed, never replaced by a guess.
  assert.match(stageLabel({ stage: "inventing", archivedAt: null }, t), new RegExp(t.stages.unknown));
  assert.match(stageLabel({ stage: "inventing", archivedAt: null }, t), /inventing/);
  assert.equal(stageId({}), "unknown");
});

test("a relative time reads as a person would say it", () => {
  const t = strings("en");
  const now = 10 * 86_400_000;
  assert.equal(relativeTime(now - 1_000, now, t), t.time.justNow);
  assert.equal(relativeTime(now - 5 * 60_000, now, t), t.time.minutes(5));
  assert.equal(relativeTime(now - 3 * 3_600_000, now, t), t.time.hours(3));
  assert.equal(relativeTime(now - 2 * 86_400_000, now, t), t.time.days(2));
  // A clock that disagrees with the app must not print "-4 min ago".
  assert.equal(relativeTime(now + 5 * 60_000, now, t), t.time.justNow);
});

test("the four columns hold the tasks the store put in them", () => {
  const tasks = [
    { taskId: "a", column: "queued" },
    { taskId: "b", column: "active" },
    { taskId: "c", column: "done" },
    { taskId: "d", column: null },
  ];
  const grouped = columnsOf(tasks);
  assert.deepEqual(Object.keys(grouped), COLUMN_ORDER);
  assert.deepEqual(grouped.queued.map((task) => task.taskId), ["a"]);
  assert.deepEqual(grouped.done.map((task) => task.taskId), ["c"]);
  // A row whose column could not be resolved is in no column at all: the board
  // does not invent a fifth one for a state it does not understand.
  assert.equal(Object.values(grouped).flat().length, 3);
  assert.deepEqual(columnsOf([]), { queued: [], active: [], waiting: [], done: [] });
});

test("the home page's filters combine, and never hide more than they say", () => {
  const tasks = [
    { taskId: "a", title: "Fix the build", employeeId: "emp-1", column: "active", mine: true },
    { taskId: "b", title: "Write the docs", employeeId: "emp-1", column: "waiting", mine: false },
    { taskId: "c", title: "Fix the tests", employeeId: "emp-2", column: "queued", mine: true },
  ];
  assert.deepEqual(filterTasks(tasks).map((t) => t.taskId), ["a", "b", "c"]);
  assert.deepEqual(filterTasks(tasks, { query: "fix" }).map((t) => t.taskId), ["a", "c"]);
  assert.deepEqual(filterTasks(tasks, { query: "FIX" }).map((t) => t.taskId), ["a", "c"]);
  assert.deepEqual(filterTasks(tasks, { column: "waiting" }).map((t) => t.taskId), ["b"]);
  assert.deepEqual(filterTasks(tasks, { employeeId: "emp-1" }).map((t) => t.taskId), ["a", "b"]);
  assert.deepEqual(filterTasks(tasks, { onlyMine: true }).map((t) => t.taskId), ["a", "c"]);
  assert.deepEqual(filterTasks(tasks, { query: "fix", employeeId: "emp-2" }).map((t) => t.taskId), ["c"]);
  assert.deepEqual(filterTasks(tasks, { query: "nothing matches this" }), []);
});

test("tasks are grouped by employee, and an employee who left keeps their rows", () => {
  const employees = [
    { employeeId: "emp-1", name: "Ada" },
    { employeeId: "emp-2", name: "Grace" },
  ];
  const tasks = [
    { taskId: "a", employeeId: "emp-2" },
    { taskId: "b", employeeId: "emp-1" },
    { taskId: "c", employeeId: "emp-gone" },
  ];
  const groups = groupByEmployee(tasks, employees, "Unknown employee");
  assert.deepEqual(groups.map((group) => group.employee.name), ["Ada", "Grace", "Unknown employee"]);
  assert.deepEqual(groups[0].tasks.map((task) => task.taskId), ["b"]);
  assert.deepEqual(groups[2].tasks.map((task) => task.taskId), ["c"]);
  assert.equal(employeeName(employees, "emp-2", "?"), "Grace");
  assert.equal(employeeName(employees, "nobody", "?"), "?");
});

test("the orb is alarm-coloured only for work that waits on a person", () => {
  assert.deepEqual(orbState({ running: 0, waiting: 0 }), { running: 0, waiting: 0, alarmed: false, idle: true });
  assert.equal(orbState({ running: 2, waiting: 0 }).alarmed, false);
  assert.equal(orbState({ running: 0, waiting: 1 }).alarmed, true);
  assert.equal(orbState({ running: 5, waiting: 2 }).idle, false);
  assert.equal(orbState(undefined).idle, true);
  assert.equal(orbNumber(7), "7");
  assert.equal(orbNumber(120), "99+");
  assert.equal(orbNumber(-1), "0");
  assert.equal(orbNumber(undefined), "0");
});

/** A board task, complete enough for the card rules. */
function task(overrides = {}) {
  return {
    taskId: "task-1",
    title: "Fix the flaky test",
    stage: "working",
    stageChangedAt: 1_000,
    column: "active",
    archivedAt: null,
    mine: true,
    waiting: [],
    blocker: null,
    result: null,
    ...overrides,
  };
}

test("a card's stage clock reads as time in that stage", () => {
  const t = strings("en");
  const zh = strings("zh-CN");
  const now = 10 * 86_400_000;
  assert.equal(stageTime(now - 1_000, now, t), t.time.stage.justNow);
  assert.equal(stageTime(now - 12 * 60_000, now, t), "12 min in this stage");
  assert.equal(stageTime(now - 3 * 3_600_000, now, t), "3 h in this stage");
  assert.equal(stageTime(now - 2 * 86_400_000, now, t), "2 d in this stage");
  assert.equal(stageTime(now - 12 * 60_000, now, zh), "在此阶段 12 分钟");
  // A clock that disagrees with the app must not print a negative time.
  assert.equal(stageTime(now + 5 * 60_000, now, t), t.time.stage.justNow);
  assert.equal(stageTime(undefined, now, t), t.time.stage.justNow);
});

test("a task waiting for an answer shows its question and the answers offered", () => {
  const t = strings("en");
  const asked = task({
    stage: "person/answer",
    column: "waiting",
    waiting: [
      { question: "Ship from main?", options: ["Yes", "No"] },
      { question: "Which branch?", options: ["main"] },
    ],
  });
  assert.deepEqual(question(asked), { question: "Ship from main?", options: ["Yes", "No"] });
  const facts = cardFacts(asked, t);
  assert.equal(facts.asking.question, "Ship from main?");
  assert.deepEqual(facts.asking.options, ["Yes", "No"]);
  assert.equal(facts.answerable, true);
  // A question with no options still has a free answer, and no option buttons.
  assert.deepEqual(question(task({ stage: "person/answer", waiting: [{ question: "Why?" }] })).options, []);
  // Somebody else's task cannot be answered from here: the options are not offered.
  const theirs = cardFacts(task({ stage: "person/answer", mine: false, waiting: [{ question: "Q", options: ["A"] }] }), t);
  assert.equal(theirs.asking.question, "Q");
  assert.equal(theirs.answerable, false);
  // Only the answer stage asks; every other stage has no question block.
  assert.equal(cardFacts(task({ waiting: [{ question: "Q", options: [] }] }), t).asking, null);
  assert.equal(question({}), null);
});

test("a blocked task says why in the app's own vocabulary", () => {
  const en = strings("en");
  const zh = strings("zh-CN");
  for (const [reason, sentence] of Object.entries(en.card.blocked)) {
    assert.equal(blockerText(task({ stage: "blocked", blocker: { reason } }), en), sentence);
  }
  assert.equal(blockerText(task({ stage: "blocked", blocker: { reason: "stopped" } }), zh), zh.card.blocked.stopped);
  // A code with no sentence is named, not guessed at.
  assert.match(blockerText(task({ stage: "blocked", blocker: { reason: "newcode" } }), en), /newcode/);
  assert.equal(blockerText(task({ stage: "blocked", blocker: null }), en), en.card.blockedUnknown);
  // The blocked sentence belongs to the blocked stage, and stops when archived.
  assert.equal(cardFacts(task({ stage: "working" }), en).blocked, "");
  assert.equal(cardFacts(task({ stage: "blocked", archivedAt: 5, blocker: { reason: "error" } }), en).blocked, "");
  assert.equal(
    cardFacts(task({ stage: "blocked", blocker: { reason: "interrupted" } }), en).blocked,
    en.card.blocked.interrupted,
  );
});

test("a task waiting for review shows the summary, and only at that stage", () => {
  const t = strings("en");
  const review = cardFacts(task({ stage: "person/accept", column: "waiting", result: { summary: "Twelve tests fixed." } }), t);
  assert.equal(review.reviewing, "Twelve tests fixed.");
  assert.equal(review.archivable, true);
  // Before the review stage the summary is not shown, and an empty one reads as empty.
  assert.equal(cardFacts(task({ result: { summary: "x" } }), t).reviewing, "");
  assert.equal(cardFacts(task({ stage: "person/accept", result: null }), t).reviewing, "");
  // Only a task this plugin created can be accepted and filed from here.
  assert.equal(cardFacts(task({ stage: "person/accept", mine: false, result: { summary: "x" } }), t).archivable, false);
});

test("the archive button appears exactly where the app files work away", () => {
  assert.equal(canArchive(task({ stage: "failed", column: "done" })), true);
  assert.equal(canArchive(task({ stage: "person/accept", column: "waiting" })), true);
  assert.equal(canArchive(task({ stage: "blocked", column: "waiting", blocker: { reason: "stopped" } })), true);
  // Still running, blocked for another reason, somebody else's, already filed.
  assert.equal(canArchive(task({ stage: "working", column: "active" })), false);
  assert.equal(canArchive(task({ stage: "queued", column: "queued" })), false);
  assert.equal(canArchive(task({ stage: "person/answer", column: "waiting" })), false);
  assert.equal(canArchive(task({ stage: "blocked", blocker: { reason: "error" }, column: "waiting" })), false);
  assert.equal(canArchive(task({ stage: "blocked", blocker: { reason: "interrupted" }, column: "waiting" })), false);
  assert.equal(canArchive(task({ stage: "failed", column: "done", mine: false })), false);
  assert.equal(canArchive(task({ stage: "failed", column: "done", archivedAt: 5 })), false);
  assert.equal(canArchive(null), false);
});
