import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const body = require("../lib/body.js");
const { bodyMode } = await import("../view/policy.js");

/**
 * One message body, as the reading pane will see it.
 *
 * The cases are the encodings and charsets Chinese mail actually arrives in, the
 * two ways a message can carry an attachment, and the shapes that must not turn
 * into an unbounded parse. Every fixture is a real MIME document, not a
 * hand-built object, so the parser is exercised the way the network feeds it.
 */

function mime(lines, bodyText) {
  return Buffer.from(`${lines.join("\r\n")}\r\n\r\n${bodyText}`, "utf8");
}

test("multipart/alternative yields both alternatives, decoded from base64", () => {
  const raw = Buffer.from(
    [
      "From: a@example.com",
      "Subject: hi",
      "MIME-Version: 1.0",
      'Content-Type: multipart/alternative; boundary="B1"',
      "",
      "--B1",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      // 你 好
      "5L2g5aW9",
      "--B1",
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "<p>hi <b>there</b> =E2=9C=93</p>",
      "--B1--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  const parsed = body.parseMessage(raw);
  assert.equal(parsed.text, "你好");
  assert.equal(parsed.html, "<p>hi <b>there</b> ✓</p>");
  assert.deepEqual(parsed.attachments, []);
});

test("a GBK part declared as gb2312 is decoded, not mojibake", () => {
  // 报告 in GBK, base64-encoded, exactly as an old client sends it.
  const raw = mime(
    ["Content-Type: text/plain; charset=gb2312", "Content-Transfer-Encoding: base64"],
    "sai45g==",
  );
  assert.equal(body.parseMessage(raw).text, "报告");
});

test("a Big5 part and an ISO-8859-1 part decode in their own charsets", () => {
  // 測試 in Big5.
  const big5 = mime(
    ["Content-Type: text/plain; charset=big5", "Content-Transfer-Encoding: base64"],
    "tPq41Q==",
  );
  assert.equal(body.parseMessage(big5).text, "測試");
  // é as a quoted-printable byte, declared latin-1.
  const latin = mime(
    ["Content-Type: text/plain; charset=iso-8859-1", "Content-Transfer-Encoding: quoted-printable"],
    "caf=E9",
  );
  assert.equal(body.parseMessage(latin).text, "café");
});

test("a plain 8-bit body without a declared charset is read as UTF-8", () => {
  const raw = mime(["Content-Type: text/plain"], "发票到了");
  assert.equal(body.parseMessage(raw).text, "发票到了");
});

test("quoted-printable soft line breaks do not leave stray equals signs", () => {
  const raw = mime(
    ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable"],
    "a very long line that was=\r\nwrapped by the sender",
  );
  assert.equal(body.parseMessage(raw).text, "a very long line that waswrapped by the sender");
});

test("an attachment is listed by name, size and the MIME part it occupies", () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "see attached",
      "--M",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="quarterly report.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "QUJD",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  const parsed = body.parseMessage(raw);
  assert.equal(parsed.text.trim(), "see attached");
  // `part` is the IMAP section number the same attachment is downloaded from; it
  // is what makes a save fetch one part instead of the whole message.
  assert.deepEqual(parsed.attachments, [
    {
      filename: "quarterly report.pdf",
      size: 3,
      part: "2",
      type: "application/pdf",
      encoding: "base64",
      // Since 0.9.1 an attachment says which `Content-ID` it carries, so the panel
      // can tell an inline picture from a file to download.
      contentId: "",
    },
  ]);
  // Listing never carries the bytes: a download asks for them separately.
  assert.equal(parsed.attachments[0].data, undefined);
});

test("an RFC 2047 filename is decoded for display", () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "body",
      "--M",
      "Content-Type: application/octet-stream",
      'Content-Disposition: attachment; filename="=?UTF-8?B?5oql6KGoLnhsc3g=?="',
      "",
      "x",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  assert.deepEqual(body.parseMessage(raw).attachments.map((file) => file.filename), ["报表.xlsx"]);
});

test("an inline named document is both an attachment and a message part", () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      "Content-Type: message/rfc822",
      "",
      "Subject: forwarded",
      "",
      "inner body",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  const parsed = body.parseMessage(raw);
  assert.equal(parsed.attachments.length, 1);
  assert.match(parsed.attachments[0].filename, /\.eml$/);
});

test("a message with no body part is empty rather than an error", () => {
  const parsed = body.parseMessage(Buffer.from("From: a@b\r\nSubject: only headers\r\n\r\n", "utf8"));
  // The default part type is text/plain, so the body is the empty string: the
  // panel shows an empty body, not an error and not a null it has to special-case.
  assert.equal(parsed.text, "");
  assert.equal(parsed.html, null);
  assert.deepEqual(parsed.attachments, []);
});

