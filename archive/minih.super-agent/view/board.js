/**
 * The work-panel board: the same tasks as four columns, meant to be watched while
 * a conversation runs.
 *
 * A card says what the task is actually asking for: the question it waits on and
 * its own option buttons, the reason it is stuck, or the summary the employee
 * delivered at the review stage. Every card can open the task's own conversation,
 * because a page may ask the app for that jump itself; a card can be driven —
 * another instruction, a stop, an archive — only when this plugin created that
 * task. The button is disabled otherwise and says why, and the store refuses the
 * call as well: a disabled button is a hint, not a lock.
 *
 * The panel's default width shows two of the four columns, so the columns scroll
 * sideways and the count tabs above them bring one into view. That keeps every
 * card readable at any panel size, which a two-by-two grid would not: a column has
 * to stay a column, because the whole point of the board is watching work move
 * between them.
 */

import { clear, el, rememberFocus, restoreFocus } from "./dom.js";
import { COLUMN_ORDER, cardFacts, columnsOf, employeeName, stageLabel, stageTime } from "./model.js";

/** How long "title copied", "archived" and the like stay on screen. */
const NOTICE_MS = 2_500;
/** A summary longer than this is offered folded; shorter ones fit three lines. */
const SUMMARY_FOLD_CHARS = 180;

