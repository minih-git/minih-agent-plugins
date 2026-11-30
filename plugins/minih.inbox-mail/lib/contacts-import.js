"use strict";

/**
 * Reading somebody else's address book, and writing one of ours.
 *
 * Two formats, because those are what people actually have: vCard (phones, Apple
 * Contacts, Thunderbird) and CSV (Gmail and Outlook exports). Nothing here talks
 * to a file system or a panel: text in, a plain list of `{ name, emails, note,
 * categories }` out, which `lib/contacts.js` then merges. That split is what lets
 * the merge rules be tested against a time limit and a book size a test can pick,
 * and the parsing against the exact bytes a real export has.
 *
 * The parsing details that matter and are easy to get wrong:
 *
 * - **Folding.** Both vCard 3.0 and 4.0 allow a logical line to be split: a CRLF
 *   followed by one space or tab continues it. Unfolding comes first, before any
 *   `:` or `;` is looked for, or a folded `NOTE` arrives as two broken values.
 * - **Quoted-printable.** A 3.0 card may declare
 *   `ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8`, and its lines break with a soft
 *   `=` — which is also how a QP value folds, so QP soft breaks are joined before
 *   unfolding. `CHARSET` says how the decoded bytes become text; UTF-8 and the
 *   Windows/Latin code pages a vCard 3.0 export actually uses are the ones worth
 *   supporting.
 * - **CSV quoting.** A field in quotes may contain the delimiter, a newline or a
 *   doubled quote. A Gmail export quotes any note with a comma in it, so a naive
 *   `split(",")` loses rows rather than columns.
 * - **The BOM.** Every exporter Microsoft ships writes UTF-8 with a BOM, and the
 *   first header would otherwise be `\uFEFFname` — a column nobody recognises.
 *
 * The limits are the caller's, and they are the reason this returns `skipped`
 * counts instead of throwing: a 6 MiB file is refused before it is parsed, a
 * 10 000-contact file is read to 5 000 and the rest counted.
 */

const { normalizeAddress } = require("./contacts");

/** How large an import file may be. */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** How many contacts one import may bring in. */
const MAX_IMPORT_CONTACTS = 5000;
/** How many bytes one decoded vCard value may hold, so one card cannot balloon. */
const MAX_VALUE_BYTES = 256 * 1024;

/**
 * The column names Gmail, Outlook and the usual exporters use.
 *
 * Lower-cased and with the spaces, dots and underscores removed, so
 * `E-mail 1 - Value`, `E-mail Address` and `email_address` all answer the same
 * question. A file whose headers name none of these is refused rather than read as
 * garbage — the message then says why.
 */
const COLUMNS = {
  name: ["name", "fullname", "displayname", "contactname"],
  givenName: ["firstname", "givenname"],
  middleName: ["middlename", "additionalname"],
  lastName: ["lastname", "familyname", "surname"],
  emails: [
    "email",
    "emailaddress",
    "email1address",
    "email2address",
    "email3address",
    "email4address",
    "email1value",
    "email2value",
    "email3value",
    "email4value",
    "emailvalue",
    "primaryemail",
  ],
  note: ["note", "notes", "comments"],
  group: ["group", "groups", "category", "categories", "label", "labels", "groupmembership"],
  organization: ["organization", "company", "organisation"],
  title: ["title", "jobtitle", "position"],
};

/** One header cell as the key `COLUMNS` uses. */
function columnKey(header) {
  return String(header ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, "");
}

/** Which field a header names, or `null` for a column this reader ignores. */
function fieldOf(header) {
  const key = columnKey(header);
  for (const [field, names] of Object.entries(COLUMNS)) {
    if (names.includes(key)) return field;
  }
  return null;
}

/** A vCard value's parameters, as `{ name: value }`, plus the key before the `:`. */
function splitProperty(line) {
  let quoted = false;
  let colon = -1;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ":" && !quoted) {
      colon = index;
      break;
    }
  }
  if (colon < 0) return null;
  const left = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const semicolon = left.indexOf(";");
  const name = (semicolon < 0 ? left : left.slice(0, semicolon)).trim().toUpperCase();
  const params = {};
  if (semicolon >= 0) {
    for (const part of splitParameters(left.slice(semicolon + 1))) {
      const equals = part.indexOf("=");
      if (equals < 0) {
        // `TEL;CELL:` — a bare type is a parameter with an empty value.
        params[part.trim().toLowerCase()] = "";
        continue;
      }
      params[part.slice(0, equals).trim().toLowerCase()] = part.slice(equals + 1).trim().replace(/^"(.*)"$/, "$1");
    }
  }
  return { name, params, value };
}

