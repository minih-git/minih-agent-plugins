import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DAY_GROUPS,
  FILTERS,
  attachmentMeta,
  avatarColor,
  dayGroup,
  fileKind,
  formatBytes,
  fullTime,
  groupThreads,
  initials,
  keyboardAction,
  matchesQuery,
  recipientSummary,
  sameMessage,
  shortTime,
  stepIndex,
  baseSubject,
  chipLabel,
  isValidAddress,
  parseRecipientInput,
  totalBytes,
  visibleMessages,
} from "../view/model.js";

/**
 * The panel's rules, without a document.
 *
 * These are the decisions a reader notices when they are wrong: which heading a
 * message sits under, how its time is written, what a search matches, which colour
 * a sender gets, and whether pressing `j` in the search box moves the list. Each
 * one is checked against a fixed clock so the test does not depend on today.
 */

/** One fixed local noon, so day arithmetic never crosses a real boundary. */
const NOW = new Date(2026, 10, 14, 15, 30, 0, 0).getTime();
const DAY = 86_400_000;

const message = (overrides = {}) => ({
  accountId: "acc_1",
  accountLabel: "owner@example.com",
  flagsSupported: true,
  key: `k${overrides.uid ?? 1}`,
  uid: 1,
  from: { name: "Boss", address: "boss@example.com" },
  subject: "Quarterly numbers",
  receivedAt: NOW - 60_000,
  unread: true,
  starred: false,
  important: false,
  summary: "The numbers are attached.",
  hasAttachments: true,
  ...overrides,
});

test("the four headings are the ones the list draws", () => {
  assert.deepEqual(DAY_GROUPS, ["today", "yesterday", "thisWeek", "earlier"]);
  assert.deepEqual(FILTERS, ["all", "unread", "starred", "important"]);
});

test("a message is grouped by its local calendar day, not by 24-hour blocks", () => {
  assert.equal(dayGroup(NOW, NOW), "today");
  assert.equal(dayGroup(NOW - DAY, NOW), "yesterday");
  assert.equal(dayGroup(NOW - 3 * DAY, NOW), "thisWeek");
  assert.equal(dayGroup(NOW - 6 * DAY, NOW), "thisWeek");
  assert.equal(dayGroup(NOW - 7 * DAY, NOW), "earlier");
  assert.equal(dayGroup(NOW - 400 * DAY, NOW), "earlier");
  // A message without a usable date is "earlier" rather than nowhere.
  assert.equal(dayGroup(null, NOW), "earlier");
});

test("a row's time is short, and gets longer the older the message is", () => {
  // Today: a clock time.
  assert.match(shortTime(NOW - 60_000, { locale: "en", now: NOW }), /^\d{2}:\d{2}$/);
  // This week: a weekday and a time.
  assert.match(shortTime(NOW - 3 * DAY, { locale: "en", now: NOW }), /^[A-Za-z]{3} \d{2}:\d{2}$/);
  // This year: a month and a day, no time.
  const older = shortTime(new Date(2026, 7, 16, 9, 0).getTime(), { locale: "en", now: NOW });
  assert.match(older, /Aug/);
  assert.doesNotMatch(older, /:/);
  // Older than a year: the year comes along.
  const oldest = shortTime(new Date(2025, 0, 5, 9, 0).getTime(), { locale: "en", now: NOW });
  assert.match(oldest, /2025/);
  // And the same rules in Chinese, from `Intl`, not from a second table here.
  assert.match(shortTime(NOW - 60_000, { locale: "zh-CN", now: NOW }), /^\d{2}:\d{2}$/);
  assert.equal(shortTime(null, { now: NOW }), "");
});

test("the reading pane shows the whole timestamp, not the short one", () => {
  const full = fullTime(NOW, { locale: "en" });
  assert.match(full, /2026/);
  assert.match(full, /:/);
  assert.equal(fullTime(null), "");
});

