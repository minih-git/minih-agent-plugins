"use strict";

/**
 * The address book: contacts, groups, and the two ways an entry appears.
 *
 * It is one file of its own (`contacts.json`, beside the mailbox state) for one
 * reason: the mailbox state is rewritten by every poll, and losing a person's own
 * address book because a poll wrote a file as long as it holds their mail would be
 * the worst trade this plugin could make. So this module owns its document, its
 * writer and its limits, and `main.js` owns only where the file lives.
 *
 * Four decisions are load-bearing:
 *
 * - **One contact per address.** The address is the identity (lower-cased, trimmed,
 *   angle-addr reduced), because that is what a send actually names. An import, a
 *   manual add and an auto-collected send therefore land on the same entry instead
 *   of building three, and a second import of the same file adds nothing.
 * - **Auto entries are disposable, manual entries are not.** A send or the first-run
 *   import creates a `source: "auto"` entry; the panel's "clear collected contacts"
 *   removes exactly those. Editing an auto entry, or favouriting it, is the user
 *   saying "this one is mine", so it is promoted to `manual` and both rules — the
 *   1000-entry cap and the clear button — leave it alone.
 * - **The cap evicts the least recently used auto entry.** Growing a file forever is
 *   not a feature: 1000 auto entries is a year of ordinary correspondence, and the
 *   eviction order is `lastUsedAt` so the entries a person actually writes to stay.
 * - **A damaged file is an empty address book, never a crash.** It is copied aside
 *   as `contacts.json.corrupt`, logged, and the next write starts a fresh document;
 *   losing the book must not cost the user their mailboxes.
 *
 * Nothing here parses a file from outside, and nothing here talks to a panel: the
 * vCard/CSV work is `lib/contacts-import.js`, and the panel reaches this through
 * `main.js` — which is also where the two facts this file must not know (the data
 * path and the host API) come from.
 */

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const { bareAddress, isAddress } = require("./compose");

/** This file, inside the plugin's own data directory. */
const FILE = "contacts.json";
/** The document's own version, so a later change can migrate instead of guess. */
const VERSION = 1;

/** How long a saved display name may be. */
const MAX_NAME = 120;
/** How long a note may be. */
const MAX_NOTE = 500;
/** How long one address may be (the same cap `lib/compose.js` applies). */
const MAX_ADDRESS = 320;
/** How long a group name may be. */
const MAX_GROUP_NAME = 64;
/**
 * How many addresses one contact may hold.
 *
 * A person with more than ten addresses is a group, not a contact: the eleventh is
 * reported as skipped rather than silently attached to one entry.
 */
const MAX_EMAILS = 10;
/** How many results a caller that names no limit gets. */
const DEFAULT_SEARCH_LIMIT = 20;
/** How many collected (`auto`) entries are kept; the oldest use is evicted first. */
const MAX_AUTO = 1000;
/** How many contacts the whole book may hold, auto and manual together. */
const MAX_CONTACTS = 5000;
/**
 * How often a sender must have written before a first-run import keeps them.
 *
 * One message is a receipt, a newsletter or a password reset; two is a
 * correspondent. The import is the only time this plugin fills the book without a
 * click, so the bar is deliberately the second message.
 */
const MIN_IMPORT_COUNT = 2;

/**
 * The address shapes that are never a person.
 *
 * A no-reply sender is the one address a reply bounces from, so collecting it would
 * only offer the user a recipient that cannot answer.
 */
const AUTOMATED_LOCAL = /(^|[.\-_+])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|notifications?|bounces?|postmaster|automated|system)([.\-_+]|$)/i;

/** One address, trimmed and lower-cased, or `""` when this file will not keep it. */
function normalizeAddress(value) {
  const bare = bareAddress(value);
  if (!bare || bare.length > MAX_ADDRESS) return "";
  if (!isAddress(bare)) return "";
  return bare.toLowerCase();
}

/** The part before `@`, for a display name a send did not carry. */
function localPartOf(address) {
  return String(address ?? "").split("@")[0].toLowerCase();
}

