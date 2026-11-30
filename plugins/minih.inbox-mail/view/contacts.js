/**
 * The Contacts panel: the address book, as one surface over the mail panel.
 *
 * It is a modal layer like the composer, and it owns every control the address book
 * has: list and search, add and edit, delete and favourite, groups with their
 * members, import and export, and the one button that empties the collected half.
 * What it does not own is any rule about contacts: the file, its limits, the merge
 * on import and the de-duplication all live in `lib/contacts.js`, and this file only
 * asks (`inbox.contacts*`) and draws what comes back.
 *
 * Three decisions are worth stating because they are visible:
 *
 * - **A destructive action asks first, in a card inside the panel.** `window.confirm`
 *   is not a dialog this panel can translate, focus or style, and it is what the
 *   composer already refuses to use for the same reason.
 * - **Import reads the file the user picked and nothing else.** `input type="file"`
 *   is the host's own chooser; the text goes to the plugin process, which parses it,
 *   so a huge or hostile file is bounded before it is read (`lib/contacts-import.js`).
 * - **Two shortcuts per row go somewhere the panel already knows.** "Write" hands
 *   the addresses to the composer; "their mail" hands one address to the search box.
 *   Neither invents a new view.
 */
import { decodeImportText, fileTooLarge } from "./import-text.js";