test("an avatar is up to two letters, and a CJK name keeps one character", () => {
  assert.equal(initials("Zhang San", "z@example.com"), "ZS");
  assert.equal(initials("", "boss@example.com"), "BO");
  assert.equal(initials("张三", "z@example.cn"), "张");
  assert.equal(initials("", ""), "?");
  assert.equal(initials("madonna", ""), "MA");
});

test("an avatar colour is stable for one address and stays inside the palette", () => {
  const first = avatarColor("boss@example.com");
  assert.equal(avatarColor("boss@example.com"), first);
  assert.equal(avatarColor("BOSS@Example.com"), first, "case is not a different person");
  assert.ok(first >= 0 && first < 8);
  // Two different senders are not guaranteed different colours, but the eight
  // tones in the stylesheet are all reachable.
  const tones = new Set(["a@x", "b@x", "c@x", "d@x", "e@x", "f@x", "g@x", "h@x"].map((one) => avatarColor(one)));
  assert.ok(tones.size > 1);
  assert.equal(avatarColor(""), avatarColor(null));
});

test("a search matches sender, subject and preview, word by word", () => {
  const one = message();
  assert.equal(matchesQuery(one, ""), true);
  assert.equal(matchesQuery(one, "boss"), true, "sender name");
  assert.equal(matchesQuery(one, "boss@example"), true, "sender address");
  assert.equal(matchesQuery(one, "quarterly"), true, "subject");
  assert.equal(matchesQuery(one, "attached"), true, "preview");
  assert.equal(matchesQuery(one, "boss attached"), true, "every word, in any order");
  assert.equal(matchesQuery(one, "boss invoice"), false, "one missing word is a miss");
  assert.equal(matchesQuery(one, "OWNER@EXAMPLE.COM"), true, "the mailbox's own label counts");
});

test("the list is filtered, searched and grouped in one pass", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "Quarterly numbers", receivedAt: NOW - 1000 }),
    message({ uid: 2, key: "b", subject: "Lunch on Friday", receivedAt: NOW - DAY, unread: false }),
    message({ uid: 3, key: "c", subject: "发票", receivedAt: NOW - 3 * DAY, starred: true, unread: false, accountId: "acc_2" }),
    message({ uid: 4, key: "d", subject: "Old news", receivedAt: NOW - 40 * DAY, important: true, unread: false }),
  ];
  // One conversation per message here, so a group's rows are their newest messages.
  const keys = (groups) => groups.flatMap((group) => group.items.map((thread) => thread.latest.key));

  const all = groupThreads(messages, { now: NOW });
  assert.deepEqual(all.map((group) => group.id), ["today", "yesterday", "thisWeek", "earlier"]);
  assert.deepEqual(all[0].items.map((thread) => thread.latest.key), ["a"]);

  // One mailbox only.
  assert.deepEqual(keys(groupThreads(messages, { accountId: "acc_2", now: NOW })), ["c"]);

  // Each filter, and an empty group is dropped rather than drawn as a heading.
  assert.deepEqual(keys(groupThreads(messages, { filter: "unread", now: NOW })), ["a"]);
  assert.deepEqual(keys(groupThreads(messages, { filter: "starred", now: NOW })), ["c"]);
  assert.deepEqual(keys(groupThreads(messages, { filter: "important", now: NOW })), ["d"]);
  assert.deepEqual(groupThreads(messages, { query: "nothing here", now: NOW }), []);
  assert.deepEqual(groupThreads([], { now: NOW }), []);
});

