import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  SUGGEST_LIMIT,
  addressesOf,
  buildSuggestions,
  contactMatches,
  mergeEntries,
  suggestKeyAction,
} from "../view/contacts-suggest.js";
import { strings } from "../view/strings.js";
import { MAX_IMPORT_BYTES, decodeImportText, fileTooLarge } from "../view/import-text.js";

/**
 * The composer's suggestions, without a document.
 *
 * What is checked here is every rule the field relies on: what a query matches, how
 * the rows are ordered, that a group expands and de-duplicates, that what is already
 * in the field is not offered twice, and what each key means. The DOM half — that a
 * row can be clicked and that the list closes on blur — is `view/compose.js` and is
 * exercised through those same functions.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const composeSource = readFileSync(join(root, "view/compose.js"), "utf8");
const contactsSourceForImport = readFileSync(join(root, "view/contacts.js"), "utf8");
const appSource = readFileSync(join(root, "view/app.js"), "utf8");

const contact = (id, name, emails, extra = {}) => ({
  id,
  name,
  emails,
  favorite: false,
  sentCount: 0,
  lastUsedAt: 0,
  ...extra,
});

test("a query matches a name or an address, anywhere inside it, in any case", () => {
  const ann = contact("c1", "Ann Lee", ["ann@example.com"]);
  assert.equal(contactMatches(ann, "ann"), true);
  assert.equal(contactMatches(ann, "ANN"), true, "the comparison is case-insensitive");
  assert.equal(contactMatches(ann, "lee"), true);
  assert.equal(contactMatches(ann, "xample"), true, "a fragment in the middle of an address matches");
  assert.equal(contactMatches(ann, "bob"), false);
  assert.equal(contactMatches(ann, ""), true, "an empty query matches everything");
});

test("the rows keep the plugin's order, with groups after the people", () => {
  const answer = {
    contacts: [
      contact("c1", "Favourite", ["fav@example.com"], { favorite: true, sentCount: 0 }),
      contact("c2", "Frequent", ["freq@example.com"], { sentCount: 9 }),
      contact("c3", "Rare", ["rare@example.com"], { sentCount: 1 }),
    ],
    groups: [{ id: "g1", name: "Team", addresses: ["team@example.com"] }],
  };
  const rows = buildSuggestions(answer, { query: "" });
  assert.deepEqual(
    rows.map((row) => row.title),
    ["Favourite", "Frequent", "Rare", "Team"],
  );
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["contact", "contact", "contact", "group"],
  );
});

test("what the field already holds is not offered again", () => {
  const answer = {
    contacts: [contact("c1", "Ann", ["ann@example.com", "ann@work.example"])],
    groups: [{ id: "g1", name: "Team", addresses: ["ann@example.com", "bob@example.com"] }],
  };
  const rows = buildSuggestions(answer, { query: "", entries: [{ address: "ANN@example.com" }] });
  // The contact still has one unused address, so it stays; the group loses the one
  // address the field already has.
  assert.deepEqual(rows[0].addresses, ["ann@work.example"]);
  assert.deepEqual(rows[1].addresses, ["bob@example.com"]);
  // And an entry whose every address is taken disappears rather than offering nothing.
  const none = buildSuggestions(
    { contacts: [contact("c1", "Ann", ["ann@example.com"])], groups: [] },
    { query: "", entries: [{ address: "ann@example.com" }] },
  );
  assert.deepEqual(none, []);
});

test("a group's own duplicate addresses are collapsed", () => {
  const answer = {
    contacts: [],
    groups: [{ id: "g1", name: "Team", addresses: ["a@x.com", "A@x.com", "b@x.com"] }],
  };
  const rows = buildSuggestions(answer, { query: "" });
  assert.deepEqual(rows[0].addresses, ["a@x.com", "b@x.com"]);
  assert.equal(rows[0].count, 2, "the line says how many people it adds");
});

test("the list is capped, and the cap counts rows not addresses", () => {
  const contacts = [];
  for (let index = 0; index < 30; index += 1) contacts.push(contact(`c${index}`, `P${index}`, [`p${index}@x.com`]));
  const rows = buildSuggestions({ contacts, groups: [] }, { query: "" });
  assert.equal(rows.length, SUGGEST_LIMIT);
  assert.equal(SUGGEST_LIMIT, 8);
});

test("a group is matched by its name only, never by its members", () => {
  const answer = {
    contacts: [],
    groups: [{ id: "g1", name: "Team", addresses: ["ann@example.com"] }],
  };
  assert.equal(buildSuggestions(answer, { query: "ann" }).length, 0);
  assert.equal(buildSuggestions(answer, { query: "tea" }).length, 1);
});

test("ArrowDown selects the first row, then wraps; ArrowUp selects the last first", () => {
  assert.deepEqual(suggestKeyAction({ key: "ArrowDown" }, { count: 3 }), { action: "move", index: 0 });
  assert.deepEqual(suggestKeyAction({ key: "ArrowDown" }, { count: 3, index: 2 }), { action: "move", index: 0 });
  assert.deepEqual(suggestKeyAction({ key: "ArrowUp" }, { count: 3 }), { action: "move", index: 2 });
  assert.deepEqual(suggestKeyAction({ key: "ArrowUp" }, { count: 3, index: 0 }), { action: "move", index: 2 });
});

test("Enter and Tab accept a highlighted row, and pass through when none is", () => {
  assert.deepEqual(suggestKeyAction({ key: "Enter" }, { count: 3, index: 1 }), { action: "accept", index: 1 });
  assert.deepEqual(suggestKeyAction({ key: "Tab" }, { count: 3, index: 0 }), { action: "accept", index: 0 });
  // With nothing highlighted the field keeps its old meaning: commit what was typed.
  assert.deepEqual(suggestKeyAction({ key: "Enter" }, { count: 3, index: -1 }), { action: "pass", index: -1 });
  assert.deepEqual(suggestKeyAction({ key: "Tab" }, { count: 3, index: -1 }), { action: "pass", index: -1 });
});

test("Escape closes the list, and every other key belongs to the field", () => {
  assert.deepEqual(suggestKeyAction({ key: "Escape" }, { count: 3, index: 1 }), { action: "close", index: -1 });
  for (const key of ["a", "ArrowLeft", "Backspace", ","]) {
    assert.deepEqual(suggestKeyAction({ key }, { count: 3, index: 1 }), { action: "pass", index: 1 });
  }
  // With no rows at all nothing is consumed, so Escape still closes the composer.
  assert.deepEqual(suggestKeyAction({ key: "Escape" }, { count: 0 }), { action: "pass", index: -1 });
});

test("the addresses a suggestion adds are one per person, or all of a group's", () => {
  assert.deepEqual(addressesOf({ emails: ["a@x.com", "b@x.com"] }), ["a@x.com", "b@x.com"]);
  assert.deepEqual(addressesOf({ addresses: ["a@x.com"] }), ["a@x.com"]);
  assert.deepEqual(addressesOf(null), []);
});

test("adding a suggestion never duplicates an address already in the field", () => {
  const merged = mergeEntries([{ name: "", address: "a@x.com" }], {
    addresses: ["A@x.com", "b@x.com"],
  });
  assert.deepEqual(merged, [
    { name: "", address: "a@x.com" },
    { name: "", address: "b@x.com" },
  ]);
});

test("the composer asks the book as the user types, and a refusal costs the field nothing", () => {
  // The wiring itself: a suggest callback is passed, the answer is bounded, and a
  // rejecting call is caught so an app without the channel still composes mail.
  // The caller passes the callback (`view/app.js`); the field is what asks.
  assert.match(appSource, /suggest: async \(query\) => \{/);
  assert.match(appSource, /inbox\.contacts\.suggest/);
  assert.match(composeSource, /function createChipField\(\{ label, placeholder, onChange, suggest, texts \}\)/);
  assert.match(composeSource, /catch \{\n\s+\/\/ A book that cannot answer costs the user nothing/);
  assert.match(composeSource, /suggestions = buildSuggestions\(answer, \{ query, entries, limit: SUGGEST_LIMIT \}\);/);
  // And it stays out of the way of the keys the field already owned.
  assert.match(composeSource, /if \(event\.key === "Enter" \|\| event\.key === "," \|\| event\.key === ";" \|\| event\.key === "Tab"\)/);
  assert.match(composeSource, /const parsed = parseRecipientInput\(value\);/);
});

test("the labels a row draws exist in both locales, under the table the composer holds", () => {
  // The composer is handed `strings()`, which is the whole table: a label read from
  // the wrong level throws inside the render, and the list silently stays empty. This
  // asserts the two names the row draws, in both locales, where they actually live.
  for (const locale of ["en", "zh-CN"]) {
    const table = strings(locale);
    assert.equal(typeof table.contacts.suggestGroup, "function", `${locale}: contacts.suggestGroup`);
    assert.ok(table.contacts.suggestGroup(1).length > 0);
    assert.ok(table.contacts.suggestGroup(3).includes("3"));
  }
  // And the source reads them from that level, not from the top.
  assert.match(composeSource, /texts\(\)\.contacts\.suggestGroup\(row\.count\)/);
});

test("the composer refuses more than 50 recipients before the send, with the same sentence", () => {
  // A group can carry more people than one message may name, so the limit has to be
  // visible where the click happens instead of arriving as a refusal from the server.
  assert.match(composeSource, /const MAX_RECIPIENTS = 50;/);
  assert.match(composeSource, /const tooMany = recipientCount\(\) > MAX_RECIPIENTS;/);
  assert.match(composeSource, /sendButton\.disabled = state\.sending \|\| over \|\| tooMany \|\| !account\?\.canSend;/);
  assert.match(composeSource, /t\(\)\.codes\.TOO_MANY_RECIPIENTS/);
  assert.match(composeSource, /if \(recipientCount\(\) > MAX_RECIPIENTS\) \{/);
  // The count is by address, not by chip: one person in To and Cc is one recipient.
  assert.match(composeSource, /const address = String\(entry\?\.address \?\? ""\)\.trim\(\)\.toLowerCase\(\);/);
});

test("the reader's add-to-contacts button reads its labels from the contacts table", () => {
  const appSource = readFileSync(join(root, "view/app.js"), "utf8");
  assert.match(appSource, /text: table\.contacts\.addContact,/);
  assert.match(appSource, /title: table\.contacts\.addContactHint,/);
  assert.match(appSource, /table\.contacts\.added\(address\) : table\.contacts\.merged\(address\)/);
  assert.match(appSource, /describe\(error, table\.contacts\.failed\)/);
  // And those four exist in both locales, so the button is never blank.
  for (const locale of ["en", "zh-CN"]) {
    const table = strings(locale).contacts;
    for (const key of ["addContact", "addContactHint", "added", "merged", "failed"]) {
      assert.ok(table[key], `${locale}: contacts.${key}`);
    }
  }
});

test("an imported file is decoded as UTF-8, with or without a BOM", () => {
  const csv = "Name,E-mail Address\r\n李雷,li@example.com\r\n";
  const plain = decodeImportText(new TextEncoder().encode(csv));
  assert.equal(plain.encoding, "utf-8");
  assert.equal(plain.text, csv);
  // Excel and Outlook write a BOM; it must not survive as a character in the first
  // header, or the column it names is never recognised.
  const bytes = new Uint8Array(new TextEncoder().encode(csv));
  const withBom = new Uint8Array(bytes.length + 3);
  withBom.set([0xef, 0xbb, 0xbf]);
  withBom.set(bytes, 3);
  const decoded = decodeImportText(withBom);
  assert.equal(decoded.encoding, "utf-8");
  assert.equal(decoded.text, csv);
  assert.equal(decoded.text.startsWith("\uFEFF"), false, "the BOM is consumed, not kept");
});

test("a GBK export is decoded as GB18030 instead of arriving as replacement characters", () => {
  // What a Chinese Outlook/Excel/QQ Mail CSV actually contains. The bytes of 李雷 in
  // GBK are not valid UTF-8, which is exactly what makes the fallback fire.
  const gbk = Uint8Array.from([
    0x4e, 0x61, 0x6d, 0x65, 0x2c, 0x45, 0x2d, 0x6d, 0x61, 0x69, 0x6c, 0x20, 0x41, 0x64, 0x64, 0x72, 0x65, 0x73, 0x73, 0x0d, 0x0a,
    0xc0, 0xee, 0xc0, 0xd7, 0x2c, 0x6c, 0x69, 0x40, 0x65, 0x78, 0x61, 0x6d, 0x70, 0x6c, 0x65, 0x2e, 0x63, 0x6f, 0x6d, 0x0d, 0x0a,
  ]);
  const decoded = decodeImportText(gbk);
  assert.equal(decoded.encoding, "gb18030");
  assert.match(decoded.text, /^Name,E-mail Address/);
  assert.match(decoded.text, /李雷,li@example\.com/);
  assert.equal(decoded.text.includes("\uFFFD"), false, "no replacement character reaches the book");
});

test("a file over 5 MiB is refused from its size, before its bytes are read", () => {
  assert.equal(MAX_IMPORT_BYTES, 5 * 1024 * 1024);
  assert.equal(fileTooLarge({ size: MAX_IMPORT_BYTES }), false, "exactly at the limit is allowed");
  assert.equal(fileTooLarge({ size: MAX_IMPORT_BYTES + 1 }), true);
  assert.equal(fileTooLarge({ size: 40 * 1024 * 1024 }), true);
  assert.equal(fileTooLarge({}), false, "a file that reports no size is left to the plugin");
  // The panel checks it before reading: the read is what the check exists to prevent.
  assert.match(contactsSourceForImport, /if \(fileTooLarge\(file\)\)/);
  assert.ok(
    contactsSourceForImport.indexOf("fileTooLarge(file)") <
      contactsSourceForImport.indexOf("await file.arrayBuffer()"),
    "the size is checked before the bytes are read",
  );
});

test("the chip's name also reaches the message header", () => {
  // A chip that reads "Ann Lee" has to put that name in the header too, or the
  // recipient sees a bare address for a person the user had opened the book to pick.
  assert.match(composeSource, /to: to\.map\(\(entry\) => \(\{ name: entry\.name, address: entry\.address \}\)\)/);
  assert.match(composeSource, /cc: ccField\.entries\.map\(\(entry\) => \(\{ name: entry\.name, address: entry\.address \}\)\)/);
  assert.match(composeSource, /bcc: bccField\.entries\.map\(\(entry\) => \(\{ name: entry\.name, address: entry\.address \}\)\)/);
});

test("choosing a contact carries the name into the chip, and a group carries only addresses", () => {
  // A name the sender recognises is the point of an address book; it is only safe when
  // the chosen entry is one person's one address.
  assert.match(composeSource, /const named = row\.kind === "contact" && addressesOf\(row\)\.length === 1 \? String\(row\.title \?\? ""\)\.trim\(\) : "";/);
  assert.match(composeSource, /entries\.push\(\{ name: named, address \}\);/);
});

test("the group row in the composer counts addresses, and the panel counts people", () => {
  // The recipient limit is measured in addresses, so the composer says addresses; the
  // book itself lists people, so its own panel keeps "N 人".
  for (const locale of ["en", "zh-CN"]) {
    const label = strings(locale).contacts.suggestGroup(3);
    assert.match(label, /3/, `${locale}: the number is shown`);
    assert.equal(/person|人/.test(label), false, `${locale}: the composer's group row is not a headcount`);
  }
  const panelSource = readFileSync(join(root, "view/contacts.js"), "utf8");
  assert.match(panelSource, /text: `\$\{people\} \$\{text\.people\}`/);
  assert.match(panelSource, /people: \(full\.members \?\? \[\]\)\.length/);
});