/**
 * One element. The same shape `view/compose.js` uses, plus the two properties that
 * only exist after insertion (`value`, `checked`): an attribute would set the
 * default and not what the form starts with.
 */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "value") node.value = String(value);
    else if (key === "checked") node.checked = Boolean(value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

/** How many rows one page of the list shows before it is scrolled. */
const LIST_LIMIT = 400;

/** One row of the list: a contact, with the groups it belongs to. */
function contactRow(contact, { text, onEdit, onFavorite, onRemove, onCompose, onSearch }) {
  return el(
    "li",
    { class: "contact-row" },
    el(
      "div",
      { class: "contact-main" },
      el(
        "div",
        { class: "contact-title" },
        el("span", { class: "contact-name", text: contact.name || contact.emails[0] || "" }),
        contact.favorite ? el("span", { class: "contact-star-on", "aria-hidden": "true", text: "★" }) : null,
        contact.source === "auto"
          ? el("span", { class: "contact-tag", title: text.collectedHint, text: text.collected })
          : null,
      ),
      el("div", { class: "contact-addresses", text: contact.emails.join(", ") }),
      contact.note ? el("div", { class: "contact-note", text: contact.note }) : null,
      (contact.groups ?? []).length
        ? el(
            "div",
            { class: "contact-groups" },
            ...(contact.groups ?? []).map((name) => el("span", { class: "contact-group-chip", text: name })),
          )
        : null,
    ),
    el(
      "div",
      { class: "contact-actions" },
      el("button", { type: "button", class: "btn btn-quiet", text: text.write, onClick: () => onCompose(contact) }),
      el("button", {
        type: "button",
        class: "btn btn-quiet",
        text: text.theirMail,
        title: text.theirMailHint,
        onClick: () => onSearch(contact),
      }),
      el("button", {
        type: "button",
        class: "icon-btn",
        "aria-label": contact.favorite ? text.unfavorite : text.favorite,
        title: contact.favorite ? text.unfavorite : text.favorite,
        text: contact.favorite ? "★" : "☆",
        onClick: () => onFavorite(contact),
      }),
      el("button", {
        type: "button",
        class: "btn btn-quiet",
        text: text.edit,
        onClick: () => onEdit(contact),
      }),
      el("button", {
        type: "button",
        class: "btn btn-quiet",
        text: text.remove,
        onClick: () => onRemove(contact),
      }),
    ),
  );
}

/** One group row: its name, how many people it writes to, and its own actions. */
function groupRow(group, { addresses, people }, { text, onWrite, onEdit, onRemove }) {
  return el(
    "li",
    { class: "group-row" },
    el(
      "div",
      { class: "contact-main" },
      el("div", { class: "contact-title" }, el("span", { class: "contact-name", text: group.name })),
      el("div", { class: "contact-addresses", text: `${people} ${text.people}` }),
    ),
    el(
      "div",
      { class: "contact-actions" },
      el("button", {
        type: "button",
        class: "btn btn-quiet",
        text: text.writeGroup,
        // The line above counts people; this button writes to every address they have,
        // so a person with a work and a home address is two recipients here.
        title: text.writeGroupHint(addresses.length),
        onClick: () => onWrite(addresses),
      }),
      el("button", { type: "button", class: "btn btn-quiet", text: text.edit, onClick: () => onEdit(group) }),
      el("button", { type: "button", class: "btn btn-quiet", text: text.remove, onClick: () => onRemove(group) }),
    ),
  );
}

/**
 * @param container the element the panel is drawn into (`#contacts`).
 * @param options.stringsFor `() => strings(locale)`.
 * @param options.localeFor  `() => locale`, for a coded refusal.
 * @param options.call       `(channel, payload) => Promise<result>`, the bridge.
 * @param options.onCompose  `(addresses) => void`, open the composer with them.
 * @param options.onSearch   `(address) => void`, run the sender search in the panel.
 * @param options.onClosed   `() => void`, after closing.
 */
export function createContactsPanel(container, { stringsFor, localeFor, call, onCompose, onSearch, onClosed }) {
  const t = () => stringsFor().contacts;
  const state = {
    open: false,
    query: "",
    data: null,
    busy: false,
    error: null,
    /** `{ kind: "contact"|"group", id, name, emails, note, favorite, members }` while a form is open. */
    draft: null,
    /** The destructive action waiting for its card: `{ kind, id, label }`. */
    confirm: null,
    /** Why the last import did what it did, shown once under the toolbar. */
    notice: null,
    loading: false,
  };

  const title = el("h2", { id: "contacts-title" });
  const closeButton = el("button", { type: "button", class: "icon-btn contacts-close", "aria-label": "", text: "×" });
  const searchInput = el("input", { type: "search", class: "contacts-search", autocomplete: "off", spellcheck: "false" });
  const summary = el("span", { class: "contacts-summary" });
  const addButton = el("button", { type: "button", class: "btn btn-quiet" });
  const groupButton = el("button", { type: "button", class: "btn btn-quiet" });
  const importButton = el("button", { type: "button", class: "btn btn-quiet" });
  const exportButton = el("button", { type: "button", class: "btn btn-quiet" });
  const clearButton = el("button", { type: "button", class: "btn btn-quiet" });
  const fileInput = el("input", { type: "file", accept: ".vcf,.csv", hidden: "", class: "contacts-file" });
  const errorLine = el("p", { class: "contacts-error", role: "alert" });
  const noticeLine = el("p", { class: "contacts-notice" });
  const body = el("div", { class: "contacts-body" });
  const draftCard = el("div", { class: "contacts-draft is-hidden" });
  const confirmCard = el("div", { class: "contacts-confirm is-hidden", role: "alertdialog" });

  const card = el(
    "div",
    { class: "contacts-card" },
    el(
      "header",
      { class: "contacts-head" },
      title,
      el("div", { class: "contacts-head-tools" }, summary, closeButton),
    ),
    el(
      "div",
      { class: "contacts-tools" },
      searchInput,
      addButton,
      groupButton,
      el("span", { class: "contacts-spacer" }),
      importButton,
      exportButton,
      clearButton,
      fileInput,
    ),
    errorLine,
    noticeLine,
    body,
    draftCard,
    confirmCard,
  );

  container.append(card);
  container.classList.add("is-hidden");

  function describe(error) {
    const code = String(error?.code ?? "FAILED");
    return localizeCode(code) ?? t().failed;
  }

  function localizeCode(code) {
    const table = stringsFor().codes ?? {};
    return table[code] ?? null;
  }

  /** Re-read the book, with the current query. */
  async function refresh() {
    if (!state.open) return;
    state.loading = true;
    try {
      const result = await call("inbox.contacts", { query: state.query });
      state.data = result;
      state.error = null;
    } catch (error) {
      state.error = describe(error);
    } finally {
      state.loading = false;
      render();
    }
  }

  /** One write, then one re-read: the panel never guesses what the book now holds. */
  async function run(work, { closeDraft = false } = {}) {
    if (state.busy) return null;
    state.busy = true;
    state.error = null;
    render();
    try {
      const result = await work();
      if (closeDraft) state.draft = null;
      state.busy = false;
      await refresh();
      return result;
    } catch (error) {
      state.busy = false;
      state.error = describe(error);
      render();
      return null;
    }
  }

  function openDraftContact(contact) {
    state.draft = contact
      ? {
          kind: "contact",
          id: contact.id,
          name: contact.name ?? "",
          emails: (contact.emails ?? []).join(", "),
          note: contact.note ?? "",
          favorite: contact.favorite === true,
        }
      : { kind: "contact", id: "", name: "", emails: "", note: "", favorite: false };
    state.notice = null;
    render();
    draftCard.querySelector(".draft-name")?.focus();
  }

  function openDraftGroup(group, members = []) {
    state.draft = {
      kind: "group",
      id: group?.id ?? "",
      name: group?.name ?? "",
      members: members.slice(),
    };
    state.notice = null;
    render();
    draftCard.querySelector(".draft-name")?.focus();
  }

  /** The addresses a group's members name, resolved against the book the panel holds. */
  function memberAddresses(members) {
    const contacts = state.data?.book?.contacts ?? [];
    const addresses = [];
    for (const member of members) {
      const contact = contacts.find((entry) => entry.id === member);
      if (contact) {
        for (const address of contact.emails ?? []) if (!addresses.includes(address)) addresses.push(address);
        continue;
      }
      if (String(member).includes("@") && !addresses.includes(member)) addresses.push(member);
    }
    return addresses;
  }

  function renderDraft() {
    draftCard.classList.toggle("is-hidden", !state.draft);
    if (!state.draft) {
      draftCard.replaceChildren();
      return;
    }
    const draft = state.draft;
    const nameInput = el("input", {
      type: "text",
      class: "draft-name",
      value: draft.name ?? "",
      placeholder: draft.kind === "group" ? t().groupNamePlaceholder : t().namePlaceholder,
      "aria-label": draft.kind === "group" ? t().groupName : t().name,
      maxlength: "120",
    });
    const nodes = [el("p", { class: "draft-title", text: draft.kind === "group" ? (draft.id ? t().editGroup : t().newGroup) : draft.id ? t().editContact : t().newContact }), nameInput];
    let emailsInput = null;
    let noteInput = null;
    let favoriteInput = null;
    if (draft.kind === "contact") {
      emailsInput = el("input", {
        type: "text",
        class: "draft-emails",
        value: draft.emails ?? "",
        placeholder: t().emailsPlaceholder,
        "aria-label": t().emails,
      });
      noteInput = el("textarea", { class: "draft-note", rows: "2", "aria-label": t().note });
      noteInput.value = draft.note ?? "";
      favoriteInput = el("input", { type: "checkbox", class: "draft-favorite" });
      favoriteInput.checked = draft.favorite === true;
      nodes.push(
        el("label", { class: "draft-field" }, el("span", { class: "draft-label", text: t().emails }), emailsInput),
        el("label", { class: "draft-field" }, el("span", { class: "draft-label", text: t().note }), noteInput),
        el("label", { class: "draft-check" }, favoriteInput, el("span", { text: t().favorite })),
      );
    } else {
      const members = new Set(draft.members ?? []);
      const list = el("div", { class: "draft-members" });
      const contacts = state.data?.book?.contacts ?? [];
      if (!contacts.length) {
        list.append(el("p", { class: "draft-empty", text: t().noContactsForGroup }));
      }
      for (const contact of contacts.slice(0, LIST_LIMIT)) {
        const box = el("input", { type: "checkbox" });
        box.checked = members.has(contact.id);
        box.addEventListener("change", () => {
          if (box.checked) members.add(contact.id);
          else members.delete(contact.id);
          draft.members = [...members];
        });
        list.append(
          el(
            "label",
            { class: "draft-member" },
            box,
            el("span", { text: contact.name || contact.emails[0] || "" }),
            el("span", { class: "draft-member-address", text: contact.emails.join(", ") }),
          ),
        );
      }
      nodes.push(el("span", { class: "draft-label", text: t().members }), list);
    }
    const save = el("button", { type: "button", class: "btn btn-primary", text: state.busy ? t().saving : t().save });
    save.disabled = state.busy;
    save.addEventListener("click", () => {
      const name = nameInput.value.trim();
      if (draft.kind === "group") {
        const members = draft.members ?? [];
        void run(
          () =>
            draft.id
              ? Promise.all([
                  call("inbox.contacts.groupRename", { id: draft.id, name }),
                  call("inbox.contacts.groupMembers", { id: draft.id, members }),
                ])
              : call("inbox.contacts.group", { name, members }),
          { closeDraft: true },
        );
        return;
      }
      const emails = String(emailsInput.value ?? "")
        .split(/[,;\s]+/)
        .map((value) => value.trim())
        .filter(Boolean);
      void run(
        () =>
          call("inbox.contacts.save", {
            id: draft.id || undefined,
            name,
            note: noteInput.value,
            emails,
            favorite: favoriteInput.checked,
          }),
        { closeDraft: true },
      );
    });
    const cancel = el("button", { type: "button", class: "btn", text: t().cancel });
    cancel.addEventListener("click", () => {
      state.draft = null;
      render();
    });
    nodes.push(el("div", { class: "draft-actions" }, save, cancel));
    draftCard.replaceChildren(...nodes);
  }

  function renderConfirm() {
    confirmCard.classList.toggle("is-hidden", !state.confirm);
    if (!state.confirm) {
      confirmCard.replaceChildren();
      return;
    }
    const target = state.confirm;
    const bodyText =
      target.kind === "clearAuto"
        ? t().clearAutoBody(target.count ?? 0)
        : target.kind === "group"
          ? t().removeGroupBody(target.label ?? "")
          : t().removeBody(target.label ?? "");
    const yes = el("button", { type: "button", class: "btn btn-primary", text: t().confirmYes });
    yes.disabled = state.busy;
    yes.addEventListener("click", () => {
      const kind = target.kind;
      state.confirm = null;
      if (kind === "clearAuto") {
        void run(async () => {
          const result = await call("inbox.contacts.clearAuto");
          state.notice = t().cleared(result.removed ?? 0);
          return result;
        });
        return;
      }
      if (kind === "group") {
        void run(() => call("inbox.contacts.groupRemove", { id: target.id }));
        return;
      }
      void run(() => call("inbox.contacts.remove", { id: target.id }));
    });
    const no = el("button", { type: "button", class: "btn", text: t().cancel });
    no.addEventListener("click", () => {
      state.confirm = null;
      render();
    });
    confirmCard.replaceChildren(
      el("p", { class: "contacts-confirm-title", text: target.kind === "clearAuto" ? t().clearAutoTitle : target.kind === "group" ? t().removeGroupTitle : t().removeTitle }),
      el("p", { class: "contacts-confirm-body", text: bodyText }),
      el("div", { class: "contacts-confirm-actions" }, yes, no),
    );
  }

  function renderRows() {
    const book = state.data?.book ?? { contacts: [], groups: [], stats: {} };
    const searching = Boolean(state.query);
    const contacts = searching ? state.data?.results?.contacts ?? [] : book.contacts;
    const groups = searching ? state.data?.results?.groups ?? [] : book.groups;
    summary.textContent = t().count(book.stats?.total ?? 0, book.stats?.groups ?? 0);
    clearButton.disabled = state.busy || !(book.stats?.auto > 0);
    exportButton.disabled = state.busy || !(book.stats?.total > 0);
    const rows = [];
    if (!contacts.length && !groups.length) {
      rows.push(el("p", { class: "contacts-empty", text: searching ? t().emptySearch(state.query) : t().empty }));
    }
    if (contacts.length) {
      rows.push(el("h3", { class: "contacts-section", text: t().peopleTitle }));
      rows.push(
        el(
          "ul",
          { class: "contact-list" },
          ...contacts.slice(0, LIST_LIMIT).map((contact) =>
            contactRow(contact, {
              text: t(),
              onEdit: () => openDraftContact(contact),
              onFavorite: () => void run(() => call("inbox.contacts.favorite", { id: contact.id, favorite: contact.favorite !== true })),
              onRemove: () => {
                state.confirm = { kind: "contact", id: contact.id, label: contact.name || contact.emails[0] };
                render();
              },
              onCompose: () => {
                close();
                onCompose?.(contact.emails ?? []);
              },
              onSearch: () => {
                close();
                onSearch?.(contact.emails?.[0] ?? "");
              },
            }),
          ),
        ),
      );
    }
    if (groups.length) {
      rows.push(el("h3", { class: "contacts-section", text: t().groupsTitle }));
      rows.push(
        el(
          "ul",
          { class: "group-list" },
          ...groups.map((group) => {
            const full = book.groups.find((entry) => entry.id === group.id) ?? group;
            const addresses = memberAddresses(full.members ?? []);
            return groupRow(group, { addresses, people: (full.members ?? []).length }, {
              text: t(),
              onWrite: (list) => {
                close();
                onCompose?.(list);
              },
              // One form edits both the name and the members: a group is those two
              // things, and two buttons opening the same card is one button too many.
              onEdit: () =>
                openDraftGroup(
                  group,
                  (full.members ?? []).filter((member) => !String(member).includes("@")),
                ),
              onRemove: () => {
                state.confirm = { kind: "group", id: group.id, label: group.name };
                render();
              },
            });
          }),
        ),
      );
    }
    body.replaceChildren(...rows);
  }

  function renderText() {
    const text = t();
    title.textContent = text.title;
    closeButton.setAttribute("aria-label", text.close);
    closeButton.title = text.close;
    searchInput.placeholder = text.search;
    searchInput.setAttribute("aria-label", text.search);
    addButton.textContent = text.add;
    groupButton.textContent = text.newGroup;
    importButton.textContent = text.import;
    importButton.title = text.importHint;
    exportButton.textContent = text.export;
    clearButton.textContent = text.clearAuto;
    clearButton.title = text.clearAutoHint;
    errorLine.textContent = state.error ?? "";
    errorLine.classList.toggle("is-hidden", !state.error);
    noticeLine.textContent = state.notice ?? "";
    noticeLine.classList.toggle("is-hidden", !state.notice);
  }

  function render() {
    renderText();
    renderRows();
    renderDraft();
    renderConfirm();
    if (searchInput.value !== state.query) searchInput.value = state.query;
  }

  /** Read one picked file and hand its text to the plugin: no path ever travels. */
  async function importFile(file) {
    if (!file) return;
    // The size is known before the bytes are: refusing here is what keeps a 40 MiB
    // "contacts.csv" from being read into this window and then copied across the bridge.
    if (fileTooLarge(file)) {
      state.error = localizeCode("IMPORT_TOO_LARGE") ?? t().failed;
      render();
      return;
    }
    state.busy = true;
    state.error = null;
    render();
    try {
      const format = String(file.name ?? "").toLowerCase().endsWith(".csv") ? "csv" : "vcard";
      // The exporter decided the encoding, not the file name: a Chinese Outlook or QQ
      // Mail export is usually GBK, and decoding that as UTF-8 fills every name with
      // replacement characters.
      const { text } = decodeImportText(new Uint8Array(await file.arrayBuffer()));
      const result = await call("inbox.contacts.import", { format, text });
      state.notice = t().imported(result.added ?? 0, result.merged ?? 0, result.skipped ?? 0);
      state.busy = false;
      await refresh();
    } catch (error) {
      state.busy = false;
      state.error = describe(error);
      render();
    }
  }

  /** Open the panel on a fresh read. */
  async function open() {
    state.open = true;
    state.query = "";
    state.error = null;
    state.notice = null;
    state.draft = null;
    state.confirm = null;
    container.classList.remove("is-hidden");
    render();
    await refresh();
    searchInput.focus();
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    state.draft = null;
    state.confirm = null;
    container.classList.add("is-hidden");
    onClosed?.();
  }

  closeButton.addEventListener("click", close);
  addButton.addEventListener("click", () => openDraftContact(null));
  groupButton.addEventListener("click", () => openDraftGroup(null, []));
  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0] ?? null;
    fileInput.value = "";
    void importFile(file);
  });
  exportButton.addEventListener("click", () => {
    void run(async () => {
      const result = await call("inbox.contacts.export");
      if (result?.cancelled) return result;
      state.notice = t().exported(result?.contacts ?? 0, String(result?.name ?? ""));
      return result;
    });
  });
  clearButton.addEventListener("click", () => {
    state.confirm = { kind: "clearAuto", count: state.data?.book?.stats?.auto ?? 0 };
    render();
  });
  let searchTimer = null;
  searchInput.addEventListener("input", () => {
    state.query = searchInput.value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void refresh();
    }, 200);
  });

  return {
    get isOpen() {
      return state.open;
    },
    open,
    close,
    /** Escape closes the form, then the confirm card, then the panel. */
    handleKey(event) {
      if (!state.open) return false;
      if (event.key !== "Escape") return false;
      event.preventDefault();
      if (state.draft) {
        state.draft = null;
        render();
        return true;
      }
      if (state.confirm) {
        state.confirm = null;
        render();
        return true;
      }
      close();
      return true;
    },
    /** Re-render after a locale change, keeping the open form. */
    relabel() {
      if (state.open) render();
    },
  };
}
