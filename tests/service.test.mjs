import test from 'node:test';
import assert from 'node:assert/strict';
import { createService, inTurn, settleAll, bindingOf, errorFromVela, errorFromReply, CHECK_MS, CONCURRENCY, POLL_MS, MAX_BACKOFF_MS } from '../kit/vela-service.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => ((resolve = yes), (reject = no)));
  return { promise, resolve, reject };
};

function bench({ load = async ({ request }) => (await request('/one')).body, status = { connected: true, endpoint: 'http://a', revision: 'r1' }, reply = async () => ({ status: 200, body: 'ok' }), ...rest } = {}) {
  let at = 1_000_000;
  const timers = new Map();
  let next = 1;
  let visible = true;
  let changed = () => {};
  const calls = { status: 0, invoke: [], resets: [] };
  const world = {
    status,
    reply,
    calls,
    timers,
    advance: async (ms) => {
      at += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= at) (timers.delete(id), timer.run());
      await flush();
      await flush();
    },
    show: async (value) => {
      visible = value;
      changed();
      await flush();
    },
    waiting: () => [...timers.values()].map((timer) => timer.at - at),
  };
  world.service = createService({
    name: 'Example',
    load,
    demo: () => 'made up',
    onReset: (change) => calls.resets.push(change),
    vela: {
      connections: {
        status: async () => (calls.status++, typeof world.status === 'function' ? world.status() : world.status),
        invoke: (operation, payload) => (calls.invoke.push(payload), world.reply(payload)),
      },
    },
    clock: { now: () => at, set: (run, ms) => (timers.set(next, { run, at: at + ms }), next++), clear: (id) => timers.delete(id) },
    view: { visible: () => visible, onChange: (run) => ((changed = run), () => (changed = () => {})) },
    ...rest,
  });
  return world;
}
const fail = (status, message = '') => async () => Promise.reject(Object.assign(new Error(message), { status }));

test('every way an answer goes wrong has its own name', () => {
  const vela = (status, message) => errorFromVela(Object.assign(new Error(message), { status }), 'X').kind;
  assert.deepEqual([vela(409), vela(401), vela(403), vela(408), vela(504), vela(429), vela(502, 'x is unreachable'), vela(502, 'x sent more than 2 MiB'), vela(422, 'path'), vela(422, 'Failed to fetch')], ['setup', 'revoked', 'revoked', 'timeout', 'timeout', 'limited', 'offline', 'too-large', 'refused', 'offline']);
  const reply = (status) => errorFromReply({ status }, 'X')?.kind;
  assert.deepEqual([reply(200), reply(204), reply(302), reply(401), reply(403), reply(404), reply(418), reply(429), reply(503)], [undefined, undefined, 'moved', 'denied', 'denied', 'missing', 'refused', 'limited', 'offline']);
});

test('a binding changes with the address or the credential', () => {
  const base = { connected: true, endpoint: 'http://a', checked_at: '1' };
  assert.equal(bindingOf({ ...base, connected: false }), null);
  assert.notEqual(bindingOf(base), bindingOf({ ...base, checked_at: '2' }));
  assert.notEqual(bindingOf(base), bindingOf({ ...base, endpoint: 'http://b' }));
  assert.equal(bindingOf({ ...base, revision: 'r' }), 'r');
});

test('it refreshes while visible, stops while hidden and looks again on return', async () => {
  const world = bench();
  await world.service.start();
  assert.equal(world.service.state.phase, 'ready');
  assert.deepEqual(world.waiting(), [POLL_MS]);
  await world.advance(POLL_MS);
  assert.equal(world.calls.invoke.length, 2);
  await world.show(false);
  assert.deepEqual(world.waiting(), []);
  await world.advance(POLL_MS * 10);
  assert.equal(world.calls.invoke.length, 2);
  await world.show(true);
  assert.equal(world.calls.invoke.length, 3);
  world.service.stop();
  assert.deepEqual(world.waiting(), []);
});