/** Parameters are separated by `;`, but a quoted value may contain one. */
function splitParameters(source) {
  const parts = [];
  let current = "";
  let quoted = false;
  for (const char of source) {
    if (char === '"') {
      quoted = !quoted;
      current += char;
      continue;
    }
    if (char === ";" && !quoted) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

/** One structured value (`N`, `ADR`, `ORG`), split on unescaped semicolons. */
function splitStructured(value) {
  const parts = [];
  let current = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "\\" && index + 1 < value.length) {
      const next = value[index + 1];
      current += next === "n" || next === "N" ? "\n" : next === ";" || next === "," || next === "\\" ? next : `\\${next}`;
      index += 1;
      continue;
    }
    if (char === ";") {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

/** The escape sequences a vCard 4.0 value uses, and the 3.0 ones everybody also sends. */
function unescapeValue(value) {
  let out = "";
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char !== "\\" || index + 1 >= value.length) {
      out += char;
      continue;
    }
    const next = value[index + 1];
    if (next === "n" || next === "N") out += "\n";
    else if (next === "\\" || next === "," || next === ";" || next === ":") out += next;
    else out += char;
    index += 1;
  }
  return out;
}

/**
 * Decode one quoted-printable value with its declared charset.
 *
 * `Buffer.latin1` covers `ISO-8859-1` and the Windows-1252 export 3.0 clients use
 * (their 0x80–0x9F range differs, but every character a name uses is in the same
 * place, and guessing beyond that would be inventing text); anything else is UTF-8.
 */
function decodeQuotedPrintable(value, charset = "utf-8") {
  const bytes = [];
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "=" && index + 2 < value.length) {
      const hex = value.slice(index + 1, index + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        index += 2;
        continue;
      }
    }
    if (char === "=" && index + 1 === value.length) continue;
    // A trailing soft break has already been joined, so this is real text.
    const code = char.charCodeAt(0);
    if (code < 0x80) bytes.push(code);
    else bytes.push(...Buffer.from(char, "utf8"));
  }
  const buffer = Buffer.from(bytes);
  const label = String(charset ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (["iso88591", "latin1", "cp1252", "windows1252", "iso885915"].includes(label)) {
    return buffer.toString("latin1");
  }
  return buffer.toString("utf8");
}

/** ISO-8859-1 bytes that are really UTF-8: the usual `Ã¼` a broken 3.0 export leaves. */
function repairMojibake(text) {
  if (!/[\u00c2\u00c3][\u0080-\u00bf]/.test(text)) return text;
  try {
    return Buffer.from(text, "latin1").toString("utf8");
  } catch {
    return text;
  }
}

/**
 * Unfold a vCard and split it into logical lines.
 *
 * A quoted-printable soft break (`=` at the end of a line) is joined first: in a
 * QP value it means "this value continues", not "this logical line ends".
 */
function logicalLines(text) {
  const normalized = String(text ?? "").replace(/\r\n|\r|\n/g, "\n");
  const joined = normalized.replace(/=\n/g, "");
  const lines = [];
  let current = "";
  for (const line of joined.split("\n")) {
    if (/^[ \t]/.test(line) && current) {
      // A continuation keeps its row content but not the fold space itself.
      current += line.slice(1);
      continue;
    }
    if (current) lines.push(current);
    current = line;
  }
  if (current) lines.push(current);
  return lines;
}

/** One vCard's fields, as the parser found them. */
function emptyCard() {
  return { name: "", emails: [], note: "", categories: [], organization: "", title: "" };
}

/** The name a card gives, in the order a reader would prefer it. */
function nameOfCard(card, structuredName) {
  if (structuredName) {
    const parts = splitStructured(structuredName);
    // N: family;given;additional;prefix;suffix
    const family = parts[0] ?? "";
    const given = parts[1] ?? "";
    const additional = parts[2] ?? "";
    const prefix = parts[3] ?? "";
    const joined = [prefix, given, additional, family].filter(Boolean).join(" ");
    if (joined.trim()) return joined.trim();
  }
  return card.name;
}

/** Whether one card carries anything this address book can keep. */
function cardUseful(card) {
  return Boolean(card.name.trim() || card.emails.length || card.note.trim());
}

/**
 * Parse vCard 3.0 / 4.0 text.
 *
 * @returns `{ contacts, skipped, reasons, format }` — one entry per card that has a
 *   name or an address, and a count of the cards that had neither.
 */
