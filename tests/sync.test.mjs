// Two windows on one saved document, with the real shared document code and a
// Vela that answers as slowly, or not at all, as a test wants.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { keepUp, steady } from '../kit/vela-sync.js';
import { createDocument } from '../kit/vela-document.js';

const windows = [];
after(() => windows.forEach((keep) => keep.stop()));
globalThis.document = { visibilityState: 'visible', addEventListener() {} };
const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeVela() {
  const server = { value: null, revision: 0, down: false, readDelay: 0, writes: 0 };
  const guard = () => { if (server.down) throw new Error('Failed to fetch'); };
  const vela = () => ({
    storage: {
      read: async () => { guard(); const answer = structuredClone({ value: server.value, revision: server.revision }); await wait(server.readDelay); return answer; },
      write: async (value, revision) => {
        await wait(1);
        guard();
        if (revision !== server.revision) throw Object.assign(new Error('Changed'), { status: 409 });
        Object.assign(server, { value: structuredClone(value), revision: revision + 1, writes: server.writes + 1 });
        return structuredClone({ value: server.value, revision: server.revision });
      },
    },
    widgets: { publish: async (id, summary) => { server.desk = { ...server.desk, [id]: summary }; } },
    setUnsavedChanges: async () => {}, onSave() {},
  });
  return { server, vela };
}

async function window_(vela, options) {
  const api = steady(vela);
  const saved = createDocument({ vela: api, initial: { items: [] } });
  await saved.load();
  const shell = { saved, vela: api, granted: () => true, render() {}, save: (edit) => saved.change(edit).then(() => true, () => false) };
  const keep = keepUp(shell, { every: 1e6, ...options });
  windows.push(keep);
  return { saved, keep };
}
const add = (name) => (draft) => { if (!draft.items.includes(name)) draft.items.push(name); };

test('changes made at the same moment are both kept, without a question', async () => {
  const { server, vela } = fakeVela();
  const [a, b] = [await window_(vela()), await window_(vela())];
  assert.deepEqual(await Promise.all([a.keep.put(add('a')), b.keep.put(add('b')), a.keep.put(add('c'))]), [true, true, true]);
  assert.deepEqual([...server.value.items].sort(), ['a', 'b', 'c']);
  assert.equal(a.saved.state.conflict, null);
  assert.equal(b.saved.state.conflict, null);
});

test('a change that would undo somebody’s words waits for an answer', async () => {
  const { server, vela } = fakeVela();
  server.value = { items: ['old'] };
  const [a, b] = [await window_(vela()), await window_(vela())];
  const name = (from, to) => Object.assign((draft) => { draft.items[0] = to; }, { clash: (theirs) => theirs.items[0] !== from && theirs.items[0] !== to });
  assert.equal(await a.keep.put(name('old', 'mine')), true);
  assert.equal(await b.keep.put(name('old', 'yours')), false);
  assert.equal(b.saved.state.conflict.value.items[0], 'mine');
  await b.saved.keepMine();
  assert.equal(server.value.items[0], 'yours');
});

test('a slow read cannot bring back an older document', async () => {
  const { server, vela } = fakeVela();
  const a = await window_(vela());
  await a.keep.put(add('a'));
  server.readDelay = 20;
  const reading = a.saved.sync();
  await a.keep.put(add('b'));
  await reading;
  assert.deepEqual(a.saved.value.items, ['a', 'b']);
  assert.equal(a.saved.state.revision, server.revision);
});

test('without Vela a change is held and saved by itself afterwards', async () => {
  const { server, vela } = fakeVela();
  const a = await window_(vela());
  server.down = true;
  assert.equal(await a.keep.put(add('a')), false);
  await a.keep.look();
  assert.equal(a.keep.away, true);
  assert.equal(a.saved.state.error.message, 'Vela cannot be reached right now.');
  assert.deepEqual(a.saved.value.items, ['a'], 'it stays on screen');
  server.down = false;
  await a.keep.look();
  assert.equal(a.keep.away, false);
  assert.deepEqual(server.value.items, ['a']);
});

test('the desk is told once about each state, also after a merge', async () => {
  const { server, vela } = fakeVela();
  const desk = (value) => ({ list: { value: String(value.items.length) } });
  const [a, b] = [await window_(vela(), { desk }), await window_(vela(), { desk })];
  await Promise.all([a.keep.put(add('a')), b.keep.put(add('b'))]);
  await wait();
  assert.deepEqual(server.desk, { list: { value: '2' } });
});