test('an app that reads seldom still notices another connection soon', async () => {
  const world = bench({ pollMs: CHECK_MS * 10 });
  await world.service.start();
  assert.equal(world.service.state.nextAt, world.service.state.loadedAt + CHECK_MS * 10);
  await world.advance(CHECK_MS);
  await world.advance(CHECK_MS);
  assert.equal(world.calls.invoke.length, 1);
  assert.equal(world.calls.status, 3);
  world.status = { connected: true, endpoint: 'http://b', revision: 'r2' };
  await world.advance(CHECK_MS);
  assert.equal(world.calls.invoke.length, 2);
  assert.deepEqual(world.calls.resets.at(-1), { from: 'r1', to: 'r2' });
  // Nobody else changes it: the service itself is read when its time comes.
  for (let check = 0; check < 10; check++) await world.advance(CHECK_MS);
  assert.equal(world.calls.invoke.length, 3);
  world.status = { connected: false };
  await world.advance(CHECK_MS);
  assert.equal(world.service.state.phase, 'setup');
  assert.equal(world.service.state.data, null);
  world.service.stop();
  assert.deepEqual(world.waiting(), []);
});

test('a failure keeps the last reading and its time, and waits longer each time', async () => {
  const world = bench();
  await world.service.start();
  const { loadedAt } = world.service.state;
  world.reply = fail(502, 'a is unreachable');
  const waits = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    await world.advance(world.waiting()[0]);
    assert.equal(world.service.state.phase, 'stale');
    assert.equal(world.service.state.data, 'ok');
    assert.equal(world.service.state.loadedAt, loadedAt);
    waits.push(world.waiting()[0]);
  }
  assert.deepEqual(waits, [60_000, 120_000, 240_000, MAX_BACKOFF_MS, MAX_BACKOFF_MS, MAX_BACKOFF_MS]);
  world.reply = async () => ({ status: 200, body: 'back' });
  await world.service.refresh();
  assert.deepEqual([world.service.state.phase, world.service.state.data, world.waiting()[0]], ['ready', 'back', POLL_MS]);
});

test('an app can say better what a failed answer means', async () => {
  const world = bench({ reply: async () => ({ status: 503, body: { state: 'starting' } }), explain: (reply) => (reply.body.state === 'starting' ? 'Example is still starting.' : null) });
  await world.service.start();
  await flush();
  assert.deepEqual([world.service.state.error.kind, world.service.state.error.message], ['offline', 'Example is still starting.']);
  world.reply = async () => ({ status: 500, body: {} });
  await world.service.refresh();
  assert.match(world.service.state.error.message, /problem of its own \(500\)/);
});

test('a refused credential stops polling until a person acts', async () => {
  const world = bench();
  await world.service.start();
  world.reply = async () => ({ status: 401, body: '401: Unauthorized' });
  await world.advance(POLL_MS);
  assert.equal(world.service.state.phase, 'denied');
  assert.deepEqual(world.waiting(), []);
  await world.advance(POLL_MS * 100);
  assert.equal(world.calls.invoke.length, 2);
});

test('access taken away by Vela also takes the readings away', async () => {
  const world = bench();
  await world.service.start();
  world.status = fail(403, 'Connections capability was not granted');
  await world.service.refresh();
  assert.deepEqual([world.service.state.phase, world.service.state.data], ['revoked', null]);
  assert.deepEqual(world.waiting(), []);
});

test('unfinished setup asks only Vela and continues when the owner finishes', async () => {
  const world = bench({ status: { connected: false, addressSet: true, endpoint: 'http://a' } });
  await world.service.start();
  assert.equal(world.service.state.phase, 'setup');
  assert.equal(world.calls.invoke.length, 0);
  world.status = { connected: true, endpoint: 'http://a', revision: 'r1' };
  await world.advance(3000);
  assert.equal(world.service.state.phase, 'ready');
  assert.deepEqual(world.calls.resets, [{ from: null, to: 'r1' }]);
});

