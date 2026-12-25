// How this app talks to its service, and nothing else does. Vela makes every
// request: it adds the address and the key, and this file never sees either.
// `request` throws for anything but a good answer, so only the shape of one is
// checked here.
import source from './source.js';
import { ServiceError, settleAll } from './vela-service.js';

export const NAME = source.name;
const MAX_ITEMS = 500;

export function at(answer, pointer) {
  let value = answer;
  for (const part of pointer.split('/').slice(1)) {
    value = value !== null && typeof value === 'object' ? value[part.replaceAll('~1', '/').replaceAll('~0', '~')] : undefined;
  }
  return value;
}

const unexpected = () => new ServiceError('invalid', `${NAME} sent an answer this app does not understand.`);

// Text a person can read, or null. An object is never shown as "[object …]".
export function plain(value) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : null;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null;
}

const time = (value) => {
  const found = typeof value === 'number' ? value * (value < 1e11 ? 1000 : 1) : Date.parse(value);
  return Number.isFinite(found) ? found : null;
};

export function item(raw) {
  const { list } = source;
  const id = plain(at(raw, list.id));
  if (!id) return null;
  return {
    id: String(at(raw, list.id)),
    title: plain(at(raw, list.title)) || id,
    text: (list.text && plain(at(raw, list.text))) || '',
    at: list.at ? time(at(raw, list.at)) : null,
    more: (list.more || []).map(({ label, pointer, unit = '' }) => ({ label, value: plain(at(raw, pointer)), unit })).filter((entry) => entry.value !== null),
  };
}

// Whether the address and the key work. Asked first, so a refused key is said
// once and not for every reading.
export const probe = (request) => request(source.probe);

export async function values(request) {
  const paths = [...new Set(source.values.map((value) => value.path))];
  // One missing page leaves its own readings empty, not all of them.
  const answers = await settleAll(paths.map((path) => () => request(path)), (error) => error.kind === 'missing');
  return source.values.map(({ id, label, path, pointer, unit = '' }) => ({ id, label, unit, value: plain(at(answers[paths.indexOf(path)].value?.body, pointer)) }));
}

export async function page(request, cursor) {
  const { list } = source;
  const query = { ...list.query, ...(cursor ? { [list.page.query]: cursor } : {}) };
  const { body } = await request(list.path, { query });
  const raw = at(body, list.items);
  if (!Array.isArray(raw)) throw unexpected();
  return { items: raw.map(item).filter(Boolean), next: following(list.page, body, raw.length, cursor) };
}

// What asks for the part after this one, or null at the end.
function following(paging, body, count, cursor) {
  if (!paging) return null;
  if (!paging.next) return count >= (paging.size ?? paging.step) ? String(Number(cursor ?? paging.first) + paging.step) : null;
  const next = at(body, paging.next);
  return plain(next) && String(next) !== cursor ? String(next) : null;
}

// As many parts as were on screen before, so refreshing does not shorten the list.
export async function read(request, wanted = 1) {
  const items = new Map();
  let next = null;
  for (let part = 0; source.list && part < wanted && (part === 0 || next); part++) {
    const answer = await page(request, next);
    answer.items.forEach((entry) => items.set(entry.id, entry));
    next = items.size < MAX_ITEMS ? answer.next : null;
  }
  return { values: await values(request), items: [...items.values()], next, parts: wanted };
}

// The item's page in the service itself.
export function ownPage(endpoint, id) {
  if (!endpoint || !source.list?.link) return null;
  return endpoint.replace(/\/$/, '') + source.list.link.replace('{id}', encodeURIComponent(id));
}
