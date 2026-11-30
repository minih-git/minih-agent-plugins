/**
 * The floating orb: two numbers, always on screen.
 *
 * It shows running and waiting-on-you, and nothing else. It deliberately does not
 * open anything: the plugin surface has no call that brings a contributed view to
 * the front (`pi.ui.openPanel` opens the plugin's own panel window, and this
 * plugin's panel *is* the orb), so a click would be a control that does nothing.
 * The tooltip says where the page is instead, and the host owns the right-click
 * menu — close, minimize, always on top — so this page draws no menu of its own.
 *
 * The silhouette is a circle smaller than the window, which is what a widget is
 * for: the host paints no frame, so the transparent margin around it is the frame.
 */

import { clear, el } from "./dom.js";
import { orbNumber, orbState } from "./model.js";

export function create(root) {
  const state = { snapshot: null, ctx: null };
  clear(root);

  const running = el("span", { class: "orb-num", dataset: { tone: "run" } });
  const waiting = el("span", { class: "orb-num", dataset: { tone: "wait" } });
  const runningCap = el("span", { class: "orb-cap" });
  const waitingCap = el("span", { class: "orb-cap" });
  const orb = el(
    "div",
    { class: "orb", role: "status", "aria-live": "polite" },
    el(
      "div",
      { class: "orb-ring" },
      el("div", { class: "orb-line" }, running, runningCap),
      el("div", { class: "orb-sep" }),
      el("div", { class: "orb-line" }, waiting, waitingCap),
    ),
  );
  root.append(orb);

  function render(snapshot, ctx) {
    if (ctx) state.ctx = ctx;
    state.snapshot = snapshot;
    if (!state.ctx) return;
    const t = state.ctx.t;
    const view = orbState(snapshot?.counts);
    running.textContent = orbNumber(view.running);
    waiting.textContent = orbNumber(view.waiting);
    runningCap.textContent = t.orb.running;
    waitingCap.textContent = t.orb.waiting;
    orb.dataset.alarmed = view.alarmed ? "true" : "false";
    orb.dataset.idle = view.idle ? "true" : "false";
    const hint = view.idle ? t.orb.hintIdle : t.orb.hint;
    orb.title = hint;
    orb.setAttribute(
      "aria-label",
      `${t.orb.running} ${view.running} · ${t.orb.waiting} ${view.waiting}. ${hint}`,
    );
  }

  return { render, banner: () => undefined };
}