function parseVCard(text) {
  const cards = [];
  const skippedReasons = { NO_ADDRESS: 0, NO_CONTACT: 0 };
  let card = null;
  let structuredName = "";
  let current = null;

  const finish = () => {
    if (!card) return;
    const name = nameOfCard(card, structuredName).trim();
    if (card.emails.length) {
      cards.push({
        name,
        emails: card.emails,
        note: card.note.trim(),
        categories: card.categories,
      });
    } else if (name || card.note.trim()) {
      // A card with a name but no address is a real card whose address this reader
      // could not use; it is counted, not silently dropped.
      skippedReasons.NO_ADDRESS += 1;
    } else {
      skippedReasons.NO_CONTACT += 1;
    }
    card = null;
    structuredName = "";
    current = null;
  };

  for (const line of logicalLines(text)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^BEGIN:VCARD$/i.test(trimmed)) {
      finish();
      card = emptyCard();
      continue;
    }
    if (/^END:VCARD$/i.test(trimmed)) {
      finish();
      continue;
    }
    if (!card) continue;
    const property = splitProperty(trimmed);
    if (!property) continue;
    const { name, params, value } = property;
    const charset = params.charset ?? "";
    const qp = String(params.encoding ?? "").toUpperCase() === "QUOTED-PRINTABLE";
    if (Buffer.byteLength(value, "utf8") > MAX_VALUE_BYTES) continue;
    // A vCard 2.1 `LABEL`/`NOTE` can continue on a following line that starts with
    // whitespace; those were already folded above, which is the same thing.
    const decode = (raw) => {
      const decoded = qp ? decodeQuotedPrintable(raw, charset) : raw;
      return unescapeValue(repairMojibake(decoded));
    };
    switch (name) {
      case "FN":
        card.name = decode(value).trim();
        break;
      case "N":
        structuredName = value;
        break;
      case "EMAIL":
        for (const entry of value.split(",")) {
          const address = normalizeAddress(decode(entry));
          if (address && !card.emails.includes(address)) card.emails.push(address);
        }
        break;
      case "NOTE":
        card.note = card.note ? `${card.note}\n${decode(value)}` : decode(value);
        break;
      case "CATEGORIES":
      case "X-CATEGORIES": {
        // Split first, decode second: `\,` inside a category is a literal comma, so
        // it must still be escaped when the list is separated.
        for (const entry of value.split(/(?<!\\),/)) {
          const label = decode(entry).trim();
          if (label && !card.categories.includes(label)) card.categories.push(label);
        }
        break;
      }
      case "ORG":
        card.organization = splitStructured(decode(value)).filter(Boolean).join(" ");
        break;
      case "TITLE":
        card.title = decode(value).trim();
        break;
      default: {
        // A grouped property is `item1.EMAIL;type=...`: strip the group and retry
        // the same value under the plain name, so an iPhone export keeps its
        // second address.
        const dot = name.indexOf(".");
        if (dot > 0) {
          const plain = name.slice(dot + 1);
          if (plain === "EMAIL") {
            const address = normalizeAddress(decode(value));
            if (address && !card.emails.includes(address)) card.emails.push(address);
          } else if (plain === "NOTE") {
            card.note = card.note ? `${card.note}\n${decode(value)}` : decode(value);
          }
        }
        break;
      }
    }
    current = null;
  }
  finish();
  return {
    format: "vcard",
    contacts: cards,
    // Every card that was read but not kept is a skipped card the user must see, so
    // the caller's counts add up: a name with no usable address is as much a skip as
    // a card with nothing in it at all.
    skipped: skippedReasons.NO_ADDRESS + skippedReasons.NO_CONTACT,
    reasons: { NO_ADDRESS: skippedReasons.NO_ADDRESS, NO_CONTACT: skippedReasons.NO_CONTACT },
  };
}

/**
 * One CSV document as rows of cells.
 *
 * RFC 4180 with the two additions every real export has: a BOM, and a `\r\n` or
 * lone `\r` line ending. A quoted cell may hold the delimiter, a line break or a
 * doubled quote, and a stray quote inside an unquoted cell is kept as text instead
 * of derailing the row.
 */
function parseCsvRows(text) {
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      cell += char;
      index += 1;
      continue;
    }
    if (char === '"' && !cell.trim()) {
      // A quote only opens a quoted cell at its start; one in the middle of a
      // value is the author's own character.
      quoted = true;
      cell = "";
      index += 1;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      index += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (char === "\r" && source[index + 1] === "\n") index += 2;
      else index += 1;
      continue;
    }
    cell += char;
    index += 1;
  }
  row.push(cell);
  rows.push(row);
  // A trailing newline leaves one empty row: drop rows that hold nothing at all.
  return rows.filter((entry) => entry.some((value) => String(value).trim() !== ""));
}