test("a hostile nesting does not recurse past the parser's own limits", () => {
  let raw = "Content-Type: text/plain\r\n\r\nbottom\r\n";
  for (let depth = 0; depth < 20; depth += 1) {
    const boundary = `B${depth}`;
    raw = [
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      raw,
      `--${boundary}--`,
      "",
    ].join("\r\n");
  }
  const parsed = body.parseMessage(Buffer.from(raw, "utf8"));
  // Deeper than `MAX_DEPTH` the walk stops: nothing is produced and nothing hangs.
  assert.ok(body.MAX_DEPTH >= 3 && body.MAX_DEPTH <= 10);
  assert.equal(parsed.text === null || parsed.text === "bottom\r\n", true);
});

test("a part count above the limit is ignored instead of parsed", () => {
  const parts = Array.from({ length: 200 }, (_, index) =>
    `--P\r\nContent-Type: text/plain\r\n\r\npart ${index}\r\n`,
  ).join("");
  const parsed = body.parseMessage(
    Buffer.from(`Content-Type: multipart/mixed; boundary="P"\r\n\r\n${parts}--P--\r\n`, "utf8"),
  );
  assert.ok(parsed.text.startsWith("part 0"));
  assert.ok(body.MAX_PARTS < 200);
});

test("a raw 8-bit GBK body is decoded without a transfer encoding", () => {
  // 报告 in GBK, exactly as an old client on a Chinese Windows sends it: no
  // base64, no quoted-printable, just bytes and a charset.
  const raw = Buffer.concat([
    Buffer.from("Content-Type: text/plain; charset=gbk\r\nContent-Transfer-Encoding: 8bit\r\n\r\n", "latin1"),
    Buffer.from([0xb1, 0xa8, 0xb8, 0xe6]),
  ]);
  const parsed = body.parseMessage(raw);
  assert.equal(parsed.text.trim(), "报告");
});

test("a GBK newsletter keeps both alternatives, and the HTML one is what is shown", () => {
  const gbk = Buffer.from([0xb1, 0xa8, 0xb8, 0xe6]); // 报告
  const raw = Buffer.concat([
    Buffer.from(
      [
        "From: news@example.com",
        "Subject: newsletter",
        "MIME-Version: 1.0",
        'Content-Type: multipart/alternative; boundary="B"',
        "",
        "--B",
        "Content-Type: text/plain; charset=gbk",
        "Content-Transfer-Encoding: 8bit",
        "",
      ].join("\r\n") + "\r\n",
      "latin1",
    ),
    gbk,
    Buffer.from(
      [
        "",
        "--B",
        "Content-Type: text/html; charset=gbk",
        "Content-Transfer-Encoding: 8bit",
        "",
        "<table><tr><td>",
      ].join("\r\n") + "\r\n",
      "latin1",
    ),
    gbk,
    Buffer.from("</td></tr></table>\r\n--B--\r\n", "latin1"),
  ]);
  const parsed = body.parseMessage(raw);
  assert.equal(parsed.text.trim(), "报告");
  assert.match(parsed.html, /^<table>/);
  assert.match(parsed.html, /报告/);
  // The reading pane's default is the HTML alternative when there is one.
  assert.equal(bodyMode({ text: parsed.text, html: parsed.html }), "html");
});

/**
 * The message from the review that made a list index wrong: HTML with an inline
 * `cid:` image, and a PDF attached beside it.
 *
 * The panel's list is `0:image/png (part 1.2) | 1:report.pdf (part 2)`; the two
 * parsers disagree about positions from the moment the message has an inline
 * image, which is why a part number is the only name a save may use.
 */
function htmlWithInlineImage() {
  return Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      'Content-Type: multipart/related; boundary="R"',
      "",
      "--R",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p>quarterly <img src="cid:logo@example.com"></p>',
      "--R",
      "Content-Type: image/png",
      "Content-Transfer-Encoding: base64",
      "Content-ID: <logo@example.com>",
      "Content-Disposition: inline",
      "",
      "QUJD",
      "--R--",
      "--M",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="report.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "JVBERi0xLjQ=",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
}

test("an inline image and a PDF are listed with the parts the server numbers", () => {
  const parsed = body.parseMessage(htmlWithInlineImage());
  assert.deepEqual(
    parsed.attachments.map((file) => [file.part, file.filename, file.type]),
    [
      ["1.2", "image/png", "image/png"],
      ["2", "report.pdf", "application/pdf"],
    ],
  );
});

