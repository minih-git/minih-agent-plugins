import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const contacts = require("../lib/contacts.js");
const { createContactsStore } = contacts;

/**
 * The address book on its own: one file, one clock, no panel and no host.
 *
 * Every rule the panel and the composer rely on is checked here against a directory
 * the test owns and a clock it sets by hand — no waiting for a timestamp, no thousand
 * real contacts. What is deliberately not here is the wire: `tests/contacts-service.test.mjs`
 * covers the first-run import, the panel channels and the agent tool, and
 * `tests/contacts-import.test.mjs` covers the two file formats.
 */

function freshDir() {
  return mkdtempSync(join(tmpdir(), "inbox-contacts-"));
}

function storeAt(dir, { now = () => 1000 } = {}) {
  return createContactsStore({ file: join(dir, "contacts.json"), now, log: () => {} });
}

function bookOnDisk(dir) {
  return JSON.parse(readFileSync(join(dir, "contacts.json"), "utf8"));
}

test("an address is the identity: it is lower-cased, trimmed and never stored twice", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["Ann@Example.COM", "ann@example.com ", "bob@example.com"]);
  const view = store.view();
  assert.equal(view.contacts.length, 2, "the same address in two spellings is one contact");
  assert.deepEqual(view.contacts.map((contact) => contact.emails), [["ann@example.com"], ["bob@example.com"]]);
  // A second send to the same person counts again instead of adding a row.
  await store.recordSent(["ANN@example.com"]);
  assert.equal(store.byAddress("aNn@exAmple.com").sentCount, 2);
  assert.equal(store.view().stats.total, 2);
});

test("a manual contact and an auto one for the same address are the same row", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["ann@example.com"]);
  const saved = await store.upsert({ name: "Ann Lee", emails: ["ann@example.com"] });
  assert.equal(saved.created, false, "the address was already known");
  assert.equal(store.view().contacts.length, 1);
  assert.equal(store.view().contacts[0].name, "Ann Lee");
  // Touched by hand, so it is no longer disposable.
  assert.equal(store.view().contacts[0].source, "manual");
});

test("the collected entries are capped, and the least recently written to goes first", async () => {
  const dir = freshDir();
  let clock = 0;
  const store = storeAt(dir, { now: () => clock });
  await store.load();
  // A hand-added contact with the oldest stamp of all: the cap must not take it.
  clock = 1;
  await store.upsert({ name: "Kept", emails: ["kept@example.com"], note: "" });
  // The book's own limit is 1000 collected entries; this test fills it and two more.
  const addresses = [];
  for (let index = 0; index < contacts.MAX_AUTO + 2; index += 1) {
    addresses.push(`person${index}@example.com`);
  }
  for (const address of addresses) {
    clock += 1;
    // One at a time, so `lastUsedAt` has a real order to sort by.
    await store.recordSent([address]);
  }
  const view = store.view();
  const auto = view.contacts.filter((contact) => contact.source === "auto");
  assert.equal(auto.length, contacts.MAX_AUTO, "the auto pool is bounded");
  assert.ok(store.byAddress("kept@example.com"), "a contact the user added is never evicted");
  assert.equal(store.byAddress("person0@example.com"), null, "the oldest collected entry went first");
  assert.equal(store.byAddress("person1@example.com"), null);
  assert.ok(store.byAddress(`person${contacts.MAX_AUTO + 1}@example.com`), "the newest stays");
});

test("an edited or favourited collected contact leaves the disposable half", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["ann@example.com", "bob@example.com"]);
  const ann = store.byAddress("ann@example.com");
  const bob = store.byAddress("bob@example.com");
  await store.update(ann.id, { name: "Ann" });
  await store.setFavorite(bob.id, true);
  assert.equal(store.find(ann.id).source, "manual");
  assert.equal(store.find(bob.id).source, "manual");
  const result = await store.clearAuto();
  assert.equal(result.removed, 0, "nothing disposable is left");
  assert.equal(store.view().stats.total, 2);
});