test('an answer from the earlier connection never reaches the new one', async () => {
  const late = deferred();
  const world = bench();
  world.reply = () => late.promise;
  const first = world.service.start();
  await flush();
  // The owner rebinds while A is still thinking, and the app asks again.
  world.status = { connected: true, endpoint: 'http://b', revision: 'r2' };
  world.reply = async () => ({ status: 200, body: 'from B' });
  late.resolve({ status: 200, body: 'from A' });
  await first;
  await world.service.recheck();
  assert.equal(world.service.state.data, 'from B');
  assert.deepEqual(world.calls.resets.map((item) => item.to), ['r1', 'r2']);
  // Disconnecting forgets B as well.
  world.status = { connected: false };
  await world.service.recheck();
  assert.deepEqual([world.service.state.phase, world.service.state.data, world.service.state.loadedAt], ['setup', null, null]);
});

test('a detail asked of one connection is refused after a switch to the demo', async () => {
  const late = deferred();
  const world = bench();
  await world.service.start();
  world.reply = () => late.promise;
  const answer = world.service.request('/detail');
  await flush();
  await world.service.setDemo(true);
  late.resolve({ status: 200, body: 'late' });
  await assert.rejects(answer, { kind: 'superseded' });
});

test('the demo makes no calls and leaving it reads the service again', async () => {
  const world = bench();
  await world.service.setDemo(true);
  await world.service.start();
  assert.equal(world.service.state.data, 'made up');
  assert.deepEqual([world.calls.status, world.calls.invoke.length], [0, 0]);
  assert.deepEqual(world.waiting(), []);
  await assert.rejects(world.service.request('/x'), { kind: 'demo' });
  await world.service.setDemo(false);
  assert.equal(world.service.state.data, 'ok');
});

test('two requests run at once and one refresh runs at a time', async () => {
  let running = 0;
  let most = 0;
  const gate = deferred();
  const world = bench({
    load: async ({ request }) => (await settleAll(Array.from({ length: 6 }, (_, index) => () => request(`/${index}`)))).length,
    reply: async () => {
      most = Math.max(most, ++running);
      await gate.promise;
      running -= 1;
      return { status: 200, body: 1 };
    },
  });
  const first = world.service.start();
  const second = world.service.recheck();
  await flush();
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(most, CONCURRENCY);
  assert.equal(world.calls.invoke.length, 6);
});

test('a tolerated failure keeps its place and any other one stops the refresh', async () => {
  const jobs = [async () => 1, async () => Promise.reject(Object.assign(new Error('gone'), { kind: 'missing' })), async () => 3];
  assert.deepEqual((await settleAll(jobs, (error) => error.kind === 'missing')).map((item) => item.value ?? item.error.kind), [1, 'missing', 3]);
  await assert.rejects(settleAll(jobs), /gone/);
});

test('an answer the adapter cannot read is reported as such', async () => {
  const world = bench({ load: async () => { throw new TypeError('x is undefined'); } });
  await world.service.start();
  assert.equal(world.service.state.error.kind, 'invalid');
  assert.doesNotMatch(world.service.state.error.message, /undefined/);
});

test('two updates at once end with the newest, and a failure stops nothing', async () => {
  const sent = [];
  const waits = [deferred(), deferred(), deferred()];
  let value = 'old';
  const publish = inTurn(async (how) => {
    const seen = how ? 'cleared' : value;
    const mine = waits[sent.length];
    sent.push(seen);
    await mine?.promise;
  });
  const first = publish();
  await flush();
  value = 'new';
  const second = publish();
  assert.equal(publish(), second);
  const cleared = publish(true);
  value = 'newest';
  const last = publish();
  await flush();
  assert.deepEqual(sent, ['old']);
  waits[0].reject(new Error('The host is busy'));
  await assert.rejects(first);
  waits[1].resolve();
  waits[2].resolve();
  await Promise.all([second, cleared, last]);
  assert.deepEqual(sent, ['old', 'newest', 'cleared', 'newest']);
});
