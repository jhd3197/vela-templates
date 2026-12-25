// Files somebody asks for, and files somebody chooses. Vela saves txt, md, csv,
// ics, json and png, only after a click, and only when the app was given that.
import { button, h, icon, toast } from './vela-ui.js';

const vela = () => window.Vela;

/** Whether this window may save files. An app has to work without it. */
export const canSave = () => Boolean(vela()?.context?.capabilities?.includes('files'));

/** A file name every system can store, from what somebody called their work. */
export function fileName(title, ending, otherwise = 'untitled') {
  const clean = String(title ?? '').replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60).trim();
  return `${clean || otherwise}.${ending}`;
}

/** Hands text or bytes to Vela. Resolves to whether they were saved. */
export async function saveFile(name, content) {
  try {
    if (!canSave()) throw new Error('This app was installed without permission to save files.');
    await vela().files.save({ name, content });
    toast(`${name} is on this device.`);
    return true;
  } catch (error) {
    toast(`Not saved. ${error.message}`);
    return false;
  }
}

/**
 * The bytes of a canvas as PNG, at once. `toBlob` waits until the browser is
 * idle, which can be seconds, and Vela saves a file only within about five
 * seconds of the click that asked for it.
 */
export async function pngOf(canvas) {
  const [, text] = canvas.toDataURL('image/png').split('image/png;base64,');
  if (!text) throw new Error('The picture is too large for this browser.');
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text).buffer;
  const plain = atob(text);
  const bytes = new Uint8Array(plain.length);
  for (let index = 0; index < bytes.length; index++) bytes[index] = plain.charCodeAt(index);
  return bytes.buffer;
}

export async function savePng(name, canvas) {
  try {
    return await saveFile(name, await pngOf(canvas));
  } catch (error) {
    toast(`Not saved. ${error.message}`);
    return false;
  }
}

export const sizeOf = (bytes) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1048576 ? `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

/**
 * A button that opens a file of this device. The size is checked before
 * anything is read, so a file that is too large costs nothing.
 *
 * accept    such as '.json,application/json'
 * maxBytes  the largest file to read
 * onFile    (file) => …, may be async; what it throws is shown
 */
export function openFile({ label, accept, maxBytes, onFile, glyph = 'folder', kind = '', ...rest }) {
  const choose = async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    if (file.size > maxBytes) {
      // Two sizes that round to the same words are told in bytes.
      const words = sizeOf(file.size) === sizeOf(maxBytes) ? (bytes) => `${bytes.toLocaleString()} bytes` : sizeOf;
      return toast(`${file.name} is ${words(file.size)}. The most this app opens is ${words(maxBytes)}.`);
    }
    try {
      await onFile(file);
    } catch (error) {
      toast(error.message);
    }
  };
  return h('label', { class: `vela-btn vela-btn-small file${kind ? ` vela-btn-${kind}` : ''}`, ...rest }, icon(glyph), label, h('input', { type: 'file', class: 'file-input', accept, onChange: choose }));
}

/**
 * Text to take along when Vela cannot save its kind of file, such as CSS or
 * SVG. A page in Vela's sandbox cannot count on the clipboard, so everything
 * is chosen at once and the person copies it the way they always do.
 */
export function copyBox({ id, label, text, rows = 12, ...rest }) {
  const choose = (event) => {
    const field = event.currentTarget.closest('.copy-box').querySelector('textarea');
    field.focus();
    field.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      /* the text stays chosen */
    }
    toast(copied ? 'Copied.' : 'Everything is selected. Copy it with Ctrl C, or hold the text on a phone.');
  };
  return h('div', { class: 'copy-box', key: `copy-${id}` },
    h('div', { class: 'copy-head' }, h('label', { for: id }, label), button('Copy', choose, { glyph: 'copy' })),
    h('textarea', { id, class: 'vela-field mono', readonly: true, rows, spellcheck: 'false', wrap: 'off', value: text, ...rest }));
}