/** Whether an address belongs to a robot rather than a person. */
function looksAutomated(address) {
  return AUTOMATED_LOCAL.test(localPartOf(address));
}

/** Text from a file or a form, cut to a field's limit; `""` stays `""`. */
function clampText(value, limit) {
  const text = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  return text.length > limit ? text.slice(0, limit) : text;
}

/** A note keeps its line breaks: they are what makes a note readable. */
function clampNote(value) {
  const text = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  return text.length > MAX_NOTE ? text.slice(0, MAX_NOTE) : text;
}

/** One coded refusal, so `main.js` can answer the panel with a sentence it knows. */
function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * A write that did not reach the disk.
 *
 * It carries its own code so the panel can say "could not be saved" instead of the
 * generic failure, and the cause stays in the log rather than in the user's face.
 */
function saveFailed(error) {
  return coded("CONTACTS_SAVE_FAILED", `the address book could not be saved: ${error?.message ?? error}`);
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}

/** An address book with nothing in it, and the flag that says no import has run. */
function emptyBook() {
  return { version: VERSION, autoImportDone: false, contacts: [], groups: [] };
}

/** One contact, or `null` when nothing about it survives normalization. */
function normalizeContact(raw, seenAddresses) {
  if (!raw || typeof raw !== "object") return null;
  const emails = [];
  for (const value of Array.isArray(raw.emails) ? raw.emails : []) {
    const address = normalizeAddress(value);
    if (!address) continue;
    if (emails.includes(address)) continue;
    if (emails.length >= MAX_EMAILS) break;
    // One contact per address: an address already claimed by an earlier entry is
    // dropped here instead of being stored twice.
    if (seenAddresses.has(address)) continue;
    emails.push(address);
  }
  const name = clampText(raw.name, MAX_NAME);
  // A contact without an address cannot be written to, so it is not a contact: the
  // book exists to answer "who do I send to", and a name alone answers nothing. A
  // note does not save it either — that would be a row the composer can never use.
  if (!emails.length) return null;
  for (const address of emails) seenAddresses.add(address);
  const sentCount = Number.isFinite(Number(raw.sentCount)) ? Math.max(0, Math.floor(Number(raw.sentCount))) : 0;
  const lastUsedAt = Number.isFinite(Number(raw.lastUsedAt)) ? Math.max(0, Number(raw.lastUsedAt)) : 0;
  return {
    id: typeof raw.id === "string" && raw.id && raw.id.length <= 64 ? raw.id : newId("c"),
    name,
    emails,
    note: clampNote(raw.note),
    favorite: raw.favorite === true,
    source: raw.source === "auto" ? "auto" : "manual",
    sentCount,
    lastUsedAt,
  };
}

/** Anything on disk is untrusted: an unknown shape loads as an empty book. */
function normalizeBook(raw) {
  const book = emptyBook();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return book;
  book.autoImportDone = raw.autoImportDone === true;
  const seenAddresses = new Set();
  const ids = new Set();
  for (const item of Array.isArray(raw.contacts) ? raw.contacts : []) {
    const contact = normalizeContact(item, seenAddresses);
    if (!contact) continue;
    // A duplicated id would make "remove this one" remove two.
    if (ids.has(contact.id)) contact.id = newId("c");
    ids.add(contact.id);
    book.contacts.push(contact);
  }
  const known = new Set(book.contacts.map((contact) => contact.id));
  const groupNames = new Set();
  for (const item of Array.isArray(raw.groups) ? raw.groups : []) {
    if (!item || typeof item !== "object") continue;
    const name = clampText(item.name, MAX_GROUP_NAME);
    if (!name || groupNames.has(name.toLowerCase())) continue;
    const members = [];
    for (const entry of Array.isArray(item.members) ? item.members : []) {
      const member = String(entry ?? "").trim();
      if (!member) continue;
      // A member is a contact id or an address: ids survive a rename, addresses
      // survive the contact being deleted and re-imported.
      if (known.has(member)) {
        if (!members.includes(member)) members.push(member);
        continue;
      }
      const address = normalizeAddress(member);
      if (address && !members.includes(address)) members.push(address);
    }
    groupNames.add(name.toLowerCase());
    book.groups.push({
      id: typeof item.id === "string" && item.id && item.id.length <= 64 ? item.id : newId("g"),
      name,
      members,
    });
  }
  return book;
}