test("a reply joins the message its headers name, whatever its subject says", () => {
  const messages = [
    message({ uid: 10, key: "root", messageId: "<10@example.com>", subject: "报价", receivedAt: NOW - 3000 }),
    message({
      uid: 11,
      key: "answer",
      messageId: "<11@example.com>",
      inReplyTo: "<10@example.com>",
      references: ["<10@example.com>"],
      subject: "Re: 报价",
      receivedAt: NOW - 2000,
    }),
    // The last reply's subject was rewritten by its sender and its `In-Reply-To`
    // names only the middle message; the `References` chain is what still holds the
    // whole conversation together.
    message({
      uid: 12,
      key: "rewritten",
      messageId: "<12@example.com>",
      inReplyTo: "<11@example.com>",
      references: ["<10@example.com>", "<11@example.com>"],
      subject: "价格改了",
      receivedAt: NOW - 1000,
    }),
  ];
  const threads = groupThreads(messages, { now: NOW }).flatMap((group) => group.items);
  assert.equal(threads.length, 1, "one conversation, not three rows");
  assert.deepEqual(threads[0].items.map((one) => one.key), ["rewritten", "answer", "root"], "newest first");
  assert.equal(threads[0].latest.key, "rewritten");
  assert.equal(threads[0].count, 3);
  // The id follows the oldest message, so it survives a new reply arriving.
  assert.equal(threads[0].id, "acc_1\u0000root");
});

test("a subject's reply and forward prefixes are the thread a headerless mailbox has", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "合同", receivedAt: NOW - 3000 }),
    message({ uid: 2, key: "b", subject: "RE: 合同", receivedAt: NOW - 2000 }),
    message({ uid: 3, key: "c", subject: "Re:  Re:  Fwd:合同 ", receivedAt: NOW - 1000 }),
    message({ uid: 4, key: "d", subject: "转发：合同", receivedAt: NOW - 500 }),
  ];
  const [thread] = groupThreads(messages, { now: NOW })[0].items;
  assert.deepEqual(thread.items.map((one) => one.key), ["d", "c", "b", "a"]);
  assert.equal(thread.count, 4);

  assert.equal(baseSubject("Re: RE: Fw: 合同"), "合同");
  assert.equal(baseSubject("回复：合同"), "合同");
  assert.equal(baseSubject("Re[2]: 合同"), "合同");
  assert.equal(baseSubject("  Re :  合同  "), "合同", "spaces around the colon do not matter");
  // A word that merely starts with "re" is not a prefix.
  assert.equal(baseSubject("Review: 合同"), "Review: 合同");
  assert.equal(baseSubject("Budget"), "Budget");
});

test("two conversations that carry their own id chains are not merged by subject", () => {
  const messages = [
    message({ uid: 1, key: "a1", messageId: "<a1@example.com>", subject: "发票", receivedAt: NOW - 4000 }),
    message({
      uid: 2,
      key: "a2",
      messageId: "<a2@example.com>",
      inReplyTo: "<a1@example.com>",
      references: ["<a1@example.com>"],
      subject: "Re: 发票",
      receivedAt: NOW - 3000,
    }),
    message({ uid: 3, key: "b1", messageId: "<b1@example.com>", subject: "发票", receivedAt: NOW - 2000 }),
    message({
      uid: 4,
      key: "b2",
      messageId: "<b2@example.com>",
      inReplyTo: "<b1@example.com>",
      references: ["<b1@example.com>"],
      subject: "Re: 发票",
      receivedAt: NOW - 1000,
    }),
  ];
  const threads = groupThreads(messages, { now: NOW }).flatMap((group) => group.items);
  assert.deepEqual(threads.map((thread) => thread.items.map((one) => one.key)), [
    ["b2", "b1"],
    ["a2", "a1"],
  ]);
});

test("a conversation never crosses a mailbox", () => {
  const messages = [
    message({
      uid: 1,
      key: "a",
      accountId: "acc_1",
      messageId: "<a@example.com>",
      subject: "报价",
      receivedAt: NOW - 3000,
    }),
    // The same subject in another mailbox, and an id chain that names the other
    // mailbox's message: neither may pull the two together.
    message({
      uid: 2,
      key: "b",
      accountId: "acc_2",
      messageId: "<b@example.com>",
      inReplyTo: "<a@example.com>",
      references: ["<a@example.com>"],
      subject: "Re: 报价",
      receivedAt: NOW - 2000,
    }),
  ];
  const threads = groupThreads(messages, { now: NOW }).flatMap((group) => group.items);
  assert.deepEqual(threads.map((thread) => thread.items.map((one) => one.key)), [["b"], ["a"]]);
  assert.deepEqual(threads.map((thread) => thread.accountId), ["acc_2", "acc_1"]);
});

