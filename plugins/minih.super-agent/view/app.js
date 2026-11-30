/**
 * The one page bundle behind the three surfaces.
 *
 * The app gives a contributed view no view id, so each surface has its own entry
 * document (`home.html`, `board.html`, `orb.html`) that names itself in
 * `#app[data-surface]`. The widget placement is the one routing decision this
 * file still makes on its own: `data-pi-plugin-panel-shape` is published by the
 * host before any page script runs, and a page mounted as a widget is the orb
 * whatever its document says.
 *
 * This file owns the parts the surfaces share: the bridge, the polling loop, the
 * appearance, and the one place a snapshot is asked for. A surface renders what it
 * is given and never talks to the app on its own.
 */

import { codeText, strings } from "./strings.js";
import * as boardSurface from "./board.js";
import * as homeSurface from "./home.js";
import * as orbSurface from "./orb.js";

/**
 * The two jumps a page may make, straight to the host.
 *
 * `ui.openSession` and `ui.openView` stand for a click the person made in this
 * page, so the host only serves them on the page bridge: the same names called
 * from the plugin's own process are `PERMISSION_DENIED`, because a background
 * service has nobody's screen to move. That is why these two go through
 * `bridge.invoke` here and never through the plugin's own channels.
 *
 * A refusal arrives as a rejected promise with whatever the host said. The code
 * survives when the bridge carries it; when it does not (an IPC rejection only
 * keeps the message), the message is searched for the one code that matters
 * here — `NOT_FOUND`, a conversation the task ledger no longer owns — so the card
 * can say "it is gone" instead of "something failed".
 */
async function jump(channel, payload) {
  const bridge = globalThis.window?.pluginBridge;
  if (!bridge || typeof bridge.invoke !== "function") {
    throw Object.assign(new Error("bridge unavailable"), { code: "PLUGIN_NOT_LOADED" });
  }
  try {
    await bridge.invoke(channel, payload);
  } catch (error) {
    const code = typeof error?.code === "string" && error.code ? error.code : "";
    if (!code && /\bNOT_FOUND\b/.test(String(error?.message ?? ""))) {
      throw Object.assign(new Error(String(error.message)), { code: "NOT_FOUND" });
    }
    throw code ? error : Object.assign(new Error(String(error?.message ?? error)), { code: "FAILED" });
  }
}

/** Open one task's own conversation, as the sidebar's own row would. */
function openSession(task) {
  const sessionId = typeof task?.sessionId === "string" ? task.sessionId : "";
  if (!sessionId) {
    return Promise.reject(Object.assign(new Error("no session"), { code: "NOT_FOUND" }));
  }
  return jump("ui.openSession", { sessionId });
}

/** Bring one of this plugin's own views forward: the orb's whole purpose. */
function openView(viewId) {
  return jump("ui.openView", { viewId });
}

/**
 * How often a page asks the plugin for a snapshot.
 *
 * That is a call into the plugin process, not into the app: the store merges the
 * stage change the app pushes the moment it arrives, and reads the ledger itself
 * only as a fallback (once a minute while a page is open, every five minutes when
 * nothing is). Five pages on screen therefore still cost the host one read, and a
 * page that polls every five seconds costs the app nothing.
 */
const POLL_MS = 5_000;

const SURFACES = { home: homeSurface, board: boardSurface, orb: orbSurface };

const state = {
  locale: navigator.language || "en",
  theme: "dark",
  clientId: clientId(),
  snapshot: null,
  surface: null,
  timer: null,
  started: false,
};

function clientId() {
  try {
    return globalThis.crypto?.randomUUID?.() ?? `c-${Math.random().toString(36).slice(2)}`;
  } catch {
    return `c-${Math.random().toString(36).slice(2)}`;
  }
}

/**
 * One bridge call.
 *
 * A plugin answer of `{ ok: false, code }` becomes a coded error here, because the
 * page maps codes to sentences: a host-level rejection (a refused channel, an
 * unloaded plugin) is passed through with whatever code it carries, and one it
 * does not name becomes `UNKNOWN` rather than a made-up sentence.
 */
async function call(channel, payload) {
  const bridge = globalThis.window?.pluginBridge;
  if (!bridge || typeof bridge.invoke !== "function") {
    throw Object.assign(new Error("bridge unavailable"), { code: "PLUGIN_NOT_LOADED" });
  }
  const result = await bridge.invoke(channel, payload ?? {});
  if (result && typeof result === "object" && result.ok === false) {
    throw Object.assign(new Error(result.message ?? result.code), { code: result.code ?? "FAILED" });
  }
  return result ?? {};
}

function t() {
  return strings(state.locale);
}

function describe(error) {
  const code = error?.code ?? "UNKNOWN";
  return codeText(state.locale, code);
}

function applyAppearance(appearance) {
  const base = appearance?.base === "light" ? "light" : appearance?.base === "dark" ? "dark" : null;
  if (base) state.theme = base;
  else if (globalThis.matchMedia?.("(prefers-color-scheme: light)").matches) state.theme = "light";
  if (typeof appearance?.locale === "string" && appearance.locale) state.locale = appearance.locale;
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.lang = state.locale;
  // Re-paint from the snapshot already in hand so a language or palette change
  // never blanks the page while the next read is on its way.
  render();
}

async function loadAppearance() {
  try {
    applyAppearance(await call("app.getAppearance"));
  } catch {
    applyAppearance(null);
  }
}

/** Read one snapshot and hand it to the surface. */
async function refresh({ quiet = false } = {}) {
  try {
    const answer = await call("super-agent.snapshot", { clientId: state.clientId });
    state.snapshot = answer.snapshot ?? null;
    render();
    if (!quiet) setBanner(null);
  } catch (error) {
    if (!quiet) setBanner(describe(error), true);
    else if (state.snapshot) render();
  }
}

function setBanner(message, isError = false) {
  state.surface?.banner?.(message, isError);
}

function render() {
  if (!state.snapshot) {
    state.surface?.render(null);
    return;
  }
  state.surface?.render(state.snapshot, {
    locale: state.locale,
    t: t(),
    describe,
    call,
    clientId: state.clientId,
    refresh: ({ quiet } = {}) => refresh({ quiet }),
    // The two host jumps are handed to a surface, never performed here: each one
    // is a click in a page, and the surface is what knows which task it belongs to.
    openSession,
    openView,
  });
}

function startLoop() {
  if (state.started) return;
  state.started = true;
  state.timer = globalThis.setInterval(() => {
    // A hidden page costs nothing: the store falls back to its idle cadence once
    // nothing has asked for 30 seconds.
    if (document.hidden) return;
    void refresh({ quiet: true });
  }, POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh({ quiet: true });
  });
}

async function boot() {
  const root = document.getElementById("app");
  const shape = document.documentElement.dataset.piPluginPanelShape;
  const declared = root?.dataset.surface ?? "home";
  const name = shape === "widget" ? "orb" : SURFACES[declared] ? declared : "home";
  state.surface = SURFACES[name].create(root, {
    // The widget is allowed to be nothing but numbers: its surface ignores the
    // banner, and every other surface draws one.
    onRetry: () => refresh(),
  });
  document.documentElement.dataset.surface = name;
  await loadAppearance();
  const bridge = globalThis.window?.pluginBridge;
  if (bridge && typeof bridge.on === "function") {
    bridge.on("appearance:changed", (appearance) => applyAppearance(appearance ?? null));
  }
  await refresh();
  startLoop();
}

void boot();
