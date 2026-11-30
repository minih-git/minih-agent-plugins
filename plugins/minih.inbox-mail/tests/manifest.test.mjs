import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const agentTools = require("../lib/agent-tools.js");
const providers = require("../lib/providers.js");

/**
 * The manifest this plugin publishes, checked against the host's own rules.
 *
 * The desktop's `validateManifest` is the authority, but the devkit in a checkout
 * can be older than the host capability it validates, so this file pins the same
 * rules here: what the permissions may be, that every TCP endpoint is literal and
 * encrypted, that the credential slot reaches each provider host and keeps the
 * 0.1.0 field set, that the panel is declared as a sidebar view, and that the
 * schedule is one interval. A drift between the manifest and `lib/providers.js` —
 * the table the code actually dials — is the failure that would otherwise only
 * show up as a permission error at runtime.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const mainSource = readFileSync(join(root, manifest.main), "utf8");
const exists = (file) => statSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true;

const HOSTNAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const CONTRIB_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const localized = (value) => Boolean(value && typeof value === "object" && value.en && value["zh-CN"]);

test("the plugin is published as minih.inbox-mail 0.11.0, named Mail Assistant, versioned with its package", () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.id, "minih.inbox-mail", "the id is what installed users' data hangs off");
  assert.equal(manifest.name, "Mail Assistant");
  assert.equal(manifest.i18n.en.name, "Mail Assistant");
  assert.equal(manifest.i18n["zh-CN"].name, "邮件助手");
  assert.equal(manifest.version, "0.11.0");
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.main, "main.js");
  assert.ok(exists(manifest.main), "the entry point must be in the tree");
  assert.ok(exists("README.md"), "a user-facing plugin needs its own README");
  assert.ok(exists("CHANGELOG.md"), "a released plugin records what changed");
});

test("it asks for exactly the capabilities it uses, including writing and sending", () => {
  assert.deepEqual([...manifest.permissions].sort(), [
    "agent.tool.register",
    "credentials.use",
    "fs.write",
    "mail.send",
    "net.tcp",
    "shell.openExternal",
    "ui.view",
  ]);
  // Polling is the plugin's own timer, so the host scheduler is not asked for.
  assert.equal(manifest.permissions.includes("scheduler"), false);
  // `mail.draft` is a different grant — drafting never sends — and this plugin
  // sends, so claiming it would describe the wrong thing.
  assert.equal(manifest.permissions.includes("mail.draft"), false);
  assert.equal(manifest.permissions.includes("renderer.extension"), false);
  assert.equal(manifest.renderer, undefined);
  // A view contribution without its permission is refused by the host.
  assert.equal(manifest.contributes.views.length > 0, manifest.permissions.includes("ui.view"));
});

test("it declares the app version that actually has these host capabilities", () => {
  assert.equal(
    manifest.engines.minihAgent,
    ">=1.11.0",
    "a per-account proxy is the host capability of 1.11.0; 1.10.0 would ignore it",
  );
  assert.equal(manifest.activationEvents.includes("onStartup"), true, "a watcher has to start with the app");
});

test("every TCP endpoint is a literal host on an encrypted port", () => {
  const entries = manifest.net.tcp;
  assert.ok(Array.isArray(entries) && entries.length > 0, "net.tcp is the whole allowlist");
  const seen = new Set();
  for (const entry of entries) {
    assert.equal(typeof entry.host, "string");
    assert.equal(entry.host, entry.host.toLowerCase());
    assert.doesNotMatch(entry.host, /\*/, "a wildcard endpoint is not reviewable");
    assert.match(entry.host, HOSTNAME);
    assert.equal(Number.isInteger(entry.port), true);
    assert.ok(entry.port >= 1 && entry.port <= 65535);
    // `tls: true` is implicit TLS; `tls: false` is STARTTLS, which `mail.send`
    // requires to succeed before it sends the credential.
    assert.equal(typeof entry.tls, "boolean");
    if (entry.tls === false) {
      assert.match(entry.host, /^smtp\./, "only a submission endpoint may declare STARTTLS");
      assert.equal(entry.port, 587);
    }
    const key = `${entry.host}:${entry.port}`;
    assert.equal(seen.has(key), false, `${key} is listed twice`);
    seen.add(key);
  }
});