test("independent messages with identical original subjects remain separate", () => {
  const messages = [
    message({ uid: 1, key: "a", messageId: "<a@example.com>", subject: "生日快乐", receivedAt: NOW - 2000 }),
    message({ uid: 2, key: "b", messageId: "<b@example.com>", subject: "生日快乐", receivedAt: NOW - 1000 }),
  ];
  const threads = groupThreads(messages, { now: NOW }).flatMap((group) => group.items);
  assert.deepEqual(threads.map((thread) => thread.items.map((entry) => entry.key)), [["b"], ["a"]]);
});

test("messages with no subject are never merged by one", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "", receivedAt: NOW - 2000 }),
    message({ uid: 2, key: "b", subject: "", receivedAt: NOW - 1000 }),
    message({ uid: 3, key: "c", subject: "   ", receivedAt: NOW - 500 }),
  ];
  const threads = groupThreads(messages, { now: NOW }).flatMap((group) => group.items);
  assert.equal(threads.length, 3, "an empty subject says nothing about a conversation");
});

test("a conversation is unread while any message in it is, and shows its newest", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "发票", unread: true, receivedAt: NOW - 3000 }),
    message({ uid: 2, key: "b", subject: "Re: 发票", unread: false, receivedAt: NOW - 2000 }),
  ];
  const [thread] = groupThreads(messages, { now: NOW })[0].items;
  assert.equal(thread.count, 2);
  assert.equal(thread.latest.key, "b", "the row is the newest message");
  assert.equal(thread.unread, true, "one unread reply makes the conversation unread");
  assert.equal(thread.unreadCount, 1);

  // Reading that one clears the tag again.
  const read = [{ ...messages[0], unread: false }, messages[1]];
  assert.equal(groupThreads(read, { now: NOW })[0].items[0].unread, false);
});

test("a filter or a search matches one message and shows the conversation holding it", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "发票", unread: false, summary: "第一封", receivedAt: NOW - 3000 }),
    message({ uid: 2, key: "b", subject: "Re: 发票", unread: true, summary: "第二封", receivedAt: NOW - 2000 }),
    message({ uid: 3, key: "c", subject: "报价", unread: false, summary: "第三封", receivedAt: NOW - 1000 }),
  ];
  const unread = groupThreads(messages, { filter: "unread", now: NOW }).flatMap((group) => group.items);
  assert.equal(unread.length, 1, "only the conversation with unread mail is drawn");
  assert.deepEqual(unread[0].items.map((one) => one.key), ["b"], "and it holds the message that matched");

  const found = groupThreads(messages, { query: "第一封", now: NOW }).flatMap((group) => group.items);
  assert.deepEqual(found.map((thread) => thread.items.map((one) => one.key)), [["a"]]);
});

test("a conversation sits under the day of its newest message", () => {
  const messages = [
    message({ uid: 1, key: "a", subject: "合同", receivedAt: NOW - 3 * DAY }),
    message({ uid: 2, key: "b", subject: "Re: 合同", receivedAt: NOW - 1000 }),
  ];
  const groups = groupThreads(messages, { now: NOW });
  assert.deepEqual(groups.map((group) => group.id), ["today"]);
  assert.deepEqual(groups[0].items.map((thread) => thread.latest.key), ["b"]);
});

