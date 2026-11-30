"use strict";

/**
 * Error codes, and the one shape a panel answer takes.
 *
 * The host throws errors carrying a `code`; the panel can only translate a code
 * into a sentence in the user's language, so every answer from
 * `onPanelInvoke` is a value — `{ ok: false, code, message }` — and never a
 * rejection. A rejected bridge call would hand the page a string it cannot
 * translate (spec 07-plugins/03 §6).
 *
 * The codes are the host's own (§4 Error model) plus two this plugin answers
 * itself: `PLUGIN_NOT_LOADED` while there is no store yet, and `NOT_MINE` for a
 * card that belongs to a task this plugin did not create. Quota failures arrive
 * as `LIMIT_EXCEEDED` (ten open tasks) and `RATE_LIMITED` (twenty per hour),
 * from `crates/host-core/src/plugin_tasks.rs`.
 */

const HOST_CODES = [
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "INVALID_ARGUMENT",
  "TIMEOUT",
  "UNSUPPORTED",
  "LIMIT_EXCEEDED",
  "RATE_LIMITED",
  "CONFIRMATION_REQUIRED",
  "INTERNAL",
];

const OWN_CODES = ["PLUGIN_NOT_LOADED", "NOT_MINE", "FAILED"];

/** An error that carries a code the panel can translate. */
function coded(code, message) {
  const error = new Error(message ?? code);
  error.code = code;
  return error;
}

/** Every code this plugin may answer with, for the tests to hold it to. */
const CODES = [...HOST_CODES, ...OWN_CODES];

/**
 * Turn a thrown error into a panel answer, keeping the code the host chose.
 *
 * An error with no code is a bug in this plugin, not a host refusal, so it is
 * reported as `FAILED` and its message is still passed on: the panel shows the
 * sentence it has for `FAILED` and the detail underneath, and the log keeps the
 * original. Swallowing it would leave the person staring at a button that did
 * nothing.
 */
function answer(error, log) {
  const code = typeof error?.code === "string" && error.code ? error.code : "FAILED";
  const message = typeof error?.message === "string" && error.message ? error.message : code;
  if (code === "FAILED" && typeof log === "function") log(`unexpected failure: ${message}`);
  return { ok: false, code, message };
}

module.exports = { CODES, HOST_CODES, OWN_CODES, answer, coded };