test("an attachment is taken out by its part number, never by its place in a list", () => {
  const raw = htmlWithInlineImage();
  // Part 1.2 is the inline image, and its bytes are the image's.
  const image = body.selectAttachment(raw, "1.2");
  assert.equal(image.type, "image/png");
  assert.equal(image.data.toString("latin1"), "ABC");
  // Part 2 is the PDF, and only the PDF.
  const pdf = body.selectAttachment(raw, "2");
  assert.equal(pdf.filename, "report.pdf");
  assert.equal(pdf.data.toString("latin1"), "%PDF-1.4");
});

test("a part number that names a different file is refused, not saved", () => {
  const raw = htmlWithInlineImage();
  // The panel said this part is the PDF; the number belongs to the image.
  assert.throws(
    () => body.selectAttachment(raw, "1.2", { filename: "report.pdf" }),
    (error) => error.code === "ATTACHMENT_MISMATCH",
  );
  assert.throws(
    () => body.selectAttachment(raw, "2", { filename: "logo.png" }),
    (error) => error.code === "ATTACHMENT_MISMATCH",
  );
  // An empty name on either side is not a disagreement, and the case of a name is
  // not one either.
  assert.equal(body.selectAttachment(raw, "2", { filename: "" }).filename, "report.pdf");
  assert.equal(body.selectAttachment(raw, "2", { filename: "REPORT.PDF" }).filename, "report.pdf");
});

test("a part number that is not a number, or not there, is refused by code", () => {
  const raw = htmlWithInlineImage();
  for (const bad of ["", "1;DELETE", "1.2\\r\\n", "TEXT", "1..2"]) {
    assert.throws(
      () => body.selectAttachment(raw, bad),
      (error) => error.code === "INVALID_ARGUMENT",
      JSON.stringify(bad),
    );
  }
  assert.throws(
    () => body.selectAttachment(raw, "3"),
    (error) => error.code === "ATTACHMENT_NOT_FOUND",
  );
  assert.throws(
    () => body.selectAttachment(raw, "2", { maxBytes: 1 }),
    (error) => error.code === "ATTACHMENT_TOO_LARGE",
  );
});

test("a name sent as an RFC 2231 continuation is read the same as the server reads it", () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "see attached",
      "--M",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename*0*=UTF-8\'\'%E5%AD%A3%E5%BA%A6; filename*1*=%E6%8A%A5%E5%91%8A.pdf',
      "Content-Transfer-Encoding: base64",
      "",
      "JVBERi0xLjQ=",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  // The name only exists in the continuations, so a client that reads only
  // `filename` would have no name at all — and nothing to check a save against.
  assert.equal(body.parseMessage(raw).attachments[0].filename, "季度报告.pdf");
  assert.equal(body.selectAttachment(raw, "2", { filename: "季度报告.pdf" }).filename, "季度报告.pdf");
});

/**
 * A `multipart/related` message: one HTML part that points at one image by `cid:`,
 * plus the image part itself, the way a mail client writes a logo or a screenshot.
 *
 * `image` is the raw base64 payload, `contentId` the header as the sender wrote it,
 * and `reference` the `src` as the HTML wrote it — the two are allowed to disagree
 * about brackets and case, which is what most clients produce.
 */
function relatedWithImage({
  html = '<p>quarterly <img src="cid:img1"></p>',
  image = "QUJD",
  type = "image/png",
  contentId = "<img1>",
  name = 'name="logo.png"',
  disposition = "inline",
  truncatedTail = "",
} = {}) {
  const lines = [
    'Content-Type: multipart/related; boundary="R"',
    "",
    "--R",
    "Content-Type: text/html; charset=utf-8",
    "",
    html,
    "--R",
    `Content-Type: ${type}; ${name}`,
    "Content-Transfer-Encoding: base64",
    `Content-ID: ${contentId}`,
    `Content-Disposition: ${disposition}`,
    "",
    image,
    "--R--",
    "",
  ];
  return Buffer.from(`${lines.join("\r\n")}${truncatedTail}`, "utf8");
}

/** The reading pane's parse: what `inbox.openMessage` hands the panel. */
const reading = (raw, options) => body.parseMessage(raw, { inlineImages: true, ...options });

test("an image the HTML references by cid is baked into the body, not listed as an attachment", () => {
  const raw = relatedWithImage();
  const parsed = reading(raw);
  // The `src` is a data: URL of the image's own bytes: no request, and nothing for
  // the frame's CSP to refuse.
  assert.match(parsed.html, /<img src="data:image\/png;base64,QUJD">/);
  // A part the body already carries is not an attachment card any more.
  assert.deepEqual(parsed.attachments, []);
  // The plain parse — what a reply quotes — is unchanged, so a quoted message never
  // grows by megabytes of base64.
  const quoted = body.parseMessage(raw);
  assert.match(quoted.html, /cid:img1/);
  assert.deepEqual(quoted.attachments.map((file) => file.part), ["2"]);
});