test("j and k walk one row per conversation, and every message once it is open", () => {
  const messages = [
    message({ uid: 1, key: "a1", subject: "合同", receivedAt: NOW - 3000 }),
    message({ uid: 2, key: "a2", subject: "Re: 合同", receivedAt: NOW - 1000 }),
    message({ uid: 3, key: "b", subject: "报价", receivedAt: NOW - 2000 }),
  ];
  const [thread] = groupThreads(messages, { now: NOW })[0].items;
  assert.deepEqual(visibleMessages(messages, { now: NOW }).map((one) => one.key), ["a2", "b"]);
  assert.deepEqual(
    visibleMessages(messages, { now: NOW, expanded: [thread.id] }).map((one) => one.key),
    ["a2", "a1", "b"],
    "an open conversation is one row per message, newest first",
  );
  assert.deepEqual(
    visibleMessages(messages, { now: NOW, expanded: new Set([thread.id]) }).map((one) => one.key),
    ["a2", "a1", "b"],
    "a Set of open ids works the same as an array",
  );

  const folded = visibleMessages(messages, { now: NOW });
  assert.equal(stepIndex(-1, 1, folded.length), 0, "the first j selects the first row");
  assert.equal(stepIndex(0, 1, folded.length), 1);
  assert.equal(stepIndex(1, 1, folded.length), 1, "the last row is the end of the list");
  assert.equal(stepIndex(0, -1, folded.length), 0);
  assert.equal(stepIndex(-1, -1, folded.length), 1, "k from nowhere starts at the end");
  assert.equal(stepIndex(0, 1, 0), -1);

  const open = visibleMessages(messages, { now: NOW, expanded: [thread.id] });
  assert.equal(stepIndex(0, 1, open.length), 1, "an open conversation adds a step, not a jump");
  assert.equal(open[stepIndex(0, 1, open.length)].key, "a1");
});

test("two rows are the same message only when account and key agree", () => {
  assert.equal(sameMessage({ accountId: "a", key: "k" }, { accountId: "a", key: "k" }), true);
  assert.equal(sameMessage({ accountId: "a", key: "k" }, { accountId: "b", key: "k" }), false);
  assert.equal(sameMessage(null, { accountId: "a", key: "k" }), false);
});

test("the recipient line says who the message was for", () => {
  const to = [
    { name: "Me", address: "owner@example.com" },
    { name: "Ann", address: "ann@example.com" },
    { name: "Bob", address: "bob@example.com" },
  ];
  const summary = recipientSummary(to, [{ name: "Cara", address: "cara@example.com" }], {
    me: "owner@example.com",
  });
  assert.equal(summary.directlyToMe, true);
  assert.equal(summary.others, 2);
  assert.equal(summary.total, 4);
  assert.deepEqual(summary.names, ["Me", "Ann", "Bob"]);
  assert.equal(recipientSummary([], [], { me: "x@y" }).total, 0);
});

test("an attachment is named by its kind, size and extension", () => {
  assert.equal(fileKind("report.pdf"), "pdf");
  assert.equal(fileKind("photo.JPG"), "image");
  assert.equal(fileKind("sheet.xlsx"), "sheet");
  assert.equal(fileKind("notes"), "file");
  assert.equal(fileKind("x", "application/pdf"), "pdf");
  assert.equal(formatBytes(0), "—");
  assert.equal(formatBytes(900), "900 B");
  assert.match(formatBytes(240 * 1024), /240 KB/);
  assert.equal(attachmentMeta({ filename: "report.pdf", size: 240 * 1024 }, "en"), "PDF · 240 KB");
  assert.equal(attachmentMeta({ filename: "notes" }, "en"), "FILE");
});

test("the keyboard map is the one the panel documents, and fields keep their keys", () => {
  const press = (key, extra = {}) => keyboardAction({ key, ...extra });
  assert.equal(press("j"), "next");
  assert.equal(press("ArrowDown"), "next");
  assert.equal(press("k"), "prev");
  assert.equal(press("ArrowUp"), "prev");
  assert.equal(press("Enter"), "open");
  assert.equal(press("u"), "toggleRead");
  assert.equal(press("s"), "toggleStar");
  assert.equal(press("#"), "delete");
  assert.equal(press("Delete"), "delete");
  assert.equal(press("e"), "archive");
  assert.equal(press("/"), "search");
  assert.equal(press("Escape"), "close");
  assert.equal(press("q"), null, "a letter the panel does not use is left alone");

  // A modifier belongs to the app, not to this panel.
  assert.equal(press("j", { metaKey: true }), null);
  assert.equal(press("s", { ctrlKey: true }), null);
  assert.equal(press("e", { altKey: true }), null);

  // Typing in the search box must not open a message or delete one.
  assert.equal(keyboardAction({ key: "j" }, { inField: true }), null);
  assert.equal(keyboardAction({ key: "Enter" }, { inField: true }), null);
  assert.equal(keyboardAction({ key: "#" }, { inField: true }), null);
  assert.equal(keyboardAction({ key: "Escape" }, { inField: true }), "clear");
  assert.equal(keyboardAction(null), null);
});


