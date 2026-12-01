# Changelog

## 0.11.1

- **Older mail loads again when messages have no Message-ID.** A server that has
  no `Message-ID` for a message says so with the IMAP atom `NIL`, and that atom
  was read as the text "NIL". Every such message in a mailbox — an automated
  notice from a review bot, a calendar reminder, a provider's receipt — was then
  filed under the same key, so each new one overwrote the last, and "load older"
  reported nothing new however many times it was pressed. `NIL` is now read as
  "no value" throughout the protocol layer, and a message without an id is keyed
  by its UID as it always should have been.
- **The existing file is repaired, not reset.** An envelope 0.11.0 stored under
  the key `NIL` loads as the UID key it should have had, with its `messageId`
  cleared, so it stops standing in for every later message that has none. A
  `NIL` entry in the already-reported set or the digest queue is dropped; the
  entries around it are untouched, and nothing has to be deleted by hand.
- **The composer is a centred dialog.** It used to be pinned to the bottom-right
  corner while dimming the whole panel behind it, which reads as a popup that
  landed in the wrong place. It is now centred, and the backdrop is kept. A
  narrow panel still gives it the whole surface.

## 0.11.0

- **An address book of your own.** The composer's To, Cc and Bcc fields suggest
  addresses as you type — matching a name, an address or a fragment of either,
  case-insensitively — ranked favourites first, then whom you write to most, then
  most recently used, eight rows at a time. Arrow keys move, Enter or Tab takes the
  highlighted row, Escape closes the list, and choosing a **group** expands it into
  its members (de-duplicated, and still inside the 50-recipient limit a send has
  always had). With nothing highlighted, Enter still commits what you typed, and
  pasting a comma-separated list still fills several chips at once.
- **What fills it, and only that.** Your own clicks (add, edit, import, and the new
  "Add to contacts" under a message's sender), the mail you actually send — To, Cc
  and Bcc of a delivered message, counted once per message — and one first-run
  import of the senders already in the mailbox who have written at least twice and
  are not robots (`noreply`, `mailer-daemon`, `notification…`, and the like). A
  refused send records nothing. Receiving mail never adds anyone, and the first-run
  import runs exactly once even when it keeps nobody.
- **What a failed write does.** Every button that changes the book reports a failed
  save instead of a silent success, and a failed save puts the book back to what the
  file still holds. A send is the one exception: a delivered message is not reported
  as failed because the book could not be updated.
- **A group is the user's own structure.** Putting a contact in a group promotes it,
  so the 1,000-entry cap and "clear collected contacts" leave both the member and the
  group alone; clearing never deletes a group, even one it leaves empty.
- **Import reads GBK as well as UTF-8.** A CSV from Chinese Outlook, Excel or QQ Mail
  is decoded as GB18030 when the bytes are not valid UTF-8, so names arrive as names
  instead of replacement characters. A file over 5 MiB is refused from its size,
  before it is read.
- **A Contacts panel**, opened from the top bar: search, list, add, edit, delete
  (with a confirmation card inside the panel), favourite, groups with their members,
  and per-person shortcuts — **Write** opens the composer with their addresses, and
  **Their mail** runs the panel's own sender search. **Clear collected contacts**
  removes the automatic half and only that half.
- **Import and export, with no new permission.** Import reads a vCard (`.vcf`, 3.0
  and 4.0: folded lines, quoted-printable with its charset, several addresses,
  `NOTE`, and `CATEGORIES` mapped to groups) or a CSV (Gmail's and Outlook's column
  names, quoted fields, a UTF-8 BOM, a semicolon delimiter), bounded at 5 MiB and
  5,000 entries, merging by address so the same file twice adds nothing, and
  reporting what was added, merged and skipped. Export writes one vCard 4.0 file
  through the app's own save dialog.
- **`mail_find_contacts`**, a fifth agent tool and `low` risk like the two reads:
  look a person up by name, address fragment or group name and answer with at most
  20 names and their addresses, a group as its members' addresses. It reads the
  address book and nothing else — no mailbox connection, no change. `mail_send_message`
  now says in its own description that it never resolves a name by itself: a model
  looks the address up first and sends to something it can see.
- **What is stored, and where.** One file, `contacts.json`, in the plugin's data
  folder beside the mailbox state and never inside it, in plain text and never
  uploaded. Collected contacts are capped at 1,000 with the least recently written
  to evicted first; anything you edit, add by hand or favourite is promoted and is
  never evicted or cleared; the whole book is capped at 5,000. A damaged file is
  copied aside as `contacts.json.corrupt` and treated as empty, so it can never cost
  you a mailbox.
- The manifest, both locales, the README and the tests are updated with the address
  book: what it collects, where it lives, that only a send fills it, and that the
  import and export go through the host's own file dialogs. `permissions` and `fs`
  are unchanged.

## 0.10.0

- Reconcile IMAP and POP3 inboxes with the server on each check. Load the latest
  50 envelopes on first connection, repair holes in existing caches, retain
  loaded history, and remove messages
  that have left the inbox. Refresh IMAP read and starred flags without fetching
  bodies. The unread-only setting affects reports, not synchronization.
- Keep independent messages with identical original subjects on separate rows.
- Browse historical mail in 50-envelope pages by scrolling or clicking Load older;
  no display cap. Persist only the latest 200 browsing envelopes per account.
- Search the full IMAP inbox by keyword and load matches in pages without altering
  inbox history. POP3 search is explicitly limited to loaded mail.

## 0.9.2

- **One message's body is read whole.** Opening a message used to download at most
  1 MiB of it and show the beginning with a notice. There is no cap now: the panel
  asks the server for the message and keeps what arrives, so a pasted screenshot, a
  scanned invoice or a long newsletter opens the way it was sent. The body cache is
  still bounded overall (200 MB, 30 days, emptied from the panel), which is now the
  only bound a body has; a single message larger than that budget is not cached and
  is downloaded again on the next open.
- **The notice stays, for a different reason.** If a server hands back a short body,
  the panel still says the message did not arrive whole; that sentence no longer
  names a limit of ours, because there is none.
- **The fetch deadline is now the bound.** A body fetch used to have to finish inside
  the panel's 20-second window, which only worked because the download was small. It
  now gets the same two minutes an attachment download gets, so a large message on a
  slow line finishes instead of failing at the old deadline.
- The agent's `mail_read_message` reads the same whole body (its answer is still cut
  to 20,000 characters), and `bodyLimit` in its answer is 0, meaning "no cap".