export function create(root) {
  const state = {
    snapshot: null,
    ctx: null,
    /** The one open inline editor: `{ taskId, kind, text }`, or null. */
    editor: null,
    /** The task whose stop is being confirmed, or null. */
    confirmStop: null,
    /** Task ids whose review summary is expanded. */
    expanded: new Set(),
    /** The last line shown: a notice, an error, or nothing. */
    notice: null,
    /** True while a bulk archive is running, so the button cannot double-fire. */
    archiving: false,
  };
  let noticeTimer = null;

  clear(root);
  const banner = el("p", { class: "banner is-hidden", role: "alert" });
  const stale = el("p", { class: "board-stale is-hidden" });
  const retry = el("button", { class: "btn btn-quiet board-retry is-hidden", type: "button" });
  const tabs = el("div", { class: "board-tabs", role: "tablist" });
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
    tabs,
    columns,
  );
  root.append(page);

  retry.addEventListener("click", () => void state.ctx?.refresh({ quiet: false }));

  function staticText() {
    const t = state.ctx.t;
    title.textContent = t.boardTitle;
    hint.textContent = t.counts.doneTodayNote;
    retry.textContent = t.connection.retry;
  }

  function setBanner(message, isError = false) {
    state.notice = message ? { message, isError } : null;
    banner.textContent = message ?? "";
    banner.classList.toggle("is-hidden", !message);
    banner.classList.toggle("is-error", Boolean(message) && isError);
  }

  /** A short-lived line: "title copied", "instruction sent", "nothing to archive". */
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
    const failure = state.snapshot?.error;
    if (failure) {
      stale.textContent = state.ctx.t.connection.failed(failure.code);
      stale.classList.remove("is-hidden");
      retry.classList.remove("is-hidden");
      return;
    }
    stale.classList.add("is-hidden");
    retry.classList.add("is-hidden");
  }

  /** The four counts above the columns: one click brings that column into view. */
  function tabNode(id, count) {
    const t = state.ctx.t;
    const tab = el("button", {
      class: "board-tab",
      type: "button",
      role: "tab",
      dataset: { column: id },
      "aria-selected": "false",
      title: t.columns[id],
      text: `${t.columns[id]} ${count}`,
      on: {
        click: () => {
          const target = columns.querySelector(`[data-column="${id}"]`);
          if (typeof target?.scrollIntoView === "function") {
            target.scrollIntoView({ block: "nearest", inline: "start", behavior: "smooth" });
          }
          for (const other of tabs.querySelectorAll(".board-tab")) {
            other.setAttribute("aria-selected", other === tab ? "true" : "false");
          }
        },
      },
    });
    return tab;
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
    const head = el("header", { class: "column-head" }, toggle);
    // The finished column is where filing work away belongs: one button files every
    // card that allows it, and the cards that do not stay where they are.
    if (id === "done") {
      const archivable = tasks.filter((task) => cardFacts(task, t).archivable);
      head.append(
        el("button", {
          class: "btn btn-small btn-quiet column-archive",
          type: "button",
          disabled: archivable.length && !state.archiving ? undefined : "disabled",
          title: archivable.length ? t.card.archiveAll : t.card.archiveNothing,
          text: t.card.archiveAll,
          on: { click: () => void archiveAll(archivable) },
        }),
      );
    }
    const body = el("div", { class: "column-body" });
    body.classList.toggle("is-hidden", collapsed);
    if (!collapsed) {
      if (!tasks.length) body.append(el("p", { class: "column-empty", text: t.list.groupEmpty }));
      else for (const task of tasks) body.append(cardNode(task, t));
    }
    return el(
      "section",
      { class: "column", dataset: { column: id, collapsed: collapsed ? "true" : "false" } },
      head,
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

  /** One answer to a question the task is waiting on: a `tasks.send` of that text. */
  async function sendAnswer(taskId, text) {
    const answer = String(text ?? "").trim();
    if (!answer) return;
    try {
      await state.ctx.call("super-agent.send", { taskId, prompt: answer });
      notify(state.ctx.t.card.answerSend);
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  async function openSession(task) {
    try {
      await state.ctx.openSession(task);
    } catch (error) {
      // `NOT_FOUND` is the app saying the conversation a task owned is gone; every
      // other code keeps the shared sentence for its code.
      const code = error?.code === "NOT_FOUND" ? "openSessionMissing" : "openSessionFailed";
      notify(code === "openSessionMissing" ? state.ctx.t.card[code] : state.ctx.describe(error), true);
    }
  }

  async function archive(taskId) {
    try {
      await state.ctx.call("super-agent.archive", { taskId });
      notify(state.ctx.t.card.archived);
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      notify(state.ctx.describe(error), true);
    }
  }

  /** File away every card that allows it; the ones that fail stay and are counted. */
  async function archiveAll(tasks) {
    const t = state.ctx.t;
    if (!tasks.length || state.archiving) {
      notify(t.card.archiveNothing);
      return;
    }
    state.archiving = true;
    draw();
    let failed = 0;
    for (const task of tasks) {
      try {
        await state.ctx.call("super-agent.archive", { taskId: task.taskId });
      } catch {
        // One refusal must not stop the others: the app knows something about that
        // task this page does not, and the card stays with the reason on a retry.
        failed += 1;
      }
    }
    state.archiving = false;
    notify(failed ? t.card.archiveFailed(failed) : t.card.archived, failed > 0);
    await state.ctx.refresh({ quiet: true });
  }

  function questionBlock(task, facts, t) {
    const nodes = [
      el("p", { class: "card-question", title: facts.asking.question, text: facts.asking.question }),
    ];
    if (facts.answerable && facts.asking.options.length) {
      const options = el("div", { class: "card-options" });
      for (const option of facts.asking.options) {
        options.append(
          el("button", {
            class: "btn btn-small card-option",
            type: "button",
            title: t.card.answerHint,
            text: option,
            on: { click: () => void sendAnswer(task.taskId, option) },
          }),
        );
      }
      nodes.push(options);
    }
    if (facts.answerable) {
      nodes.push(
        el("button", {
          class: "btn btn-small btn-quiet card-answer",
          type: "button",
          text: t.card.answerFree,
          on: { click: () => openEditor(task.taskId, "answer", "") },
        }),
      );
    }
    return el("div", { class: "card-ask" }, el("p", { class: "card-ask-title", text: t.card.answer }), nodes);
  }

  function reviewBlock(task, facts, t) {
    const expanded = state.expanded.has(task.taskId);
    const summary = facts.reviewing || t.card.result;
    const nodes = [
      el("p", { class: "card-result-title", text: t.card.result }),
      el("p", {
        class: "card-result",
        title: summary,
        dataset: { folded: facts.reviewing && !expanded ? "true" : "false" },
        text: summary,
      }),
    ];
    if (facts.reviewing.length > SUMMARY_FOLD_CHARS) {
      nodes.push(
        el("button", {
          class: "btn btn-small btn-quiet card-expand",
          type: "button",
          text: expanded ? t.card.collapse : t.card.expand,
          on: {
            click: () => {
              if (expanded) state.expanded.delete(task.taskId);
              else state.expanded.add(task.taskId);
              draw();
            },
          },
        }),
      );
    }
    return el("div", { class: "card-review" }, nodes);
  }

  function cardNode(task, t) {
    const mine = task.mine === true;
    const facts = cardFacts(task, t);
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
      // The app's own stage clock: how long the task has been where it is now.
      el("span", { class: "card-time", text: stageTime(task.stageChangedAt ?? task.createdAt, Date.now(), t) }),
      mine ? el("span", { class: "card-mine", text: t.list.mine }) : null,
    );

    const actions = el(
      "div",
      { class: "card-actions" },
      el("button", {
        class: "btn btn-small card-open",
        type: "button",
        title: t.card.openSession,
        text: t.card.openSession,
        on: { click: () => void openSession(task) },
      }),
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
      facts.archivable
        ? el("button", {
          class: "btn btn-small btn-primary card-archive",
          type: "button",
          text: task.stage === "person/accept" ? t.card.accept : t.card.archive,
          on: { click: () => void archive(task.taskId) },
        })
        : null,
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
    if (facts.asking) parts.push(questionBlock(task, facts, t));
    if (facts.blocked) parts.push(el("p", { class: "card-blocked", text: facts.blocked }));
    if (task.stage === "person/accept" && !task.archivedAt) parts.push(reviewBlock(task, facts, t));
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
    const isAnswer = kind === "answer";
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
        dataset: { focus: `${kind}:${taskId}` },
        on: { input: (event) => { editor.text = event.target.value; } },
      });
    if (!isNote) input.value = editor.text;
    const hintText = isNote
      ? t.card.notePlaceholder
      : isAnswer
        ? t.card.answerFree
        : t.card.instructPlaceholder;
    const sendText = isNote ? t.card.noteSave : isAnswer ? t.card.answerSend : t.card.instructSend;
    return el(
      "div",
      { class: "card-editor" },
      el("p", { class: "field-hint", text: hintText }),
      input,
      el(
        "div",
        { class: "card-editor-actions" },
        el("button", {
          class: "btn btn-small btn-primary",
          type: "button",
          text: sendText,
          on: {
            click: () => void (
              isNote
                ? saveNote(taskId)
                : isAnswer
                  ? sendAnswer(taskId, state.editor?.text ?? "")
                  : sendInstruction(taskId)
            ),
          },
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
    const grouped = columnsOf(snapshot.tasks ?? []);
    clear(tabs);
    for (const id of COLUMN_ORDER) {
      const tab = tabNode(id, grouped[id].length);
      tabs.append(tab);
    }
    const memory = rememberFocus(columns);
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
