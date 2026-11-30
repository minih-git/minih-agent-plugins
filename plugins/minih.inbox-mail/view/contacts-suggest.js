/**
 * The composer's address suggestions, as rules rather than as a dropdown.
 *
 * `view/compose.js` owns the chips and the keyboard; what is decided here is what
 * the list says and which row is selected. Keeping that half out of the DOM is what
 * makes it testable without a browser: ranking, group expansion, de-duplication and
 * "what does Enter mean right now" are the parts that go wrong, and none of them
 * needs an element to be wrong.
 *
 * The rules, in the order they matter:
 *
 * - **Favourites first, then whom you write to most, then most recent.** The plugin
 *   ranks contacts already; this file keeps the same order and puts groups after
 *   contacts, because a group is a bigger action than one person.
 * - **What you already named is not offered again.** Adding a chip the address
 *   already has would produce a duplicate the send then has to drop.
 * - **A group expands to its members' addresses, de-duplicated.** The panel learns
 *   the addresses when it asks for suggestions, so expanding a group needs no second
 *   request and cannot half-succeed.
 * - **The limit counts rows, not addresses.** Eight rows is what fits over a field
 *   without covering the message being written.
 */

/** How many rows the list shows at once. */
export const SUGGEST_LIMIT = 8;

/** Lower-case text with the characters a search never means. */
function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

/** Whether one contact matches a query by name, note or address, anywhere inside. */
export function contactMatches(contact, query) {
  const needle = normalize(query);
  if (!needle) return true;
  if (normalize(contact?.name).includes(needle)) return true;
  return (Array.isArray(contact?.emails) ? contact.emails : []).some((address) =>
    normalize(address).includes(needle),
  );
}

/** The addresses a chosen entry adds: one for a contact, all members for a group. */
export function addressesOf(suggestion) {
  if (!suggestion) return [];
  if (Array.isArray(suggestion.addresses)) return suggestion.addresses.filter(Boolean);
  return Array.isArray(suggestion.emails) ? suggestion.emails.filter(Boolean) : [];
}

/**
 * The rows to show, given what the plugin answered and what the field already holds.
 *
 * @param answer `{ contacts, groups }` — exactly what `inbox.contacts.suggest` sends.
 * @param options.query      what the user has typed so far.
 * @param options.entries    the chips already in this field.
 * @param options.limit      how many rows to return.
 * @returns entries shaped `{ kind: "contact"|"group", id, title, subtitle, count,
 *   emails, addresses }`, with the ones that would add nothing removed.
 */
export function buildSuggestions(answer, { query = "", entries = [], limit = SUGGEST_LIMIT } = {}) {
  const taken = new Set(
    (Array.isArray(entries) ? entries : []).map((entry) => normalize(entry?.address)).filter(Boolean),
  );
  const rows = [];
  for (const contact of Array.isArray(answer?.contacts) ? answer.contacts : []) {
    if (!contactMatches(contact, query)) continue;
    const emails = (Array.isArray(contact.emails) ? contact.emails : []).filter(
      (address) => address && !taken.has(normalize(address)),
    );
    if (!emails.length) continue;
    rows.push({
      kind: "contact",
      id: String(contact.id ?? emails[0]),
      title: String(contact.name ?? "").trim() || emails[0],
      subtitle: emails.join(", "),
      count: emails.length,
      emails,
      addresses: emails,
      favorite: contact.favorite === true,
      sentCount: Number(contact.sentCount) || 0,
      lastUsedAt: Number(contact.lastUsedAt) || 0,
    });
  }
  for (const group of Array.isArray(answer?.groups) ? answer.groups : []) {
    const name = String(group?.name ?? "").trim();
    if (!name) continue;
    if (normalize(query) && !normalize(name).includes(normalize(query))) continue;
    const addresses = [];
    for (const address of Array.isArray(group.addresses) ? group.addresses : []) {
      const key = normalize(address);
      if (!key || taken.has(key) || addresses.some((known) => normalize(known) === key)) continue;
      addresses.push(address);
    }
    if (!addresses.length) continue;
    rows.push({
      kind: "group",
      id: String(group.id ?? name),
      title: name,
      // How many addresses choosing this group adds — the number the 50-recipient
      // limit is measured in, and the one the composer's own sentence would name.
      count: addresses.length,
      emails: [],
      addresses,
      favorite: false,
      sentCount: 0,
      lastUsedAt: 0,
    });
  }
  // Contacts keep the plugin's order; groups follow, in the order the plugin sent
  // them. Sorting contacts again here would only disagree with the panel's own list.
  const ordered = [...rows.filter((row) => row.kind === "contact"), ...rows.filter((row) => row.kind === "group")];
  return ordered.slice(0, Math.max(1, limit));
}

/**
 * Which row a key press moves to, and whether it is consumed.
 *
 * The one rule that is easy to get wrong: with nothing highlighted, ArrowDown
 * selects the first row and ArrowUp the last, which is what every other list in the
 * app does. Escape is only consumed while the list is open, so it keeps closing the
 * composer when it is not.
 */
export function suggestKeyAction(event, { count = 0, index = -1 } = {}) {
  if (!count) return { action: "pass", index };
  const key = String(event?.key ?? "");
  if (key === "ArrowDown") return { action: "move", index: index < 0 ? 0 : (index + 1) % count };
  if (key === "ArrowUp") return { action: "move", index: index < 0 ? count - 1 : (index - 1 + count) % count };
  // Enter and Tab accept only a highlighted row. With none, the field does what it
  // always did — commits the text the user typed — so a pasted or typed address is
  // never replaced by a suggestion the user did not choose.
  if (key === "Enter" || key === "Tab") return index >= 0 ? { action: "accept", index } : { action: "pass", index };
  if (key === "Escape") return { action: "close", index: -1 };
  return { action: "pass", index };
}

/**
 * The addresses a field would hold after adding one suggestion.
 *
 * The field's own de-duplication is the same rule; this function exists so a test
 * can assert the result without a DOM, and so the composer can ask "how many would
 * that make" before it commits.
 */
export function mergeEntries(entries, suggestion) {
  const result = (Array.isArray(entries) ? entries : []).map((entry) => ({
    name: String(entry?.name ?? ""),
    address: String(entry?.address ?? ""),
  }));
  const seen = new Set(result.map((entry) => normalize(entry.address)).filter(Boolean));
  for (const address of addressesOf(suggestion)) {
    const key = normalize(address);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ name: "", address });
  }
  return result;
}