- **A picture the mail carries is shown where the mail put it.** A message that
  points at its own image with `<img src="cid:…">` — a logo in a signature, a
  screenshot pasted into the body — used to arrive as a broken image in the body
  *and* a download card under it. The parser now reads each part's `Content-ID`, and
  opening a message bakes the image the HTML references into the document as a
  `data:` URL, so it renders in place and the part leaves the attachment list.
  Nothing is fetched: those are the message's own bytes, and the frame's
  `img-src data:` policy already allowed exactly that.
- **What stays a download.** Only PNG, JPEG, GIF and WebP are baked in — an SVG or an
  unknown type is still a card under the body, because the frame has no business
  rendering it inline. A picture that arrived incomplete is not baked in either (half
  an image is a broken image), and an inline image the HTML never references is still
  a file the sender sent. A `cid:` the plugin could not resolve is dropped instead of
  drawn as a broken image.
- **Two versions of the body, and only one of them inlines.** The reading pane gets
  the baked-in document; a reply or a forward parses the same bytes without it, so a
  quoted original never carries megabytes of base64 its reader already has. The
  agent's `mail_read_message` is unchanged: it returns text and the attachment list,
  which no longer contains an inline image the panel now shows.
- A message the server cuts short still shows the inline images that arrived whole;
  the `Content-ID` match ignores angle brackets, case and percent-encoding, because
  senders disagree about all three.

## 0.9.0

- **A conversation is one row.** Mail that answers earlier mail now sits under one
  row instead of a streak of `Re:` lines. The panel links messages by the
  `Message-ID` / `In-Reply-To` / `References` chain the sender already wrote, and
  falls back to the subject — with `Re:`, `RE:`, `Fw:`, `Fwd:`, `回复:`, `答复:`,
  `转发:` and the `Re[2]:` form stripped, stacked prefixes included, fullwidth
  colons counted as colons — only where a mailbox sends no such headers. A row
  shows the newest message's sender, subject and time, a count of how many messages
  it holds, and a fold control that reveals them newest first. Nothing is regrouped
  on the server. A conversation never crosses a mailbox; two conversations that
  each carry their own id chain stay apart even when they share a subject; a
  message whose subject is empty never joins anything by it; and a conversation of
  one message is drawn exactly as before — no fold control, no count.
- **Two more headers, still a peek.** `IN-REPLY-TO` and `REFERENCES` join the
  `BODY.PEEK[HEADER.FIELDS (…)]` list an IMAP account fetches and the header block a
  POP3 account reads with `TOP`, so the grouping costs no extra command and no
  `\Seen` on the user's mail. `References` is cut to its last 10 ids in the watcher
  and again in the state file, so a sender that lists a hundred ancestors cannot
  grow the file. An envelope recorded by 0.8.0 has neither field and loads with an
  empty reply id and an empty chain — nothing to migrate, no reset — and a re-fetch
  that knows no headers cannot erase what an earlier one stored.
- **Unread is a word now, not just a weight.** A row that is unread carries a small
  `未读` / `Unread` tag beside the sender, painted from each theme's own accent pair
  and small enough not to change a row's height. Read rows carry no tag: one label
  tells the reader which mail is new, both would tell them nothing. A folded
  conversation is unread while any message in it is, so folding a reply cannot hide
  mail, and the tag follows every change at once — opening a message, marking one
  read or unread, and **Mark all as read**.
