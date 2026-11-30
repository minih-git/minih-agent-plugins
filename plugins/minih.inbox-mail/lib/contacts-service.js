"use strict";

/**
 * What the address book does when a panel, a tool or a send asks it something.
 *
 * `lib/contacts.js` owns the document and its limits, `lib/contacts-import.js` owns
 * the two file formats, and this file is the one place where the three things the
 * store must not know about meet it: the host (a save dialog), the mailboxes (the
 * senders a first-run import counts) and the panel (a query, a form, a click).
 *
 * Two rules live here and nowhere else:
 *
 * - **Only a send fills the book on its own.** `recordSent` is called by
 *   `lib/runtime.js` after `pi.mail.send` succeeded, with the addresses the message
 *   actually carried, and nowhere else: a received message never creates a contact.
 *   The one exception is the first-run import, which reads the senders already in
 *   the mailbox once — the file does not exist yet, so that is the only chance to
 *   start with something useful.
 * - **Import and export go through the host.** An import is text the panel read
 *   from a file the user picked; an export is one `pi.fs.saveAs` call into whatever
 *   path the save dialog returns. Neither writes to a path this plugin chose.
 */

const contactsImport = require("./contacts-import");

/**
 * How many matches the panel's own search may answer.
 *
 * More than the whole book can hold, so it is not a page: the panel's list is the
 * book, and a search that returned fewer rows than the list holds would hide people.
 */
const PANEL_SEARCH_LIMIT = 5000;
/** What an exported file is called before the user renames it. */
const EXPORT_NAME = "contacts.vcf";

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

/** `[{address, name, count}]` from the stored envelopes of every account. */
function sendersOf(root) {
  const counts = new Map();
  for (const state of Object.values(root?.accounts ?? {})) {
    for (const envelope of Array.isArray(state?.messages) ? state.messages : []) {
      const address = String(envelope?.from?.address ?? "").trim().toLowerCase();
      if (!address) continue;
      const known = counts.get(address);
      if (known) {
        known.count += 1;
        // The first name seen wins: a later message from the same address usually
        // carries the same one, and overwriting it would only make the import
        // depend on which message happened to be newest.
        if (!known.name) known.name = String(envelope?.from?.name ?? "").trim();
        continue;
      }
      counts.set(address, { address, name: String(envelope?.from?.name ?? "").trim(), count: 1 });
    }
  }
  return [...counts.values()];
}

/**
 * @param options.store    the address book (`lib/contacts.js`).
 * @param options.root     the mailbox state, read for the first-run import.
 * @param options.host     `pi`, for `fs.saveAs`.
 * @param options.log      one line on a warning.
 */
