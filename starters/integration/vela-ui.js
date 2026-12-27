// Small DOM helpers. `h` builds elements, `mount` makes a container match them
// while keeping focus, scroll position and half-typed text where they were.
// Text is always set as text. Nothing here parses markup from a service.
import { ICONS } from './vela-icons.js';

const SVG = 'http://www.w3.org/2000/svg';
const ON = Symbol('handlers');

export function h(tag, props, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on') && typeof value === 'function') listen(element, name.slice(2).toLowerCase(), value);
    else if (name === 'key') element.dataset.key = value;
    else if (name === 'value' || name === 'checked') element[name] = value;
    else if (name === 'style') element.style.cssText = value;
    else if (value === true) element.setAttribute(name, '');
    else element.setAttribute(name, String(value));
  }
  append(element, children);
  return element;
}

function append(element, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false || child === '') continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

// One real listener per event type and element. The function it calls lives on
// the element, so `mount` can hand a kept element the newer function.
function listen(element, type, handler) {
  element[ON] ||= {};
  if (!element[ON][type]) element.addEventListener(type, (event) => element[ON][type]?.(event));
  element[ON][type] = handler;
}

export function icon(name, label) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('class', 'vela-icon');
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name] || '');
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

export function mount(container, ...children) {
  const next = document.createDocumentFragment();
  append(next, children);
  reconcile(container, [...next.childNodes]);
}

const same = (a, b) =>
  a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.dataset?.key ?? null) === (b.dataset?.key ?? null) && (a.type ?? null) === (b.type ?? null);

function reconcile(parent, wanted) {
  const keyed = new Map();
  for (const node of parent.childNodes) if (node.dataset?.key) keyed.set(node.dataset.key, node);
  const kept = new Set(wanted.map((node) => node.dataset?.key));
  let cursor = parent.firstChild;
  for (const node of wanted) {
    // What goes away goes first, so that what stays does not have to move.
    while (cursor?.dataset?.key && !kept.has(cursor.dataset.key)) {
      const gone = cursor;
      cursor = cursor.nextSibling;
      gone.remove();
    }
    const key = node.dataset?.key;
    let match = key ? keyed.get(key) : cursor && !cursor.dataset?.key ? cursor : null;
    if (match && !same(match, node)) match = null;
    if (!match) {
      parent.insertBefore(node, cursor);
      continue;
    }
    if (match === cursor) cursor = cursor.nextSibling;
    else bring(parent, match, cursor);
    update(match, node);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

// Put `node` in front of `before`. A field that is moved loses its focus and the
// text somebody is typing, so whatever holds the focus stays where it is and its
// neighbours go behind it. The order afterwards is the same.
function bring(parent, node, before) {
  if (!before || !node.contains(document.activeElement) || !(before.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    parent.insertBefore(node, before);
    return;
  }
  const after = node.nextSibling;
  for (let next = before; next !== node; ) {
    const moved = next;
    next = next.nextSibling;
    parent.insertBefore(moved, after);
  }
}

function update(old, node) {
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.data !== node.data) old.data = node.data;
    return;
  }
  // Whether a dialog or a fold is open is up to the person who opened it.
  const folds = ['DIALOG', 'DETAILS'].includes(old.nodeName);
  for (const { name } of [...old.attributes]) if (!node.hasAttribute(name) && !(name === 'open' && folds)) old.removeAttribute(name);
  for (const { name, value } of node.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  for (const type of Object.keys(old[ON] || {})) if (!node[ON]?.[type]) old[ON][type] = null;
  for (const [type, handler] of Object.entries(node[ON] || {})) listen(old, type, handler);
  if ('checked' in node && old.checked !== node.checked) old.checked = node.checked;
  // A field somebody is typing in belongs to them until they leave it.
  if ((old.nodeName === 'INPUT' || old.nodeName === 'TEXTAREA') && old !== document.activeElement && old.value !== node.value) old.value = node.value;
  if (old.nodeName !== 'TEXTAREA') reconcile(old, [...node.childNodes]);
  if (old.nodeName === 'SELECT' && old !== document.activeElement && old.value !== node.value) old.value = node.value;
}

const locale = () => globalThis.Vela?.context?.locale || undefined;

export const clockTime = (at, seconds = false) =>
  new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

export const dateTime = (at) => new Date(at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' });

export function ago(at, now = Date.now()) {
  const seconds = Math.round((now - at) / 1000);
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

// A short message that disappears. Announced politely, never the only place
// something important is said. `undo` adds one button to take the change back.
export function toast(text, undo) {
  let host = document.getElementById('vela-toast');
  if (!host) {
    host = h('div', { id: 'vela-toast', class: 'vela-toast', role: 'status' });
    document.body.append(host);
  }
  const hide = () => (host.hidden = true);
  host.replaceChildren(h('span', {}, text), ...(undo ? [h('button', { type: 'button', onClick: () => { hide(); undo(); } }, 'Undo')] : []));
  host.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(hide, undo ? 8000 : 4000);
}

export const button = (label, onClick, { kind = '', glyph, small = true, ...rest } = {}) =>
  h('button', { type: 'button', class: `vela-btn${small ? ' vela-btn-small' : ''}${kind ? ` vela-btn-${kind}` : ''}`, onClick, ...rest }, glyph && icon(glyph), label);

export const iconButton = (glyph, label, onClick, props = {}) =>
  h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onClick, ...props }, icon(glyph));

export const select = (label, options, value, onChange, props = {}) =>
  h('select', { class: 'vela-field', 'aria-label': label, value, onChange: (event) => onChange(event.target.value), ...props },
    options.map(([id, text]) => h('option', { value: id, selected: id === value }, text)));

export const search = (label, value, onInput, props = {}) =>
  h('label', { class: 'search' }, h('span', { class: 'hidden-label' }, label), icon('search'),
    h('input', { class: 'vela-field', type: 'search', placeholder: label, value, onInput: (event) => onInput(event.target.value), ...props }));

// One field and one button. Vela's sandbox blocks form submission, and a
// blocked form never fires "submit" either, so Enter and the button are
// handled here instead of by a <form>.
export function entry({ id, label, action, onEnter, error, ...props }) {
  const run = (event) => {
    const input = event.currentTarget.closest('.vela-entry').querySelector('input');
    onEnter(input.value.trim(), input);
  };
  return h('div', { class: 'vela-entry' },
    h('label', { for: id }, label),
    h('div', {},
      h('input', { id, class: 'vela-field', autocomplete: 'off', 'aria-invalid': error ? 'true' : undefined, 'aria-describedby': error ? `${id}-error` : undefined, ...props, onKeydown: (event) => event.key === 'Enter' && !event.isComposing && run(event) }),
      h('button', { type: 'button', class: 'vela-btn', onClick: run }, action)),
    error && h('p', { id: `${id}-error`, class: 'vela-field-error', role: 'alert' }, error));
}
