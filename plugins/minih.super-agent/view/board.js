/**
 * The work-panel board: the same tasks as four columns, meant to be watched while
 * a conversation runs.
 *
 * A card can be driven — another instruction, a stop — only when this plugin
 * created that task. The button is disabled otherwise and says why, and the store
 * refuses the call as well: a disabled button is a hint, not a lock.
 *
 * One thing is deliberately missing. A card cannot open the task's own
 * conversation, because the plugin surface has no call that reaches a session;
 * the card offers "copy the title" instead of a button that looks like it goes
 * somewhere and does not.
 */

import { clear, el, rememberFocus, restoreFocus } from "./dom.js";
import { COLUMN_ORDER, columnsOf, employeeName, relativeTime, stageLabel } from "./model.js";

/** How long "title copied" stays on screen. */
const NOTICE_MS = 2_500;

export function create(root) {
  const state = {
    snapshot: null,
    ctx: null,
    /** The one open inline editor: `{ taskId, kind, text }`, or null. */
    editor: null,
    /** The task whose stop is being confirmed, or null. */
    confirmStop: null,
    notice: null,
  };
  let noticeTimer = null;

  clear(root);
  const banner = el("p", { class: "banner is-hidden", role: "alert" });
  const stale = el("p", { class: "board-stale is-hidden" });
  const retry = el("button", { class: "btn btn-quiet board-retry is-hidden", type: "button" });
  const columns = el("div", { class: "columns" });
  const title = el("h1", { class: "head-title" });
  const hint = el("p", { class: "head-sub" });
  const page = el(
    "div",
    { class: "board" },
    el(
      "header",
      { class: "board-head" },
      el("div", { class: "head-titles" }, title, hint),
      el("div", { class: "board-tools" }, stale, retry),
    ),
    banner,
    columns,
  );
  root.append(page);

  retry.addEventListener("click", () => void state.ctx?.refresh({ quiet: false }));

  function staticText() {
    const t = state.ctx.t;
    title.textContent = t.boardTitle;
    hint.textContent = t.counts.sinceInstall;
    retry.textContent = t.connection.retry;
  }

  function setBanner(message, isError = false) {
    state.notice = message ? { message, isError } : null;
    banner.textContent = message ?? "";
    banner.classList.toggle("is-hidden", !message);
    banner.classList.toggle("is-error", Boolean(message) && isError);
  }

  /** A short-lived line: "title copied", "instruction sent". */
  function notify(message, isError = false) {
    setBanner(message, isError);
    if (noticeTimer) clearTimeout(noticeTimer);
    if (!message) return;
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (state.notice?.message === message) setBanner(null);
    }, NOTICE_MS);
  }

  function drawFreshness() {
    const snapshot = state.snapshot;
    const failure = snapshot?.error;
    if (failure) {
      stale.textContent = state.ctx.t.connection.failed(failure.code);
      stale.classList.remove("is-hidden");
      retry.classList.remove("is-hidden");
      return;
    }
    stale.classList.add("is-hidden");
    retry.classList.add("is-hidden");
  }

  function columnNode(id, tasks) {
    const t = state.ctx.t;
    const collapsed = state.snapshot?.columns?.[id] === true;
    const toggle = el(
      "button",
      {
        class: "column-toggle",
        type: "button",
        "aria-expanded": collapsed ? "false" : "true",
        title: collapsed ? t.columns.expand : t.columns.collapse,
        on: { click: () => void setCollapsed(id, !collapsed) },
      },
      el("span", { class: "column-title", text: t.columns[id] }),
      el("span", { class: "column-count", text: String(tasks.length) }),
    );
    const body = el("div", { class: "column-body" });
    body.classList.toggle("is-hidden", collapsed);
    if (!collapsed) {
      if (!tasks.length) body.append(el("p", { class: "column-empty", text: t.list.groupEmpty }));
      else for (const task of tasks) body.append(cardNode(task, t));
    }
    return el(
      "section",
      { class: "column", dataset: { column: id, collapsed: collapsed ? "true" : "false" } },
      el("header", { class: "column-head" }, toggle),
      body,
    );
  }

  async function setCollapsed(id, collapsed) {
    try {
      await state.ctx.call("super-agent.columns", { column: id, collapsed });
    } catch (error) {
      notify(state.ctx.describe(error), true);
      return;
    }
    await state.ctx.refresh({ quiet: true });
  }

  function cardNode(task, t) {
    const mine = task.mine === true;
    const flagged = state.snapshot?.flags?.[task.taskId]?.priority === "high";
    const note = state.snapshot?.flags?.[task.taskId]?.note ?? "";

    const head = el(
      "header",
      { class: "card-head" },
      el("p", { class: "card-title", text: task.title }),
      el("span", { class: "badge", dataset: { stage: task.stage }, text: stageLabel(task, t) }),
    );
    const meta = el(
      "p",
      { class: "card-meta" },
      el("span", { class: "card-employee", text: employeeName(state.snapshot?.employees ?? [], task.employeeId, t.list.unassigned) }),
      el("span", { class: "card-time", text: relativeTime(task.createdAt, Date.now(), t) }),
      mine ? el("span", { class: "card-mine", text: t.list.mine }) : null,
    );

    const actions = el(
      "div",
      { class: "card-actions" },
      el("button", {
        class: "btn btn-small",
        type: "button",
        // Only a task this plugin created is addressable by `tasks.send`; the app
        // answers `NOT_FOUND` for the others, so the button is not offered.
        disabled: mine ? undefined : "disabled",
        title: mine ? undefined : t.card.notMine,
        text: t.card.instruct,
        on: { click: () => openEditor(task.taskId, "instruct", "") },
      }),
      el("button", {
        class: "btn btn-small",
        type: "button",
        disabled: mine ? undefined : "disabled",
        title: mine ? undefined : t.card.notMine,
        text: t.card.stop,
        on: { click: () => askStop(task.taskId) },
      }),
      el("button", {
        class: "btn btn-small btn-quiet",
        type: "button",
        text: t.card.copyTitle,
        on: { click: () => void copyTitle(task.title) },
      }),
      el("button", {
        class: "icon-btn card-star",
        type: "button",
        "aria-pressed": flagged ? "true" : "false",
        title: flagged ? t.card.highlightOff : t.card.highlight,
        "aria-label": flagged ? t.card.highlightOff : t.card.highlight,
        dataset: { flagged: flagged ? "true" : "false" },
        text: "★",
        on: { click: () => void toggleFlag(task.taskId, flagged) },
      }),
      el("button", {
        class: "icon-btn card-note-btn",
        type: "button",
        title: t.card.note,
        "aria-label": t.card.note,
        text: "✎",
        on: { click: () => openEditor(task.taskId, "note", note) },
      }),
    );

    const parts = [head, meta];
    // `waiting` is the one stage whose own name does not say why it is idle.
    if (task.stage === "waiting" && !task.archivedAt) {
      parts.push(el("p", { class: "card-mark", text: t.columns.waitingMark }));
    }
    if (note && !(state.editor?.taskId === task.taskId && state.editor.kind === "note")) {
      parts.push(el("p", { class: "card-note", text: note }));
    }
    parts.push(actions);
    if (state.editor?.taskId === task.taskId) parts.push(editorNode(task.taskId, state.editor.kind));
    if (state.confirmStop === task.taskId) parts.push(confirmNode(task.taskId));
    // The card cannot open the task's session; saying so once, in the order the
    // person would look for it, is better than a button that lies.
    if (state.editor?.taskId !== task.taskId) parts.push(el("p", { class: "card-nomark", text: t.card.openSession }));

    return el(
      "article",
      { class: "card", dataset: { mine: mine ? "true" : "false", flagged: flagged ? "true" : "false" } },
      parts.flat(),
    );
  }

  function editorNode(taskId, kind) {
    const t = state.ctx.t;
    const editor = state.editor;
    if (!editor || editor.taskId !== taskId) return null;
    const isNote = kind === "note";
    const input = isNote
      ? el("input", {
        class: "control control-note",
        type: "text",
        maxlength: "280",
        value: editor.text,
        dataset: { focus: `note:${taskId}` },
        on: { input: (event) => { editor.text = event.target.value; } },
      })
      : el("textarea", {
        class: "control control-area",
        rows: "3",
        dataset: { focus: `instruct:${taskId}` },
        on: { input: (event) => { editor.text = event.target.value; } },
      });
    if (!isNote) input.value = editor.text;
    return el(
      "div",
      { class: "card-editor" },
      isNote ? null : el("p", { class: "field-hint", text: t.card.instructPlaceholder }),
      input,
      el(
        "div",
        { class: "card-editor-actions" },
        el("button", {
          class: "btn btn-small btn-primary",
          type: "button",
          text: isNote ? t.card.noteSave : t.card.instructSend,
          on: { click: () => void (isNote ? saveNote(taskId) : sendInstruction(taskId)) },
        }),
        el("button", {
          class: "btn btn-small btn-quiet",
          type: "button",
          text: isNote ? t.card.noteClear : t.card.instructCancel,
          on: { click: () => void (isNote ? clearNote(taskId) : closeEditor()) },
        }),
      ),
    );
  }

  function confirmNode(taskId) {
    const t = state.ctx.t;
    return el(
      "div",
      { class: "card-confirm", role: "group" },
      el("p", { class: "card-confirm-title", text: t.card.stopConfirm }),
      el("p", { class: "field-hint", text: t.card.stopConfirmBody }),
      el(
        "div",
        { class: "card-editor-actions" },
        el("button", {
          class: "btn btn-small btn-danger",
          type: "button",
          text: t.card.stopYes,
          on: { click: () => void stopTask(taskId) },
        }),
        el("button", {
          class: "btn btn-small btn-quiet",
          type: "button",
          text: t.card.stopNo,
          on: { click: () => { state.confirmStop = null; draw(); } },
        }),
      ),
    );
  }

  function openEditor(taskId, kind, text) {
    state.editor = { taskId, kind, text };
    state.confirmStop = null;
    draw();
  }

  function closeEditor() {
    state.editor = null;
    draw();
  }

  function askStop(taskId) {
    state.confirmStop = taskId;
    state.editor = null;
    draw();
  }

  async function copyTitle(titleText) {
    const t = state.ctx.t;
    try {
      // The panel owns its own clipboard write; no plugin permission is involved
      // because the person pressed the button that produced this text.
      await navigator.clipboard.writeText(titleText);
      notify(t.card.copied);
    } catch {
      notify(t.card.copyTitle, true);
    }
  }

  async function toggleFlag(taskId, flagged) {
    try {
      await state.ctx.call("super-agent.flags", { taskId, priority: flagged ? null : "high" });
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  async function saveNote(taskId) {
    const text = state.editor?.text ?? "";
    try {
      await state.ctx.call("super-agent.flags", { taskId, note: text });
      closeEditor();
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  async function clearNote(taskId) {
    try {
      await state.ctx.call("super-agent.flags", { taskId, note: "" });
      closeEditor();
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  async function sendInstruction(taskId) {
    const prompt = (state.editor?.text ?? "").trim();
    if (!prompt) {
      state.editor = null;
      draw();
      return;
    }
    try {
      await state.ctx.call("super-agent.send", { taskId, prompt });
      state.editor = null;
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  async function stopTask(taskId) {
    try {
      await state.ctx.call("super-agent.stop", { taskId });
      state.confirmStop = null;
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  function draw() {
    const snapshot = state.snapshot;
    if (!state.ctx || !snapshot) return;
    staticText();
    drawFreshness();
    const memory = rememberFocus(columns);
    const grouped = columnsOf(snapshot.tasks ?? []);
    clear(columns);
    for (const id of COLUMN_ORDER) columns.append(columnNode(id, grouped[id]));
    restoreFocus(columns, memory);
  }

  function render(snapshot, ctx) {
    if (ctx) state.ctx = ctx;
    state.snapshot = snapshot;
    draw();
  }

  return { render, banner: notify };
}
