/**
 * The two things every surface needs from a document.
 *
 * `el(tag, props, ...children)` builds a node from properties instead of markup:
 * task titles come from the app's ledger, and a title that happened to contain
 * `<img onerror=…>` must end up as text, never as HTML. Nothing in this plugin
 * sets `innerHTML`.
 */

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "on") {
      for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    } else if (key === "dataset") {
      for (const [name, data] of Object.entries(value)) node.dataset[name] = String(data);
    } else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

/** Empty a container without rebuilding it, so a listener on it survives. */
export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * Where the keyboard was, so a surface that redraws a list can put it back.
 *
 * A five-second refresh that steals focus out of a half-typed instruction would
 * be worse than a stale board, so every render that rebuilds a subtree records
 * the focused element's `data-focus` key first and restores it afterwards.
 */
export function rememberFocus(root) {
  const active = document.activeElement;
  const key = active && root.contains(active) ? active.dataset.focus : "";
  if (!key) return null;
  return { key, start: active.selectionStart ?? null, end: active.selectionEnd ?? null };
}

export function restoreFocus(root, memory) {
  if (!memory?.key) return;
  const target = root.querySelector(`[data-focus="${memory.key}"]`);
  if (!target) return;
  target.focus();
  if (memory.start !== null && typeof target.setSelectionRange === "function") {
    try {
      target.setSelectionRange(memory.start, memory.end);
    } catch {
      // A control that cannot hold a selection simply keeps the focus.
    }
  }
}