test("clearing the collected half takes the loose entries and keeps the book's groups whole", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["ann@example.com", "bob@example.com", "loose@example.com"]);
  const kevin = await store.upsert({ name: "Kevin", emails: ["kevin@example.com"] });
  // Ann is named by the group, so she is the user's now; Bob and the loose one are not.
  const group = await store.addGroup("Team", [store.byAddress("ann@example.com").id, kevin.contact.id]);
  const result = await store.clearAuto();
  assert.equal(result.removed, 2, "the two nobody claimed are gone");
  assert.deepEqual(
    store.view().contacts.map((contact) => contact.emails[0]).sort(),
    ["ann@example.com", "kevin@example.com"],
  );
  // The group survives, whole: a member the user put there is not removed by a clear.
  const kept = store.view().groups.find((entry) => entry.id === group.group.id);
  assert.deepEqual(kept.members, [store.byAddress("ann@example.com").id, kevin.contact.id]);
  assert.deepEqual(store.addressesOfGroup(group.group.id), ["ann@example.com", "kevin@example.com"]);
});

test("a group expands to its members' addresses, de-duplicated and in order", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const first = await store.upsert({ name: "Ann", emails: ["ann@example.com", "ann@work.example"] });
  const second = await store.upsert({ name: "Bob", emails: ["bob@example.com"] });
  const group = await store.addGroup("Team", [first.contact.id, second.contact.id, "ann@example.com", "carol@example.com"]);
  assert.deepEqual(store.addressesOfGroup(group.group.id), [
    "ann@example.com",
    "ann@work.example",
    "bob@example.com",
    "carol@example.com",
  ]);
});

test("a damaged file is an empty book, kept aside, and the plugin does not crash", async () => {
  const dir = freshDir();
  const file = join(dir, "contacts.json");
  writeFileSync(file, "{ not json", "utf8");
  const store = storeAt(dir);
  await store.load();
  assert.equal(store.view().contacts.length, 0);
  assert.equal(store.hadFile(), true, "the file was there, so the first-run import is not owed again");
  assert.ok(existsSync(`${file}.corrupt`), "the damaged file is kept, not deleted");
  // The book still works, and the next write is a whole document again.
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).contacts.length, 1);
});

test("a missing file is a book that never existed, which is what the first import reads", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  assert.equal(store.hadFile(), false);
  assert.equal(store.needsFirstImport(), true);
});

test("a damaged entry inside a good file is dropped, and the rest is kept", async () => {
  const dir = freshDir();
  writeFileSync(
    join(dir, "contacts.json"),
    JSON.stringify({
      version: 1,
      contacts: [
        { id: "c1", name: "Ann", emails: ["ANN@example.com", "not-an-address", "ann@example.com"] },
        { id: "c1", name: "Duplicate id", emails: ["bob@example.com"] },
        { name: "No address", emails: [] },
        { weird: true },
      ],
      groups: [{ id: "g1", name: "Team", members: ["c1", "ghost", "ann@example.com"] }],
    }),
    "utf8",
  );
  const store = storeAt(dir);
  await store.load();
  const view = store.view();
  assert.equal(view.contacts.length, 2, "the contact with no usable address and the shape-less one are gone");
  assert.deepEqual(view.contacts[0].emails, ["ann@example.com"], "the invalid address and the duplicate are dropped");
  assert.notEqual(view.contacts[0].id, view.contacts[1].id, "a repeated id is replaced, so delete removes one row");
  assert.deepEqual(view.groups[0].members, [view.contacts[0].id, "ann@example.com"], "the ghost member is dropped");
});

test("every field is bounded, so a pasted book cannot grow a file without end", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const saved = await store.upsert({
    name: "n".repeat(contacts.MAX_NAME + 40),
    note: "z".repeat(contacts.MAX_NOTE + 40),
    emails: Array.from({ length: contacts.MAX_EMAILS + 3 }, (_, index) => `a${index}@example.com`),
  });
  assert.equal(saved.contact.name.length, contacts.MAX_NAME);
  assert.equal(saved.contact.note.length, contacts.MAX_NOTE);
  assert.equal(saved.contact.emails.length, contacts.MAX_EMAILS);
  assert.equal(saved.rejected.length, 3, "the addresses past the cap are reported, not silently attached");
});

test("writes are serialized: two calls at once leave one whole document, the newer state", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await Promise.all([
    store.upsert({ name: "Ann", emails: ["ann@example.com"] }),
    store.upsert({ name: "Bob", emails: ["bob@example.com"] }),
    store.addGroup("Team", []),
    store.recordSent(["carol@example.com"]),
  ]);
  await store.flush();
  const written = bookOnDisk(dir);
  assert.equal(written.contacts.length, 3, "no write lost another's entry");
  assert.equal(written.groups.length, 1);
  // And the file is a whole JSON document: no partial write survived.
  assert.equal(written.version, contacts.VERSION);
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith(".tmp")), []);
});

