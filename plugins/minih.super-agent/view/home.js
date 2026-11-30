/**
 * The sidebar home: four numbers, one dispatch form, every task grouped by
 * employee, and the roster.
 *
 * The document is built once and only its contents change afterwards, because the
 * form is a text field somebody is typing into: a five-second refresh that
 * rebuilt it would eat the sentence half-typed in it. The dispatch form keeps its
 * own draft besides — typed text is saved to the plugin's data folder a moment
 * after it stops changing and refilled on the next open, so a reload does not cost
 * the instruction.
 */

import { clear, el } from "./dom.js";
import { filterTasks, groupByEmployee, stageLabel, stageTime } from "./model.js";

/** Column filter values, in the order the board reads them. `""` means all. */
const COLUMN_FILTERS = ["", "queued", "active", "waiting", "done"];
/** How long after the last keystroke the draft is saved. */
const DRAFT_DEBOUNCE_MS = 800;
/** The same bound the plugin process applies to a sentence, so nothing is silently cut. */
const MAX_QUICK = 2000;

/** The list filters and the banner: what the page remembers while it is open. */
const ui = { query: "", column: "", employeeId: "", onlyMine: false, banner: null };

export function create(root) {
  const state = {
    snapshot: null,
    ctx: null,
    submitting: false,
    drafting: false,
    draftTimer: null,
    knownIds: [],
    groups: [],
  };

  clear(root);
  const node = build();
  root.append(node.page);

  function build() {
    const stats = {
      running: statTile("running"),
      waiting: statTile("waiting"),
      queued: statTile("queued"),
      doneToday: statTile("doneToday"),
    };
    const banner = el("p", { class: "banner is-hidden", role: "alert" });

    // ---- one sentence in, one task card out ----
    //
    // This sits above the form and writes into it: the model's answer is a
    // draft, never a task. Whatever it says, the only way work starts is the
    // form's own submit button, which is the same `super-agent.create` channel
    // the hand-typed form has always used.
    const quickText = el("textarea", {
      class: "control control-area",
      id: "field-quick",
      rows: "2",
      maxlength: String(MAX_QUICK),
    });
    const quickButton = el("button", { class: "btn btn-primary", type: "button" });
    const quickHint = el("p", { class: "field-hint" });
    const quickSuggest = el("p", { class: "quick-suggest is-hidden", role: "status" });
    const quickBlock = el(
      "div",
      { class: "quick" },
      el("div", { class: "field" }, el("label", { class: "field-label", for: "field-quick" }), quickText),
      el("div", { class: "quick-foot" }, quickHint, quickButton),
      quickSuggest,
    );

    // ---- the dispatch form ----
    const employeeSelect = el("select", { class: "control", id: "field-employee" });
    const employeeHint = el("p", { class: "field-hint" });
    const titleInput = el("input", {
      class: "control",
      id: "field-title",
      type: "text",
      autocomplete: "off",
      maxlength: "200",
    });
    const promptInput = el("textarea", {
      class: "control control-area",
      id: "field-prompt",
      rows: "3",
    });
    const projectInput = el("input", {
      class: "control",
      id: "field-project",
      type: "number",
      min: "1",
      step: "1",
      autocomplete: "off",
      list: "project-options",
    });
    const projectOptions = el("datalist", { id: "project-options" });
    const permissionSelect = el("select", { class: "control", id: "field-permission" });
    const submit = el("button", { class: "btn btn-primary", type: "submit" });
    const draftNote = el("span", { class: "form-note is-hidden" });

    const form = el(
      "form",
      { class: "form", novalidate: "novalidate" },
      el(
        "div",
        { class: "field" },
        label("form.employee", employeeSelect),
        employeeSelect,
        employeeHint,
      ),
      el("div", { class: "field" }, label("form.title", titleInput), titleInput),
      el("div", { class: "field" }, label("form.prompt", promptInput), promptInput),
      el(
        "div",
        { class: "field-row" },
        el("div", { class: "field field-narrow" }, label("form.project", projectInput), projectInput, projectOptions),
        el("div", { class: "field field-narrow" }, label("form.permission", permissionSelect), permissionSelect),
      ),
      el(
        "div",
        { class: "form-foot" },
        el("p", { class: "field-hint", text: "" , id: "permission-hint" }),
        el("div", { class: "form-actions" }, draftNote, submit),
      ),
    );

    // ---- the task list ----
    const search = el("input", {
      class: "control control-search",
      type: "search",
      autocomplete: "off",
      id: "list-search",
    });
    const searchClear = el("button", { class: "icon-btn search-clear is-hidden", type: "button", text: "×" });
    const columnSelect = el("select", { class: "control" });
    const employeeFilter = el("select", { class: "control" });
    const onlyMine = el("input", { type: "checkbox" });
    const groups = el("div", { class: "groups" });
    const listEmpty = el("p", { class: "empty", hidden: "hidden" });
    const tools = el(
      "div",
      { class: "tools" },
      el("div", { class: "search-box" }, search, searchClear),
      columnSelect,
      employeeFilter,
      el("label", { class: "check" }, onlyMine, el("span", { text: "" })),
    );

    // ---- the roster ----
    const roster = el("ul", { class: "roster" });
    const rosterEmpty = el("p", { class: "empty", hidden: "hidden" });

    const page = el(
      "div",
      { class: "home" },
      el(
        "header",
        { class: "head" },
        el("div", { class: "head-titles" }, el("h1", { class: "head-title" }), el("p", { class: "head-sub" })),
      ),
      el("section", { class: "stats" }, stats.running.root, stats.waiting.root, stats.queued.root, stats.doneToday.root),
      banner,
      el(
        "section",
        { class: "section" },
        el("h2", { class: "section-title" }),
        quickBlock,
        form,
      ),
      el("section", { class: "section" }, el("h2", { class: "section-title" }), tools, groups, listEmpty),
      el("section", { class: "section" }, el("h2", { class: "section-title" }), roster, rosterEmpty),
    );

    // One place for every visible word, re-applied on each locale change.
    const staticText = () => {
      const t = state.ctx?.t;
      if (!t) return;
      page.querySelector(".head-title").textContent = t.homeTitle;
      page.querySelector(".head-sub").textContent = t.counts.doneTodayNote;
      for (const key of Object.keys(stats)) {
        stats[key].label.textContent = t.counts[key];
      }
      const titles = page.querySelectorAll(".section-title");
      titles[0].textContent = t.form.heading;
      titles[1].textContent = t.list.heading;
      titles[2].textContent = t.roster.heading;
      labelText(quickText, t.form.quick.label);
      quickText.placeholder = t.form.quick.placeholder;
      quickHint.textContent = t.form.quick.hint;
      quickButton.textContent = state.drafting ? t.form.quick.generating : t.form.quick.generate;
      labelText(employeeSelect, t.form.employee);
      labelText(titleInput, t.form.title);
      labelText(promptInput, t.form.prompt);
      labelText(projectInput, t.form.project);
      labelText(permissionSelect, t.form.permission);
      titleInput.placeholder = t.form.titlePlaceholder;
      promptInput.placeholder = t.form.promptPlaceholder;
      page.querySelector("#permission-hint").textContent = t.form.permissionHint;
      submit.textContent = state.submitting ? t.form.submitting : t.form.submit;
      draftNote.textContent = t.form.draftSaved;
      search.placeholder = t.list.search;
      searchClear.title = t.list.searchClear;
      searchClear.setAttribute("aria-label", t.list.searchClear);
      tools.querySelector(".check span").textContent = t.list.onlyMine;
      roles(t);
    };

    function roles(t) {
      // Rebuild the two closed lists rather than mutating them, so a locale change
      // cannot leave one option in the old language.
      const previousColumn = columnSelect.value;
      clear(columnSelect);
      for (const value of COLUMN_FILTERS) {
        const caption =
          value === ""
            ? t.list.all
            : value === "active"
              ? t.columns.active
              : value === "queued"
                ? t.columns.queued
                : value === "waiting"
                  ? t.columns.waiting
                  : t.columns.done;
        columnSelect.append(el("option", { value, text: caption }));
      }
      columnSelect.value = previousColumn || "";
      const previousPermission = permissionSelect.value || "accept-edits";
      clear(permissionSelect);
      permissionSelect.append(
        el("option", { value: "accept-edits", text: t.form.permissionAcceptEdits }),
        el("option", { value: "read-only", text: t.form.permissionReadOnly }),
      );
      permissionSelect.value = previousPermission;
    }

    return {
      page,
      stats,
      banner,
      quickText,
      quickButton,
      quickSuggest,
      employeeSelect,
      employeeHint,
      titleInput,
      promptInput,
      projectInput,
      projectOptions,
      permissionSelect,
      submit,
      draftNote,
      search,
      searchClear,
      columnSelect,
      employeeFilter,
      onlyMine,
      groups,
      listEmpty,
      roster,
      rosterEmpty,
      staticText,
      form,
    };
  }

  // ---- wiring: only what a click or a keystroke changes ----

  node.search.addEventListener("input", () => {
    ui.query = node.search.value;
    node.searchClear.classList.toggle("is-hidden", !ui.query);
    drawList();
  });
  node.searchClear.addEventListener("click", () => {
    ui.query = "";
    node.search.value = "";
    node.searchClear.classList.add("is-hidden");
    node.search.focus();
    drawList();
  });
  node.columnSelect.addEventListener("change", () => {
    ui.column = node.columnSelect.value;
    drawList();
  });
  node.employeeFilter.addEventListener("change", () => {
    ui.employeeId = node.employeeFilter.value;
    drawList();
  });
  node.onlyMine.addEventListener("change", () => {
    ui.onlyMine = node.onlyMine.checked;
    drawList();
  });
  node.employeeSelect.addEventListener("change", () => {
    drawEmployeeHint();
    saveDraftSoon();
  });
  for (const control of [node.titleInput, node.promptInput, node.projectInput]) {
    control.addEventListener("input", saveDraftSoon);
  }
  node.permissionSelect.addEventListener("change", saveDraftSoon);
  node.form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitForm();
  });

  // The one-sentence box. Enter drafts, Shift+Enter is a newline, because the
  // sentence is prose and a person may want a second line of it.
  node.quickButton.addEventListener("click", () => void draftCard());
  node.quickText.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    void draftCard();
  });
  node.quickText.addEventListener("input", saveDraftSoon);

  function currentDraft() {
    return {
      employeeId: node.employeeSelect.value ?? "",
      title: node.titleInput.value,
      prompt: node.promptInput.value,
      projectId: node.projectInput.value ? Number(node.projectInput.value) : null,
      maxPermission: node.permissionSelect.value || "accept-edits",
      // The sentence is kept with the form it produced: reopening the page puts
      // the person back where they were, including the words they started from.
      quick: node.quickText.value,
    };
  }

  function saveDraftSoon() {
    if (state.draftTimer) clearTimeout(state.draftTimer);
    state.draftTimer = setTimeout(() => {
      state.draftTimer = null;
      void saveDraft();
    }, DRAFT_DEBOUNCE_MS);
  }

  async function saveDraft() {
    const draft = currentDraft();
    try {
      await state.ctx.call("super-agent.draft", { draft });
      node.draftNote.classList.toggle("is-hidden", !(draft.title || draft.prompt));
    } catch {
      // A draft that cannot be saved is not worth a banner: the person still has
      // the text in front of them, and the next keystroke tries again.
    }
  }

  function fillForm(draft) {
    if (!draft) return;
    node.quickText.value = draft.quick ?? "";
    node.titleInput.value = draft.title ?? "";
    node.promptInput.value = draft.prompt ?? "";
    node.projectInput.value = draft.projectId ? String(draft.projectId) : "";
    node.permissionSelect.value = draft.maxPermission === "read-only" ? "read-only" : "accept-edits";
    // The draft remembers the employee by id; a roster that no longer has that id
    // leaves the picker on its placeholder rather than silently reassigning work.
    if (draft.employeeId && state.snapshot?.employees.some((item) => item.employeeId === draft.employeeId)) {
      node.employeeSelect.value = draft.employeeId;
    }
    node.draftNote.classList.toggle("is-hidden", !(draft.title || draft.prompt));
  }

  /**
   * Ask the plugin for a card, then put it in the form.
   *
   * Nothing here creates anything: the answer is written into the same fields a
   * person would have typed into, the sentence that produced it is kept with the
   * form's draft, and the only way forward is the form's own submit button. A
   * card the model could not produce is reported with the code the plugin chose —
   * `MODEL_UNAVAILABLE` points at the settings, `BUSY` says wait, `PERMISSION_DENIED`
   * says the plugin was not granted the model.
   */
  async function draftCard() {
    if (state.drafting) return;
    const t = state.ctx.t;
    const text = node.quickText.value.trim();
    if (!text) {
      showBanner(t.form.quick.placeholder, true);
      node.quickText.focus();
      return;
    }
    setDrafting(true);
    try {
      const answer = await state.ctx.call("super-agent.draft-from-text", { text });
      applyDraft(answer?.draft ?? null);
      showBanner(null);
      saveDraftSoon();
    } catch (error) {
      showBanner(state.ctx.describe(error), true);
      showSuggestion(null);
    } finally {
      setDrafting(false);
    }
  }

  /**
   * A card from the model, written into the form.
   *
   * The employee picker is only set when the roster still holds that id: a card
   * naming somebody who has left leaves the picker on its placeholder and says so,
   * rather than sending the work to whoever happens to be selected.
   */
  function applyDraft(draft) {
    if (!draft) return;
    const t = state.ctx.t;
    node.titleInput.value = draft.title ?? "";
    node.promptInput.value = draft.prompt ?? "";
    node.projectInput.value = draft.projectId ? String(draft.projectId) : "";
    node.permissionSelect.value = draft.maxPermission === "read-only" ? "read-only" : "accept-edits";
    const known = (state.snapshot?.employees ?? []).some((item) => item.employeeId === draft.employeeId);
    node.employeeSelect.value = known ? draft.employeeId : "";
    drawEmployeeHint();
    node.draftNote.classList.toggle("is-hidden", !(draft.title || draft.prompt));
    if (!known) {
      showSuggestion(t.form.quick.noEmployee, true);
      node.employeeSelect.focus();
      return;
    }
    // `low` means the model itself says it is guessing: the line is drawn in the
    // warning colour and says so, because the person is the one who decides.
    const low = draft.confidence !== "high";
    showSuggestion(
      low ? t.form.quick.suggestedLow(draft.reason || t.form.quick.noEmployee) : t.form.quick.suggested(draft.reason),
      low,
    );
    node.titleInput.focus();
  }

  function showSuggestion(message, warn = false) {
    node.quickSuggest.textContent = message ?? "";
    node.quickSuggest.classList.toggle("is-hidden", !message);
    node.quickSuggest.classList.toggle("is-warn", Boolean(message) && warn);
  }

  function setDrafting(drafting) {
    state.drafting = drafting;
    node.quickButton.disabled = drafting;
    node.quickText.disabled = drafting;
    node.quickButton.textContent = drafting ? state.ctx.t.form.quick.generating : state.ctx.t.form.quick.generate;
  }

  function setBusy(busy) {
    state.submitting = busy;
    node.submit.disabled = busy;
    node.submit.textContent = busy ? state.ctx.t.form.submitting : state.ctx.t.form.submit;
  }

  async function submitForm() {
    if (state.submitting) return;
    const t = state.ctx.t;
    const draft = currentDraft();
    if (!draft.employeeId) {
      // Nothing to send: the picker is the one field whose emptiness the app
      // cannot report, because it is not sent at all.
      showBanner(t.form.employeePick, true);
      node.employeeSelect.focus();
      return;
    }
    setBusy(true);
    try {
      await state.ctx.call("super-agent.create", {
        employeeId: draft.employeeId,
        title: draft.title,
        prompt: draft.prompt,
        projectId: draft.projectId,
        maxPermission: draft.maxPermission,
      });
      node.titleInput.value = "";
      node.promptInput.value = "";
      node.projectInput.value = "";
      node.draftNote.classList.add("is-hidden");
      showBanner(null);
      await state.ctx.refresh({ quiet: true });
    } catch (error) {
      showBanner(state.ctx.describe(error), true);
    } finally {
      setBusy(false);
    }
  }

  function showBanner(message, isError = false) {
    ui.banner = message ? { message, isError } : null;
    node.banner.textContent = message ?? "";
    node.banner.classList.toggle("is-hidden", !message);
    node.banner.classList.toggle("is-error", Boolean(message) && isError);
  }

  // ---- drawing ----

  function drawStats() {
    const counts = state.snapshot?.counts ?? {};
    for (const [key, tile] of Object.entries(node.stats)) {
      const value = Number(counts[key] ?? 0);
      tile.value.textContent = String(value);
      tile.root.dataset.active = value > 0 ? "true" : "false";
    }
    // "Today" is the app's own stage clock now, so the tooltip says where the
    // number comes from instead of warning about the plugin's own history.
    node.stats.doneToday.root.title = state.ctx.t.counts.doneTodayNote;
  }

  function drawEmployees() {
    const t = state.ctx.t;
    const employees = state.snapshot?.employees ?? [];
    const previous = node.employeeSelect.value;
    clear(node.employeeSelect);
    if (!employees.length) {
      node.employeeSelect.append(el("option", { value: "", text: t.form.employeeEmpty }));
      node.employeeSelect.disabled = true;
    } else {
      node.employeeSelect.disabled = false;
      node.employeeSelect.append(el("option", { value: "", text: t.form.employeePick }));
      for (const employee of employees) {
        const parts = [employee.name];
        parts.push(employee.busy ? t.form.employeeBusy : t.form.employeeIdle);
        if (employee.openTasks) parts.push(t.form.employeeOpen(employee.openTasks));
        if (employee.waitingOnYou) parts.push(t.form.employeeWaiting(employee.waitingOnYou));
        node.employeeSelect.append(el("option", { value: employee.employeeId, text: parts.join(" · ") }));
      }
      node.employeeSelect.value = employees.some((item) => item.employeeId === previous) ? previous : "";
    }

    const previousFilter = node.employeeFilter.value;
    clear(node.employeeFilter);
    node.employeeFilter.append(el("option", { value: "", text: t.list.allEmployees }));
    for (const employee of employees) {
      node.employeeFilter.append(el("option", { value: employee.employeeId, text: employee.name }));
    }
    node.employeeFilter.value = employees.some((item) => item.employeeId === previousFilter) ? previousFilter : "";

    drawEmployeeHint();
    drawProjects();
  }

  /** The one line under the picker: what this employee already holds. */
  function drawEmployeeHint() {
    const t = state.ctx.t;
    const employee = (state.snapshot?.employees ?? []).find(
      (item) => item.employeeId === node.employeeSelect.value,
    );
    if (!employee) {
      node.employeeHint.textContent = "";
      return;
    }
    const parts = [employee.busy ? t.form.employeeBusy : t.form.employeeIdle];
    parts.push(t.form.employeeOpen(employee.openTasks));
    if (employee.waitingOnYou) parts.push(t.form.employeeWaiting(employee.waitingOnYou));
    if (employee.duty) parts.push(employee.duty);
    node.employeeHint.textContent = parts.join(" · ");
  }

  /**
   * Project ids the app has already told this plugin about.
   *
   * There is no project list on the plugin surface, so the picker offers the ids
   * that appear on the roster and on the tasks it can see, and the field stays
   * free-form besides: an id nobody has used yet is still typeable.
   */
  function drawProjects() {
    const t = state.ctx.t;
    const ids = new Set();
    for (const employee of state.snapshot?.employees ?? []) {
      if (employee.projectId) ids.add(employee.projectId);
    }
    for (const task of state.snapshot?.tasks ?? []) {
      if (task.projectId) ids.add(task.projectId);
    }
    const ordered = [...ids].sort((a, b) => a - b);
    const key = ordered.join(",");
    if (key === state.knownIds.join(",")) return;
    state.knownIds = ordered;
    clear(node.projectOptions);
    for (const id of ordered) node.projectOptions.append(el("option", { value: String(id) }));
    node.projectInput.placeholder = t.form.projectNone;
  }

  function drawList() {
    const t = state.ctx.t;
    const tasks = filterTasks(state.snapshot?.tasks ?? [], {
      query: ui.query,
      column: ui.column,
      employeeId: ui.employeeId,
      onlyMine: ui.onlyMine,
    });
    const groups = groupByEmployee(tasks, state.snapshot?.employees ?? [], t.list.unassigned);
    state.groups = groups;
    clear(node.groups);
    let shown = 0;
    for (const group of groups) {
      if (!group.tasks.length) continue;
      shown += group.tasks.length;
      const list = el("ul", { class: "task-list" });
      for (const task of group.tasks) list.append(taskRow(task, t));
      node.groups.append(
        el(
          "div",
          { class: "group" },
          el(
            "div",
            { class: "group-head" },
            el("h3", { class: "group-title", text: group.employee.name }),
            el("span", { class: "group-count", text: t.list.groupCount(group.tasks.length) }),
          ),
          list,
        ),
      );
    }
    // Two different emptinesses: nothing yet, or nothing that matches. The
    // filters above the list decide which sentence is the true one.
    const filtering = Boolean(ui.query || ui.column || ui.employeeId || ui.onlyMine);
    const anyTask = (state.snapshot?.tasks ?? []).length > 0;
    const message = !anyTask ? t.list.empty : filtering && !shown ? t.list.noMatch : "";
    node.listEmpty.textContent = message;
    node.listEmpty.toggleAttribute("hidden", !message);
  }

  /** Open one task's conversation: the page asks the app itself for the jump. */
  async function openSession(task) {
    try {
      await state.ctx.openSession(task);
    } catch (error) {
      // A conversation the ledger no longer owns reads as gone, not as a failure.
      showBanner(
        error?.code === "NOT_FOUND" ? state.ctx.t.card.openSessionMissing : state.ctx.describe(error),
        true,
      );
    }
  }

  function taskRow(task, t) {
    const meta = el(
      "p",
      { class: "task-meta" },
      el("span", { class: "badge", dataset: { stage: task.stage }, text: stageLabel(task, t) }),
      // The app's own clock: how long this task has been in the stage it is in.
      el("span", { class: "task-time", text: stageTime(task.stageChangedAt ?? task.createdAt, Date.now(), t) }),
      task.mine ? el("span", { class: "task-mine", text: t.list.mine }) : null,
    );
    return el(
      "li",
      { class: "task-row", dataset: { column: task.column ?? "unknown" } },
      el(
        "div",
        { class: "task-main" },
        el("p", { class: "task-title", text: task.title }),
        meta,
      ),
      el("button", {
        class: "btn btn-small task-open",
        type: "button",
        title: t.card.openSession,
        text: t.card.openSession,
        on: { click: () => void openSession(task) },
      }),
    );
  }

  function drawRoster() {
    const t = state.ctx.t;
    const employees = state.snapshot?.employees ?? [];
    clear(node.roster);
    for (const employee of employees) {
      const marks = el(
        "p",
        { class: "member-marks" },
        el("span", { class: "pill", dataset: { busy: employee.busy ? "true" : "false" }, text: employee.busy ? t.roster.busy : t.roster.free }),
        el("span", { class: "pill", text: t.roster.open(employee.openTasks) }),
        employee.waitingOnYou
          ? el("span", { class: "pill", dataset: { warn: "true" }, text: t.roster.waiting(employee.waitingOnYou) })
          : null,
      );
      node.roster.append(
        el(
          "li",
          { class: "member" },
          el("div", { class: "member-head" }, el("span", { class: "member-name", text: employee.name })),
          employee.duty ? el("p", { class: "member-duty", text: employee.duty }) : null,
          marks,
        ),
      );
    }
    node.rosterEmpty.textContent = t.roster.empty;
    node.rosterEmpty.toggleAttribute("hidden", employees.length > 0);
  }

  function render(snapshot, ctx) {
    state.snapshot = snapshot;
    if (ctx) state.ctx = ctx;
    if (!state.ctx) return;
    node.staticText();
    // The remembered draft is filled in exactly once, on the first render: after
    // that the form belongs to whoever is typing in it.
    if (!state.refilled) {
      state.refilled = true;
      fillForm(snapshot?.draft ?? null);
    }
    drawStats();
    drawEmployees();
    drawList();
    drawRoster();
  }

  return { render, banner: showBanner };
}

function label(key, control) {
  const text = el("label", { class: "field-label", for: control.getAttribute("id") });
  control.dataset.labelKey = key;
  return text;
}

function labelText(control, text) {
  const label = document.querySelector(`label[for="${control.getAttribute("id")}"]`);
  if (label) label.textContent = text;
}

function statTile(key) {
  const value = el("span", { class: "stat-value" });
  const label = el("span", { class: "stat-label" });
  const root = el("div", { class: "stat", dataset: { tone: key } }, value, label);
  return { root, value, label };
}
