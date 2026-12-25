import assert from 'node:assert/strict';
import test from 'node:test';
import { at, item, ownPage, page, plain, read, values } from '../__ID__/adapter.js';
import { demo } from '../__ID__/demo.js';
import { answers } from '../__ID__/sample.js';
import source from '../__ID__/source.js';

const sample = answers(Date.UTC(2026, 0, 2));
const request = async (path) => ({ body: sample[path] });
const failing = (kind) => async (path) => {
  if (path === source.probe) throw Object.assign(new Error(kind), { kind });
  return { body: sample[path] };
};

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

test('readings come from the service, and a missing page is not reported as zero', async () => {
  assert.equal((await values(request))[0].value, '4.2.0');
  assert.deepEqual((await values(failing('missing'))).map((entry) => entry.value), source.values.map(() => null));
  await assert.rejects(values(failing('denied')), { kind: 'denied' });
});

test('an item without an ID is left out, and one without a name keeps its ID', () => {
  assert.equal(item({ name: 'No ID' }), null);
  assert.equal(item({ id: 7 }).title, '7');
  assert.equal(item({ id: 'x', name: 'X', updated: 'never' }).at, null);
});

test('an answer with another shape is refused', async () => {
  await assert.rejects(page(async () => ({ body: { items: 'none' } })), { kind: 'invalid' });
});

test('refreshing reads as many parts as were on screen', async () => {
  const asked = [];
  const parts = async (path, { query } = {}) => {
    if (path !== source.list.path) return { body: sample[path] };
    asked.push(query.cursor ?? null);
    return { body: { items: [{ id: `item-${asked.length}` }], next: asked.length < 3 ? asked.length : null } };
  };
  const answer = await read(parts, 2);
  assert.deepEqual(asked, [null, '1']);
  assert.equal(answer.items.length, 2);
  assert.equal(answer.next, '2');
});

test('a service that repeats its cursor cannot keep the app reading', async () => {
  const answer = await page(async () => ({ body: { items: [], next: 'same' } }), 'same');
  assert.equal(answer.next, null);
});

test('the demo reads like the real thing', async () => {
  const real = await read(request);
  const pretend = demo();
  assert.deepEqual(pretend.values, real.values);
  assert.deepEqual(pretend.items.map((entry) => entry.id), real.items.map((entry) => entry.id));
});

test('a link to the service cannot leave it', () => {
  assert.equal(ownPage('https://service.example/', '../../x y'), 'https://service.example/items/..%2F..%2Fx%20y');
  assert.equal(ownPage(null, 'a'), null);
});
