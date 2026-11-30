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
