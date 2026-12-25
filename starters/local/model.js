// The list itself: what is accepted, how it changes, how it is sorted and
// searched. Pure data in, pure data out, so it can be tested without a browser.

export const MAX_ITEMS = 2000;
export const initial = { version: 1, items: [] };

const LIMITS = { text: 200, note: 5000, choice: 60 };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// The value a field may hold, or null when there is nothing usable.
export function clean(field, value) {
  if (field.type === 'check') return value === true;
  if (value === null || value === undefined || value === '') return null;
  if (field.type === 'number') {
    const number = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    return Number.isFinite(number) ? number : null;
  }
  const text = String(value).trim().slice(0, LIMITS[field.type] || 200);
  if (field.type === 'date') return DAY.test(text) && Number.isFinite(Date.parse(text)) ? text : null;
  return text || null;
}

// Accept what this version can hold. A value saved under a field that is not
// in the list any more is kept as it is, so bringing the field back brings the
// values back too.
export function normalise(value) {
  const items = [];
  const seen = new Set();
  for (const item of Array.isArray(value?.items) ? value.items : []) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id) || items.length >= MAX_ITEMS) continue;
    seen.add(item.id);
    items.push({ id: item.id, at: Number(item.at) || 0, values: item.values && typeof item.values === 'object' ? { ...item.values } : {} });
  }
  return { version: 1, items };
}

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (byte) => (byte % 36).toString(36)).join('');

const put = (item, field, value) => {
  const next = clean(field, value);
  if (next === null) delete item.values[field.id];
  else item.values[field.id] = next;
};

// Each edit says what to do rather than what to end with, so it can be applied
// again on top of a change another device saved first.
export const edits = {
  add: (list, id, values, at) => (draft) => {
    if (draft.items.length >= MAX_ITEMS || draft.items.some((item) => item.id === id)) return;
    const item = { id, at, values: {} };
    list.fields.forEach((field) => field.id in values && put(item, field, values[field.id]));
    if (item.values[list.fields[0].id]) draft.items.push(item);
  },
  set: (list, id, name, value) => (draft) => {
    const item = draft.items.find((entry) => entry.id === id);
    const field = list.fields.find((entry) => entry.id === name);
    // The name cannot be emptied: a thing without one could not be found again.
    if (!item || !field || (field === list.fields[0] && clean(field, value) === null)) return;
    put(item, field, value);
  },
  remove: (ids) => (draft) => {
    draft.items = draft.items.filter((item) => !ids.includes(item.id));
  },
  restore: (items) => (draft) => {
    for (const item of items) if (!draft.items.some((entry) => entry.id === item.id) && draft.items.length < MAX_ITEMS) draft.items.push(structuredClone(item));
  },
};

export const nameOf = (list, item) => String(item.values[list.fields[0].id] ?? 'Without a name');
export const isDone = (list, item) => Boolean(list.done && item.values[list.done] === true);

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

// What the screen shows for a search, a choice and an order.
export function find(list, items, { query = '', show = 'open', choices = {}, order = 'added' } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = items.filter((item) => {
    if (list.done && show !== 'all' && isDone(list, item) !== (show === 'done')) return false;
    if (Object.entries(choices).some(([id, wanted]) => wanted && item.values[id] !== wanted)) return false;
    const text = list.fields.map((field) => item.values[field.id]).filter((value) => typeof value === 'string' || typeof value === 'number').join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const field = list.fields.find((entry) => entry.id === order);
  return kept.sort((a, b) => {
    if (!field) return b.at - a.at;
    const [x, y] = [a.values[field.id], b.values[field.id]];
    // Things without the value come last, whatever the order.
    if (x === undefined || y === undefined) return (x === undefined) - (y === undefined) || compare(nameOf(list, a), nameOf(list, b));
    return typeof x === 'number' && typeof y === 'number' ? x - y : compare(String(x), String(y));
  });
}

// The device's own calendar day. `toISOString` would give the day in Greenwich.
export const today = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// A spreadsheet reads a cell that starts with one of these as a formula.
const cell = (value) => {
  const text = value === undefined || value === null ? '' : value === true ? 'yes' : value === false ? 'no' : String(value);
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
export const toCsv = (list, items) =>
  [list.fields.map((field) => field.label), ...items.map((item) => list.fields.map((field) => item.values[field.id]))].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
