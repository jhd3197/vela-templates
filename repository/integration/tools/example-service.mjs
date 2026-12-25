// A pretend service with the answers from the app's own demo. Tests and
// `vela-app preview` connect the app to this instead of a real one. It follows
// source.js, sample.js and the key in app.json, so it rarely needs a change.
//
//   node tools/example-service.mjs [port] [key]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { at } from '../__ID__/adapter.js';
import { answers } from '../__ID__/sample.js';
import source from '../__ID__/source.js';
import { createMockService } from './mock-service.mjs';

const PAGE = 2;
const { connection } = JSON.parse(readFileSync(new URL('../__ID__/app.json', import.meta.url), 'utf8'));

function put(answer, pointer, value) {
  const [first, ...rest] = pointer.split('/').slice(1);
  return { ...answer, [first]: rest.length ? put(answer[first], `/${rest.join('/')}`, value) : value };
}

// Two items at a time, so reading the next part is tried as well.
function part(answer, query) {
  const { items, page } = source.list;
  const all = at(answer, items);
  const from = Number(query.get(page.query) || 0);
  return put(put(answer, items, all.slice(from, from + PAGE)), page.next, from + PAGE < all.length ? String(from + PAGE) : null);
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
      ({ query }) => ({ body: path === source.list?.path && source.list.page ? part(data[path], query) : data[path] }),
    ]),
  });
  service.data = data;
  return service;
}
export const createService = createExample;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = await createExample({ token: process.argv[3] || 'test-key' }).start(Number(process.argv[2]) || 8099);
  console.log(`Pretend service at ${service.url}. Key: ${service.token}`);
}
