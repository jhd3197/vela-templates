import assert from 'node:assert/strict';
import test from 'node:test';
import { createPictures } from '../kit/vela-media.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function bench(answer = (item, n) => ({ url: `ticket-${n}`, expiresIn: 600 }), options = {}) {
  let at = 1_000_000;
  let count = 0;
  const asked = [];
  const world = { asked, drawn: 0, wait: (ms) => (at += ms) };
  const vela = { media: { open: async (items) => (asked.push(items), { items: items.map((item) => answer(item, ++count)) }) } };
  world.vela = vela;
  world.pictures = createPictures({ vela, changed: () => (world.drawn += 1), now: () => at, later: () => {}, ...options });
  return world;
}

test('pictures wanted together are asked for together, once', async () => {
  const world = bench();
  for (let index = 0; index < 60; index++) assert.equal(world.pictures.url('thumb', { id: index }), null);
  await settle();
  assert.deepEqual(world.asked.map((group) => group.length), [50, 10]);
  assert.equal(world.pictures.url('thumb', { id: 3 }), 'ticket-4');
  await settle();
  assert.equal(world.asked.length, 2);
});

test('one that fails at once is tried once more, then left alone for a while', async () => {
  const world = bench();
  const want = async () => {
    const url = world.pictures.url('thumb', { id: 'a' });
    await settle();
    return url;
  };
  await want();
  world.pictures.lost('thumb', { id: 'a' }, 'ticket-1');
  assert.equal(await want(), null);
  assert.equal(world.asked.length, 1);
  world.wait(3_100);
  await want();
  assert.equal(world.asked.length, 2);
  world.pictures.lost('thumb', { id: 'a' }, 'ticket-2');
  world.wait(60_000);
  await want();
  assert.equal(world.asked.length, 2);
  world.wait(241_000);
  await want();
  assert.equal(world.asked.length, 3);
});

test('nothing more is loaded while the service refuses the key', async () => {
  let refused = false;
  const world = bench(undefined, { refused: () => refused });
  const ids = ['shown', 'not yet'];
  ids.forEach((id) => world.pictures.url('thumb', { id }));
  await settle();
  world.pictures.shown('thumb', { id: 'shown' }, 'ticket-1');
  refused = true;
  assert.deepEqual([...ids, 'new'].map((id) => world.pictures.url('thumb', { id })), ['ticket-1', null, null]);
  await settle();
  assert.equal(world.asked.length, 1);
  refused = false;
  assert.equal(world.pictures.url('thumb', { id: 'not yet' }), 'ticket-2');
});

test('a refused group is asked for again after a moment', async () => {
  const world = bench();
  let busy = true;
  world.vela.media.open = ((open) => async (items) => { if (busy) throw new Error('Too many at once'); return open(items); })(world.vela.media.open);
  world.pictures.url('thumb', { id: 'a' });
  await settle();
  assert.equal(world.pictures.missing('thumb', { id: 'a' }), true);
  busy = false;
  world.wait(3_100);
  world.pictures.url('thumb', { id: 'a' });
  await settle();
  assert.equal(world.pictures.url('thumb', { id: 'a' }), 'ticket-1');
});

test('one on screen keeps its address, and gets another when that ended', async () => {
  const world = bench();
  world.pictures.url('thumb', { id: 'a' });
  await settle();
  world.pictures.shown('thumb', { id: 'a' }, 'ticket-1');
  world.wait(3_600_000);
  assert.equal(world.pictures.url('thumb', { id: 'a' }), 'ticket-1');
  await settle();
  assert.equal(world.asked.length, 1);
  world.pictures.lost('thumb', { id: 'a' }, 'ticket-1');
  assert.equal(world.pictures.url('thumb', { id: 'a' }), null);
  await settle();
  assert.equal(world.pictures.url('thumb', { id: 'a' }), 'ticket-2');
  // A late failure of the first address says nothing about the second.
  world.pictures.lost('thumb', { id: 'a' }, 'ticket-1');
  assert.equal(world.pictures.url('thumb', { id: 'a' }), 'ticket-2');
});

test('a picture first drawn after its address ended is asked for again', async () => {
  const world = bench();
  world.pictures.url('thumb', { id: 'far down' });
  await settle();
  world.wait(700_000);
  world.pictures.lost('thumb', { id: 'far down' }, 'ticket-1');
  world.pictures.url('thumb', { id: 'far down' });
  await settle();
  assert.equal(world.pictures.url('thumb', { id: 'far down' }), 'ticket-2');
});

test('nothing asked of an earlier connection is shown after it changed', async () => {
  let release;
  const world = bench();
  world.pictures = createPictures({
    vela: { media: { open: (items) => new Promise((resolve) => (release = () => resolve({ items: items.map(() => ({ url: 'old', expiresIn: 600 })) }))) } },
  });
  world.pictures.url('thumb', { id: 'a' });
  await settle();
  world.pictures.forget();
  release();
  await settle();
  assert.equal(world.pictures.url('thumb', { id: 'a' }), null);
});

test('a demo draws its own pictures and Vela is not asked', async () => {
  const asked = [];
  const pictures = createPictures({ vela: { media: { open: async (items) => (asked.push(items), { items: [] }) } }, standIn: (id, params) => `data:${id}-${params.id}` });
  assert.equal(pictures.url('thumb', { id: 'a' }), 'data:thumb-a');
  await settle();
  assert.equal(asked.length, 0);
});

test('an app can tell that there is no picture from not having one yet', async () => {
  const world = bench();
  world.pictures.url('thumb', { id: 'a' });
  assert.equal(world.pictures.missing('thumb', { id: 'a' }), false);
  await settle();
  world.pictures.lost('thumb', { id: 'a' }, 'ticket-1');
  assert.equal(world.pictures.missing('thumb', { id: 'a' }), true);
  // A demo that has no picture for something must not ask the service instead.
  const asked = [];
  const demo = createPictures({ vela: { media: { open: async (items) => asked.push(items) } }, standIn: () => false });
  assert.equal(demo.url('thumb', { id: 'a' }), null);
  assert.equal(demo.missing('thumb', { id: 'a' }), true);
  await settle();
  assert.equal(asked.length, 0);
});
