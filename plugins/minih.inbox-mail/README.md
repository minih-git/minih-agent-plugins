# Mail Assistant

Watches your mailboxes — as many as you add — shows them in one **Inbox** panel
in the sidebar, and sends mail from that same panel. Mail arrivals, digests and
account setup or connection errors no longer create notification-centre entries;
mail and account status remain visible in the panel. Existing notification history
is not deleted.

Since 0.6.0 it also hands the agent tools — search mail, read one message, reply and
write — so a conversation, or an automation you set up in the app, can work through
the mailbox for you. Since 0.11.0 there is a fifth: look a person up in your address
book. The plugin itself still calls no model: those tools are the only way mail
leaves this computer for one, and
[what each of them does](#reading-mail-from-the-agent) is written down below.

Since 0.11.0 the plugin keeps an **address book** of its own — the people you write
to, plus anyone you add or import — and the composer offers it as you type. See
[Contacts](#contacts) below for what it collects, where it is stored, and how to
import or export it.

Since 0.5.0 the panel writes as well as reads: **write**, **reply**, **reply to
all** and **forward**, with attachments picked from your disk, delivered by the app
itself — it logs in with the account's own password, which this plugin never sees.
Every message you send is filed in the mailbox's Sent folder, and every attachment
you open can be saved wherever the save dialog points.

A mailbox is either one of the providers listed below or **a mail server you type
in yourself** — IMAP or POP3, implicit TLS or STARTTLS — which is what makes a
company mailbox usable. A POP3 mailbox is polled and has no read or star state;
everything else works the same for both.

In the panel you get every account's recent mail in one list — grouped by day,
with a one-line preview of each message, a search box and four filters — and one
message at a time in a reading pane. A message body is downloaded the first time
you open it and then kept on this computer, so opening it again downloads nothing
— and a message you have already read opens with no connection at all, which is
also how it works with the network down. Opening a message marks it read — one
`STORE` of `\Seen` after the body has actually arrived, never before. The star
changes only when you click it, "mark unread" is always there to undo the read,
and delete and archive act on the one message you picked (see below for exactly
what they send).

## Set it up

1. **Turn on IMAP (or POP3) in your mailbox** and generate an authorization code
   (some providers call it an app password). A normal account password usually
   does not work for third-party clients, and an app password is the safer thing
   anyway: it can be revoked without changing your login.
2. **Open the Inbox panel in the sidebar → "Add mailbox"**, then fill the host's
   form with your full email address and that code. Repeat for each mailbox you
   want; the same dialog also works in Settings → Plugins → Mail Assistant.
3. **Pick your mail service in that same form** — QQ Mail, NetEase 163/126, Gmail,
   Tencent Exmail, or **Custom server**. The form is where the provider belongs:
   it is a required choice, so the plugin never has to guess from a domain. If your
   mail service is not in the list, choose **Custom server** and type the address
   your administrator gave you:

   | Field | What to enter |
   | --- | --- |
   | Protocol | `IMAP` or `POP3` |
   | Server | the bare host name or IP the administrator gave you (`mail.example.com`, `10.0.0.5`) — no `https://`, no port, no path |
   | Encryption | `SSL/TLS` (implicit, the default port) or `STARTTLS` (upgrade a plain connection) |
   | Port | defaults to 993 / 143 (IMAP) or 995 / 110 (POP3) until you change it |

   Nothing is dialled until you save the account. The server belongs to that one
   account: the app injects its password only into the endpoint stored beside it,
   so this plugin cannot send your password anywhere it likes. To change any of
   this later, edit the account in **Settings → Plugins → Mail Assistant**; the account
   keeps its identity, its baseline and its read progress, and only a switch
   between IMAP and POP3 starts a fresh baseline (the two protocols do not share a
   cursor).
4. The first connection only records a starting point: it does not announce the
   mail already in the mailbox.

| Provider | IMAP server | Enable it / get a code |
| --- | --- | --- |
| QQ Mail | `imap.qq.com:993` | Settings → Account → enable IMAP; the 16-digit authorization code — [help](https://help.mail.qq.com/detail/108/1090/) |
| NetEase 163 | `imap.163.com:993` | Settings → POP3/SMTP/IMAP → enable IMAP; client authorization code — [help](https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac22b85ac2e7c90cd63) |
| NetEase 126 | `imap.126.com:993` | Same as 163 — [help](https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac22b85ac2e7c90cd63) |
| Gmail | `imap.gmail.com:993` | Turn on 2-step verification, then create an app password — [help](https://developers.google.com/gmail/imap/imap-smtp) |
| Tencent Exmail | `imap.exmail.qq.com:993` | Settings → mail client; use the client-specific password — [help](https://open.work.weixin.qq.com/help2/pc/19886) |

**Outlook / Hotmail is listed but cannot connect yet.** Microsoft now accepts only
OAuth2 for IMAP on personal accounts
([settings page](https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040)),
and the app performs the sign-in itself with a password only. The panel says so
instead of failing with a rejected login.

The five providers above are the only **preset** endpoints, and they are the only
ones the plugin declares for itself. A server you type is a different mechanism on
purpose: it is stored in that one credential instance, the host validates it
(a bare host, a port in 1..65535, IMAP or POP3, TLS or STARTTLS, never plaintext,
never a cloud-metadata address), and the password is injected into that stored
endpoint and no other. A LAN address is fine — that is where company mail servers
live.

## How a message leaves

Sending is performed by the app, not by this plugin: `pi.mail.send` names the
account, the envelope and the finished message, and the host dials, logs in with
that account's password and delivers. The plugin never holds the password, the
socket or the server's own words — only the outcome, as a code.

Where a message leaves from is the account's decision, and it is shown in the
account form:

- **a provider this plugin names** is reached at its published submission
  endpoint, which is the one entry in `manifest.net.tcp` for that host. The ports
  and transports below come from each provider's own documentation, and the same
  page is the source for the IMAP row above:

  | Provider | SMTP submission | TLS | Source |
  | --- | --- | --- | --- |
  | QQ Mail | `smtp.qq.com:465` | implicit TLS | [help.mail.qq.com](https://help.mail.qq.com/detail/108/1090/) |
  | NetEase 163 | `smtp.163.com:465` | implicit TLS | [help.mail.163.com](https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac22b85ac2e7c90cd63) |
  | NetEase 126 | `smtp.126.com:465` | implicit TLS | [help.mail.163.com](https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac22b85ac2e7c90cd63) |
  | Gmail | `smtp.gmail.com:465` | implicit TLS | [developers.google.com](https://developers.google.com/gmail/imap/imap-smtp) |
  | Tencent Exmail | `smtp.exmail.qq.com:465` | implicit TLS | [open.work.weixin.qq.com](https://open.work.weixin.qq.com/help2/pc/19886) |
  | Outlook / Hotmail | `smtp.office365.com:587` | STARTTLS | [support.microsoft.com](https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040) |

  A `587` entry is a STARTTLS entry: the host requires the upgrade to succeed
  before it sends the credential, so a declared submission endpoint is never used
  in the clear.
- **a mailbox whose server you typed** sends only through the outgoing server you
  typed in that same account (`Send server`, `Port`, `Encryption` in the host's
  form). One that has an incoming server but no outgoing one cannot send at all —
  the composer says so and points at the account form. That is deliberate: the
  password belongs to the server you typed, and it is not handed to a server this
  plugin chose.

What the plugin builds is one message the host accepts: the sender is the
account's own address, blind recipients travel in the SMTP envelope and never as a
`Bcc:` header, the text is quoted-printable, attachments are base64, names that are
not ASCII are encoded as RFC 2231, and the whole message is 7-bit — so a server
without `8BITMIME` can still take it. The host's own limits apply: 50 recipients,
25 MiB per message and 30 messages per hour for this plugin.

After a successful send the plugin appends one copy to the account's Sent mailbox
over IMAP (`LIST` finds `\Sent`, else `Sent`, `Sent Items`, `已发送`, …; then
`APPEND` with `\Seen`). Gmail files its own copy, so Gmail accounts skip this. A
failed copy is reported in one line and does not change the fact that the message
was sent.

## When a mailbox needs a proxy

Some mail servers are simply not reachable from where you are. Gmail's IMAP is the
common case on a mainland-China network: the connection is reset no matter what
the account is set to, and a system-wide TUN proxy is the only other way out.
Each mailbox can now go through its own proxy:

1. Open **Settings → Plugins → Mail Assistant** and add (or edit) the account.
2. Open the **Proxy** section of that form: pick **HTTP** or **SOCKS5**, type the
   host and port, and — only if the proxy asks for them — a username and password.
   For a local Clash or Mihomo, that is `HTTP`, `127.0.0.1`, `7897`.
3. Save. The account is dialled through the proxy from then on; the mail server,
   the port and the encryption stay what you set in the rest of the form.

A few properties are deliberate:

- **The proxy belongs to the account.** It is stored in that credential instance,
  and only a connection carrying that instance can use it — the same rule as a
  custom server. Two accounts can use two different proxies, and one can use none.
- **No fallback.** If the proxy is down or refuses the credentials, the account
  fails; it is never quietly retried direct, which would leak the mail server
  address onto the network that blocks it. The notice names the proxy
  (`无法连接代理 127.0.0.1:7897`) so the fix is obvious, and the account card's
  tooltip says which proxy it goes through.
- **The app performs the handshake.** HTTP `CONNECT` or SOCKS5, then the ordinary
  TLS (or STARTTLS) login to the **mail** server: the certificate is checked
  against the mail host, never the proxy, and the mail password never crosses the
  proxy hop unencrypted. The plugin only learns the proxy type, host and port —
  the proxy username and password stay in the app's credential store.
- **Proxy credentials are not encrypted to the proxy.** That is how HTTP and
  SOCKS5 authentication works; it is fine for a proxy on your own machine or LAN,
  and it is why a proxy username and password have to be re-entered when you edit
  the account (they are stored as secrets and never read back into the form).

## The Inbox panel

- **Mailboxes (left)** — a fixed **All inboxes** row, then one row per account: a
  state dot, the address, and a badge with its unread count. A row filters the
  list; its **⋯** menu offers **Only this mailbox**, **Check this mailbox now**,
  **Open web mailbox** (only for a provider this plugin knows) and **Remove this
  mailbox**, which asks for confirmation in the panel first. A failed mailbox
  explains itself in one folded line, with the account's stored error in the
  tooltip. Under the list, one line says how much this computer's body cache holds
  and offers **Clear body cache** (it asks first). Below 1100 px the column
  collapses to a rail of dots and the panel's own button hides it entirely.
- **List (middle)** — a search box (press <kbd>/</kbd>, <kbd>Esc</kbd> clears it)
  that searches the entire IMAP inbox on the server (headers and text), with
  results loaded 50 at a time. POP3 can only search loaded envelopes by sender,
  subject, preview and account; four filters — **All**, **Unread**,
  **Starred**, **Important**; and mail grouped under **Today / Yesterday / This
  week / Earlier**. Each row shows a colored initials avatar (one colour per
  sender address, in both themes), the sender, a short time (a clock time today, a
  weekday this week, a date this year, a full date before that), the subject, one
  line of the message's own text, and small tags for a star and an attachment. A
  row that is unread says so with one small **Unread** / **未读** tag beside the
  sender; a read row carries none, so that tag is the one thing to scan the list
  for. Hovering a row — or reaching it from the keyboard — reveals its quick
  actions: read/unread, star, delete. Scrolling near the bottom or pressing
  **Load older mail** fetches 50 more envelopes per selected mailbox, without a
  history limit. An empty cache starts with the latest 50; existing cached
  envelopes remain available. Later checks repair missing envelopes in bounded
  batches and remove mail no longer in the inbox. IMAP checks also refresh read
  and starred flags. History pages and search results live in memory; only the
  newest 200 browsing envelopes are persisted. Searching does not change the
  history cursor.
- **One row per conversation** — a message that answers another one is folded
  under it instead of arriving as another `Re:` line. The row shows the newest
  message's sender, subject and time, a count of how many messages it holds, and a
  fold control that reveals them, newest first. The link comes from the mail's own
  headers — `Message-ID`, `In-Reply-To`, `References` — and only where a mailbox
  sends none does the subject decide, with `Re:`, `Fw:`, `回复:`, `转发:` and their
  variants stripped, stacked prefixes included. A conversation never crosses a
  mailbox, independent original messages with the same subject stay separate,
  and two conversations that carry different id chains never merge even when
  the subject is the same, and a message that stands alone is drawn exactly as it
  was before (no fold control, no count). A folded conversation reads as unread
  while any message in it is, so folding a reply cannot hide it; opening a message,
  marking one read or unread, and **Mark all as read** update that at once. Search
  and filters still match one message: a conversation appears when any of its
  messages matches, and then holds just those.
  Such a row's quick actions cover the star and the delete of its newest message,
  not read/unread: one click there could not say which message's state it changed,
  and the row is already saying what the conversation's is. Unfold it and every
  message inside has its own pair again.
- **Reading pane (right)** — the subject, the sender's avatar, name and address,
  the full timestamp, the account, and a folded **to me / to me and N more** line
  that expands into the To and Cc lists. The toolbar is icon buttons with tooltips
  and `aria-label`s: read/unread, star, delete, archive (only when the mailbox has
  an archive folder), reply / reply to all / forward, HTML/text, and "show remote
  images". Attachments are cards with a type, a name, a size and a **Save** button
  that opens the app's own save dialog for exactly that one file. While a body is on
  its way the pane shows a skeleton rather than a line of text.
- **Keyboard** — <kbd>j</kbd>/<kbd>k</kbd> or the arrow keys move, <kbd>Enter</kbd>
  opens, <kbd>u</kbd> toggles read, <kbd>s</kbd> toggles the star, <kbd>#</kbd> or
  <kbd>Delete</kbd> deletes, <kbd>e</kbd> archives, <kbd>c</kbd> writes a new
  message, <kbd>r</kbd> replies, <kbd>a</kbd> replies to all, <kbd>f</kbd>
  forwards, <kbd>/</kbd> focuses the
  search, <kbd>Esc</kbd> closes the reading pane (or clears the search). None of
  them fire while you are typing in a field, and a modified key belongs to
  the app, not to this panel.
- **Looking at mail** — opening a message marks it read (one IMAP `STORE` of
  `\Seen` after the body arrived, and nothing at all when it was already read),
  "mark unread" puts it back, and the star is one more click. A POP3 account has no
  flags on the server, so read is a mark this computer keeps (at most 500 of them),
  a star is not offered, and the reading pane says so in one line.
- **Writing and answering** — the panel's **Write** button (or <kbd>c</kbd>) opens
  the composer: a from-account picker (only accounts that can send are offered;
  the rest say why), recipient chips for To/Cc/Bcc that accept a pasted list,
  a subject, a plain-text body and files chosen from your disk. Reply, reply-all
  and forward open it pre-filled from the message you are reading — the
  recipients, a `Re:`/`Fwd:` subject that is never doubled, the original quoted
  with `>` under an attribution line, and, for a forward, the original's
  attachments as a list you tick. The running total is shown, and anything above
  25 MiB is refused before the send. While sending, the buttons are disabled; a
  refusal keeps every field as it was and names the reason; discarding a
  half-written message asks first.
- **Saving an attachment** — each attachment card has **Save**, which asks the
  plugin for that one part and hands it to the app's save dialog. Nothing is
  written anywhere else, a file above 50 MiB is refused instead of truncated, and
  a cancelled dialog changes nothing.
- **Deleting and archiving** — see [What it changes](#what-it-changes) below. Both
  act on one message, after your click, and nothing here can empty a mailbox.

HTML bodies are sanitized with a vendored copy of
[DOMPurify](https://github.com/cure53/DOMPurify) (3.2.7, Apache-2.0 OR MPL-2.0 —
see `view/vendor/`) and rendered in an `<iframe sandbox="allow-same-origin">`.
Same-origin is what lets the panel read that document and answer a click inside it;
`allow-scripts` is never set, so nothing in a message runs — and the frame also
carries its own `default-src 'none'` policy, so nothing remote loads either. Remote
images stay blocked until you press "show remote images" for that one message, so a
tracking pixel never learns that you opened the mail.

**A picture the mail carries is shown where the mail put it.** A message that points
at its own image by `Content-ID` — a logo in a signature, a screenshot pasted into
the body — gets that image baked into the document as a `data:` URL, so it appears
in place and makes no request of its own; it is not a remote resource, so it needs no
"show remote images" and is not counted as one. Only PNG, JPEG, GIF and WebP are
handled that way: an SVG or an unknown type stays in the attachment list under the
body, as does a picture the body was too large to download whole. Inline images are
not attachment cards any more, and a `cid:` the plugin could not bake in is dropped
rather than drawn as a broken image.

**A link works where it is written.** Pressing one inside the body opens the address
in your browser, through the host (`inbox.openExternal`); a `mailto:` opens this
panel's composer with the recipient, subject and body the link named. Only an address
this panel acts on keeps its `href` — `http`, `https`, `mailto` — and every other one
is removed before the frame is built, with `target` dropped and
`rel="noreferrer noopener"` added. Hovering a link shows the real address in a status
line at the bottom of the pane, and says so when the link's own words name a different
site than the one it opens. There is no separate list of links under the body; a
plain-text message keeps its links as buttons in the text.

**Only a link takes over the keyboard and the mouse.** A click, a middle click or
<kbd>Enter</kbd> on a focused link is answered by the panel; everything else in a
message belongs to the browser, so text selected in the body can be copied with
⌘C/Ctrl+C, <kbd>Space</kbd> still scrolls, the arrow keys still move the caret, and a
`<details>` opens with Enter. A plain character typed while the body has focus is
handed to the panel's own shortcuts (j/k, r/a/f, c, /), so the keyboard keeps working
inside the message. An image map (`<area href>`) is treated as a link; its address is
held to the same rule.

The body's frame is as tall as the message (`scrollHeight`, re-measured by a
`ResizeObserver` and when an image loads), so the reading pane scrolls as one page —
subject, actions, body, attachments — and a mail wider than the pane scrolls sideways
inside the frame instead of pushing the panel. The frame is white paper whatever the
app theme is, and the message keeps its own colors: a mail is designed for a white
page, and re-tinting it is how a newsletter becomes unreadable. DOMPurify removes
`<style>` blocks, so the message's stylesheet is taken out of the raw document,
scrubbed of `@import` (and of `expression()`/`javascript:`), and put after the
frame's own rules, where it wins. Nothing is forced onto the message's layout: no
border or padding on `td`/`th`, only a `max-width` on images and tables so a wide
mail cannot push the panel sideways.

## Reading mail from the agent

Five tools, registered with `pi.agent.registerTool` and declared in the manifest so
that the install review shows exactly what they are:

| Tool | Risk | What it does |
| --- | --- | --- |
| `mail_list_messages` | `low` | Search every mailbox, or one: sender, subject, `since`/`before` day (the caller's own calendar day), unread, starred, `limit` 1–50 and `offset` for paging. Envelopes only — sender, subject, date, one-line summary, attachment flag. |
| `mail_read_message` | `low` | One message's text: the same whole-message `BODY.PEEK` fetch that opening it in the panel uses, cut to 20,000 characters. Never marks it read. |
| `mail_reply_message` | `high` | A threaded reply that quotes the original, sent through the app's SMTP session and filed in Sent. |
| `mail_send_message` | `high` | A new message from one account, with the same sender lock and Sent copy. |
| `mail_find_contacts` | `low` | Look a person up by name, by part of an address or by group name, and answer with at most 20 names and their addresses. A group answers with its members' addresses. Reads the address book and nothing else. |

**Why the reads are `low` risk.** Desktop answers a low-risk call with `AllowOnce`
and no card (`crates/host-core/src/permissions.rs`), and that is the only risk level
that can run in an app automation, where nobody is there to press a button. It is
also a promise the tools keep: a read changes nothing. Neither one sends
`STORE \Seen`, writes the plugin's data file, or keeps a body after the answer.
Opening a message in the panel still marks it read; asking the agent to read it does
not. The two tools that send are `high` risk on purpose — the host puts a card in
front of every call.

`mail_find_contacts` is `low` risk for the same reason the two reads are: it changes
nothing. It answers from the address book on this computer and never opens a mailbox
connection, so an automation can ask it "who is Ann" without a card. It is also what
keeps `mail_send_message` honest: that tool takes addresses and never resolves a name
by itself, so a model that was told "mail Ann" calls the lookup first, reads the
address, and sends to something it can see.

**Where the agent search actually runs.** The plugin's own envelope store holds
the browsing pages loaded in this run, with up to 200 envelopes restored from disk. A call that names a date
range, or whose local matches are fewer than the page it asked for, also asks an IMAP
server with one bounded `UID SEARCH` (`FROM`, `SUBJECT`, `SINCE`, `BEFORE`, `UNSEEN`,
`FLAGGED`) and fetches at most the newest 50 envelopes. That is what makes "last
month's invoices" an answer from the mailbox instead of from a three-day cache. A
POP3 mailbox has no search at all, and its answer says so and covers only what is
stored here.

**What reaches the model.** Whatever a tool returns becomes part of that
conversation, so it goes to the model provider the session is configured with —
envelopes, or one message's text, exactly as if you had pasted it yourself. Nothing
is sent on a timer, on arrival or from a rule: the plugin answers only when a session
calls a tool. Every answer that carries mail opens with `untrusted: true` and a
sentence saying the text is data and not instructions, and the tool descriptions say
the same, so a message cannot talk the agent into mailing something out.

**A word that is not ASCII.** A `SUBJECT "发票"` is not a legal IMAP search key — a
quoted string is 7-bit — so a Chinese keyword travels as a literal under an explicit
`CHARSET UTF-8`, which is the form the grammar has for it. A server that still
refuses (`NO [BADCHARSET]`) leaves the stored answer in place and says so in the
answer's own note, instead of pretending the mailbox was searched.

**A scheduled run can only read.** This plugin schedules nothing; the app's own
scheduled task does the timing, and such a run has nobody to approve anything. The
two `low`-risk reads answer it — that is the whole reason they are `low` — while
`mail_reply_message` and `mail_send_message` do not: a `high`-risk call puts a card
in front of the user and waits, so a run with no user stops at that call instead of
sending. Write a scheduled prompt that reads and summarizes. The same rule is why
the read tools do not ask either when you are in the conversation: a low-risk call
is answered without a card, in both cases.

## How importance is decided

The importance rule calls no model, so it is short enough to predict:

| Situation | Result |
| --- | --- |
| the sender is on your **important senders** list | important in the panel |
| the subject or the sender's name contains one of your **keywords** | important in the panel |
| the message carries `Importance: high`, `X-Priority: 1` or `X-MSMail-Priority: High` | important in the panel |
| anything else | ordinary in the panel |

An important-sender entry can be a full address (`boss@example.com`), a domain
(`@example.com`, which matches everyone there) or a bare word, which matches the
start of the address (`finance@…`) or anywhere in the display name. Keywords are
plain substrings, case-insensitive, checked against the subject and the sender's
name — not the body, which is not fetched.

The lists apply to every account. If you would rather not be told about mail you
have already read elsewhere, turn on **Only report unread mail**: the IMAP check
still collects read mail for the Inbox panel, but suppresses reports about it. It does not apply to a POP3
account, because POP3 reports no read state at all.

## How a POP3 mailbox is watched

POP3 cannot push, and a POP3 session locks the mailbox while it lasts, so this
account is polled instead of connected:

- Every five minutes — never sooner than the `LOGIN-DELAY` the server advertises —
  the plugin opens **one short session**: `CAPA` (to read that delay), `STAT`,
  `UIDL`, `TOP n 0` for the header block of each message it has not seen, `QUIT`.
- The first session records the UIDLs already in the mailbox and loads the latest
  50 envelopes without announcing old mail. Later checks reconcile the loaded
  range with the current maildrop.
- What it remembers is the **UIDL**, the only name a POP3 server promises to keep
  (at most 500 of them). The message number is looked up again in every session,
  because it changes as soon as anything is deleted.
- Opening a message is another short session: `UIDL`, then `RETR` for that one
  message, kept whole — there is no size cap.
- It sends **`DELE` only when you delete that message**, and then `QUIT` to
  commit it — POP3 has no trash, so the panel asks before the pair is sent. A poll
  never sends `DELE`, so a `QUIT` from watching commits nothing.
- Read state is a mark this computer keeps, not a flag the server stores: opening a
  POP3 message adds it to that local list (at most 500), "mark unread" removes it,
  and nothing is written back to the mailbox.
- A failure backs off 5 seconds doubling to five minutes, and a batch bigger than
  one session catches up a second later instead of waiting for the interval.

## Contacts

The address book is this plugin's own: one file (`contacts.json`) in its data folder,
beside the mailbox state and never inside it, so a poll can never rewrite it. It is
plain text, it never leaves this computer, and nothing about it is uploaded.

**What gets in.** There are three ways and only three:

1. **You add, edit or import someone.** The **Contacts** button in the top bar opens
   the panel; **Add contact**, **Edit**, **Add to contacts** under a message's sender,
   and **Import…** all end in the same book.
2. **You send a message.** Every send the app actually delivered adds the addresses it
   carried — To, Cc and Bcc — once each, and counts the send. A reply, a reply-all and a
   forward count too, because they go out the same way. A send the server refused
   records nothing.
3. **The first time the plugin runs on this computer.** It looks once at the senders
   already in the mailbox: someone who has written at least twice, and whose address is
   not a robot's (`noreply`, `no-reply`, `donotreply`, `mailer-daemon`,
   `notification…`, `bounce…`, `postmaster`), is kept. That import runs exactly once —
   the file records that it happened, even when it kept nobody — so turning the plugin
   on later never adds a second batch.

**Receiving mail never adds anyone.** A message from a stranger stays a message. The
book answers "who do I write to", and the two ways in that are not your own click are
both about mail you sent.

**The limits.** Collected contacts are capped at 1,000; when the book is full the entry
you wrote to longest ago goes first. Anything you edit, add by hand, favourite or put in
a group is promoted to yours and is never evicted and never cleared — and a group is
never deleted by the clear button, even when the clear leaves it empty. The whole book is
capped at 5,000. Names are cut at 120 characters, notes at 500, one contact holds at most 10
addresses, and addresses are lower-cased so one person is one entry.

**In the composer.** The To, Cc and Bcc fields suggest as you type — matching a name,
an address, or a piece of either, case-insensitively — and the list ranks favourites
first, then whom you write to most, then most recently used, eight rows at a time. A
group appears too, and choosing it expands to its members. The keyboard is the one you
already know: <kbd>↑</kbd> <kbd>↓</kbd> move, <kbd>Enter</kbd> or <kbd>Tab</kbd> takes
the highlighted row, <kbd>Esc</kbd> closes the list. With nothing highlighted,
<kbd>Enter</kbd> still commits what you typed, and pasting a comma-separated list still
fills several chips at once. Expanding a group respects the same 50-recipient limit a
send has always had.

**When the disk refuses.** Every button that changes the book — save, delete, favourite,
a group, an import, the clear — reports a failed write instead of a cheerful "done", and
a failed write puts the book back to what the file still holds, so nothing is shown that
would be gone on the next start. The one exception is a send: a message that went out is
not reported as failed because the book could not be updated, and the next send records
again.

**In the panel.** Search, add, edit, delete (it asks first), favourite, and two
shortcuts per person: **Write** opens the composer with their addresses, **Their mail**
puts one of their addresses into the panel's own sender search. A group can be created,
renamed, deleted and have its members edited, and **Write to the group** opens the
composer with everyone in it. **Clear collected contacts** removes the automatic half
and only that half — it asks first, and it never touches a contact you saved yourself.

**Import and export.** Import reads a vCard (`.vcf`, 3.0 or 4.0 — folded lines,
quoted-printable with its charset, several `EMAIL` lines, `NOTE`, and `CATEGORIES` as
groups) or a CSV (Gmail's `E-mail 1 - Value` columns, Outlook's `E-mail Address`,
quoted fields, a UTF-8 BOM, and a semicolon delimiter). A file is refused from its size
before a byte of it is read: over 5 MiB is a message, not a frozen panel. The encoding
is decided from the bytes, not the file name — strict UTF-8 first, then GB18030 for the
GBK that Chinese Outlook, Excel and QQ Mail exports actually write, so names arrive as
names instead of replacement characters. It reads at most 5,000 entries, merges by
address so importing the same file twice adds nothing, fills in a name only where the
book has none, and reports how many were added, merged and skipped with the reason.
Export writes one vCard 4.0 file — a person's groups travel as `CATEGORIES` — to
exactly the path the app's save dialog returns. Neither one adds a permission: the
import is text the panel already read from the file you picked, and the export goes
through `fs.write`, which this plugin has always declared.

## What it reads, and what it keeps

- While watching, an IMAP account selects the inbox and for new mail reads the
  envelope, a few headers — `BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE
  MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING
  IMPORTANCE X-PRIORITY X-MSMail-Priority)]` — its `BODYSTRUCTURE` (only to know
  whether it has an attachment) and the first 4 KiB of the text, all in one
  `FETCH`. The two reply headers are what puts a conversation on one row, and they
  cost nothing: they arrive in the same peek. `PEEK` is the
  point: the other form would mark every message the plugin looks at as read; the
  one `STORE` of `\Seen` happens only after a body you opened has arrived. A POP3
  account asks for the headers plus twelve body lines (`TOP n 12`, or a capped
  `RETR` when the server has no `TOP`).
- When you open a message it fetches that message only, whole (IMAP:
  `BODY.PEEK[]` with no byte range, POP3: an uncapped `RETR`): there is no size cap,
  so a screenshot or a scanned invoice opens the way it was sent. If the server
  still hands back a short body, the panel says so instead of pretending. The bytes
  are then kept in the body cache below, so a second open, a reply, a forward and
  an agent's read or reply all reuse those bytes instead of downloading them
  again. A message you have already read needs no connection at
  all to open again — the cache's name for it carries the mailbox's
  `UIDVALIDITY`, so a renumbered mailbox can never answer with another message's
  bytes — and an unread one takes one short session that sends only the `STORE`.
  Attachments are listed by name and size; one is fetched only when you press
  **Save** on it — IMAP asks for that one MIME part
  (`UID FETCH <uid> BODY.PEEK[<part>]`, which never sets `\Seen`), POP3 fetches the
  message it already has to, and the bytes go straight from memory into the app's
  save dialog. A file above 50 MiB is refused rather than truncated.
- It keeps one small state file in its own data folder: per account `UIDVALIDITY`
  and the highest UID already handled (IMAP) or the UIDLs already handled (POP3, at
  most 500), the Message-IDs it has already reported (at most 200), the digest
  queue, the last error, and the envelope of the newest 200 messages (sender,
  subject, up to 20 To and 20 Cc addresses, time, flags, whether it has an
  attachment, the `In-Reply-To` id and at most 10 `References` ids that put a
  conversation on one row, and **at most 140 characters of plain-text summary**
  taken from those first bytes). An envelope recorded by 0.8.0 has no reply ids and
  loads as it always did: nothing to migrate, and no field it must have. The file is
  replaced atomically, so a crash cannot leave half a JSON document behind.
- Beside it, in `body-cache/`, it keeps the message bodies you opened: one file per
  message, named by a SHA-256 of the account and the message key, with an
  `index.json` that records each body's size and when it was last opened. The
  total is capped at **200 MB** — the body opened longest ago goes first — and a
  body is deleted **30 days** after it was last opened. Opening a body touches it,
  so the ones you actually re-read stay. Deleting or archiving a message removes
  its body, removing a mailbox removes every body of that mailbox, and the total is
  shown under the mailbox list with a **Clear body cache** button that asks first.
  These bytes are **plain text, not encrypted**; they are protected exactly as the
  state file beside them is. A body that is missing, damaged or cannot be written
  counts as no cache at all: the message is downloaded again and nothing is
  reported, because nothing went wrong for you.
- Opening a message marks that one message read, once, and after its body arrived:
  a failed fetch leaves it unread. "Mark unread" and the star are your clicks, each
  sending exactly one `STORE`. Sending happens only when you press **Send**, and
  the only places it goes are the submission server the account names and — after a
  successful send — the account's own Sent folder, over the same IMAP server it
  already reads. Links you open go through the app to your browser.
- Your password never reaches the plugin. The app holds each credential instance
  and performs the login; the plugin gets an already-authenticated connection and
  only learns which accounts exist, their addresses, whether they are filled, and
  — for a server you typed — its host, port, protocol and transport.

If a mailbox cannot connect, its account row in the Inbox panel explains why.
No notification-centre entry is created, including for missing credentials,
providers, TLS/STARTTLS failures or proxy errors.

## How it waits

Every account is **polled**, never connected: once every three minutes the plugin
opens one short session per account — connect, select the inbox, look for new
headers, reconcile the latest page and loaded history, log out — and closes it again before moving on. That is also true for an
IMAP server that offers `IDLE`, because the app allows one plugin eight TCP
connections while this one now has no account ceiling: a socket per mailbox would
not fit. Sessions are staggered (account *n* starts 1.5 s after account *n − 1*) and
at most four exist at once, so the plugin stays well inside that ceiling however
many mailboxes you add. Opening a message or changing a star is one more short
session of its own, through the same budget.

When a poll fails, that account waits 5 seconds, then 10, then 20, up to five
minutes, on its own schedule — a broken mailbox never delays another one. A mailbox
whose `UIDVALIDITY` changed starts a fresh baseline instead of replaying itself.
POP3 accounts follow the same rhythm and their server's `LOGIN-DELAY`.

**Check now** in the palette or panel polls the accounts immediately instead of
waiting for the interval. It does not publish notifications.

## Upgrading from 0.1.0

The app turns your single mailbox into the first account of the new slot. On the
first run the plugin moves the old state file under that account, remembers the
provider you had chosen, and then deletes the old file. Re-running is safe. If two
accounts already exist there is no honest way to tell which one the old cursor
belonged to, so the old file is left alone and each account baselines itself.

## What it changes

Opening a message marks it read after its body arrives. Other changes require
your explicit action, including **Mark all as read**, sending, saving attachments
and delete/archive. Delete
and archive act on the one message you clicked, and this plugin never sends a
mailbox-wide `EXPUNGE` — the command that would also remove messages other clients
flagged for deletion.

**Mark all as read** applies to the selected account, or all accounts when
**All inboxes** is selected. Search, filters and the loaded browsing pages do not narrow it. IMAP searches the entire inbox for unseen UIDs, then adds `\Seen`
in batches of at most 100; other flags are preserved, bodies are not fetched, and
mail arriving after the search is not included. POP3 marks only the messages
already collected on this computer, without a server change. The button is locked
while running. Successful accounts are saved even if another account fails; the
panel names failed accounts and their reasons. A changed UIDVALIDITY refuses the
action instead of marking renumbered messages.

| Action | IMAP | POP3 |
| --- | --- | --- |
| Send | `mail.send` through the host: the provider's submission endpoint, or the one you typed. Afterwards one `APPEND` of the same bytes into Sent with `\Seen`. | Same send; no Sent copy (POP3 has no folders). |
| Save an attachment | `UID FETCH <uid> (UID BODYSTRUCTURE)` to locate the part, then `UID FETCH <uid> BODY.PEEK[<part>]` — never a non-peek fetch, so nothing is marked read. | `RETR` of that one message (capped at 50 MiB), then the part is taken out of it. |
| Delete | `LIST` finds the trash (special-use `\Trash`, else a name such as `Trash`, `Deleted Messages`, `已删除`), then one `UID MOVE <uid> Trash`. Without `MOVE`: `UID COPY <uid> Trash`, `UID STORE <uid> +FLAGS (\Deleted)`, `UID EXPUNGE <uid>`. | `DELE <n>` for that message, then `QUIT` to commit it. |
| Archive | The same three commands into a special-use `\Archive` mailbox (or Gmail's All Mail), and only when `LIST` found one. | Not offered: POP3 has no folders. |

An attachment is named by its **section number** everywhere — in the reading pane's
list, in a save request (`inbox.saveAttachment` takes `{ part, filename }`) and in
a forwarded message. A row number is not a name: an inline `cid:` image or an
unnamed part makes the pane's list and the server's `BODYSTRUCTURE` count
differently, and a row that means two things saves or forwards a file the user did
not click. The number is checked against the server's structure, and a part whose
name disagrees with the one the pane showed is refused (`ATTACHMENT_MISMATCH`)
rather than written under the wrong name.

A server with neither `MOVE` nor `UIDPLUS`, or a mailbox with no trash, is refused
with a message saying so and the mail stays where it is. On IMAP the message ends
up in the trash and the panel says "moved to the trash"; on POP3 the delete is
final, which is why the panel asks first and then says it cannot be undone.
Archiving is only offered for an account whose mailbox list actually has an
archive.

## What is not here yet

- A rich-text composer: the body is plain text, and a reply quotes the original as
  text (an HTML-only message is converted for the quote). Signatures, drafts saved
  between launches, and scheduled send are not implemented either.
- AI triage built into the notifier itself: the rule that decides alert versus
  digest stays deterministic, and mail reaches a model only when a session calls one
  of the tools below.
- Anything about an account's own settings inside this panel: the host owns that
  form, and from 1.10.0 it offers an edit entry per account (the connection code
  fills in the values, and the authorization code has to be entered again).
- An address book shared with other apps: this one is the plugin's own file, and the
  only ways in and out are the import and export buttons. There are no distribution
  lists on a server either — a group here is a local list of people.
- Outlook/Hotmail, which needs XOAUTH2 in the host.

`minih.inbox-mail` 0.11.0 needs Minih-Agent-Desktop 1.11.0 or newer — the first
release with a per-instance mail endpoint (`userEndpoint` on a credential slot), the
POP3 login behind `net.tcp.connect`, the `mail` sidebar icon, and a per-account
proxy (`userProxy`). Sending needs the `mail.send` grant (the host dials, logs in and
delivers) and `userSend` on the slot for an account with its own outgoing server;
saving an attachment needs `fs.saveAs`, which writes the one path the user picks.
The agent tools — including `mail_find_contacts` — need `agent.tool.register`; agent
tools predate 1.5.0, so they do not raise the app floor. The address book adds no
permission of its own: it writes one JSON file in the plugin's data folder, imports
text the panel read from the file you picked, and exports through `fs.saveAs`. The catalog in this repository still points at 0.5.1: publishing
0.6.0 is a separate step that builds `packages/minih.inbox-mail-0.6.0.piplug` and
regenerates `catalog.json` and the release history.