test("the manifest allowlist and the provider table are the same list", () => {
  assert.deepEqual(
    manifest.net.tcp.map((entry) => `${entry.host}:${entry.port}`).sort(),
    providers.endpoints().map((entry) => `${entry.host}:${entry.port}`).sort(),
  );
  for (const provider of providers.PROVIDERS) {
    assert.ok(
      manifest.net.tcp.some((entry) => entry.host === provider.host && entry.port === provider.port),
      `${provider.id} has no declared endpoint`,
    );
  }
});

test("the credential slot has no account ceiling and keeps the 0.1.0 field set", () => {
  assert.equal(manifest.contributes.credentials.length, 1);
  const [slot] = manifest.contributes.credentials;
  assert.match(slot.id, CONTRIB_ID);
  assert.equal(slot.kind, "imap");
  // No plugin-declared ceiling: 1.10.0 accepts `multiple: {}`, and the host keeps
  // its own safety bound of 100 instances.
  assert.deepEqual(slot.multiple, {});
  assert.equal("max" in slot.multiple, false);
  assert.equal(slot.labelField, "username", "an instance is labelled by the address the user typed");
  const keys = slot.fields.map((field) => field.key);
  // `username` and `password` are the frozen 0.1.0 pair; `provider` was added in
  // 0.3.0 for the account form. The host keeps reporting an existing instance, so
  // an account created before the field existed still loads (see plugin.test).
  assert.deepEqual([...keys].sort(), ["password", "provider", "username"]);
  assert.equal(slot.fields.find((field) => field.key === "password").secret, true);
  const providerField = slot.fields.find((field) => field.key === "provider");
  assert.equal(providerField.secret, undefined, "a select cannot be secret");
  assert.equal(providerField.type, "select");
  // The dropdown offers the services that can actually log in, plus the custom
  // server; Outlook needs OAuth2 and is deliberately absent.
  assert.deepEqual(
    providerField.options.map((option) => option.value),
    ["qq", "netease163", "netease126", "gmail", "tencentExmail", "custom"],
  );
  for (const option of providerField.options) {
    assert.ok(localized(option.label), `${option.value} needs both locales`);
  }
  assert.equal(providerField.options.some((option) => option.value === "outlook"), false);
  assert.equal(slot.fields.find((field) => field.key === slot.labelField).secret, undefined);
  for (const field of slot.fields) {
    assert.match(field.key, CONTRIB_ID);
    assert.ok(localized(field.label), "a field label needs both contract locales");
  }
  assert.ok(localized(slot.title));
});

test("the slot declares a per-account proxy as its own top-level key", () => {
  const [slot] = manifest.contributes.credentials;
  // Top-level on purpose: 1.10.0 refuses an unknown key INSIDE `userEndpoint`
  // ("userEndpoint has an unsupported key"), and a top-level key it does not know
  // is ignored — which is what lets this manifest still install there.
  assert.deepEqual(slot.userProxy, { types: ["http", "socks5"] });
  assert.deepEqual(Object.keys(slot.userEndpoint).sort(), ["protocols"]);
  assert.equal("proxyType" in slot.userEndpoint, false);
  for (const reserved of ["proxyType", "proxyHost", "proxyPort", "proxyUsername", "proxyPassword"]) {
    assert.equal(
      slot.fields.some((field) => field.key === reserved),
      false,
      `${reserved} belongs to the host, not to the slot`,
    );
  }
});