test("the composer's shortcuts are four unmodified keys, and none fires in a field", () => {
  assert.equal(keyboardAction({ key: "c" }), "compose");
  assert.equal(keyboardAction({ key: "r" }), "reply");
  assert.equal(keyboardAction({ key: "a" }), "replyAll");
  assert.equal(keyboardAction({ key: "f" }), "forward");
  // The panel's own keys still win where they already existed.
  assert.equal(keyboardAction({ key: "/" }), "search");
  assert.equal(keyboardAction({ key: "e" }), "archive");
  // Nothing fires while the user is typing a recipient or a subject.
  for (const key of ["c", "r", "a", "f"]) {
    assert.equal(keyboardAction({ key }, { inField: true }), null);
  }
  // A shortcut with a modifier belongs to the app, not to this panel.
  assert.equal(keyboardAction({ key: "c", metaKey: true }), null);
  assert.equal(keyboardAction({ key: "r", ctrlKey: true }), null);
});

test("a recipient field splits a pasted list into addresses", () => {
  const one = parseRecipientInput("ann@example.com");
  assert.deepEqual(one.entries, [{ name: "", address: "ann@example.com" }]);
  assert.deepEqual(one.invalid, []);

  const listed = parseRecipientInput("ann@example.com, Bob <bob@example.com>; cara@example.com");
  assert.deepEqual(
    listed.entries.map((entry) => entry.address),
    ["ann@example.com", "bob@example.com", "cara@example.com"],
  );
  assert.equal(listed.entries[1].name, "Bob");

  // A space-separated paste is a list too, but only when every word is an address.
  assert.deepEqual(
    parseRecipientInput("ann@example.com bob@example.com").entries.map((entry) => entry.address),
    ["ann@example.com", "bob@example.com"],
  );
  // A display name keeps its spaces, and a comma inside quotes is not a separator.
  assert.deepEqual(parseRecipientInput('"Doe, Jane" <jane@example.com>').entries, [
    { name: "Doe, Jane", address: "jane@example.com" },
  ]);
  // Anything that is not an address is reported, not silently dropped.
  assert.deepEqual(parseRecipientInput("not-an-address").invalid, ["not-an-address"]);
  assert.deepEqual(parseRecipientInput("Ann Lee").invalid, ["Ann Lee"]);
  assert.equal(parseRecipientInput("   ").entries.length, 0);
});

test("an address has a local part, one at sign and a real domain", () => {
  assert.equal(isValidAddress("a@b.co"), true);
  assert.equal(isValidAddress("first.last+tag@mail.example.com"), true);
  assert.equal(isValidAddress("a@b"), false, "a bare host is not a domain");
  assert.equal(isValidAddress("a b@example.com"), false);
  assert.equal(isValidAddress("@example.com"), false);
  assert.equal(isValidAddress(""), false);
});

test("a chip reads as its name when it has one, and as its address otherwise", () => {
  assert.equal(chipLabel({ name: "Ann Lee", address: "ann@example.com" }), "Ann Lee");
  assert.equal(chipLabel({ name: "", address: "ann@example.com" }), "ann@example.com");
  assert.equal(chipLabel(null), "");
});

test("the composer's running total adds every file's size", () => {
  assert.equal(totalBytes([{ size: 10 }, { size: 32 }]), 42);
  assert.equal(totalBytes([{ size: "20" }]), 20);
  assert.equal(totalBytes(null), 0);
  assert.equal(totalBytes([{}, { size: 5 }]), 5);
});