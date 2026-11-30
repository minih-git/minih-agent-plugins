/**
 * The floating orb: two numbers, always on screen, and one click.
 *
 * It shows running and waiting-on-you, and clicking it brings this plugin's
 * sidebar page forward (`ui.openView` on the page bridge — the jump a person's
 * own click stands for, which the plugin's background process cannot make). That
 * is the whole of its behaviour: the tooltip says "open Super Agent", because
 * that is what happens. The host owns the right-click menu — close, minimize,
 * always on top — so this page draws no menu of its own.
 *
 * The silhouette is a circle smaller than the window, which is what a widget is
 * for: the host paints no frame, so the transparent margin around it is the frame.
 */

import { clear, el } from "./dom.js";
import { orbNumber, orbState } from "./model.js";

/** The view id this plugin declares in its manifest, and the one `openView` takes. */
export const HOME_VIEW_ID = "home";

export function create(root) {
  const state = { snapshot: null, ctx: null };
  clear(root);

  const running = el("span", { class: "orb-num", dataset: { tone: "run" } });
  const waiting = el("span", { class: "orb-num", dataset: { tone: "wait" } });
  const runningCap = el("span", { class: "orb-cap" });
  const waitingCap = el("span", { class: "orb-cap" });
  // A widget's own page is the whole window, so the button has to be the orb: the
  // host's drag map already punches a hole for anything that is a button.
  const orb = el(
    "div",
    { class: "orb", role: "button", tabindex: "0", "aria-live": "polite" },
    el(
      "div",
      { class: "orb-ring" },
      el("div", { class: "orb-line" }, running, runningCap),
      el("div", { class: "orb-sep" }),
      el("div", { class: "orb-line" }, waiting, waitingCap),
    ),
  );
  root.append(orb);

  /**
   * Bring the sidebar page forward.
   *
   * A widget has no second control and no room for a banner, so a refusal is
   * silent here: the orb keeps showing the numbers instead of growing an error
   * the person cannot act on. The one case worth naming in the log is that the
   * host said no at all, which is a version problem rather than a task problem.
   */
  async function openHome() {
    try {
      await state.ctx?.openView?.(HOME_VIEW_ID);
    } catch (error) {
      if (globalThis.console?.warn) {
        globalThis.console.warn(`[super-agent] could not open the page: ${error?.code ?? error?.message ?? error}`);
      }
    }
  }

  orb.addEventListener("click", () => void openHome());
  orb.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    void openHome();
  });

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