function createContactsService({ store, root, host, log = () => {} }) {
  /** Every send that succeeded records the addresses it carried. */
  async function recordSent(addresses) {
    try {
      return await store.recordSent(addresses);
    } catch (error) {
      // A send that went out is not undone by a book that could not be written.
      log("warn", `could not record ${addresses?.length ?? 0} sent addresses: ${error?.message ?? error}`);
      return { changed: false };
    }
  }

  /**
   * The one automatic import: the people who have written more than once.
   *
   * It runs when the book file does not exist yet, and the store records that it ran
   * even when nothing was kept, so enabling this later never adds a second batch.
   */
  async function firstRunImport() {
    if (!store.needsFirstImport()) return { enabled: false, imported: 0, skipped: 0 };
    const senders = sendersOf(root);
    const result = await store.importFirstRun(senders);
    if (result.enabled && result.imported) {
      log("info", `address book started with ${result.imported} correspondent(s) from this mailbox`);
    }
    return result;
  }

  /**
   * Whether the stored mailbox has been read far enough to import from.
   *
   * Two conditions. At least one mailbox must have finished its first poll — `cursor`
   * (IMAP) or `pop3.baselined` (POP3), the same fact the panel's own tests wait for —
   * because a poll still downloading its envelopes would hand over whichever senders
   * arrived first, and the one chance would be spent on a partial book. Every other
   * mailbox must either be polled too, or have failed with `lastError`: an account that
   * cannot sign in would otherwise hold the import back for ever.
   *
   * And there must be something stored, because a poll writes its cursor before its
   * envelopes: a snapshot in between would import nobody and then record that the one
   * chance had been used. An empty mailbox is therefore not "imported" — there is
   * nothing to import, and it runs when the first mail arrives, still exactly once.
   */
  function readyForFirstImport() {
    const states = Object.values(root?.accounts ?? {});
    if (!states.length) return false;
    const polled = (state) => Boolean(state?.cursor) || state?.pop3?.baselined === true;
    if (!states.some(polled)) return false;
    if (!states.every((state) => polled(state) || Boolean(state?.lastError))) return false;
    return storedEnvelopeCount() > 0;
  }

  /** How many envelopes are stored right now, across every account. */
  function storedEnvelopeCount() {
    let total = 0;
    for (const state of Object.values(root?.accounts ?? {})) {
      total += Array.isArray(state?.messages) ? state.messages.length : 0;
    }
    return total;
  }

  /** Everything the panel draws: the book, plus what a query finds. */
  function snapshot(query = "") {
    const book = store.view();
    const needle = String(query ?? "").trim();
    // The panel lists the book, so its search has no page of its own: it asks for the
    // whole book's worth and lets the list scroll. A page here would mean a contact the
    // user can see in the list and cannot find by typing part of its name.
    return {
      book,
      query: needle,
      results: needle ? store.search(needle, { limit: PANEL_SEARCH_LIMIT }) : null,
    };
  }

  /** One contact saved from the panel's form, or merged into the one that matches. */
  async function save(input) {
    const id = String(input?.id ?? "").trim();
    if (id) {
      const result = await store.update(id, {
        name: input?.name,
        note: input?.note,
        emails: input?.emails,
        favorite: input?.favorite,
      });
      return { ...result, created: false };
    }
    return store.upsert({
      name: input?.name,
      note: input?.note,
      emails: input?.emails,
      favorite: input?.favorite === true,
    });
  }

  /**
   * Reading one file the panel already read, and merging it into the book.
   *
   * One number for the user: a card the parser refused and an entry the merge
   * refused are both "skipped", counted with their reason so the panel can say why.
   * `parseSkipped` keeps the two halves apart for a test.
   */
  async function importText({ format, text } = {}) {
    const parsed = contactsImport.parseImport({ format, text });
    const merged = await store.merge(parsed);
    const reasons = { ...(parsed.reasons ?? {}), ...(merged.reasons ?? {}) };
    return {
      format: parsed.format,
      parsed: parsed.contacts.length,
      parseSkipped: parsed.skipped,
      ...merged,
      reasons,
      skipped: (parsed.skipped ?? 0) + (merged.skipped ?? 0),
    };
  }

  /**
   * The whole book as a vCard 4.0 file, in the path the save dialog returns.
   *
   * A cancelled dialog is an answer, not a failure: nothing is written and the panel
   * says nothing.
   */
  async function exportFile() {
    if (typeof host?.fs?.saveAs !== "function") {
      throw coded("UNSUPPORTED", "this app version cannot save a file");
    }
    const book = store.view();
    const text = contactsImport.toVCard(book.contacts, { groups: book.groups });
    const saved = await host.fs.saveAs({
      suggestedName: EXPORT_NAME,
      data: new TextEncoder().encode(text),
      mimeType: "text/vcard",
    });
    if (!saved || !saved.path) return { cancelled: true, contacts: book.contacts.length };
    return { cancelled: false, contacts: book.contacts.length, name: String(saved.name ?? "") };
  }

  /** Whether the one automatic import is still owed, once the file has been read. */
  function needsFirstImport() {
    return store.needsFirstImport();
  }

  /** What the composer asks for as the user types. */
  function suggest(query, limit = 8) {
    return store.search(query, { limit });
  }

  /** What `mail_find_contacts` answers: names, addresses, and a group's members. */
  function find(query, limit = 20) {
    const found = store.search(query, { limit });
    return {
      contacts: found.contacts.map((contact) => ({
        name: contact.name,
        emails: contact.emails,
        favorite: contact.favorite,
        sentCount: contact.sentCount,
        groups: contact.groups,
      })),
      groups: found.groups.map((group) => ({
        id: group.id,
        name: group.name,
        count: group.count,
        addresses: store.addressesOfGroup(group.id),
      })),
    };
  }

  return {
    addGroup: store.addGroup,
    clearAuto: store.clearAuto,
    exportFile,
    find,
    firstRunImport,
    readyForFirstImport,
    storedEnvelopeCount,
    needsFirstImport,
    importText,
    recordSent,
    remove: store.remove,
    removeGroup: store.removeGroup,
    renameGroup: store.renameGroup,
    save,
    setFavorite: store.setFavorite,
    setGroupMembers: store.setGroupMembers,
    snapshot,
    suggest,
    view: store.view,
    addressesOfGroup: store.addressesOfGroup,
  };
}

module.exports = { EXPORT_NAME, createContactsService, sendersOf };
