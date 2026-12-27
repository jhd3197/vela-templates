import assert from 'node:assert/strict';
import test from 'node:test';
import list from '../__ID__/fields.js';
import { clean, edits, find, initial, isDone, MAX_ITEMS, nameOf, normalise, toCsv, today } from '../__ID__/model.js';

const [title] = list.fields;
const example = { fields: [{ id: 'name', label: 'Name', type: 'text' }, { id: 'count', label: 'Count', type: 'number' }, { id: 'day', label: 'Day', type: 'date' }, { id: 'done', label: 'Done', type: 'check' }], done: 'done' };
const apply = (value, ...changes) => changes.reduce((draft, change) => (change(draft), draft), structuredClone(value));
const add = (id, values, at = 0) => edits.add(example, id, values, at);

test('the list starts with a name, and every field can be shown', () => {
  assert.equal(title.type, 'text');
  assert.equal(new Set(list.fields.map((field) => field.id)).size, list.fields.length);
  assert.ok(list.fields.every((field) => ['text', 'note', 'number', 'date', 'choice', 'check'].includes(field.type)));
  assert.ok(!list.done || list.fields.some((field) => field.id === list.done && field.type === 'check'));
});

test('a field keeps only what it can hold', () => {
  assert.equal(clean({ type: 'number' }, '2,5'), 2.5);
  assert.equal(clean({ type: 'number' }, 'many'), null);
  assert.equal(clean({ type: 'number' }, 0), 0);
  assert.equal(clean({ type: 'date' }, '2026-02-31x'), null);
  assert.equal(clean({ type: 'text' }, '  '), null);
  assert.equal(clean({ type: 'check' }, 'yes'), false);
});

test('a thing needs a name and keeps it', () => {
  let value = apply(initial, add('a', { count: 2 }));
  assert.equal(value.items.length, 0);
  value = apply(initial, add('a', { name: 'Rice', count: 2 }), edits.set(example, 'a', 'name', '  '), edits.set(example, 'a', 'count', 0));
  assert.equal(nameOf(example, value.items[0]), 'Rice');
  assert.equal(value.items[0].values.count, 0);
});

test('two devices can change the same thing without losing either change', () => {
  const start = apply(initial, add('a', { name: 'Rice' }));
  const both = apply(start, edits.set(example, 'a', 'count', 3), edits.set(example, 'a', 'day', '2026-03-01'));
  assert.deepEqual(both.items[0].values, { name: 'Rice', count: 3, day: '2026-03-01' });
  assert.equal(apply(both, add('a', { name: 'Again' })).items.length, 1, 'a repeated change adds nothing twice');
});

test('removing can be undone, and a field that is gone keeps what it held', () => {
  const start = apply(initial, add('a', { name: 'Rice', count: 3 }));
  assert.deepEqual(apply(start, edits.remove(['a']), edits.restore(start.items)), start);
  const fewer = { fields: [example.fields[0]] };
  const later = apply(normalise(start), edits.set(fewer, 'a', 'name', 'Brown rice'));
  assert.equal(later.items[0].values.count, 3);
});

test('what was saved by hand or by another version cannot break the app', () => {
  assert.deepEqual(normalise(null), initial);
  assert.deepEqual(normalise({ items: [{ id: 'a' }, { id: 'a' }, null, { id: 3 }] }).items, [{ id: 'a', at: 0, values: {} }]);
  assert.equal(normalise({ items: Array.from({ length: MAX_ITEMS + 5 }, (_, index) => ({ id: `n${index}` })) }).items.length, MAX_ITEMS);
});

test('search, choice and order', () => {
  const { items } = apply(initial, add('a', { name: 'Rice 10', count: 5 }, 1), add('b', { name: 'Rice 9', day: '2026-01-02' }, 2), add('c', { name: 'Soap', done: true }, 3));
  const names = (options) => find(example, items, options).map((entry) => nameOf(example, entry));
  assert.deepEqual(names({}), ['Rice 9', 'Rice 10']);
  assert.deepEqual(names({ order: 'name', show: 'all' }), ['Rice 9', 'Rice 10', 'Soap']);
  assert.deepEqual(names({ order: 'count' }), ['Rice 10', 'Rice 9']);
  assert.deepEqual(names({ query: 'RICE 9' }), ['Rice 9']);
  assert.deepEqual(names({ show: 'done' }), ['Soap']);
  assert.equal(isDone(example, items[2]), true);
});

test('a spreadsheet cannot be made to run what somebody typed', () => {
  const { items } = apply(initial, add('a', { name: '=1+1', count: -2 }), add('b', { name: 'Salt, "fine"' }));
  assert.equal(toCsv(example, items), 'Name,Count,Day,Done\r\n\'=1+1,-2,,\r\n"Salt, ""fine""",,,\r\n');
});

test('today is the day on this device', () => {
  assert.equal(today(new Date(2026, 0, 5, 0, 10)), '2026-01-05');
});