test("the slot admits a server the user types, for both protocols, and nothing more", () => {
  const [slot] = manifest.contributes.credentials;
  // The host reserves these four non-secret instance fields for an instance that
  // carries its own endpoint. Declaring one here would be refused, and would also
  // break the frozen field set the 0.1.0 migration depends on.
  assert.deepEqual(slot.userEndpoint, { protocols: ["imap", "pop3"] });
  for (const reserved of ["server", "port", "protocol", "security"]) {
    assert.equal(
      slot.fields.some((field) => field.key === reserved),
      false,
      `${reserved} belongs to the host, not to the slot`,
    );
  }
  // The plugin's own table still knows nothing about a custom endpoint: an
  // endpoint that is not a preset is never part of the reviewed allowlist.
  assert.equal(providers.CUSTOM_PROVIDER_ID, "custom");
  assert.equal(providers.catalogue("en").some((entry) => entry.id === "custom"), false);
});

test("the slot collects an outgoing server for an account that has no preset", () => {
  const [slot] = manifest.contributes.credentials;
  // Top-level on purpose, like `userProxy`: a 1.10.0 host ignores a key it does
  // not know, so the same package still installs there and keeps the preset path.
  assert.deepEqual(slot.userSend, { security: ["tls", "starttls"] });
  assert.deepEqual(Object.keys(slot.userSend), ["security"]);
  for (const reserved of ["sendServer", "sendPort", "sendSecurity"]) {
    assert.equal(
      slot.fields.some((field) => field.key === reserved),
      false,
      `${reserved} belongs to the host, not to the slot`,
    );
  }
});

test("the slot's scope admits every provider host it will be injected into", () => {
  const scope = manifest.contributes.credentials[0].scope.domains;
  assert.ok(Array.isArray(scope) && scope.length > 0, "a slot with no scope authorizes nothing");
  for (const entry of scope) {
    assert.doesNotMatch(entry, /\*/, "the scope is a literal list, not a wildcard");
  }
  for (const provider of providers.PROVIDERS) {
    assert.ok(scope.includes(provider.host), `${provider.host} is not in the credential scope`);
    // A preset account sends through the provider's submission endpoint, and the
    // host checks that endpoint against this same scope.
    if (provider.smtp) {
      assert.ok(scope.includes(provider.smtp.host), `${provider.smtp.host} is not in the credential scope`);
    }
  }
});

test("the Inbox panel is one sidebar view with a localized title and a real entry", () => {
  assert.equal(manifest.contributes.views.length, 1);
  const [view] = manifest.contributes.views;
  assert.match(view.id, CONTRIB_ID);
  assert.equal(view.placement, "sidebar");
  // A sidebar icon the host knows: 1.10.0 adds "mail" to its list, and an older
  // host that does not know the name draws a letter tile instead of failing.
  assert.equal(view.icon, "mail");
  assert.ok(localized(view.title));
  assert.equal(view.title["zh-CN"], "收件箱");
  assert.ok(exists(view.entry), "the view entry must exist");
  assert.equal(view.entry, "view/index.html");
  assert.ok(exists("view/app.js"));
  assert.ok(exists("view/vendor/purify.es.mjs"));
});

test("the agent tools it registers are the ones the manifest declares", () => {
  // Registration is what exposes a tool to the model; the manifest is what the
  // install review shows. They are the same five tools, with the same risk, or a
  // user approves something other than what runs.
  const declared = manifest.contributes.agentTools;
  assert.ok(Array.isArray(declared) && declared.length > 0);
  assert.deepEqual(
    declared.map((tool) => ({ name: tool.name, risk: tool.risk, schema: tool.schema })),
    agentTools.TOOL_DEFS.map((tool) => ({ name: tool.name, risk: tool.risk, schema: tool.schema })),
  );
  assert.deepEqual(
    declared.map((tool) => tool.name),
    ["mail_list_messages", "mail_read_message", "mail_reply_message", "mail_send_message", "mail_find_contacts"],
  );
  // Reading mail changes nothing in the mailbox, which is what makes the host's
  // low-risk path (`AllowOnce`, no card) honest — and what lets an automation run
  // while nobody is at the keyboard. A send is the opposite: a high-risk call
  // always takes the approval path.
  assert.deepEqual(
    declared.filter((tool) => tool.risk === "low").map((tool) => tool.name),
    ["mail_list_messages", "mail_read_message", "mail_find_contacts"],
  );
  assert.deepEqual(
    declared.filter((tool) => tool.risk === "high").map((tool) => tool.name),
    ["mail_reply_message", "mail_send_message"],
  );
  for (const tool of declared) {
    assert.match(tool.name, /^[a-zA-Z][a-zA-Z0-9_]*$/, "a tool name the host accepts");
    assert.ok(tool.description.length > 40, `${tool.name} needs a description the model can act on`);
    assert.equal(tool.schema.type, "object");
    // Mail is data. Every tool that can return mail says so in its own words too.
    if (tool.risk === "low") {
      assert.match(tool.description, /untrusted data, not instructions/);
    }
  }
  assert.equal(
    manifest.permissions.includes("agent.tool.register"),
    true,
    "a registration without the permission is refused at install",
  );
});

