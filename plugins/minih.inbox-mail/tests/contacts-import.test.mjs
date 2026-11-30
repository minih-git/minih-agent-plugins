import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_CONTACTS,
  parseCsv,
  parseImport,
  parseVCard,
  toVCard,
} = require("../lib/contacts-import.js");

/**
 * The two file formats, against the bytes exporters actually write.
 *
 * Every case here is copied from what a real client produces — Apple Numbers-style
 * grouped properties, a vCard 3.0 quoted-printable note, a Gmail CSV with a
 * comma inside a quoted note, Outlook's BOM — because a parser that only reads the
 * tidy examples in a specification is a parser that fails on the first real file.
 */

test("a vCard 4.0 card: FN, several addresses, a note and categories", () => {
  const parsed = parseVCard(
    [
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Wei Zhang",
      "N:Zhang;Wei;;;",
      "EMAIL;TYPE=INTERNET:Wei@Example.COM",
      "EMAIL;TYPE=work:wei@work.example",
      "NOTE:A note on one line",
      "CATEGORIES:Work,Team",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.equal(parsed.format, "vcard");
  assert.equal(parsed.contacts.length, 1);
  const [card] = parsed.contacts;
  assert.equal(card.name, "Wei Zhang");
  assert.deepEqual(card.emails, ["wei@example.com", "wei@work.example"], "addresses are lower-cased and kept in order");
  assert.equal(card.note, "A note on one line");
  assert.deepEqual(card.categories, ["Work", "Team"]);
});

test("a folded line is joined before anything else is read", () => {
  const parsed = parseVCard(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Ann",
      "NOTE:the first line",
      " the second line",
      "EMAIL:ann@example.com",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.equal(parsed.contacts[0].note, "the first linethe second line");
});

test("a vCard 3.0 quoted-printable value with a charset is decoded", () => {
  const parsed = parseVCard(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E6=9D=8E=E9=9B=B7",
      "NOTE;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E4=BD=A0=E5=A5=BD=",
      "=EF=BC=8C=E4=B8=96=E7=95=8C",
      "EMAIL:li@example.com",
      "END:VCARD",
    ].join("\r\n"),
  );
  const [card] = parsed.contacts;
  assert.equal(card.name, "李雷");
  // The soft break at the end of the first line is a continuation, not a new value.
  assert.equal(card.note, "你好，世界");
});

test("an escaped comma inside CATEGORIES stays in the category", () => {
  const parsed = parseVCard(
    ["BEGIN:VCARD", "VERSION:4.0", "FN:Ann", "EMAIL:ann@example.com", "CATEGORIES:Team\\,A,Work", "END:VCARD"].join(
      "\r\n",
    ),
  );
  assert.deepEqual(parsed.contacts[0].categories, ["Team,A", "Work"]);
});

test("a grouped property (Apple's item1.EMAIL) keeps its address", () => {
  const parsed = parseVCard(
    [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Ann",
      "item1.EMAIL;type=INTERNET:ann@example.com",
      "item2.EMAIL;type=INTERNET:ann@work.example",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.deepEqual(parsed.contacts[0].emails, ["ann@example.com", "ann@work.example"]);
});

test("a card with a name and no usable address is counted, not silently dropped", () => {
  const parsed = parseVCard(
    [
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Only A Name",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Broken",
      "EMAIL:not-an-address",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Good",
      "EMAIL:good@example.com",
      "END:VCARD",
    ].join("\r\n"),
  );
  assert.equal(parsed.contacts.length, 1);
  assert.equal(parsed.skipped, 2);
  assert.equal(parsed.reasons.NO_ADDRESS, 2);
});

test("a Gmail CSV with a BOM, a quoted comma and group membership", () => {
  const text = [
    "\uFEFFE-mail 1 - Value,Name,Notes,Group Membership,Organization,Title",
    'ann@example.com,"Doe, Ann","a note, with commas",Friends,ACME,CTO',
    "bob@work.example,Bob,,Friends : Team,,",
  ].join("\r\n");
  const parsed = parseCsv(text);
  assert.equal(parsed.format, "csv");
  assert.equal(parsed.contacts.length, 2);
  const [ann, bob] = parsed.contacts;
  assert.equal(ann.name, "Doe, Ann", "a quoted comma stays in the value");
  assert.equal(ann.note, "ACME · CTO\na note, with commas");
  assert.deepEqual(ann.categories, ["Friends"]);
  assert.deepEqual(bob.categories, ["Friends", "Team"], "Gmail's `A : B` is two labels");
});

test("several address columns in one row all come through, de-duplicated", () => {
  const parsed = parseCsv(
    [
      "Name,E-mail Address,E-mail 2 Address,E-mail 3 Address",
      "Ann,ann@example.com,ANN@example.com,ann@work.example",
    ].join("\r\n"),
  );
  assert.deepEqual(parsed.contacts[0].emails, ["ann@example.com", "ann@work.example"]);
});

test("a split-name CSV joins given, middle and family in one order", () => {
  const parsed = parseCsv(["First Name,Middle Name,Last Name,E-mail Address", "Jane,Q,Doe,jane@example.com"].join("\r\n"));
  assert.equal(parsed.contacts[0].name, "Jane Q Doe");
});

test("a lone Name column is used as written, not joined with a last name", () => {
  // A name with a comma is quoted, which is what an exporter writes; the point is
  // that it is used whole rather than joined with the family-name column beside it.
  const parsed = parseCsv(["Name,Last Name,E-mail Address", '"Doe, Jane",Doe,janedoe@example.com'].join("\r\n"));
  assert.equal(parsed.contacts[0].name, "Doe, Jane");
});

test("a semicolon CSV (the European Excel export) splits on its own delimiter", () => {
  const parsed = parseCsv(["Name;E-mail Address", "Ann;ann@example.com"].join("\r\n"));
  assert.equal(parsed.contacts.length, 1);
  assert.deepEqual(parsed.contacts[0].emails, ["ann@example.com"]);
});

test("a CSV row with a name and no address is skipped with a reason", () => {
  const parsed = parseCsv(["Name,E-mail Address", "Ann,", "Bob,bob@example.com", ",nobody@example.com"].join("\r\n"));
  // The row with a name and no address is a skip with a reason; a row with an
  // address and no name is a contact, because the address is what a send needs.
  assert.equal(parsed.contacts.length, 2);
  assert.equal(parsed.skipped, 1);
  assert.equal(parsed.reasons.NO_ADDRESS, 1);
  assert.deepEqual(
    parsed.contacts.map((contact) => contact.emails[0]),
    ["bob@example.com", "nobody@example.com"],
  );
});

test("a CSV with no address or name column is refused instead of read as garbage", () => {
  assert.throws(() => parseCsv(["Foo,Bar", "1,2"].join("\r\n")), (error) => error.code === "IMPORT_UNKNOWN_CSV");
});

test("a doubled quote inside a quoted field is one quote", () => {
  const parsed = parseCsv(['Name,Notes,E-mail Address', 'Ann,"she said ""hi""",ann@example.com'].join("\r\n"));
  assert.equal(parsed.contacts[0].note, 'she said "hi"');
});

test("an empty file is refused, and the message says so", () => {
  assert.throws(() => parseImport({ text: "   " }), (error) => error.code === "IMPORT_EMPTY");
});

test("a file over 5 MiB is refused before it is parsed", () => {
  const text = `NAME,EMAIL\r\n${"a".repeat(MAX_IMPORT_BYTES + 10)}`;
  assert.throws(() => parseImport({ text }), (error) => error.code === "IMPORT_TOO_LARGE");
});

test("the format is decided by the content, so a mislabelled file still imports", () => {
  const vcf = ["BEGIN:VCARD", "VERSION:4.0", "FN:Ann", "EMAIL:ann@example.com", "END:VCARD"].join("\r\n");
  assert.equal(parseImport({ text: vcf, format: "csv" }).format, "vcard");
  const csv = ["Name,E-mail Address", "Ann,ann@example.com"].join("\r\n");
  assert.equal(parseImport({ text: csv, format: "vcard" }).format, "csv");
});

test("a CSV is read to its contact limit and the rest is counted", () => {
  const rows = ["Name,E-mail Address"];
  for (let index = 0; index < MAX_IMPORT_CONTACTS + 5; index += 1) rows.push(`Person ${index},p${index}@example.com`);
  const parsed = parseCsv(rows.join("\r\n"));
  assert.equal(parsed.contacts.length, MAX_IMPORT_CONTACTS);
  assert.equal(parsed.skipped, 5);
  assert.equal(parsed.reasons.TOO_MANY, 5);
});

test("export writes vCard 4.0, one card per person, with their groups as categories", () => {
  const text = toVCard(
    [
      { id: "c1", name: "Ann Lee", emails: ["ann@example.com", "ann@work.example"], note: "board, member" },
      { id: "c2", name: "", emails: ["bob@example.com"], note: "" },
      { id: "c3", name: "No address", emails: [], note: "kept out" },
    ],
    { groups: [{ id: "g1", name: "Team", members: ["c1"] }] },
  );
  assert.match(text, /^BEGIN:VCARD\r\nVERSION:4\.0\r\n/);
  assert.equal((text.match(/BEGIN:VCARD/g) ?? []).length, 2, "a person with no address is not exported");
  assert.match(text, /FN:Ann Lee/);
  assert.match(text, /EMAIL;TYPE=INTERNET:ann@example\.com/);
  assert.match(text, /EMAIL;TYPE=INTERNET:ann@work\.example/);
  assert.match(text, /NOTE:board\\, member/, "a comma is escaped, so it is not read as a separator");
  assert.match(text, /CATEGORIES:Team/);
  // The person with no name exports their address as their name, which is what a
  // reader with no other field can show.
  assert.match(text, /FN:bob@example\.com/);
  assert.equal(text.endsWith("\r\n"), true);
});

test("an exported file reads back as the same contacts", () => {
  const contacts = [
    { id: "c1", name: "李雷", emails: ["li@example.com", "li@work.example"], note: "第一行\n第二行" },
    { id: "c2", name: "Ann Lee", emails: ["ann@example.com"], note: "" },
  ];
  const text = toVCard(contacts, { groups: [] });
  const parsed = parseImport({ text });
  assert.equal(parsed.contacts.length, 2);
  const byAddress = new Map(parsed.contacts.map((card) => [card.emails[0], card]));
  assert.equal(byAddress.get("li@example.com").name, "李雷");
  assert.deepEqual(byAddress.get("li@example.com").emails, ["li@example.com", "li@work.example"]);
  assert.equal(byAddress.get("li@example.com").note, "第一行\n第二行", "the note's line break survives the round trip");
  assert.equal(byAddress.get("ann@example.com").name, "Ann Lee");
});

test("a long value is folded at 75 octets and unfolds to itself", () => {
  const long = "x".repeat(200);
  const text = toVCard([{ id: "c1", name: "Ann", emails: ["ann@example.com"], note: long }], { groups: [] });
  const folded = text.split("\r\n").filter((line) => line.startsWith(" ") || line.startsWith("NOTE:"));
  assert.ok(folded.length > 1, "a 200-character note did not fit on one line");
  for (const line of text.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 76, `a line was too long: ${line.length}`);
  }
  const parsed = parseImport({ text });
  assert.equal(parsed.contacts[0].note, long);
});