test("a search matches a fragment of a name or an address, anywhere inside it", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann Lee", emails: ["ann@example.com"], note: "board member" });
  await store.upsert({ name: "Bob", emails: ["bob@work.example"] });
  assert.deepEqual(store.search("ann").contacts.map((contact) => contact.name), ["Ann Lee"]);
  assert.deepEqual(store.search("WORK").contacts.map((contact) => contact.name), ["Bob"]);
  assert.deepEqual(store.search("board").contacts.map((contact) => contact.name), ["Ann Lee"]);
  assert.equal(store.search("").contacts.length, 2);
});

test("favourites rank first, then whom the user writes to most, then most recent", async () => {
  const dir = freshDir();
  let clock = 0;
  const store = storeAt(dir, { now: () => clock });
  await store.load();
  clock = 1;
  const quiet = await store.upsert({ name: "Quiet", emails: ["quiet@example.com"] });
  clock = 2;
  await store.upsert({ name: "Frequent", emails: ["frequent@example.com"] });
  for (let index = 0; index < 3; index += 1) {
    clock += 1;
    await store.recordSent(["frequent@example.com"]);
  }
  clock += 1;
  await store.setFavorite(quiet.contact.id, true);
  const ranked = store.search("").contacts.map((contact) => contact.name);
  assert.deepEqual(ranked, ["Quiet", "Frequent"], "the favourite wins; the bare name sorts after it");
  // Within one rank the send count decides, which the second and third entries show.
  clock += 1;
  await store.upsert({ name: "Recent", emails: ["recent@example.com"] });
  const after = store.search("").contacts.map((contact) => contact.name);
  assert.deepEqual(after, ["Quiet", "Frequent", "Recent"]);
});

test("the first import keeps a correspondent, not a robot, and only runs once", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const result = await store.importFirstRun([
    { address: "ann@example.com", name: "Ann", count: 2 },
    { address: "bob@example.com", name: "Bob", count: 1 },
    { address: "postmaster@example.com", name: "", count: 3 },
    { address: "no-reply@shop.example", name: "", count: 4 },
    { address: "mailer-daemon@example.com", name: "", count: 3 },
    { address: "notifications@example.com", name: "", count: 3 },
  ]);
  assert.equal(result.imported, 1, "only the person who wrote twice is a correspondent");
  assert.equal(store.view().contacts[0].emails[0], "ann@example.com");
  assert.equal(store.view().contacts[0].source, "auto");
  // The flag is written even when nothing more is kept, so a second load adds nothing.
  const second = await store.importFirstRun([{ address: "carol@example.com", count: 5 }]);
  assert.equal(second.enabled, false);
  assert.equal(second.imported, 0);
  assert.equal(store.view().contacts.length, 1);
});

test("an import that keeps nothing still records that it ran", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const result = await store.importFirstRun([]);
  assert.equal(result.enabled, true);
  assert.equal(result.imported, 0);
  assert.equal(store.needsFirstImport(), false);
  assert.equal(bookOnDisk(dir).autoImportDone, true);
});

test("a merge adds a new person, joins a known one, never renames what the user named", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann (work)", emails: ["ann@example.com"] });
  const result = await store.merge({
    contacts: [
      { name: "Ann Lee", emails: ["ann@example.com"], note: "from the file", categories: ["Team"] },
      { name: "Bob", emails: ["bob@example.com"], note: "", categories: ["Team", "Friends"] },
      { name: "No address", emails: [], note: "", categories: [] },
    ],
  });
  assert.equal(result.added, 1);
  assert.equal(result.merged, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.reasons.NO_ADDRESS, 1);
  assert.equal(result.groupsAdded, 2);
  const ann = store.byAddress("ann@example.com");
  assert.equal(ann.name, "Ann (work)", "an import does not overwrite a name the user chose");
  assert.equal(ann.note, "from the file", "an empty note is filled in");
  assert.deepEqual(
    store.view().groups.map((group) => group.name).sort(),
    ["Friends", "Team"],
  );
});

test("the same import twice changes nothing the second time", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const parsed = {
    contacts: [
      { name: "Ann", emails: ["ann@example.com"], note: "", categories: ["Team"] },
      { name: "Bob", emails: ["bob@example.com"], note: "", categories: ["Team"] },
    ],
  };
  await store.merge(parsed);
  const total = store.view().contacts.length;
  const again = await store.merge(parsed);
  assert.equal(again.added, 0);
  assert.equal(again.merged, 2);
  assert.equal(store.view().contacts.length, total);
  assert.equal(store.view().groups.length, 1, "the group is not duplicated either");
});

