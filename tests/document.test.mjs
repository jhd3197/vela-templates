import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from '../kit/vela-document.js';

// Vela's own rule: a write names the revision it was based on.
function server(value = null) {
  const store = { value, revision: value ? 1 : 0, writes: 0, down: false };
  store.client = () => {
    const client = {
      unsaved: false,
      save: null,
      storage: {
        read: async () => ({ value: structuredClone(store.value), revision: store.revision }),
        write: async (next, revision) => {
          if (store.down) throw Object.assign(new Error('Vela did not respond.'), { status: 408 });
          if (revision !== store.revision) throw Object.assign(new Error('Changed elsewhere'), { status: 409 });
          Object.assign(store, { value: structuredClone(next), revision: revision + 1, writes: store.writes + 1 });
          return { value: next, revision: store.revision };
        },
      },
      setUnsavedChanges: async (dirty) => (client.unsaved = dirty),
      onSave: (run) => (client.save = run),
    };
    return client;
  };
  return store;
}
const add = (item) => (draft) => void draft.items.push(item);
const open = async (store) => {
  const vela = store.client();
  const document = createDocument({ vela, initial: { items: [] } });
  await document.load();
  return { vela, document };
};

test('an edit is saved and another client sees it', async () => {
  const store = server();
  const a = await open(store);
  const b = await open(store);
  await a.document.change(add('one'));
  assert.deepEqual(b.document.value.items, []);
  await b.document.sync();
  assert.deepEqual(b.document.value.items, ['one']);
  assert.equal(a.vela.unsaved, false);
});

test('a conflict keeps the edit, and it can go on top of the other one', async () => {
  const store = server();
  const a = await open(store);
  const b = await open(store);
  await a.document.change(add('from a'));
  await assert.rejects(b.document.change(add('from b')), { status: 409 });
  assert.deepEqual(b.document.value.items, ['from b']);
  assert.equal(b.document.state.dirty, true);
  assert.equal(b.vela.unsaved, true);
  assert.deepEqual(store.value.items, ['from a']);
  // Closing with "Save and leave" must not pretend it worked.
  await assert.rejects(b.vela.save(), /Another device/);
  await b.document.keepMine();
  assert.deepEqual(store.value.items, ['from a', 'from b']);
  assert.equal(b.vela.unsaved, false);
});

test('taking the other version drops the edit and says there is nothing unsaved', async () => {
  const store = server();
  const a = await open(store);
  const b = await open(store);
  await a.document.change(add('from a'));
  await b.document.change(add('from b')).catch(() => {});
  b.document.takeTheirs();
  assert.deepEqual(b.document.value.items, ['from a']);
  assert.equal(b.vela.unsaved, false);
  assert.equal(store.writes, 1);
});

test('a failed save is kept, reported to the host and can be tried again', async () => {
  const store = server();
  const a = await open(store);
  store.down = true;
  await assert.rejects(a.document.change(add('one')), { status: 408 });
  assert.deepEqual(a.document.value.items, ['one']);
  assert.equal(a.vela.unsaved, true);
  await assert.rejects(a.vela.save(), { status: 408 });
  store.down = false;
  await a.document.retry();
  assert.deepEqual(store.value.items, ['one']);
});

test('quick edits are written in order without conflicting with themselves', async () => {
  const store = server();
  const a = await open(store);
  await Promise.all(['a', 'b', 'c'].map((item) => a.document.change(add(item))));
  assert.deepEqual(store.value.items, ['a', 'b', 'c']);
});

test('a demo saves nothing and leaves the real document as it was', async () => {
  const store = server({ items: ['real'] });
  const a = await open(store);
  a.document.detach({ items: ['made up'] });
  await a.document.change(add('played with'));
  assert.deepEqual(a.document.value.items, ['made up', 'played with']);
  assert.equal(store.writes, 0);
  assert.equal(a.vela.unsaved, false);
  await a.document.sync();
  assert.deepEqual(a.document.value.items, ['made up', 'played with']);
  a.document.attach();
  assert.deepEqual(a.document.value.items, ['real']);
});

test('a demo opened during a save shows only its own things', async () => {
  const store = server({ items: ['real'] });
  const { document } = await open(store);
  const saving = document.change(add('mine'));
  document.detach({ items: ['made up'] });
  await saving;
  assert.deepEqual(document.value.items, ['made up']);
  assert.deepEqual(store.value.items, ['real', 'mine'], 'what was already sent is saved');
  document.attach();
  assert.deepEqual(document.value.items, ['real', 'mine']);
  await document.change(add('next'));
  assert.deepEqual(store.value.items, ['real', 'mine', 'next']);
});

test('another client winning that save does not reach into the demo', async () => {
  const store = server();
  const a = await open(store);
  const b = await open(store);
  await a.document.change(add('from a'));
  const saving = b.document.change(add('from b'));
  b.document.detach({ items: ['made up'] });
  await saving;
  assert.deepEqual(b.document.value.items, ['made up']);
  assert.equal(b.document.state.conflict, null);
  b.document.attach();
  assert.deepEqual(b.document.value.items, ['from a']);
});

test('a change made right after the demo ends is not lost to the older save', async () => {
  const store = server();
  const { document } = await open(store);
  const saving = document.change(add('one'));
  document.detach({ items: [] });
  document.attach();
  document.change(add('two'));
  await saving;
  assert.deepEqual(store.value.items, ['one', 'two']);
  assert.equal(document.state.dirty, false);
});

test('a slow read does not bring back an older document', async () => {
  const store = server();
  const a = await open(store);
  let release;
  const { read } = a.vela.storage;
  a.vela.storage.read = async () => {
    const answer = await read();
    await new Promise((resolve) => (release = resolve));
    return answer;
  };
  const looking = a.document.sync();
  await new Promise((resolve) => setImmediate(resolve));
  await a.document.change(add('new'));
  release();
  await looking;
  assert.deepEqual(a.document.value.items, ['new']);
  await a.document.change(add('newer'));
  assert.deepEqual(store.value.items, ['new', 'newer']);
});

test('an edit is on its way as soon as it is shown', async () => {
  const { document } = await open(server());
  const seen = [];
  document.subscribe(({ dirty, saving }) => seen.push(`${dirty ? 'dirty' : 'saved'}${saving ? ' saving' : ''}`));
  await document.change(add('one'));
  assert.ok(!seen.includes('dirty'), seen.join(', '));
  assert.equal(seen.at(-1), 'saved');
});
