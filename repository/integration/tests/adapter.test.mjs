// These follow source.js and sample.js, so they stay right when you change those.
import assert from 'node:assert/strict';
import test from 'node:test';
import { at, item, ownPage, page, plain, read, values } from '../__ID__/adapter.js';
import { demo } from '../__ID__/demo.js';
import { answers } from '../__ID__/sample.js';
import source from '../__ID__/source.js';

const { list } = source;
const sample = answers(Date.UTC(2026, 0, 2));
const request = async (path) => ({ body: sample[path] });
const failing = (kind) => async (path) => {
  if (path === source.values[0].path) throw Object.assign(new Error(kind), { kind });
  return { body: sample[path] };
};
const put = (answer, pointer, value) => {
  const [first, ...rest] = pointer.split('/').slice(1);
  if (first === undefined) return value;
  return { ...answer, [first]: rest.length ? put(answer?.[first], `/${rest.join('/')}`, value) : value };
};
const skipList = !list && 'this app has no list';
const skipValues = !source.values.length && 'this app has no readings';

test('a pointer walks into an answer and never past it', () => {
  assert.equal(at({ a: { 'b/c': 3 } }, '/a/b~1c'), 3);
  assert.equal(at({ a: null }, '/a/b'), undefined);
  assert.equal(at('whole', ''), 'whole');
});

test('only something a person can read is shown', () => {
  assert.equal(plain({ nested: true }), null);
  assert.equal(plain('  '), null);
  assert.equal(plain(Number.NaN), null);
  assert.equal(plain(false), 'No');
});

test('every reading is in the sample, and a missing page is not reported as zero', { skip: skipValues }, async () => {
  for (const reading of await values(request)) assert.ok(reading.value !== null, `${reading.label} finds nothing in sample.js`);
  const gone = await values(failing('missing'));
  assert.deepEqual(gone.filter((_, index) => source.values[index].path === source.values[0].path).map((reading) => reading.value).filter(Boolean), []);
  await assert.rejects(values(failing('denied')), { kind: 'denied' });
});

test('an item without an ID is left out, and one without a name keeps its ID', { skip: skipList }, () => {
  const [raw] = at(sample[list.path], list.items);
  assert.ok(item(raw).title);
  assert.equal(item(put(raw, list.id, null)), null);
  assert.equal(item(put(put(raw, list.id, 7), list.title, '')).title, '7');
  if (list.at) assert.equal(item(put(raw, list.at, 'never')).at, null);
});

test('an answer with another shape is refused', { skip: skipList }, async () => {
  await assert.rejects(page(async () => ({ body: { nothing: 'here' } })), { kind: 'invalid' });
});

test('refreshing reads as many parts as were on screen, and stops at the last', { skip: skipList || (!list.page && 'this list comes at once') }, async () => {
  const [raw] = at(sample[list.path], list.items);
  const size = list.page.next ? 1 : (list.page.size ?? list.page.step);
  const asked = [];
  // Three parts: two full ones, and one with a single item.
  const parts = async (path, { query } = {}) => {
    // A reading may come from the same address, without asking for a part.
    if (path !== list.path || !query) return { body: sample[path] };
    asked.push(query[list.page.query] ?? null);
    const items = Array.from({ length: asked.length < 3 ? size : Math.min(1, size - 1) }, (_, index) => put(raw, list.id, asked.length * 1000 + index));
    const body = list.items ? put(sample[list.path], list.items, items) : items;
    return { body: list.page.next ? put(body, list.page.next, asked.length < 3 ? asked.length : null) : body };
  };
  const [second, third] = list.page.next ? ['1', '2'] : [1, 2].map((part) => String(list.page.first + part * list.page.step));
  const two = await read(parts, 2);
  assert.deepEqual(asked, [null, second]);
  assert.equal(two.items.length, 2 * size);
  assert.equal(two.next, third);
  asked.length = 0;
  assert.equal((await read(parts, 9)).next, null);
  assert.equal(asked.length, 3);
});

test('a service that repeats its answer cannot keep the app reading', { skip: skipList || (!list.page?.next && 'this service does not name the next part') }, async () => {
  const same = put(list.items ? put(sample[list.path], list.items, []) : {}, list.page.next, 'same');
  assert.equal((await page(async () => ({ body: same }), 'same')).next, null);
});

test('the demo reads like the real thing', async () => {
  const real = await read(request);
  const pretend = demo();
  assert.deepEqual(pretend.values, real.values);
  assert.deepEqual(pretend.items.map((entry) => entry.id), real.items.map((entry) => entry.id));
});

test('a link to the service cannot leave it', () => {
  const link = ownPage('https://service.example/', '../../x y');
  if (list?.link) assert.ok(link.startsWith('https://service.example/') && link.includes('..%2F..%2Fx%20y'));
  else assert.equal(link, null);
  assert.equal(ownPage(null, 'a'), null);
});