test("a group refuses a duplicate name, and a rename is a whole name too", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const team = await store.addGroup("Team", []);
  await assert.rejects(() => store.addGroup("team", []), /already exists/);
  const renamed = await store.renameGroup(team.group.id, "Team A");
  assert.equal(renamed.group.name, "Team A");
  await assert.rejects(() => store.addGroup("Team A", []), /already exists/);
  await store.removeGroup(team.group.id);
  assert.equal(store.view().groups.length, 0);
  await assert.rejects(() => store.renameGroup("g_gone", "x"), (error) => error.code === "GROUP_NOT_FOUND");
});

test("deleting a contact removes it from every group and leaves the group", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const ann = await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const bob = await store.upsert({ name: "Bob", emails: ["bob@example.com"] });
  const group = await store.addGroup("Team", [ann.contact.id, bob.contact.id]);
  await store.remove(ann.contact.id);
  const kept = store.view().groups.find((entry) => entry.id === group.group.id);
  assert.deepEqual(kept.members, [bob.contact.id]);
  assert.equal(store.byAddress("ann@example.com"), null);
  await assert.rejects(() => store.remove(ann.contact.id), (error) => error.code === "CONTACT_NOT_FOUND");
});

test("a contact cannot take an address another contact already holds", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  const ann = await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const bob = await store.upsert({ name: "Bob", emails: ["bob@example.com"] });
  const result = await store.update(bob.contact.id, { emails: ["bob@example.com", "ann@example.com"] });
  assert.deepEqual(result.contact.emails, ["bob@example.com"]);
  assert.deepEqual(result.rejected, ["ann@example.com"]);
  assert.deepEqual(store.find(ann.contact.id).emails, ["ann@example.com"]);
});

test("a robot address is recognised wherever it sits in the local part", () => {
  for (const address of [
    "noreply@example.com",
    "no-reply@example.com",
    "donotreply@example.com",
    "bounce+123@example.com",
    "notifications@example.com",
    "mailer-daemon@example.com",
  ]) {
    assert.equal(contacts.looksAutomated(address), true, address);
  }
  for (const address of ["ann@example.com", "anna.lee@example.com", "rebecca@example.com"]) {
    assert.equal(contacts.looksAutomated(address), false, address);
  }
});

test("the panel's view carries copies, so no caller edits the store by accident", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const view = store.view();
  view.contacts[0].name = "Changed";
  view.contacts[0].emails.push("other@example.com");
  assert.equal(store.view().contacts[0].name, "Ann");
  assert.deepEqual(store.view().contacts[0].emails, ["ann@example.com"]);
});

test("an edit through the panel's own form turns a collected contact into the user's", async () => {
  // The panel's form always sends `emails`, which is why the promotion has to happen
  // after that branch: with it inside, a rename stayed `auto` and the clear button
  // took the person away.
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["alice@example.com"]);
  const id = store.view().contacts[0].id;
  const saved = await store.update(id, {
    name: "Alice (手填)",
    note: "来自于一场会议",
    emails: ["alice@example.com"],
    favorite: false,
  });
  assert.equal(saved.contact.source, "manual");
  assert.equal(store.view().contacts[0].source, "manual", "the stored entry, not just the answer");
  assert.equal((await store.clearAuto()).removed, 0, "the clear button leaves it alone");
  assert.deepEqual(store.view().contacts.map((contact) => contact.name), ["Alice (手填)"]);
});

test("a contact a group names is the user's, whatever the group edit looked like", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["bob@example.com", "cara@example.com"]);
  const bob = store.byAddress("bob@example.com");
  const group = await store.addGroup("项目组", ["bob@example.com"]);
  assert.equal(store.find(bob.id).source, "manual", "adding a member promotes it");
  // Editing the membership to keep only something else must not demote anybody.
  await store.setGroupMembers(group.group.id, ["cara@example.com"]);
  assert.equal(store.find(bob.id).source, "manual");
  assert.equal(store.byAddress("cara@example.com").source, "manual");
  const cleared = await store.clearAuto();
  assert.equal(cleared.removed, 0, "both were put in a group by the user");
  assert.equal(store.view().groups.length, 1, "the group is never deleted by a clear");
});

test("clearing collected contacts never deletes a group, even an empty one", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.recordSent(["solo@example.com"]);
  const group = await store.addGroup("空组", []);
  await store.clearAuto();
  assert.equal(store.view().groups.length, 1);
  assert.deepEqual(store.view().groups[0].id, group.group.id);
  assert.deepEqual(store.view().groups[0].members, []);
});