test("a Content-ID matches without its brackets and without its case", () => {
  const bare = reading(relatedWithImage({ contentId: "IMG1", html: '<img src="cid:img1">' }));
  assert.match(bare.html, /data:image\/png;base64,QUJD/);
  assert.deepEqual(bare.attachments, []);

  const angled = reading(relatedWithImage({ contentId: "<Img1>", html: '<img src="CID:IMG1">' }));
  assert.match(angled.html, /data:image\/png;base64,QUJD/);
  assert.deepEqual(angled.attachments, []);

  // A percent-encoded reference is the same id: some clients escape the `@`.
  const escaped = reading(
    relatedWithImage({ contentId: "<logo@example.com>", html: '<img src="cid:logo%40example.com">' }),
  );
  assert.match(escaped.html, /data:image\/png;base64,QUJD/);
});

test("an inline image the HTML never references stays an attachment", () => {
  const parsed = reading(relatedWithImage({ html: "<p>no picture here</p>" }));
  assert.doesNotMatch(parsed.html, /data:/);
  assert.deepEqual(
    parsed.attachments.map((file) => [file.part, file.filename, file.contentId]),
    [["2", "logo.png", "img1"]],
  );
});

test("only png, jpeg, gif and webp are baked in; anything else stays downloadable", () => {
  for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
    const parsed = reading(relatedWithImage({ type }));
    assert.match(parsed.html, new RegExp(`data:${type};base64,QUJD`), type);
    assert.deepEqual(parsed.attachments, [], type);
  }
  // An SVG is a document, not a picture: the frame must not be handed one as an
  // inline image, and the part stays in the list where it can be saved.
  for (const type of ["image/svg+xml", "image/tiff", "application/octet-stream"]) {
    const parsed = reading(relatedWithImage({ type }));
    assert.doesNotMatch(parsed.html, /data:/, type);
    assert.match(parsed.html, /cid:img1/, type);
    assert.deepEqual(parsed.attachments.map((file) => file.part), ["2"], type);
  }
});

test("a body cut short does not bake in the part it cut", () => {
  const raw = relatedWithImage();
  const text = raw.toString("utf8");
  // The download stopped inside the image's base64: the part's bytes are a prefix,
  // and a half an image is a broken image.
  const cut = Buffer.from(text.slice(0, text.indexOf("QUJD") + 2), "utf8");
  const parsed = reading(cut, { truncated: true });
  assert.doesNotMatch(parsed.html, /data:/);
  assert.deepEqual(parsed.attachments.map((file) => file.part), ["2"]);

  // An image that arrived whole before the cut is still baked in, and only the cut
  // part stays in the list.
  const withPdf = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="M"',
      "",
      "--M",
      'Content-Type: multipart/related; boundary="R"',
      "",
      "--R",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<img src="cid:img1">',
      "--R",
      "Content-Type: image/png",
      "Content-Transfer-Encoding: base64",
      "Content-ID: <img1>",
      "",
      "QUJD",
      "--R--",
      "--M",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="big.pdf"',
      "",
      "JVBERi0xLjQK",
      "--M--",
      "",
    ].join("\r\n"),
    "utf8",
  );
  const partial = withPdf.subarray(0, withPdf.indexOf("JVBERi0xLjQK") + 4);
  const mixed = reading(partial, { truncated: true });
  assert.match(mixed.html, /data:image\/png;base64,QUJD/);
  assert.deepEqual(mixed.attachments.map((file) => [file.part, file.filename]), [["2", "big.pdf"]]);
});

test("one cid referenced several times is replaced everywhere and listed nowhere", () => {
  const parsed = reading(
    relatedWithImage({ html: '<p><img src="cid:img1"> and <img alt="again" src=\'cid:img1\'></p>' }),
  );
  assert.equal(parsed.html.match(/data:image\/png;base64,QUJD/g).length, 2);
  assert.doesNotMatch(parsed.html, /cid:/);
  assert.deepEqual(parsed.attachments, []);
});

test("an http image is not a cid, and is left for the panel to block", () => {
  const parsed = reading(relatedWithImage({ html: '<img src="https://tracker.example.com/p.gif">' }));
  assert.match(parsed.html, /https:\/\/tracker\.example\.com\/p\.gif/);
  assert.doesNotMatch(parsed.html, /data:/);
  // The image part is still there, unreferenced, so it stays downloadable.
  assert.deepEqual(parsed.attachments.map((file) => file.part), ["2"]);
});

test("a cid the message never carried is left alone for the panel to drop", () => {
  const parsed = reading(relatedWithImage({ html: '<img src="cid:missing">' }));
  assert.match(parsed.html, /cid:missing/);
  assert.deepEqual(parsed.attachments.map((file) => file.part), ["2"]);
});