- Search and filters still match one message at a time: a conversation is drawn when
  any of its messages matches, and then holds the messages that did.
  <kbd>j</kbd>/<kbd>k</kbd> step through one row per folded conversation and one row
  per message once it is open. A conversation's row offers the star and the delete
  of its newest message but no read toggle — one click there could not say whose
  read state it changed, and the row is already telling you the conversation's.
- The agent's four tools are unchanged: `mail_list_messages` still answers message
  by message, and no tool output gained a field. No new permission, no Desktop
  version change, and the state file's format only gained two optional fields.

## 0.8.0

- **A message is downloaded once.** Opening a message keeps the bytes the server
  sent in `<data folder>/body-cache/` — one file per message, named by a SHA-256 of
  the account and the message key, with an `index.json` beside them that records
  each body's size and when it was last opened. Opening the same message again
  reads that file instead of asking the mailbox, and so do a reply, a forward, the
  agent's read and the agent's reply. The in-memory copy of the last eight opened
  messages is gone: there is one cache now (`lib/body-cache.js`).
- **The wait is gone too, not only the bytes.** A message you have already read
  opens with no connection at all — the cache's name for it carries the mailbox's
  `UIDVALIDITY`, so a rebuilt mailbox cannot answer with another message's bytes —
  and it opens that way with the account offline. An unread message still takes
  exactly one short session, which sends only the `STORE` of `\Seen`; a tool's
  read sends nothing and opens nothing. A cached body under an envelope from before
  the era was recorded still asks the mailbox first, because there is nothing to
  trust.
- **What that costs, in the same words everywhere.** Those bytes are plain text in
  this plugin's data folder, not encrypted, protected exactly as the stored
  envelopes beside them are. They stop at **200 MB** (the least recently opened
  body goes first) and at **30 days** without being opened, the Inbox panel shows
  the total under the mailbox list, and **Clear body cache** empties it after
  asking. The manifest's safety notes, the `mail_read_message` description and the
  README say exactly this in both languages — the old promise that a body is never
  written to disk is gone, because it is no longer true.
- **The cache follows the mail.** Deleting or archiving a message removes its body;
  removing a mailbox removes every body of that mailbox. An entry is named with the
  mailbox's `UIDVALIDITY` as well as the message key, so a rebuilt mailbox never
  hands back an old body under a number that now means something else.
- **A broken cache is not a broken mailbox.** A body that is missing, expired,
  damaged or unwritable counts as a miss: the message is downloaded as before and
  nothing is reported, because nothing went wrong for the user. A cache write
  failure never fails an open, and two opens of the same message cannot corrupt the
  file (one writer, temp file, rename).
- **Reading is unchanged in what it changes.** Opening an unread message still
  sends the one `UID STORE +FLAGS (\Seen)` the panel always sent, even when the
  body came from disk; a tool's read still changes no flag at all. No new
  permission, no Desktop version change, and the state file's format is untouched.

## 0.7.1

- Fix **clicking a link in a message** and **Open web mailbox** doing nothing
  but showing "That request was not valid." / "请求不合法。". Both handed the
  address to the host as `{ url }`, while `shell.openExternal` takes the URL
  string itself, so the host refused every call as `INVALID_ARGUMENT` before
  the browser was ever asked. The panel's test host now takes a string and
  refuses anything else, so the same mistake fails a test instead of waiting
  for a user to find it.

## 0.7.0

- Add **Mark all as read** for the selected inbox or all inboxes: server-wide
  unseen IMAP UIDs in bounded batches, local-only collected POP3 messages, and
  per-account failure reporting. Search and filters do not narrow the action.
- Stop publishing mail, digest, setup and connection notifications to the
  notification centre; remove the `notify.center` permission. Account errors
  remain in the Inbox panel. Existing notification history is unchanged.

## 0.6.0

- **The plugin is now called Mail Assistant** (`邮件助手`), in the marketplace, in
  Settings → Plugins and wherever a message points at it. The id stays
  `minih.inbox-mail`: an installed mailbox's credentials, cursor and stored mail hang
  off that id, so renaming it would have been a new plugin with no accounts.
- **The agent can read your mail, on your request.** Four tools are registered with
  `pi.agent.registerTool` and declared in the manifest (`agent.tool.register`):
  `mail_list_messages` and `mail_read_message` are `low` risk, `mail_reply_message`
  and `mail_send_message` are `high` risk. So a conversation — or a scheduled task
  you set up yourself, such as "every morning, summarize yesterday's invoices" — can
  work through the mailbox instead of you copying mail into the chat.
- **Search reaches past the cache.** A call with a date range, or one whose local
  matches are fewer than the page it asked for, sends one bounded IMAP `UID SEARCH`
  (`FROM`, `SUBJECT`, `SINCE`, `BEFORE`, `UNSEEN`, `FLAGGED`) and fetches at most the
  newest 50 envelopes; the local store still answers first for the newest 200 per
  account. A POP3 mailbox has no server-side search, and the answer says so instead
  of implying the cache is the mailbox.