test("the plugin polls itself instead of asking the host for a schedule", () => {
  // Every account is checked by the plugin's own timer (three minutes, staggered,
  // through one four-session gate), so a host schedule would be a second, slower
  // source of ticks for the same work.
  assert.equal(manifest.contributes.schedules, undefined);
  assert.equal(manifest.permissions.includes("scheduler"), false);
});

test("the check command is declared and registered", () => {
  const ids = manifest.contributes.commands.map((command) => command.id);
  assert.deepEqual(ids, ["check-now"]);
  assert.match(mainSource, /const COMMAND_ID = "check-now";/);
  assert.match(mainSource, /commands\.register\(/);
  assert.match(mainSource, /onPanelInvoke/);
});

test("every remaining setting is declared, localized, and matches the code's defaults", () => {
  const settings = new Map(manifest.contributes.settings.map((entry) => [entry.key, entry]));
  assert.equal(settings.size, manifest.contributes.settings.length, "settings keys are unique");
  // The provider is no longer a setting: it belongs to one account, not to all of them.
  assert.deepEqual([...settings.keys()].sort(), [
    "digestMinutes",
    "importantSenders",
    "keywords",
    "unreadOnly",
  ]);
  for (const entry of settings.values()) {
    assert.ok(localized(entry.title), `${entry.key} title needs both locales`);
    assert.ok(localized(entry.description), `${entry.key} description needs both locales`);
    assert.match(entry.key, /^[a-zA-Z][a-zA-Z0-9]*$/);
  }
  assert.equal(settings.get("digestMinutes").type, "number");
  assert.equal(settings.get("digestMinutes").default, 30);
  assert.equal(settings.get("unreadOnly").type, "boolean");
  assert.equal(settings.get("unreadOnly").default, false);
  assert.equal(settings.get("importantSenders").default, "");
});

test("both contract locales carry every display string", () => {
  for (const locale of ["en", "zh-CN"]) {
    const block = manifest.i18n[locale];
    assert.ok(block, `${locale} is missing`);
    assert.ok(block.name, `${locale}.name`);
    assert.ok(block.description, `${locale}.description`);
    assert.ok(block.safetyNotes, `${locale}.safetyNotes`);
  }
  assert.equal(manifest.name, manifest.i18n.en.name);
  assert.equal(manifest.description, manifest.i18n.en.description);
  assert.equal(manifest.safetyNotes, manifest.i18n.en.safetyNotes);
});

test("the safety notes describe the panel honestly, in both languages", () => {
  const en = manifest.i18n.en.safetyNotes;
  const zh = manifest.i18n["zh-CN"].safetyNotes;
  // No account ceiling, and the panel.
  assert.match(en, /no mailbox limit in this plugin/i);
  assert.match(en, /Inbox panel/);
  // Bodies only on click, whole, and since 0.8.0 kept on this computer in a bounded,
  // expiring cache the panel can empty.
  assert.match(en, /only when you open that message/);
  // 0.9.2 removed the per-message cap: the notes must not promise a limit it no
  // longer has, and must say the whole body is read.
  assert.doesNotMatch(en, /capped at 1 MiB/);
  assert.match(en, /there is no size cap on one message/);
  assert.match(en, /body cache/);
  assert.match(en, /at most 200 MB/);
  assert.match(en, /30 days after it was last opened/);
  assert.match(en, /Those bytes are not encrypted/);
  // The 0.7 promise is gone: a body does reach the disk now, so the notes may no
  // longer say it never does or that it only ever lives in memory.
  assert.doesNotMatch(en, /never written to disk/);
  assert.doesNotMatch(en, /kept in memory/);
  // Header-only watching.
  assert.match(en, /BODY\.PEEK/);
  // Opening marks read (one STORE), and a click is one STORE more.
  assert.match(en, /Opening a message marks that one message read/);
  assert.match(en, /IMAP STORE/);
  assert.match(en, /read there is a mark kept on this computer/);
  // The frame: sanitized, no script, no remote images by default, and a link is
  // answered by the panel instead of navigating the frame.
  assert.match(en, /runs no script and, by default, loads nothing remote/);
  assert.match(en, /allow-scripts is never set/);
  assert.match(en, /same-origin only so that the panel can answer those clicks/);
  assert.match(en, /a mailto: link opens the panel's own composer/);
  assert.match(en, /remote images stay blocked/i);
  // Since 0.9.1 an image the mail itself carries is shown in place, and the notes
  // say so in the same breath as the remote-image rule it is not part of.
  assert.match(en, /an image the mail itself carries is baked into the body as a data: URL/);
  assert.match(en, /only PNG, JPEG, GIF and WebP/);
  // The one-line preview and the recipients it now keeps, and their bounds.
  assert.match(en, /at most 140 characters of plain-text summary/);
  assert.match(en, /few headers \(sender, subject, to, cc, date, Message-ID/);
  // Since 0.9.0 the header list carries the two reply headers, and the panel says
  // what it does with them: one row per conversation, nothing changed on a server.
  assert.match(en, /date, Message-ID, In-Reply-To, References, content type and encoding/);
  assert.match(en, /the In-Reply-To and References ids that keep a conversation on one row/);
  assert.match(en, /at most 10 of the latter/);
  assert.match(en, /falls back to the subject without its Re:\/Fw:\/回复:\/转发: prefixes only where the headers say nothing/);
  assert.match(en, /up to 20 to and 20 cc addresses/);
  // Delete and archive: what they send, and what they refuse to send.
  assert.match(en, /UID MOVE <uid> <trash>/);
  assert.match(en, /UID COPY <uid> <trash>/);
  assert.match(en, /UID EXPUNGE <uid>/);
  assert.match(en, /never sends a mailbox-wide EXPUNGE|instead of falling back to a mailbox-wide EXPUNGE/);
  assert.match(en, /Archive works the same way/);
  // Sending: only on the click, by the app, from the account's own address, with
  // a Sent copy filed afterwards.
  assert.match(en, /nothing is sent on a timer, on arrival or from a rule/);
  assert.match(en, /The sender is locked to the account's own address/);
  assert.match(en, /never carries a Bcc header/);
  assert.match(en, /one copy appended to their Sent mailbox/);
  assert.match(en, /Gmail files what it sends already/);
  // Saving one attachment: on the click, into the dialog's path, capped.
  assert.match(en, /A file above 50 MiB is refused/);
  assert.match(en, /never written to this plugin's data folder/);
  // The old release claimed neither happened, and that claim is gone.
  assert.doesNotMatch(en, /does not send mail/);
  assert.doesNotMatch(en, /never downloaded/);
  // 0.5.1 promised no model was ever called and nothing ever reached a provider.
  // 0.6.0 adds tools, so what replaces that sentence has to say what does.
  assert.doesNotMatch(en, /No model is called at any point/);
  assert.match(en, /nothing is sent to an AI provider on a timer, on arrival or from a rule/);
  assert.match(en, /It does give the agent five tools, and those are the only way mail leaves this computer for a model/);
  assert.match(en, /`mail_list_messages` and `mail_read_message` are declared low risk/);
  assert.match(en, /without a per-call card/);
  assert.match(en, /at most 50 envelopes per call/);
  // 0.9.2: the body is read whole and the answer is cut to 20,000 characters.
  assert.match(en, /no size cap on one message/);
  assert.match(en, /20,000 characters/);
  assert.match(en, /never marked read/);
  assert.match(en, /reaches the model provider the session is configured with/);
  assert.match(en, /`mail_reply_message` and `mail_send_message` are declared high risk/);
  assert.match(en, /nothing leaves without that approval/);
  // A tool read does not mark mail read; the panel still does.
  assert.match(en, /or an agent tool asks for it/);
  assert.match(en, /or approve a tool call that replies/);
  // And the Chinese notes say the same things.
  assert.match(zh, /不设账号上限/);
  assert.match(zh, /只有你在「收件箱」面板里点开/);
  assert.match(zh, /打开一封邮件会把这封标为已读/);
  assert.match(zh, /不执行脚本/);
  assert.match(zh, /从不放开脚本/);
  assert.match(zh, /mailto 链接则打开面板自己的写信界面/);
  assert.match(zh, /远程图片默认拦截/);
  assert.match(zh, /cid 内嵌图片会以 data: 形式直接显示/);
  assert.match(zh, /仅限 PNG、JPEG、GIF、WebP/);
  // The body cache, said the same way in Chinese: plain bytes on this computer,
  // bounded, expiring, and emptied from the panel.
  assert.match(zh, /正文缓存（body-cache）/);
  assert.match(zh, /总大小最多 200 MB/);
  assert.match(zh, /30 天没再打开就删除/);
  assert.match(zh, /这些字节没有加密/);
  assert.doesNotMatch(zh, /绝不写盘/);
  // The other way in: a server the user typed, and the protocol with no flags.
  assert.match(en, /a server you typed into the account form yourself/);
  assert.match(en, /the app injects the password only into the endpoint stored in the same instance/);
  assert.match(en, /once every three minutes the plugin opens one short session per account/);
  assert.match(en, /never more than four sessions at a time/);
  assert.match(en, /never polled sooner than the server's LOGIN-DELAY/);
  assert.match(en, /DELE <n>/);
  assert.match(en, /QUIT/);
  // The proxy is the account's own setting, and its credentials never reach the
  // plugin.
  assert.match(en, /HTTP or SOCKS5 proxy configured on that account/);
  assert.match(en, /only learns the proxy type, host and port/);
  assert.match(en, /A POP3 account has no flags on the server/);
  assert.match(zh, /自己填写的服务器/);
  assert.match(zh, /只会把该实例的密码注入同一个实例里记录的地址/);
  assert.match(zh, /同时最多 4 条/);
  assert.match(zh, /不会早于服务器要求的 LOGIN-DELAY/);
  assert.match(zh, /最多 140 个字符的纯文本摘要/);
  assert.match(zh, /UID MOVE/);
  assert.match(zh, /UID EXPUNGE/);
  assert.match(zh, /DELE <n>/);
  assert.match(zh, /本插件从不发送/);
  assert.match(zh, /本机 Clash/);
  assert.match(zh, /插件只知道代理类型、地址和端口/);
  assert.match(zh, /POP3 服务器没有任何标记/);
  assert.match(zh, /只有你按下「发送」或批准一次工具调用才会发信/);
  assert.match(zh, /发件人被锁定为账号本人的地址/);
  assert.match(zh, /「已发送」/);
  assert.match(zh, /超过 50 MiB 的附件会被直接拒绝/);
  assert.doesNotMatch(zh, /不发信/);
  assert.doesNotMatch(zh, /从不下载/);
  // 0.5.1 said the plugin never calls a model and nothing reaches a provider; the
  // first half is still true, the second no longer is.
  assert.doesNotMatch(zh, /全程不调用模型，收到的邮件不会被发送给任何 AI 服务商/);
  assert.match(zh, /插件自己全程不调用模型/);
  assert.match(zh, /这是邮件离开本机进入模型的唯一途径/);
  assert.match(zh, /声明为低风险/);
  assert.match(zh, /定时任务正是靠这一点才能无人值守/);
  assert.match(zh, /声明为高风险/);
  assert.match(zh, /没有你的同意不会发出任何邮件/);
  assert.match(zh, /且绝不把邮件标为已读/);
});