/** The delimiter a file actually uses: the first line decides, comma or semicolon. */
function delimiterOf(text) {
  const first = String(text ?? "").replace(/^\uFEFF/, "").split(/\r\n|\r|\n/, 1)[0] ?? "";
  const commas = (first.match(/,/g) ?? []).length;
  const semicolons = (first.match(/;/g) ?? []).length;
  return semicolons > commas ? ";" : ",";
}

/**
 * Parse a CSV export.
 *
 * The header decides what each column is, and a file whose header names neither an
 * address nor a name column is refused: reading it as contacts would invent data.
 *
 * @returns `{ contacts, skipped, reasons, format, columns }`.
 */
function parseCsv(text) {
  const delimiter = delimiterOf(text);
  const rows = parseCsvRows(String(text ?? "").replace(/^\uFEFF/, "")).map((row) =>
    // A semicolon file still uses `,` inside a quoted address list, so only the
    // chosen delimiter splits cells; this re-splits a comma-joined row.
    delimiter === "," ? row : splitRow(row, delimiter),
  );
  if (!rows.length) {
    return { format: "csv", contacts: [], skipped: 0, reasons: {}, columns: [] };
  }
  const [header, ...body] = rows;
  const fields = header.map((cell) => fieldOf(cell));
  const addressColumns = fields.reduce((list, field, index) => {
    if (field === "emails") list.push(index);
    return list;
  }, []);
  const nameIndex = fields.indexOf("name");
  const givenIndex = fields.indexOf("givenName");
  const lastIndex = fields.indexOf("lastName");
  const middleIndex = fields.indexOf("middleName");
  const noteIndex = fields.indexOf("note");
  // A single "Name" column is a whole name; the three parts are joined only when the
  // file gives them separately, so nothing is ever doubled.
  const splitName = nameIndex < 0 && (givenIndex >= 0 || lastIndex >= 0);
  const groupIndexes = fields.reduce((list, field, index) => {
    if (field === "group") list.push(index);
    return list;
  }, []);
  const organizationIndex = fields.indexOf("organization");
  const titleIndex = fields.indexOf("title");
  if (!addressColumns.length && nameIndex < 0) {
    throw Object.assign(new Error("this CSV file names no name or address column"), { code: "IMPORT_UNKNOWN_CSV" });
  }

  const contacts = [];
  let skipped = 0;
  const reasons = { NO_ADDRESS: 0, TOO_MANY: 0, INVALID_ADDRESS: 0 };
  for (const row of body) {
    if (contacts.length >= MAX_IMPORT_CONTACTS) {
      skipped += 1;
      reasons.TOO_MANY += 1;
      continue;
    }
    const addresses = [];
    let invalid = false;
    for (const index of addressColumns) {
      for (const piece of String(row[index] ?? "").split(/[,;]/)) {
        const raw = piece.trim();
        if (!raw) continue;
        const address = normalizeAddress(raw);
        if (!address) {
          invalid = true;
          continue;
        }
        if (!addresses.includes(address)) addresses.push(address);
      }
    }
    const whole = nameIndex >= 0 ? String(row[nameIndex] ?? "").trim() : "";
    const given = givenIndex >= 0 ? String(row[givenIndex] ?? "").trim() : "";
    const middle = middleIndex >= 0 ? String(row[middleIndex] ?? "").trim() : "";
    const family = lastIndex >= 0 ? String(row[lastIndex] ?? "").trim() : "";
    const name = splitName ? [given, middle, family].filter(Boolean).join(" ") : whole;
    const note = noteIndex >= 0 ? String(row[noteIndex] ?? "").trim() : "";
    const categories = [];
    for (const index of groupIndexes) {
      for (const piece of String(row[index] ?? "").split(/[,:;]/)) {
        const label = piece.trim();
        if (label && !categories.includes(label)) categories.push(label);
      }
    }
    if (invalid) reasons.INVALID_ADDRESS += 1;
    if (!addresses.length) {
      if (!name && !note) continue;
      skipped += 1;
      reasons.NO_ADDRESS += 1;
      continue;
    }
    const organization = organizationIndex >= 0 ? String(row[organizationIndex] ?? "").trim() : "";
    const title = titleIndex >= 0 ? String(row[titleIndex] ?? "").trim() : "";
    const detail = [organization, title].filter(Boolean).join(" · ");
    contacts.push({
      name,
      emails: addresses,
      note: [detail, note].filter(Boolean).join("\n"),
      categories,
    });
  }
  return {
    format: "csv",
    contacts,
    skipped,
    reasons,
    columns: header.map((cell, index) => ({ header: String(cell ?? ""), field: fields[index] ?? null })),
  };
}