/**
 * One address book, over one file, with one writer.
 *
 * @param options.file   the whole path of `contacts.json`.
 * @param options.now    a clock, so a test can order `lastUsedAt` instead of waiting.
 * @param options.log    `(level, message) => void`, the host's one log line.
 */
function createContactsStore(options = {}) {
  const file = String(options.file ?? FILE);
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const log = typeof options.log === "function" ? options.log : () => {};
  let book = emptyBook();
  let loaded = false;
  let existed = false;
  /** One writer at a time: the document is whole, not a series of edits. */
  let writing = Promise.resolve();
  /**
   * The last state that actually reached the disk.
   *
   * A write that fails has already changed the in-memory book, and leaving that change
   * there would make the panel show a contact that is not in the file — the next start
   * would silently drop it. On a failed save the book goes back to this snapshot, so
   * "could not be saved" and "nothing changed" are the same statement.
   */
  let committed = JSON.stringify(emptyBook());

  /**
   * Write the whole file, once the write before it has finished.
   *
   * Beside the target and renamed over it, exactly like the mailbox state: a reader
   * never sees half a document, and a crash leaves the previous book intact instead
   * of an empty one. The document is serialized inside the queued step, so the last
   * write that runs is the newest state rather than an older snapshot that happened
   * to be queued later.
   *
   * A failed write is reported, not swallowed: a save, a delete, a group change or an
   * import that did not reach the disk would be lost on the next start, and telling
   * the user it worked would be the one lie this module cannot afford. The queue
   * itself recovers — the next write runs whatever happened to the previous one —
   * because `writing` is re-assigned to a settled promise.
   */
  function persist() {
    const step = writing.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(book, null, 2), "utf8");
      await fs.rename(temporary, file);
    });
    // The queue keeps going either way; only the caller of *this* write learns it
    // failed. `writing` therefore never stays rejected.
    writing = step.catch((error) => {
      log("warn", `could not write the address book: ${error?.message ?? error}`);
    });
    return step;
  }

  /**
   * Persist, and let a failed write reach the caller.
   *
   * Every caller is one user action — a save, a delete, a favourite, a group change,
   * an import — and none of them may answer "done" for something the disk refused.
   * `recordSent` is the one exception, and it catches this in
   * `lib/contacts-service.js` on purpose.
   */
  async function save() {
    const snapshot = committed;
    try {
      await persist();
      committed = JSON.stringify(book);
    } catch (error) {
      // Back to the state the file still holds, then report the failure. Parsing the
      // snapshot cannot lose data: it is a document this module wrote moments ago.
      book = JSON.parse(snapshot);
      throw saveFailed(error);
    }
  }

  /**
   * Read the file once.
   *
   * A missing file is a book that never existed here (`existed` stays false, which
   * is what makes the first-run import run exactly once). A damaged one is copied
   * aside before anything can overwrite it, and then treated as empty.
   */
  async function load() {
    if (loaded) return book;
    loaded = true;
    let raw = null;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") log("warn", `the address book could not be read: ${error?.message ?? error}`);
      book = emptyBook();
      return book;
    }
    existed = true;
    try {
      book = normalizeBook(JSON.parse(raw));
      committed = JSON.stringify(book);
    } catch (error) {
      log("warn", `the address book is unreadable, starting empty: ${error?.message ?? error}`);
      await fs.copyFile(file, `${file}.corrupt`).catch(() => undefined);
      book = emptyBook();
    }
    return book;
  }

  /** Everything the panel and a tool read, as copies: no caller edits the store. */
  function view() {
    return {
      version: book.version,
      autoImportDone: book.autoImportDone,
      contacts: book.contacts.map((contact) => ({ ...contact, emails: [...contact.emails] })),
      groups: book.groups.map((group) => ({ ...group, members: [...group.members] })),
      stats: {
        total: book.contacts.length,
        auto: book.contacts.filter((contact) => contact.source === "auto").length,
        manual: book.contacts.filter((contact) => contact.source === "manual").length,
        favorites: book.contacts.filter((contact) => contact.favorite).length,
        groups: book.groups.length,
      },
    };
  }

  function find(id) {
    return book.contacts.find((contact) => contact.id === String(id ?? "")) ?? null;
  }

  function byAddress(address) {
    const wanted = normalizeAddress(address);
    if (!wanted) return null;
    return book.contacts.find((contact) => contact.emails.includes(wanted)) ?? null;
  }

  /** The addresses a group expands to, in the order the group holds them. */
  function addressesOfGroup(groupId) {
    const group = book.groups.find((entry) => entry.id === String(groupId ?? ""));
    if (!group) return [];
    const addresses = [];
    for (const member of group.members) {
      const contact = find(member);
      if (contact) {
        for (const address of contact.emails) if (!addresses.includes(address)) addresses.push(address);
        continue;
      }
      const address = normalizeAddress(member);
      if (address && !addresses.includes(address)) addresses.push(address);
    }
    return addresses;
  }

  /** Which groups a contact belongs to, by name. */
  function groupsOf(contact) {
    return book.groups
      .filter((group) => group.members.includes(contact.id) || group.members.some((member) => contact.emails.includes(normalizeAddress(member))))
      .map((group) => group.name);
  }

  /**
   * Keep the book inside its two limits.
   *
   * The total cap refuses rather than evicts — a manual entry is never thrown away
   * behind the user's back — while the auto cap evicts the auto entry used longest
   * ago. `source: "manual"` is the whole protection: an entry the user edited or
   * favourited was promoted when they did it.
   */
  function autoRoom() {
    const autos = book.contacts.filter((contact) => contact.source === "auto");
    if (autos.length <= MAX_AUTO) return;
    const memberIds = new Set(book.groups.flatMap((group) => group.members));
    const oldestFirst = [...autos].sort((left, right) => left.lastUsedAt - right.lastUsedAt);
    for (const contact of oldestFirst) {
      if (book.contacts.filter((entry) => entry.source === "auto").length <= MAX_AUTO) break;
      // A contact a group names is one the user put there, so the cap leaves it: being
      // in a group is the same statement as an edit, and `normalizeMembers` promotes it
      // when the group is saved. This is the belt to that braces.
      if (memberIds.has(contact.id)) continue;
      book.contacts = book.contacts.filter((entry) => entry.id !== contact.id);
    }
  }

  /** Drop members that no longer name anything: a deleted contact leaves no ghost. */
  function pruneGroups() {
    for (const group of book.groups) {
      group.members = group.members.filter((member) => {
        if (find(member)) return true;
        return Boolean(normalizeAddress(member));
      });
    }
  }

  /**
   * Remember that this address was written to.
   *
   * Only a successful send calls this, and only with the addresses the message
   * actually carried: a received message never creates a contact, because the
   * book is meant to answer "who do I write to", not "who wrote to me".
   */
  async function recordSent(addresses) {
    const stamps = now();
    let changed = false;
    // One message counts once per address even when the same person is in both To
    // and Cc: the number is "how often did I write to them", not "how many headers".
    const seen = new Set();
    for (const value of Array.isArray(addresses) ? addresses : []) {
      const address = normalizeAddress(value);
      if (!address || seen.has(address)) continue;
      seen.add(address);
      const existing = byAddress(address);
      if (existing) {
        existing.sentCount += 1;
        existing.lastUsedAt = stamps;
        changed = true;
        continue;
      }
      if (book.contacts.length >= MAX_CONTACTS) continue;
      book.contacts.push({
        id: newId("c"),
        name: "",
        emails: [address],
        note: "",
        favorite: false,
        source: "auto",
        sentCount: 1,
        lastUsedAt: stamps,
      });
      changed = true;
    }
    if (!changed) return { changed: false };
    autoRoom();
    await save();
    return { changed: true };
  }

  /**
   * Add or merge one contact by hand.
   *
   * The first usable address decides who this is: an address already in the book
   * means the name, note and the rest of the addresses are added to that entry, so
   * typing the same person twice does not split them in two.
   */
  async function upsert(input) {
    const emails = [];
    const rejected = [];
    for (const value of Array.isArray(input?.emails) ? input.emails : [input?.email]) {
      const address = normalizeAddress(value);
      if (!address) {
        if (String(value ?? "").trim()) rejected.push(String(value).trim());
        continue;
      }
      if (!emails.includes(address)) emails.push(address);
    }
    if (!emails.length) {
      throw Object.assign(new Error("a contact needs at least one usable address"), { code: "CONTACT_NO_ADDRESS" });
    }
    if (emails.length > MAX_EMAILS) {
      for (const address of emails.slice(MAX_EMAILS)) rejected.push(address);
      emails.length = MAX_EMAILS;
    }
    const name = clampText(input?.name, MAX_NAME);
    const note = clampNote(input?.note);
    const known = emails.map((address) => byAddress(address)).find(Boolean) ?? null;
    if (!known) {
      if (book.contacts.length >= MAX_CONTACTS) {
        throw Object.assign(new Error("the address book is full"), { code: "CONTACTS_FULL" });
      }
      const contact = {
        id: newId("c"),
        name,
        emails,
        note,
        favorite: input?.favorite === true,
        source: "manual",
        sentCount: 0,
        lastUsedAt: now(),
      };
      book.contacts.push(contact);
      await save();
      return { created: true, contact: { ...contact, emails: [...contact.emails] }, rejected };
    }
    for (const address of emails) {
      if (known.emails.includes(address)) continue;
      if (known.emails.length >= MAX_EMAILS) {
        rejected.push(address);
        continue;
      }
      known.emails.push(address);
    }
    if (name) known.name = name;
    if (note) known.note = note;
    if (input?.favorite === true) known.favorite = true;
    // A contact the user typed is theirs: it leaves the auto pool the moment it is
    // touched, so neither the cap nor the clear button may take it away.
    known.source = "manual";
    await save();
    return { created: false, contact: { ...known, emails: [...known.emails] }, rejected };
  }

  /**
   * Change one contact.
   *
   * Editing is the user taking ownership: whatever the entry was, it becomes
   * `manual`, which is what keeps "clear collected contacts" from deleting a person
   * the user filled in themselves.
   */
  async function update(id, patch) {
    const contact = find(id);
    if (!contact) throw Object.assign(new Error("this contact is no longer in the address book"), { code: "CONTACT_NOT_FOUND" });
    const source = patch ?? {};
    if ("name" in source) contact.name = clampText(source.name, MAX_NAME);
    if ("note" in source) contact.note = clampNote(source.note);
    if ("favorite" in source) contact.favorite = source.favorite === true;
    const rejected = [];
    if ("emails" in source) {
      const emails = [];
      for (const value of Array.isArray(source.emails) ? source.emails : []) {
        const address = normalizeAddress(value);
        if (!address) {
          if (String(value ?? "").trim()) rejected.push(String(value).trim());
          continue;
        }
        if (emails.includes(address)) continue;
        const owner = byAddress(address);
        if (owner && owner.id !== contact.id) {
          rejected.push(address);
          continue;
        }
        if (emails.length >= MAX_EMAILS) {
          rejected.push(address);
          continue;
        }
        emails.push(address);
      }
      if (!emails.length) {
        throw Object.assign(new Error("a contact needs at least one usable address"), { code: "CONTACT_NO_ADDRESS" });
      }
      contact.emails = emails;
    }
    // Every edit is the user taking ownership — and the panel's form always sends
    // `emails`, so this line has to sit after that branch rather than in it: an entry
    // the user renamed would otherwise stay `auto` and be cleared away later.
    contact.source = "manual";
    // A group that named an address this contact no longer holds loses it here, so the
    // membership list never points at an address the book cannot expand.
    pruneGroups();
    await save();
    return { contact: { ...contact, emails: [...contact.emails] }, rejected };
  }

  async function setFavorite(id, value) {
    const contact = find(id);
    if (!contact) throw Object.assign(new Error("this contact is no longer in the address book"), { code: "CONTACT_NOT_FOUND" });
    contact.favorite = value === true;
    // Favouriting is the user saying "keep this one": it leaves the auto pool for
    // the same reason an edit does.
    contact.source = "manual";
    await save();
    return { contact: { ...contact, emails: [...contact.emails] } };
  }

  async function remove(id) {
    const contact = find(id);
    if (!contact) throw Object.assign(new Error("this contact is no longer in the address book"), { code: "CONTACT_NOT_FOUND" });
    book.contacts = book.contacts.filter((entry) => entry.id !== contact.id);
    pruneGroups();
    await save();
    return { removed: contact.id };
  }

  /** Empty the collected half of the book, and only that half. */
  async function clearAuto() {
    const before = book.contacts.length;
    book.contacts = book.contacts.filter((contact) => contact.source !== "auto");
    book.autoImportDone = true;
    // A group is the user's own structure: clearing collected contacts may leave it
    // empty, but it is never deleted and its surviving members are never touched. The
    // only thing that changes is the member that no longer exists, which
    // `pruneGroups` drops so the list cannot point at a contact that is gone.
    pruneGroups();
    const removed = before - book.contacts.length;
    if (removed) await save();
    return { removed };
  }

  /**
   * The first and only import of the senders already in this mailbox.
   *
   * `senders` is `[{ address, name, count }]`, counted by whoever holds the stored
   * envelopes. A sender is kept when they wrote at least `MIN_IMPORT_COUNT` times
   * and are not a robot. The flag is written even when nothing was kept, which is
   * what makes "only once" true for a mailbox with no correspondence in it.
   */
  async function importFirstRun(senders) {
    if (book.autoImportDone) return { imported: 0, skipped: 0, enabled: false };
    let imported = 0;
    let skipped = 0;
    const stamps = now();
    for (const entry of Array.isArray(senders) ? senders : []) {
      const address = normalizeAddress(entry?.address);
      if (!address) {
        skipped += 1;
        continue;
      }
      if (Number(entry?.count ?? 0) < MIN_IMPORT_COUNT || looksAutomated(address) || byAddress(address)) {
        skipped += 1;
        continue;
      }
      if (book.contacts.length >= MAX_CONTACTS) {
        skipped += 1;
        continue;
      }
      book.contacts.push({
        id: newId("c"),
        name: clampText(entry?.name, MAX_NAME),
        emails: [address],
        note: "",
        favorite: false,
        source: "auto",
        sentCount: 0,
        lastUsedAt: stamps,
      });
      imported += 1;
    }
    book.autoImportDone = true;
    autoRoom();
    await save();
    return { imported, skipped, enabled: true };
  }

  /** Groups: one name, one membership list, no nesting. */
  async function addGroup(name, members) {
    const label = clampText(name, MAX_GROUP_NAME);
    if (!label) throw Object.assign(new Error("a group needs a name"), { code: "GROUP_NO_NAME" });
    if (book.groups.some((group) => group.name.toLowerCase() === label.toLowerCase())) {
      throw Object.assign(new Error("a group with this name already exists"), { code: "GROUP_EXISTS" });
    }
    const group = { id: newId("g"), name: label, members: normalizeMembers(members) };
    book.groups.push(group);
    await save();
    return { group: { ...group, members: [...group.members] } };
  }

  async function renameGroup(id, name) {
    const group = book.groups.find((entry) => entry.id === String(id ?? ""));
    if (!group) throw Object.assign(new Error("this group is no longer in the address book"), { code: "GROUP_NOT_FOUND" });
    const label = clampText(name, MAX_GROUP_NAME);
    if (!label) throw Object.assign(new Error("a group needs a name"), { code: "GROUP_NO_NAME" });
    if (book.groups.some((entry) => entry.id !== group.id && entry.name.toLowerCase() === label.toLowerCase())) {
      throw Object.assign(new Error("a group with this name already exists"), { code: "GROUP_EXISTS" });
    }
    group.name = label;
    await save();
    return { group: { ...group, members: [...group.members] } };
  }

  async function removeGroup(id) {
    const group = book.groups.find((entry) => entry.id === String(id ?? ""));
    if (!group) throw Object.assign(new Error("this group is no longer in the address book"), { code: "GROUP_NOT_FOUND" });
    book.groups = book.groups.filter((entry) => entry.id !== group.id);
    await save();
    return { removed: group.id };
  }

  async function setGroupMembers(id, members) {
    const group = book.groups.find((entry) => entry.id === String(id ?? ""));
    if (!group) throw Object.assign(new Error("this group is no longer in the address book"), { code: "GROUP_NOT_FOUND" });
    group.members = normalizeMembers(members);
    await save();
    return { group: { ...group, members: [...group.members] } };
  }

  /** A member is a known contact id, otherwise an address this book may hold. */
  function normalizeMembers(members) {
    const out = [];
    for (const value of Array.isArray(members) ? members : []) {
      const member = String(value ?? "").trim();
      if (!member) continue;
      // A group is a set of people: an address the book knows is stored as that
      // contact, so the group follows a rename and picks up every address they have.
      // An address it does not know stays an address, so a group can hold someone
      // the user has not saved yet.
      const known = find(member) ?? byAddress(member);
      if (known) {
        if (!out.includes(known.id)) out.push(known.id);
        // Being put in a group is the user saying "keep this one", exactly like an
        // edit: the collected entry becomes theirs, so neither the cap nor the clear
        // button may take it out from under the group.
        known.source = "manual";
        continue;
      }
      const address = normalizeAddress(member);
      if (address && !out.includes(address)) out.push(address);
    }
    return out;
  }

  /**
   * Merge a parsed import.
   *
   * The rules are the ones the spec promised the user: an address that is already
   * here joins that contact (a name only fills an empty one, so an import never
   * renames a person the user named), a new one becomes a `manual` contact — the
   * user picked the file — and a category becomes a group whose members are the
   * contacts the file put in it. Every refusal is counted with its reason instead
   * of disappearing.
   */
  async function merge(parsed) {
    const result = { added: 0, merged: 0, skipped: 0, reasons: {}, groupsAdded: 0 };
    const noteReason = (reason) => {
      result.reasons[reason] = (result.reasons[reason] ?? 0) + 1;
      result.skipped += 1;
    };
    /** category (lower-cased) → contact ids that named it. */
    const categories = new Map();
    for (const item of Array.isArray(parsed?.contacts) ? parsed.contacts : []) {
      const emails = [];
      const rejected = [];
      for (const value of Array.isArray(item?.emails) ? item.emails : []) {
        const address = normalizeAddress(value);
        if (!address) {
          if (String(value ?? "").trim()) rejected.push(String(value).trim());
          continue;
        }
        if (!emails.includes(address)) emails.push(address);
      }
      if (rejected.length) noteReason("INVALID_ADDRESS");
      if (!emails.length) {
        if (!rejected.length) noteReason("NO_ADDRESS");
        continue;
      }
      const name = clampText(item?.name, MAX_NAME);
      const note = clampNote(item?.note);
      const existing = emails.map((address) => byAddress(address)).find(Boolean) ?? null;
      let contact = existing;
      if (!contact) {
        if (book.contacts.length >= MAX_CONTACTS) {
          noteReason("BOOK_FULL");
          continue;
        }
        contact = {
          id: newId("c"),
          name,
          emails: emails.slice(0, MAX_EMAILS),
          note,
          favorite: false,
          source: "manual",
          sentCount: 0,
          lastUsedAt: now(),
        };
        if (emails.length > MAX_EMAILS) noteReason("TOO_MANY_EMAILS");
        book.contacts.push(contact);
        result.added += 1;
      } else {
        if (name && !contact.name) contact.name = name;
        if (note && !contact.note) contact.note = note;
        let overflow = false;
        for (const address of emails) {
          if (contact.emails.includes(address)) continue;
          if (contact.emails.length >= MAX_EMAILS) {
            overflow = true;
            continue;
          }
          contact.emails.push(address);
        }
        if (overflow) noteReason("TOO_MANY_EMAILS");
        contact.source = "manual";
        result.merged += 1;
      }
      for (const category of Array.isArray(item?.categories) ? item.categories : []) {
        const label = clampText(category, MAX_GROUP_NAME);
        if (!label) continue;
        const key = label.toLowerCase();
        if (!categories.has(key)) categories.set(key, { name: label, members: [] });
        const bucket = categories.get(key);
        if (!bucket.members.includes(contact.id)) bucket.members.push(contact.id);
      }
    }
    for (const { name, members } of categories.values()) {
      const existing = book.groups.find((group) => group.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        for (const member of members) if (!existing.members.includes(member)) existing.members.push(member);
        continue;
      }
      book.groups.push({ id: newId("g"), name, members: [...members] });
      result.groupsAdded += 1;
    }
    await save();
    return result;
  }

  /**
   * What a query finds: contacts by name or address, and groups by name.
   *
   * Matching is "anywhere in the value", case-insensitively, because a person
   * remembers a fragment of an address as often as a first name.
   */
  function search(query, { limit = DEFAULT_SEARCH_LIMIT } = {}) {
    const needle = String(query ?? "").trim().toLowerCase();
    // How many rows a caller wants is the caller's business: the panel lists the book,
    // the agent tool answers 20 names, the composer asks for 8. A cap here would make
    // the panel's own search silently incomplete.
    const wanted = Number(limit);
    const capped = Number.isFinite(wanted) && wanted > 0 ? Math.floor(wanted) : DEFAULT_SEARCH_LIMIT;
    const groups = book.groups.filter((group) => !needle || group.name.toLowerCase().includes(needle));
    const contacts = book.contacts.filter((contact) => {
      if (!needle) return true;
      if (contact.name.toLowerCase().includes(needle)) return true;
      if (contact.note.toLowerCase().includes(needle)) return true;
      return contact.emails.some((address) => address.includes(needle));
    });
    const ranked = rankContacts(contacts);
    return {
      groups: groups.slice(0, capped).map((group) => ({
        id: group.id,
        name: group.name,
        // People, not addresses: a member with a work and a home address is one
        // person in the group, and both of their addresses are still written to.
        count: group.members.length,
      })),
      contacts: ranked.slice(0, capped).map((contact) => ({
        id: contact.id,
        name: contact.name,
        emails: [...contact.emails],
        favorite: contact.favorite,
        source: contact.source,
        sentCount: contact.sentCount,
        lastUsedAt: contact.lastUsedAt,
        groups: groupsOf(contact),
      })),
    };
  }

  return {
    FILE,
    VERSION,
    addressesOfGroup,
    addGroup,
    byAddress,
    clearAuto,
    find,
    flush: async () => {
      await writing;
    },
    importFirstRun,
    /** Whether the first-run import is still owed, once the file has been read. */
    needsFirstImport: () => loaded && !book.autoImportDone,
    /** Whether this plugin ever wrote a book here, which is what "first enable" means. */
    hadFile: () => existed,
    load,
    merge,
    recordSent,
    remove,
    removeGroup,
    renameGroup,
    search,
    setFavorite,
    setGroupMembers,
    update,
    upsert,
    view,
  };
}

/** Favourites first, then whom the user writes to most, then most recent. */
function rankContacts(contacts) {
  return [...contacts].sort((left, right) => {
    if (left.favorite !== right.favorite) return left.favorite ? -1 : 1;
    if (right.sentCount !== left.sentCount) return right.sentCount - left.sentCount;
    if (right.lastUsedAt !== left.lastUsedAt) return right.lastUsedAt - left.lastUsedAt;
    return (left.name || left.emails[0] || "").localeCompare(right.name || right.emails[0] || "");
  });
}

module.exports = {
  FILE,
  MAX_ADDRESS,
  MAX_AUTO,
  MAX_CONTACTS,
  MAX_EMAILS,
  MAX_GROUP_NAME,
  MAX_NAME,
  MAX_NOTE,
  MIN_IMPORT_COUNT,
  VERSION,
  createContactsStore,
  emptyBook,
  looksAutomated,
  normalizeAddress,
  normalizeBook,
  rankContacts,
};