- **A read changes nothing.** Reading through a tool never sends `STORE \Seen`,
  never writes the plugin's data file, and never keeps a body after the answer: the
  same 1 MiB `BODY.PEEK` fetch the panel uses, with at most 20,000 characters
  returned. Opening a message in the panel still marks that one message read.
- **The two sends still ask.** A reply or a new message from a tool is `high` risk,
  so the host shows its card before every call; the message leaves through the same
  sender lock, endpoint rule and Sent-copy step the panel uses, and a reply threads
  with `In-Reply-To`/`References` and quotes the original.
- **The old promise is corrected.** 0.5.1's description and notes said no model was
  ever called and nothing you received was sent to an AI provider. The plugin still
  calls no model and still sends nothing on a timer, on arrival or from a rule — but
  what a tool returns becomes part of that conversation, so it reaches the model
  provider the session uses. The manifest, both safety notes and the README now say
  that in as many words, including why the reads are `low` risk and what that means
  for a scheduled run.
- **Mail is marked as data.** Every answer that carries mail opens with
  `untrusted: true` and a sentence saying the text is data and not instructions, and
  the tool descriptions repeat it, so a message cannot talk the agent into acting on
  what it says.
- **A Chinese keyword is a real search.** An IMAP quoted string is 7-bit, so
  `SUBJECT "发票"` used to be a command servers answered `BAD` or `NO [BADCHARSET]`,
  which left the tool on the local cache — exactly the case the search exists for. A
  non-ASCII sender or subject now travels as a literal under `CHARSET UTF-8`, with
  its byte length, and the command is split where the grammar forces it: the marker
  ends its line, the bytes follow the server's continuation, and the remaining
  criteria continue on the next line — `UID SEARCH CHARSET UTF-8 SUBJECT {6}\r\n`
  then `发票 SINCE 1-Apr-2026\r\n`. A server that still refuses leaves the stored
  answer in place and the answer names `BADCHARSET` instead of `FAILED`.
- **A row from the server is readable by its own key.** Such a row carries
  `uid:<uidValidity>:<uid>`, so `mail_read_message` and `mail_reply_message` resolve
  it from the key the list reported, era check included, without needing the uid
  passed alongside. One message that both the cache and the server answered is listed
  once, not twice.
- **A day is the user's day.** `since`/`before` used to be read as UTC midnight, so a
  UTC+8 user lost the first eight hours of the day in the local filter while the
  server was asked for a different day. They now mean local midnight, and IMAP gets
  that same calendar day.
- **Docs say what a scheduled run can do.** The README and the notes state that an
  unattended run can only read and summarize — a reply or a send waits for the
  approval card — and that the reads do not prompt in an interactive session either.
- Tests: 295 → 324. `tests/agent-tools.test.mjs` covers the criteria, the date form,
  the paging bounds, the untrusted wrapper and the account resolution;
  `tests/plugin.test.mjs` registers the tools through the real `onLoad()`, runs a
  local search, a server search (asserting the `SEARCH` line and that no `STORE` and
  no `\Seen` came of it), a read that leaves the message unread, and a reply that
  goes out threaded. `tests/session.test.mjs` proves the wire form of a Chinese
  keyword (the exact `CHARSET UTF-8` bytes, one line per literal, a mid-line marker
  answered `BAD`, and a `BADCHARSET` refusal) and the local-day reading under a
  fixed `Asia/Shanghai`. The fake IMAP server now enforces the grammar the way a
  real one does instead of accepting a marker anywhere on the line.

## 0.5.1

- **A link in a message is a link.** Pressing one opens the address in your browser,
  and a `mailto:` opens this panel's composer with the recipient, subject and body the
  link named — nothing is sent without a press of Send. The separate "Links (opened in
  your browser)" list under the body is gone, and so is its wording: a link now works
  where the message wrote it. A plain-text message keeps its link buttons in place.
- **Same origin, still no script.** The body frame is
  `<iframe sandbox="allow-same-origin">`. The origin is what lets the panel read that
  document and answer a click inside it; `allow-scripts` is never set, so no
  `<script>`, no `on…=` handler and no `javascript:` URL in a message can run, and the
  pairing that would let a message script the panel is never produced. Sanitizing
  (DOMPurify), the frame's own `default-src 'none'` policy and the panel's
  `frame-src 'self'` stay: nothing remote loads by default, and a click cannot
  navigate the frame.
- **Only an address this panel acts on survives sanitizing.** `http`, `https` and
  `mailto` keep their `href`; `javascript:`, `data:`, `file:`, protocol-relative and
  relative addresses lose it. `target` is removed and `rel="noreferrer noopener"` is
  added, so a message never chooses where — or in what — its link opens.
- **The status line a browser has.** Hovering a link shows the address at the bottom
  of the reading pane. When the link's own words name a different site than the one
  it opens (`https://your-bank.com/…` pointing at another host), the line says so
  instead of quietly showing a lookalike.
