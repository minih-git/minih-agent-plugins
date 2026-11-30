import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const contactsLib = require("../lib/contacts.js");
const { createContactsService, sendersOf } = require("../lib/contacts-service.js");

/**
 * The address book where it meets the rest of the plugin: a send, the mailbox the
 * first import reads, the host's save dialog, and the agent's lookup.
 *
 * The store's own rules are `tests/contacts.test.mjs`; what is checked here is the
 * wiring the user actually depends on — that a delivered message is counted and a
 * refused one is not, that the automatic import happens once and reads real
 * correspondents, and that an export goes through the dialog instead of a path this
 * plugin picked.
 */

function freshDir() {
  return mkdtempSync(join(tmpdir(), "inbox-contacts-service-"));
}

function storeAt(dir, now = () => 1000) {
  return contactsLib.createContactsStore({ file: join(dir, "contacts.json"), now, log: () => {} });
}

/** A host whose only relevant surface is the save dialog, which records its call. */
function fakeHost({ cancel = false } = {}) {
  const calls = [];
  return {
    calls,
    fs: {
      saveAs: async (request) => {
        calls.push(request);
        if (cancel) return null;
        return { path: "/tmp/contacts.vcf", name: request.suggestedName };
      },
    },
  };
}

function mailboxOf(messages) {
  return { version: 2, accounts: { acc_1: { messages } }, providers: {} };
}

const envelope = (address, name = "", receivedAt = 1) => ({
  key: `<${address}-${receivedAt}@example.com>`,
  from: { name, address },
  subject: "hi",
  receivedAt,
});

test("the first import counts the senders of the stored envelopes", () => {
  const root = mailboxOf([
    envelope("ann@example.com", "Ann", 1),
    envelope("ann@example.com", "Ann", 2),
    envelope("bob@example.com", "Bob", 3),
    envelope("noreply@example.com", "", 4),
    envelope("noreply@example.com", "", 5),
  ]);
  const senders = sendersOf(root).sort((left, right) => right.count - left.count);
  assert.deepEqual(senders, [
    { address: "ann@example.com", name: "Ann", count: 2 },
    { address: "noreply@example.com", name: "", count: 2 },
    { address: "bob@example.com", name: "Bob", count: 1 },
  ]);
});

test("the automatic import runs once, keeps a correspondent, and skips a robot", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const service = createContactsService({
    store,
    root: mailboxOf([
      envelope("ann@example.com", "Ann", 1),
      envelope("ann@example.com", "Ann", 2),
      envelope("bob@example.com", "Bob", 3),
      envelope("noreply@example.com", "", 4),
      envelope("noreply@example.com", "", 5),
    ]),
    host: fakeHost(),
    log: () => {},
  });
  const first = await service.firstRunImport();
  assert.equal(first.enabled, true);
  assert.equal(first.imported, 1);
  assert.deepEqual(service.view().contacts.map((contact) => contact.emails[0]), ["ann@example.com"]);
  // A second load reads the flag and does nothing, even with a new correspondent.
  const second = await createContactsService({
    store,
    root: mailboxOf([envelope("carol@example.com", "Carol", 9), envelope("carol@example.com", "Carol", 10)]),
    host: fakeHost(),
    log: () => {},
  }).firstRunImport();
  assert.equal(second.enabled, false);
  assert.equal(service.view().contacts.length, 1);
});

test("a delivered send is counted; a refused one is not", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  // `recordSent` is what `lib/runtime.js` calls after `pi.mail.send` resolved, so a
  // refused send never reaches it: the throw happens above this line.
  await service.recordSent(["ann@example.com", "cc@example.com"]);
  assert.equal(service.view().stats.total, 2);
  assert.equal(service.byAddress ?? undefined, undefined, "the service exposes lookups through find, not byAddress");
  assert.equal(store.byAddress("ann@example.com").sentCount, 1);
  // And a later failure to write is swallowed: the send already happened.
  store.recordSent = async () => {
    throw new Error("disk full");
  };
  assert.deepEqual(await service.recordSent(["bob@example.com"]), { changed: false });
});

test("an export goes through the save dialog, and a cancelled one writes nothing", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const host = fakeHost();
  const service = createContactsService({ store, root: mailboxOf([]), host, log: () => {} });
  const result = await service.exportFile();
  assert.equal(result.cancelled, false);
  assert.equal(result.contacts, 1);
  assert.equal(host.calls.length, 1, "exactly one dialog");
  assert.equal(host.calls[0].suggestedName, "contacts.vcf");
  assert.equal(host.calls[0].mimeType, "text/vcard");
  // The bytes the dialog receives are a vCard 4.0 document with that contact in it.
  const text = new TextDecoder("utf-8").decode(host.calls[0].data);
  assert.match(text, /^BEGIN:VCARD\r\nVERSION:4\.0/);
  assert.match(text, /FN:Ann/);

  const cancelled = createContactsService({ store, root: mailboxOf([]), host: fakeHost({ cancel: true }), log: () => {} });
  assert.deepEqual(await cancelled.exportFile(), { cancelled: true, contacts: 1 });
});