/**
 * Whether the text opens with a table header: a first line with a delimiter and no
 * card marker. It is what tells a CSV from a file that is neither format.
 */
function hasHeaderRow(text) {
  const first = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/, 1)[0] ?? "";
  return first.includes(",") || first.includes(";") || first.includes("\t");
}

/** Re-split one already-unquoted row on a semicolon, respecting nothing else. */
function splitRow(row, delimiter) {
  const out = [];
  for (const cell of row) {
    if (!cell.includes(delimiter)) {
      out.push(cell);
      continue;
    }
    out.push(...cell.split(delimiter));
  }
  return out;
}

/**
 * Parse an imported file, deciding by the text rather than by the file's name.
 *
 * A `.vcf` a user named `.csv` still imports, because the content is what decides:
 * a `BEGIN:VCARD` in the first few hundred bytes is a card file, everything else is
 * tried as a table.
 */
function parseImport({ text, format } = {}) {
  const body = String(text ?? "");
  if (!body.trim()) {
    throw Object.assign(new Error("the file is empty"), { code: "IMPORT_EMPTY" });
  }
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > MAX_IMPORT_BYTES) {
    throw Object.assign(new Error("the file is larger than 5 MiB"), { code: "IMPORT_TOO_LARGE" });
  }
  const wanted = String(format ?? "").toLowerCase();
  const looksVCard = /BEGIN:VCARD/i.test(body.slice(0, 4096));
  // The bytes decide, because a user who renamed an exported `.vcf` to `.csv` still
  // has a card file. The chosen format only matters when the text could be either.
  if (looksVCard) {
    const parsed = parseVCard(body);
    if (!parsed.contacts.length && parsed.skipped === 0) {
      throw Object.assign(new Error("this file holds no vCard"), { code: "IMPORT_EMPTY" });
    }
    return parsed;
  }
  if (wanted === "csv" || hasHeaderRow(body)) return parseCsv(body);
  return parseVCard(body);
}

/** Escape one vCard 4.0 text value. */
function escapeValue(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Fold one logical line at 75 octets, continuing with a single space. */
function foldLine(line) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts = [];
  let current = "";
  let width = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char, "utf8");
    // 74 leaves room for the continuation space, so no line exceeds 75 octets.
    if (width + size > 74) {
      parts.push(current);
      current = char;
      width = size;
      continue;
    }
    current += char;
    width += size;
  }
  if (current) parts.push(current);
  return parts.join("\r\n ");
}

/**
 * One address book as a vCard 4.0 file.
 *
 * A contact with several addresses becomes one card with several `EMAIL` lines,
 * which is what every reader shows as one person; the note travels as `NOTE`, and
 * the groups the contact belongs to as `CATEGORIES`. Nothing else is invented: an
 * address book with a name and two addresses exports two addresses.
 */
function toVCard(contacts, { groups = [] } = {}) {
  const lines = [];
  const groupNamesOf = (contact) =>
    groups
      .filter((group) => group.members.includes(contact.id) || group.members.some((member) => contact.emails.includes(normalizeAddress(member))))
      .map((group) => group.name);
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    const emails = (Array.isArray(contact.emails) ? contact.emails : []).filter(Boolean);
    // The store never keeps a contact without an address, so one here is a caller's
    // mistake: exporting it would produce a card no reader can write to.
    if (!emails.length) continue;
    lines.push("BEGIN:VCARD", "VERSION:4.0");
    lines.push(foldLine(`FN:${escapeValue(contact.name || emails[0])}`));
    if (contact.name) {
      // N is required by 3.0 readers and harmless in 4.0; the whole name as the
      // family part keeps a Chinese name in one piece instead of guessing at it.
      lines.push(foldLine(`N:${escapeValue(contact.name)};;;;`));
    }
    for (const address of emails) lines.push(foldLine(`EMAIL;TYPE=INTERNET:${escapeValue(address)}`));
    if (String(contact.note ?? "").trim()) lines.push(foldLine(`NOTE:${escapeValue(contact.note)}`));
    const categories = groupNamesOf(contact);
    if (categories.length) lines.push(foldLine(`CATEGORIES:${categories.map(escapeValue).join(",")}`));
    lines.push("END:VCARD");
  }
  return `${lines.join("\r\n")}\r\n`;
}

module.exports = {
  COLUMNS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_CONTACTS,
  decodeQuotedPrintable,
  escapeValue,
  foldLine,
  logicalLines,
  parseCsv,
  parseImport,
  parseVCard,
  toVCard,
};