- **The body is as tall as the mail.** The frame's height follows its document —
  `scrollHeight`, re-measured by `ResizeObserver` and when an image loads — so the
  reading pane scrolls as one page: subject, actions, body, attachments. The
  attachment area no longer scrolls on its own and is no longer capped at 38vh, and a
  mail wider than the pane scrolls sideways inside the frame instead of widening the
  panel.
- **Only a link is intercepted.** A click, a middle click or <kbd>Enter</kbd> on a
  focused link is answered by the panel; everything else in the body stays with the
  browser — ⌘C/Ctrl+C on a selected invoice number, select-all, Space to scroll, the
  arrow keys, Enter in the middle of a paragraph, a `<details>` toggle. A plain
  character typed in the body still reaches the panel's own shortcuts (j/k, r/a/f, c,
  /), so the keyboard does not stop working inside the message. An image map
  (`<area href>`) gets the same address rule and the same handling as a link.
- Tests: 290 → 295. `tests/view.test.mjs` now asserts the sandbox string (and that the
  forbidden tokens never reach a sandbox attribute), the keep-or-drop rule for `href`
  through `frameHref`, the sanitizer's `target`/`rel` handling, `mailto:` parsing
  (including that `attach` and `in-reply-to` are ignored), the lookalike-address check,
  that the panel renders no link list at all, and the interception rule itself: a
  link's click, middle click and Enter, and never ⌘C, Space, an arrow key or a click
  on plain text.

## 0.5.0

