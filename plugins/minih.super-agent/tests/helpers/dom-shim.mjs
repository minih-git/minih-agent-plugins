/**
 * A very small stand-in for the browser, enough to run a page surface for real.
 *
 * The plugin ships no dependencies and its pages are plain DOM code, so the two
 * things worth testing about a page — what a card renders, and what a click sends
 * — would otherwise only be checkable by eye. This shim is deliberately not a
 * browser: it supports the handful of calls the surfaces make (create, append,
 * attributes, `classList`, `dataset`, simple selectors, click dispatch) and
 * nothing else, so a page that reaches for more fails loudly here instead of
 * passing on a fake it does not use in the app.
 */

class ClassList {
  constructor(element) {
    this.element = element;
  }

  #tokens() {
    return new Set(String(this.element.className || "").split(/\s+/).filter(Boolean));
  }

  #write(tokens) {
    this.element.className = [...tokens].join(" ");
  }

  add(...names) {
    const tokens = this.#tokens();
    for (const name of names) tokens.add(name);
    this.#write(tokens);
  }

  remove(...names) {
    const tokens = this.#tokens();
    for (const name of names) tokens.delete(name);
    this.#write(tokens);
  }

  contains(name) {
    return this.#tokens().has(name);
  }

  toggle(name, force) {
    const tokens = this.#tokens();
    const on = force === undefined ? !tokens.has(name) : Boolean(force);
    if (on) tokens.add(name);
    else tokens.delete(name);
    this.#write(tokens);
    return on;
  }
}
/** One compound step of a descendant selector: `tag.cls#id[attr="value"]`. */
function matchesStep(element, step) {
  const pattern = /^([a-zA-Z][\w-]*)?((?:\.[\w-]+)*)((?:#[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)$/;
  const found = pattern.exec(step);
  if (!found) throw new Error(`dom shim cannot match selector step: ${step}`);
  const [, tag, classes, ids, attributes] = found;
  if (tag && element.tagName.toUpperCase() !== tag.toUpperCase()) return false;
  for (const name of classes.split(".").filter(Boolean)) {
    if (!element.classList.contains(name)) return false;
  }
  for (const name of ids.split("#").filter(Boolean)) {
    if (element.getAttribute("id") !== name) return false;
  }
  for (const raw of attributes.match(/\[[^\]]+\]/g) ?? []) {
    const body = raw.slice(1, -1);
    const [name, quoted] = body.split("=");
    const value = element.getAttribute(name);
    if (value === null) return false;
    if (quoted !== undefined && value !== quoted.replace(/^"|"$/g, "")) return false;
  }
  return true;
}

/** `tag.cls#id[attr="value"]`, and descendant combinations of those. */
function matches(element, selector) {
  const steps = String(selector).trim().split(/\s+/).filter(Boolean);
  if (!steps.length) throw new Error(`dom shim cannot match selector: ${selector}`);
  if (!matchesStep(element, steps[steps.length - 1])) return false;
  let ancestor = element.parentNode;
  for (let index = steps.length - 2; index >= 0; index -= 1) {
    while (ancestor && !(ancestor instanceof Element && matchesStep(ancestor, steps[index]))) {
      ancestor = ancestor.parentNode ?? null;
    }
    if (!ancestor) return false;
    ancestor = ancestor.parentNode ?? null;
  }
  return true;
}

class Element {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.className = "";
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.textContent = "";
    this.value = "";
    this.title = "";
    this.id = "";
    this.disabled = false;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.classList = new ClassList(this);
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined) continue;
      if (typeof node === "string") {
        const text = new Text(node);
        text.parentNode = this;
        this.children.push(text);
        continue;
      }
      node.parentNode = this;
      this.children.push(node);
    }
  }

  removeChild(node) {
    this.children = this.children.filter((child) => child !== node);
    node.parentNode = null;
    return node;
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name.startsWith("data-")) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      this.dataset[key] = String(value);
    }
    if (name === "class") this.className = String(value);
    if (name === "id") this.id = String(value);
    if (name === "title") this.title = String(value);
  }

  getAttribute(name) {
    if (name === "class") return this.className || null;
    if (name === "id") return this.id || null;
    if (name === "title") return this.title || null;
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name) {
    return this.getAttribute(name) !== null;
  }

  toggleAttribute(name, force) {
    const on = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (on) this.setAttribute(name, "");
    else this.attributes.delete(name);
    return on;
  }

  addEventListener(type, handler) {
    const bucket = this.listeners.get(type) ?? [];
    bucket.push(handler);
    this.listeners.set(type, bucket);
  }

  removeEventListener(type, handler) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((entry) => entry !== handler));
  }

  /** Click or type, the way the surface would hear it. */
  dispatch(type, event = {}) {
    const full = { type, target: this, preventDefault() {}, ...event };
    for (const handler of this.listeners.get(type) ?? []) handler(full);
    return full;
  }

  focus() {
    document.activeElement = this;
  }

  scrollIntoView() {
    // A no-op: the shim has no layout, and the tab's jump is not what this tests.
  }

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  contains(node) {
    if (node === this) return true;
    return this.children.some((child) => child instanceof Element && child.contains(node));
  }

  *walk() {
    for (const child of this.children) {
      if (!(child instanceof Element)) continue;
      yield child;
      yield* child.walk();
    }
  }

  querySelector(selector) {
    for (const child of this.walk()) if (matches(child, selector)) return child;
    return null;
  }

  querySelectorAll(selector) {
    return [...this.walk()].filter((child) => matches(child, selector));
  }

  /** Every button under this node, in document order. */
  buttons() {
    return this.querySelectorAll("button");
  }

  /** The text a person reads on a button or a paragraph. */
  get text() {
    const own = this.textContent ?? "";
    return `${own}${this.children.filter((c) => c instanceof Text).map((c) => c.value).join("")}`;
  }
}

class Text {
  constructor(value) {
    this.value = String(value);
    this.children = [];
    this.parentNode = null;
  }

  get textContent() {
    return this.value;
  }
}

const document = {
  activeElement: null,
  documentElement: new Element("html"),
  createElement: (tag) => new Element(tag),
  createTextNode: (value) => new Text(value),
  addEventListener() {},
  getElementById: () => null,
  querySelector(selector) {
    if (matches(document.documentElement, selector)) return document.documentElement;
    return document.documentElement.querySelector(selector);
  },
  querySelectorAll(selector) {
    return document.documentElement.querySelectorAll(selector);
  },
};

/** Install the shim as the page's environment. Returns a fresh surface root. */
function install() {
  const root = new Element("div");
  root.id = "app";
  document.documentElement.append(root);
  Object.defineProperty(globalThis, "document", { value: document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: globalThis, configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async () => undefined } },
    configurable: true,
    writable: true,
  });
  return root;
}

export { Element, Text, document, install };
