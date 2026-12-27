// A pretend service with the answers from the app's own demo. Tests and
// `vela-app preview` connect the app to this instead of a real one. It follows
// source.js, sample.js and the key in app.json, so it rarely needs a change.
//
//   node tools/example-service.mjs [port] [key]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { at, item } from '../__ID__/adapter.js';
import { answers } from '../__ID__/sample.js';
import source from '../__ID__/source.js';
import { createMockService } from './mock-service.mjs';

const PAGE = 2;
const { connection } = JSON.parse(readFileSync(new URL('../__ID__/app.json', import.meta.url), 'utf8'));

function put(answer, pointer, value) {
  const [first, ...rest] = pointer.split('/').slice(1);
  return { ...answer, [first]: rest.length ? put(answer[first], `/${rest.join('/')}`, value) : value };
}

const { list } = source;
const counted = list?.page && !list.page.next;
const size = counted ? (list.page.size ?? list.page.step) : PAGE;

// A service that counts sends full parts, so the sample is filled up to a little
// more than one. Otherwise two items at a time are enough to try the next part.
function whole(answer) {
  const items = at(answer, list.items);
  const more = counted ? Array.from({ length: Math.max(0, size + 2 - items.length) }, (_, index) => put(put(items.at(-1), list.id, 9001 + index), list.title, `Filler ${index + 1}`)) : [];
  return [...items, ...more];
}

function part(answer, query) {
  const { page } = list;
  const all = whole(answer);
  const asked = Number(query.get(page.query) || (counted ? page.first : 0));
  const from = counted ? ((asked - page.first) / page.step) * size : asked;
  const cut = list.items ? put(answer, list.items, all.slice(from, from + size)) : all.slice(from, from + size);
  return counted ? cut : put(cut, page.next, from + size < all.length ? String(from + size) : null);
}

export function createExample({ token = 'test-key' } = {}) {
  const data = answers();
  const { header, prefix } = connection.secret ?? {};
  const service = createMockService({
    auth: header ? { header, prefix, token } : undefined,
    unauthorized: { status: 401, body: { message: 'Unknown key' } },
    routes: Object.keys(data).map((path) => [
      'GET',
      new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      ({ query }) => ({ body: path === list?.path && list.page ? part(data[path], query) : data[path] }),
    ]),
  });
  service.data = data;
  service.items = list ? (list.page ? whole(data[list.path]) : at(data[list.path], list.items)).map(item) : [];
  return service;
}
export const createService = createExample;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = await createExample({ token: process.argv[3] || 'test-key' }).start(Number(process.argv[2]) || 8099);
  console.log(`Pretend service at ${service.url}. Key: ${service.token}`);
}