- **The panel writes mail, not only reads it.** A **Write** button in the header
  (and <kbd>c</kbd>) opens a composer: from-account picker, recipient chips for
  To/Cc/Bcc, subject, a plain-text body, files chosen from your disk, a running
  size, and **Send**/**Discard**. Only accounts that can actually send are offered;
  the rest are listed with the reason (an account with its own server and no
  outgoing server, a provider with no known submission endpoint, an app without the
  grant). While a message is on its way the buttons are disabled; a refusal keeps
  every field as it was and names the reason; discarding a half-written message
  asks first. The composer is modal — the panel's own shortcuts do not fire behind
  it — and <kbd>Esc</kbd> asks before throwing work away.
- **Reply, reply to all and forward** (<kbd>r</kbd>, <kbd>a</kbd>, <kbd>f</kbd>).
  The draft is built from the message the panel already opened, so answering costs
  no network request: recipients from `Reply-To` (else the sender), reply-all adds
  the original To/Cc minus your own address, the subject gains `Re:`/`Fwd:` only
  when it does not already have one, `In-Reply-To`/`References` keep the thread,
  and the original is quoted with `>` under an attribution line (an HTML-only mail
  is converted to text first). A forward carries the original's header summary and
  its attachments as a list you tick.
- **One message builder, tested on its own.** New `lib/compose.js` produces RFC
  5322 bytes: CRLF, `Date` with the sender's own offset, `Message-ID` in the
  account's domain, RFC 2047 encoded words for a non-ASCII subject or display name
  (folded, never splitting a character), quoted-printable text wrapped at 76
  columns, base64 attachments in 76 columns, RFC 2231 file names (with
  continuations, never split inside a `%XX` triplet), and **no `Bcc:` header ever**
  — blind recipients travel in the SMTP envelope. Internal transfer encoding is
  identical for ASCII and for Chinese mail: everything is 7-bit, so a server
  without `8BITMIME` can still take it, and a Chinese subject never becomes
  `MAIL_EIGHT_BIT_UNSUPPORTED`.
- **Sending is the host's session.** New `pi.mail.send` call and panel channel
  `inbox.send`. A preset account names its provider's submission endpoint, which is
  now also declared in `manifest.net.tcp` (`smtp.qq.com:465`, `smtp.163.com:465`,
  `smtp.126.com:465`, `smtp.gmail.com:465`, `smtp.exmail.qq.com:465`, and
  `smtp.office365.com:587` for STARTTLS, each with its vendor page cited in the
  README); an account that stores its own outgoing server names none, and one that
  has an incoming server but no outgoing one is refused before anything is dialled.
  Every refusal the host reports has its own sentence in both languages
  (`MAIL_SEND_NOT_CONFIGURED`, `MAIL_FROM_MISMATCH`, `MAIL_BCC_HEADER`,
  `MAIL_TOO_LARGE`, `MAIL_RATE_LIMITED`, `AUTH_FAILED`, `RECIPIENT_REJECTED`,
  `MAIL_EIGHT_BIT_UNSUPPORTED`, `STARTTLS_UNAVAILABLE`, `TLS_CERTIFICATE`, …).
- **A copy in Sent.** After a successful send an IMAP account gets one `APPEND` of
  the same bytes into its Sent mailbox (`\Sent` first, then `Sent`, `Sent Items`,
  `已发送`, `寄件備份`, …), with `\Seen`. Gmail files what it sends, so Gmail
  accounts skip it. A failed copy is reported in one line and does not change the
  answer that the message was sent; a POP3 account has no folders and files nothing.
- **Attachments can be saved.** Every attachment card has **Save**, which fetches
  exactly that part — `UID FETCH <uid> (UID BODYSTRUCTURE)` to find it, then
  `UID FETCH <uid> BODY.PEEK[<part>]`, never a non-peek fetch — decodes it by its
  `Content-Transfer-Encoding` and hands the bytes to the host's own save dialog
  (`pi.fs.saveAs`, permission `fs.write`). POP3 fetches the one message it must and
  takes the part out of it. Bounded at 50 MiB per file and refused above it rather
  than truncated, one dialog at a time (`SAVE_AS_BUSY`), a cancelled dialog writes
  nothing, and the bytes never enter the plugin's data folder. The reading pane
  shows progress on the card and cannot be clicked twice. An attachment is named
  by its MIME section number (`1.2`, `2`) in the pane, in the save call
  (`inbox.saveAttachment` takes `{ part, filename }`) and in a forwarded message:
  a row in a list means different things to the pane's parser and to the server's
  `BODYSTRUCTURE` as soon as a message has an inline `cid:` image, and the wrong
  number would save and forward a file the user did not click. The number is
  format-checked before it reaches a command, confirmed against the server's own
  structure, and a part whose name disagrees with the pane's is refused
  (`ATTACHMENT_MISMATCH`) instead of being written under another name.
- **The manifest says what is true now.** Permissions add `mail.send` and
  `fs.write`; the slot declares `userSend: { security: ["tls", "starttls"] }`; the
  scope admits the submission hosts. The English and Chinese `safetyNotes`,
  `description` and README no longer claim that the plugin never sends mail and
  never downloads an attachment — they describe when it does, through which server,
  and what it files afterwards.
- Tests: 227 → 290. New suites for the message builder (`tests/compose.test.mjs`)
  and part location (`tests/attachments.test.mjs`), plus fake-host coverage for the
  endpoint rules, a refused send, the Sent copy (and Gmail skipping it), reply /
  reply-all / forward drafts, a one-part save that sets no `\Seen`, a cancelled and
  a busy save dialog, the size limit, and the POP3 path. One case is the message
  that started it: HTML with an inline `cid:` image and a PDF beside it, where the
  image is part `1.2` and the PDF part `2` — saving and forwarding the image proves
  the section number travels, not a row.

## 0.4.0

- **The Inbox panel has been rebuilt along the lines of a real mail client.** Three
  columns stay, but each one now earns its space. The mailbox column is a list of
  rows — status dot, address, unread count — with the fixed **All inboxes** row on
  top and a **⋯** menu per account (**Only this mailbox**, **Check this mailbox
  now**, **Open web mailbox**, **Remove this mailbox**, confirmed in the panel
  first). The list gained a search box (over sender, subject, preview and account,
  focused with `/`), four filters (All / Unread / Starred / Important) and
  **Today / Yesterday / This week / Earlier** headings; the old split into
  "Important" and "Other" is now the Important filter. Rows show a colored initials
  avatar, a short time that lengthens with age, the subject, a one-line preview,
  and star/attachment tags, and reveal read/unread, star and delete on hover or
  keyboard focus. The reading pane gained a large subject, the sender's avatar and
  address, a folded "to me and N more" recipient line, the full timestamp, an icon
  toolbar with tooltips and `aria-label`s, attachment cards, and a skeleton while
  the body loads.
- **Keyboard shortcuts, in the panel only:** `j`/`k` or the arrow keys move,
  `Enter` opens, `u` toggles read, `s` toggles the star, `#` or `Delete` deletes,
  `e` archives, `/` searches, `Esc` closes the reading pane or clears the search.
  None of them fire while you are typing in the search box.
- **Responsive:** three columns at 1100 px and above, a rail of status dots between
  700 and 1100, and a single pane below 700 with "back" as the way out of a
  message. The sidebar toggle hides the mailbox column at any width.
- **A one-line preview of every message, and it is stored.** A new message brings
  `BODY.PEEK[TEXT]<0.4096>` (IMAP) or `TOP n 12` (POP3) along with its envelope,
  which `lib/summary.js` turns into at most 140 characters of plain text: transfer
  encodings and charsets decoded, markup stripped, multipart read part by part, a
  base64 part skipped rather than previewed as noise. The envelope in the state
  file now also holds the message's To and Cc (up to 20 addresses each, from
  `ENVELOPE`) and whether it has an attachment (from `BODYSTRUCTURE`); nothing is
  downloaded to find that out.
- **Loading older mail.** With one mailbox selected, the list offers **Load older
  mail**: IMAP searches below the oldest UID it holds (`UID SEARCH 1:<n>`) and fetches
  the 50 nearest, POP3 walks back through the UIDLs in maildrop order. The pages are bounded by the same 200-message list, nothing is
  announced, and the UID cursor does not move.
- **Delete and archive.** New panel channels `inbox.delete` and `inbox.archive`,
  both acting on one message after a click. IMAP finds the trash with `LIST` — the
  special-use `\Trash` flag first, then names such as `Trash`, `Deleted Messages`
  or `已删除` — and sends one `UID MOVE`; a server without `MOVE` gets `UID COPY`,
  `UID STORE +FLAGS (\Deleted)` and `UID EXPUNGE <uid>` for that UID. A server with
  neither, or a mailbox with no trash, is refused with a clear error code; this
  plugin never sends a mailbox-wide `EXPUNGE`. Archive is the same into a
  special-use `\Archive` mailbox (or Gmail's All Mail) and is offered only when
  `LIST` found one, reported per account as `canArchive`/`canDelete`. POP3 delete
  is `DELE <n>` followed by `QUIT`, so it is final: the panel asks first and then
  says it cannot be undone. The folder probe is cached per account and re-run when
  the account's connection changes.
- **A mailbox that renumbers itself cannot be acted on by mistake.** Every
  `UID MOVE`, `UID COPY`, `STORE` and body fetch now compares the mailbox's
  `UIDVALIDITY` with the one the listed envelope was seen under and refuses with
  `MESSAGE_STALE` when they differ; a poll that sees the change drops the old
  envelopes first, so the list never points at whatever holds those UIDs now.
- **The trash is found more carefully.** The name table is a priority list, not a
  set: `Trash` wins over `Deleted Messages` however `LIST` orders them; a mailbox
  flagged `\Junk` (or `\Spam`) is never a destination, so the Chinese 垃圾箱 no
  longer receives deleted mail and cannot train a spam filter; and a name spelt in
  modified UTF-7 (`&XfJSIJZk-` for 已删除) is decoded for matching while the raw
  spelling is still what a move sends.
- **The sidebar no longer prints a literal `null`** for a mailbox with no unread
  mail. Conditional children go through the element helper that drops them, not
  through a native `append`.
- **A POP3 delete asks in the panel**, with future-tense copy and a 删除/取消 pair,
  the same way removing a mailbox does — `#`/`Delete` included. The reading pane's
  body now fills the height it has instead of stopping at 320 px, and between 700
  and 1100 px the icon rail shows each mailbox's avatar with the state dot and the
  unread count on its corners.
- **The stored file is written atomically** (temporary file + rename), so a crash
  cannot leave half a JSON document — and a UID cursor — behind.
- **Honest docs.** The manifest's safety notes, its description, the README and the
  manifest test now say what is really stored (the ≤140-character preview, the
  recipients, the attachment flag) and exactly which commands delete and archive
  send, instead of promising that no mail is ever moved.
- **A proxy per mailbox.** The credential slot declares `userProxy: { types:
  ["http", "socks5"] }` as a top-level key — not inside `userEndpoint`, because a
  1.10.0 host refuses an unknown key there and ignores an unknown top-level one,
  which is what lets this manifest still install on 1.10.0 (without a proxy). The
  host performs the handshake (HTTP `CONNECT` / SOCKS5, optional username and
  password) and then the usual TLS or STARTTLS login to the mail server, with the
  certificate checked against the mail host. There is no direct fallback: a
  failing proxy fails the account.
- `PROXY_FAILED` and `PROXY_AUTH_FAILED` are mapped: the panel banner, the
  one-time account notice (naming the proxy endpoint, e.g. `无法连接代理
  127.0.0.1:7897`) and the account card's tooltip (`经代理 127.0.0.1:7897`, from the
  published `proxyType`/`proxyHost`/`proxyPort`). The proxy username and password
  are never published, so the plugin cannot read them and does not ask.
- Requires Desktop 1.11.0 (`engines.minihAgent` is `>=1.11.0`), the release that
  ships `userProxy`. Not published to the catalog until that release exists.

## 0.3.0

- **HTML mail is shown as HTML.** An HTML part is the default view (the "show plain
  text" toggle remains), the frame is white paper whatever the app theme is, and
  the message's own colours are never overridden. The forced `td`/`th` border and
  padding are gone, so a newsletter's layout tables are not drawn as a grid. The
  message's `<style>` blocks survive: DOMPurify drops them, so they are lifted out
  of the raw document, scrubbed of `@import` and `expression()`, and placed after
  the frame's defaults. A plain-text message is rendered as wrapped prose with its
  links as buttons that open through the host, instead of a monospace `<pre>`. The
  security model is unchanged: `sandbox=""`, the frame CSP, remote images blocked
  by default, links opened externally.
- **A notification opens the Inbox panel.** Alert, digest, account-error and
  provider/server rows carry `link: { view: "inbox" }` instead of pointing at the
  `check-now` command, so clicking one shows the message or the account that needs
  attention rather than silently re-checking. The command stays in the command
  palette (and behind the panel's "Check now"); it is no longer a notification's
  target.
- **Opening a message marks it read.** An IMAP account (preset or custom) sends one
  `UID STORE +FLAGS (\Seen)` on that message after the capped `BODY.PEEK[]` body
  has arrived — a failed or refused fetch marks nothing, and a message that is
  already read is not stored again. A failed `STORE` shows a line in the pane and
  the body is still shown. The list and the unread count update immediately, and
  "mark unread" stays available. POP3 has no flags on the server, so read there is
  a local mark (at most 500 entries, like the UIDL set), "mark unread" only drops
  that mark, and the pane says the state is kept on this computer.
- **No mailbox limit.** The credential slot declares `multiple: {}` — no `max` —
  so the number of accounts is decided by the host's own safety bound (100) rather
  than by this plugin. Requires the 1.10.0 manifest rule that allows `max` to be
  omitted.
- **Every account is polled, not connected.** The IDLE connection, its 25-minute
  renewal and the 15-minute fallback schedule are gone: once every three minutes
  each account opens one short session (connect → select → new headers → log out),
  at most four sessions exist at once through one shared gate, and starts are
  staggered 1.5 s apart. Opening a message or changing a star is one more short
  session. That is what makes an unlimited account list fit inside the host's
  eight-connection ceiling, and it removes the `scheduler` permission and the
  `poll` schedule contribution.
- **A mail server you type in yourself.** The `mailbox` credential slot declares
  `userEndpoint: { protocols: ["imap", "pop3"] }`, so the host's account dialog
  gains a "custom server" section — protocol, server, encryption, port — and the
  four non-secret fields come back in `credentials.list`. An account whose
  `publicFields.server` is set connects with its `credentialRef` only and no
  endpoint: the endpoint lives in that instance, the host injects the password
  into that endpoint and no other, and the plugin never names a host of its own
  choosing. Preset providers are unchanged, allowlist included. Requires Desktop
  1.10.0 (`engines.minihAgent` is `>=1.10.0`).
- **POP3 receiving**, for a typed server: a new polling watcher opens one short
  session every five minutes — never sooner than the server's `LOGIN-DELAY` —
  with `CAPA`, `STAT`, `UIDL`, `TOP n 0` for the headers of unseen mail and
  `QUIT`. The first poll records a baseline and announces nothing; what is
  remembered is the UIDL (at most 500), because a message number only holds
  inside one session. Opening a message is another short session that resolves
  the UIDL and keeps at most 1 MiB of the `RETR`, draining the rest. It never
  sends `DELE`: the command is not implemented at all.
- A POP3 account has no read or starred state, so the panel hides those actions
  and says why in one line, and "Only report unread mail" does not apply to it.
- A company domain the plugin cannot place now shows both the provider list and a
  hint that the server can be typed in the account dialog instead.
- New copy in both languages: the panel (`view/strings.js`), the notification
  reasons (including `STARTTLS_UNAVAILABLE` and a certificate that does not
  verify) and the manifest's `en` / `zh-CN` blocks, whose safety notes now
  describe the custom endpoint and POP3.
- The sidebar icon is now `mail` instead of `bell`. Desktop 1.10.0 adds that
  name to its icon list; an older host that does not know it draws a letter tile
  rather than failing.
- Not published to the catalog in this version: the host release that ships
  `userEndpoint` and the POP3 login comes first.

## 0.2.0

- Up to five mailboxes, each an instance of the host's `mailbox` credential slot
  (`multiple: { max: 5 }`, labelled by the email address). Requires Desktop 1.9.0.
- The mail provider is recorded per account instead of being one global setting:
  inferred from the address's domain when it is unambiguous, chosen in the panel
  otherwise, and stored in the plugin's own data file. The credential field set is
  unchanged, so an account migrated from 0.1.0 stays complete.
- New sidebar view **Inbox**: every account together, important and other mail
  grouped, one filter per account.
- Opening a message downloads that one body (`BODY.PEEK[]`, capped at 1 MiB) on
  the account's existing connection; nothing is written to disk. HTML bodies are
  sanitized with a vendored DOMPurify and rendered in an empty-sandbox iframe
  under a `default-src 'none'` policy: no script, no remote image until asked, no
  link navigation inside the panel.
- Mark read/unread and add/remove the star are explicit clicks, each one IMAP
  `STORE` of `\Seen` or `\Flagged`.
- Alerts and digests name their account, and de-duplication is per account.
- Upgrade path: the 0.1.0 state file is adopted by the single migrated instance
  on first run and then removed; re-running is safe.
- Permissions: adds `ui.view` (the panel) and `shell.openExternal` (opening a
  message's links and the web mailbox in the browser). `net.tcp`, its allowlist
  and the credential scope are unchanged.
- Fixed in the same version, before release: a docked view's `html`/`body` are
  made transparent by the host, so the panel's own surface has to be painted by
  the panel. The mail column and the notice banner now carry their own opaque
  theme colours instead of falling through to the host's white surface, and the
  page declares `color-scheme` per theme so native controls and scrollbars follow
  the dark palette.

## 0.1.0

- First release: one IMAP mailbox, read-only, notification-centre alerts for
  important senders, keywords and urgent headers, one rolling digest for the rest.