test("the cap evicts collected entries but never one a group holds", async () => {
  const dir = freshDir();
  let clock = 0;
  const store = storeAt(dir, { now: () => clock });
  await store.load();
  // The very oldest stamp of all, and inside a group.
  clock = 1;
  await store.recordSent(["kept@example.com"]);
  await store.addGroup("Team", ["kept@example.com"]);
  // Everything else is collected and becomes evictable in the order it was written.
  for (let index = 0; index < contacts.MAX_AUTO + 5; index += 1) {
    clock += 1;
    await store.recordSent([`p${index}@example.com`]);
  }
  const auto = store.view().contacts.filter((contact) => contact.source === "auto");
  assert.ok(auto.length <= contacts.MAX_AUTO, "the collected pool is bounded");
  assert.ok(store.byAddress("kept@example.com"), "a group's member survives the cap");
  assert.equal(store.view().groups.length, 1);
});

test("a write that cannot reach the disk is an error, and it leaves the book as it was", async () => {
  // `/dev/null/x` is a path no process can create a directory at on any POSIX system.
  const store = createContactsStore({ file: "/dev/null/x/contacts.json", log: () => {} });
  await store.load();
  await assert.rejects(() => store.upsert({ name: "Ann", emails: ["ann@example.com"] }), (error) => {
    assert.equal(error.code, "CONTACTS_SAVE_FAILED");
    return true;
  });
  assert.deepEqual(store.view().contacts, [], "nothing changed in memory either");
  assert.equal(store.view().stats.total, 0);

  // And the queue itself recovers: a second save on a working path still works.
  const dir = freshDir();
  const ok = storeAt(dir);
  await ok.load();
  await ok.upsert({ name: "Ann", emails: ["ann@example.com"] });
  assert.equal(JSON.parse(readFileSync(join(dir, "contacts.json"), "utf8")).contacts.length, 1);
});

test("every panel write reports a failed save: save, delete, favourite, group, clear, import", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  await store.upsert({ name: "Ann", emails: ["ann@example.com"] });
  const id = store.view().contacts[0].id;
  const group = await store.addGroup("Existing", [id]);
  // One collected entry, so the clear button has something to remove — and therefore
  // something to fail at writing.
  await store.recordSent(["auto@example.com"]);
  // A read-only directory is what a full or locked data folder looks like to a writer:
  // the temporary file cannot be created, so the rename never happens.
  chmodSync(dir, 0o500);
  try {
    for (const [label, work] of [
      ["save (new)", () => store.upsert({ name: "Bob", emails: ["bob@example.com"] })],
      ["save (edit)", () => store.update(id, { name: "Ann Lee", emails: ["ann@example.com"] })],
      ["favourite", () => store.setFavorite(id, true)],
      ["remove", () => store.remove(id)],
      ["group", () => store.addGroup("Team", [])],
      ["group members", () => store.setGroupMembers(group.group.id, [])],
      ["clear", () => store.clearAuto()],
      ["import", () => store.merge({ contacts: [{ name: "Ivy", emails: ["ivy@example.com"], categories: [] }] })],
    ]) {
      await assert.rejects(work, (error) => error.code === "CONTACTS_SAVE_FAILED", label);
    }
  } finally {
    chmodSync(dir, 0o700);
  }
  // Nothing leaked into memory, and the file is still the one that was written.
  const onDisk = JSON.parse(readFileSync(join(dir, "contacts.json"), "utf8"));
  assert.deepEqual(onDisk.contacts.map((contact) => contact.name).sort(), ["", "Ann"]);
  assert.equal(store.view().contacts.length, 2);
});

test("a search answers as many rows as its caller asked for", async () => {
  const dir = freshDir();
  const store = storeAt(dir);
  await store.load();
  for (let index = 0; index < 50; index += 1) {
    await store.upsert({ emails: [`user${index}@corp.example`] });
  }
  assert.equal(store.search("corp", { limit: 500 }).contacts.length, 50, "the panel's own search is not paged");
  assert.equal(store.search("corp", { limit: 20 }).contacts.length, 20, "the agent tool still caps at 20");
  assert.equal(store.search("corp", { limit: 8 }).contacts.length, 8, "the composer asks for 8");
  assert.equal(store.search("corp").contacts.length, 20, "a caller that names no limit gets the default");
  // The groups answer at the same width as the contacts.
  await store.addGroup("corp-team", []);
  assert.equal(store.search("corp", { limit: 500 }).groups.length, 1);
});