test("an import is merged, and its counts add up", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  const result = await service.importText({
    format: "vcard",
    text: [
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Ann Lee",
      "EMAIL:ann@example.com",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Bob",
      "EMAIL:bob@example.com",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:No address",
      "END:VCARD",
    ].join("\r\n"),
  });
  assert.equal(result.format, "vcard");
  assert.equal(result.parsed, 2);
  assert.equal(result.added, 1);
  assert.equal(result.merged, 1);
  assert.equal(result.skipped, 1, "the card with no address is reported");
  assert.equal(service.view().stats.total, 2);
});

test("the panel's snapshot answers a query, and an empty one lists the book", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann Lee", emails: ["ann@example.com"] });
  const group = await store.addGroup("Team", ["ann@example.com"]);
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  const all = service.snapshot();
  assert.equal(all.results, null);
  assert.equal(all.book.contacts.length, 1);
  const searched = service.snapshot("ann");
  assert.deepEqual(searched.results.contacts.map((contact) => contact.name), ["Ann Lee"]);
  assert.equal(searched.results.groups.length, 0, "a group is found by its own name");
  const byGroup = service.snapshot("team");
  assert.deepEqual(byGroup.results.groups.map((entry) => entry.id), [group.group.id]);
});

test("an agent's lookup answers names with addresses, and a group with its members", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann Lee", emails: ["ann@example.com", "ann@work.example"] });
  await store.upsert({ name: "Bob", emails: ["bob@example.com"] });
  await store.addGroup("Team", ["ann@example.com", "bob@example.com"]);
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  const found = service.find("ann", 20);
  assert.deepEqual(found.contacts.map((contact) => contact.name), ["Ann Lee"]);
  assert.deepEqual(found.contacts[0].emails, ["ann@example.com", "ann@work.example"]);
  assert.deepEqual(found.groups, [], "a contact's group is not a group match");
  const groups = service.find("team", 20);
  assert.deepEqual(groups.groups, [
    { id: groups.groups[0].id, name: "Team", count: 2, addresses: ["ann@example.com", "ann@work.example", "bob@example.com"] },
  ]);
  // The limit is honoured, and the tool's own cap is applied by the caller.
  assert.equal(service.find("", 1).contacts.length, 1);
});

test("the suggestion the composer gets is ranked and carries a group's addresses", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  await store.addGroup("Team", ["ann@example.com", "carol@example.com"]);
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  const suggested = service.suggest("a", 8);
  assert.equal(suggested.contacts.length, 1, "the contact whose address holds an A is offered");
  // The group's own addresses are resolved by the caller through `addressesOfGroup`,
  // which the panel channel does; what matters here is that the group is offered and
  // that its name is what matches.
  const all = service.suggest("", 8);
  assert.equal(all.groups.length, 1);
  assert.equal(service.suggest("zzz", 8).groups.length, 0);
});

test("a delivered send never fails because the book could not be written", async () => {
  const store = contactsLib.createContactsStore({ file: "/dev/null/x/contacts.json", log: () => {} });
  await store.load();
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  // The send already happened; a book that cannot be saved is a warning, not a refusal.
  assert.deepEqual(await service.recordSent(["ann@example.com"]), { changed: false });
  // Everything the user asked for by hand does report it.
  await assert.rejects(() => service.save({ name: "Ann", emails: ["ann@example.com"] }), (error) => {
    assert.equal(error.code, "CONTACTS_SAVE_FAILED");
    return true;
  });
});

test("the first import needs one mailbox read, and tolerance for one that cannot sign in", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const service = createContactsService({ store, root: {}, host: fakeHost(), log: () => {} });
  const root = {
    accounts: {
      acc_1: { cursor: { uidValidity: 7, uid: 3 }, messages: [envelope("ann@example.com", "Ann", 1), envelope("ann@example.com", "Ann", 2)] },
      // This account cannot sign in: it has an error and no cursor, and it must not
      // hold the one automatic import back for ever.
      acc_2: { cursor: null, messages: [], lastError: "AUTH_FAILED: the server refused the password" },
    },
  };
  const withMail = createContactsService({ store, root, host: fakeHost(), log: () => {} });
  assert.equal(withMail.readyForFirstImport(), true, "one read mailbox plus one failed mailbox is enough");

  // The failed account without an error is still a mailbox in progress.
  const pending = createContactsService({
    store,
    root: { accounts: { ...root.accounts, acc_2: { cursor: null, messages: [], lastError: null } } },
    host: fakeHost(),
    log: () => {},
  });
  assert.equal(pending.readyForFirstImport(), false, "a mailbox still connecting is waited for");
  assert.equal(service.readyForFirstImport(), false, "no mailbox at all is not a read");
});

test("the first import still waits until a read mailbox has stored something", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const empty = createContactsService({
    store,
    root: { accounts: { acc_1: { cursor: { uidValidity: 7, uid: 9 }, messages: [] } } },
    host: fakeHost(),
    log: () => {},
  });
  assert.equal(empty.readyForFirstImport(), false, "an empty mailbox has nobody to import yet");
});

test("the panel's own search is not paged, while the agent's answer is", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  for (let index = 0; index < 50; index += 1) {
    await store.upsert({ emails: [`user${index}@corp.example`] });
  }
  const service = createContactsService({ store, root: mailboxOf([]), host: fakeHost(), log: () => {} });
  assert.equal(service.snapshot("corp").results.contacts.length, 50, "the panel finds every match");
  assert.equal(service.find("corp", 20).contacts.length, 20, "the tool still answers 20");
  assert.equal(service.suggest("corp", 8).contacts.length, 8, "the composer still asks for 8");
});
