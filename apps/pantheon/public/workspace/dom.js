/**
 * Workspace page DOM helpers.
 *
 * Purpose: build elements with inert text only. Ownership: Pantheon presentation.
 * Security boundary: values are only ever set through setAttribute/textContent; there is no
 * HTML parsing, so engine, Igor or user text can never become markup.
 */

/**
 * Creates an element. Attribute `class` sets className; other attributes use setAttribute;
 * `undefined`/`null`/`false` attributes are skipped. Children may be strings or nodes.
 * @param {string} tag
 * @param {Record<string, string | number | boolean | null | undefined>} [attributes]
 * @param {...(string | Node | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class') node.className = String(value); else node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

/**
 * Replaces an element's children with one status paragraph.
 * @param {HTMLElement} parent
 * @param {string} text
 * @param {string} [state]  Value for data-state (loading, unavailable, error, ...).
 * @returns {HTMLElement}
 */
export function showState(parent, text, state = 'info', ...extra) {
  const paragraph = el('p', { class: 'ws-state', 'data-state': state, role: state === 'error' || state === 'unavailable' ? 'alert' : 'status' }, text);
  parent.replaceChildren(paragraph, ...extra);
  return paragraph;
}

/**
 * A same-origin link element.
 * @param {string} href  Must start with a single "/".
 * @param {string} text
 * @returns {HTMLAnchorElement}
 */
export function link(href, text) {
  return el('a', { href: /^\/(?!\/)/.test(href) ? href : '/' }, text);
}

/**
 * Runs a re-render and restores keyboard focus to the element carrying the same
 * `data-focus-key` afterwards, so a keyboard user's place survives the rebuild.
 * Focus is restored only when it was inside `root` before; it is never moved otherwise.
 * @param {HTMLElement} root
 * @param {() => void} render
 */
export function preserveFocus(root, render) {
  const active = document.activeElement;
  const key = active && root.contains(active) ? active.getAttribute('data-focus-key') : null;
  render();
  if (key) root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}
