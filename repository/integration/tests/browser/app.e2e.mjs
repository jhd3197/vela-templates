// The packaged app in a real, disposable Vela, reading a pretend service.
//
//   python scripts/automation.py build && node tests/browser/app.e2e.mjs
import assert from 'node:assert/strict';
import { demo } from '../../__ID__/demo.js';
import source from '../../__ID__/source.js';
import { bench } from '../../tools/bench.mjs';
import { createExample } from '../../tools/example-service.mjs';

// Names from sample.js, so this follows the app. It needs at least three items.
const { list } = source;
const sample = demo();
const [first, second, third] = sample.items.map((entry) => entry.title);
assert.ok(third, 'sample.js needs three items for this test');
const starts = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

await bench(async (t) => {
  const service = await t.use(createExample({ token: 'right-key' })).start();
  const desk = await t.client();
  await t.installByHand(desk);
  t.step('installed the ZIP from the Marketplace');

  let app = await t.open(desk);
  await app.getByRole('button', { name: 'Try demo' }).click();
  await app.getByText('Demo.').waitFor();
  await t.shot(desk, 'demo');
  await app.getByRole('button', { name: 'Leave demo' }).click();
  await app.getByRole('button', { name: 'Try demo' }).waitFor();
  assert.equal(service.requests.length, 0);
  t.step('the demo is labelled and asks nobody anything');

  await desk.getByLabel('Service address').fill(service.url);
  await desk.getByLabel(source.secret, { exact: true }).fill('wrong-key');
  await desk.getByRole('button', { name: 'Connect', exact: true }).click();
  await app.getByText(`${source.name} did not accept the saved credential.`).waitFor();
  await t.connect({ secret: 'right-key' });
  await app.getByRole('button', { name: 'Try now' }).click();
  await app.locator(sample.values.length ? '.tile' : '.row').first().waitFor();
  assert.ok(service.requests.some((request) => request.authorized));
  t.step('a wrong key is explained, and the right one works');

  await app.getByRole('button', { name: list.label, exact: true }).click();
  await app.getByRole('button', { name: starts(first) }).waitFor();
  const last = app.getByRole('button', { name: starts(service.items.at(-1).title) });
  if (list.page) {
    assert.equal(await last.count(), 0);
    await app.getByRole('button', { name: 'Load more' }).click();
    await last.waitFor();
    await app.getByRole('button', { name: 'Refresh now' }).click();
  }
  await last.waitFor();
  assert.equal(await app.getByRole('button', { name: 'Load more' }).count(), 0);
  await app.getByRole('button', { name: `Add ${second} to favorites` }).click();
  await app.getByRole('button', { name: `Remove ${second} from favorites` }).waitFor();
  await app.getByRole('button', { name: starts(second) }).click();
  await app.getByRole('heading', { name: second }).waitFor();
  await t.shot(desk, 'item');
  t.step('read the whole list, opened one and marked it');

  await app.getByRole('button', { name: 'Options', exact: true }).click();
  await app.getByLabel('Show the readings on the desk').check();
  const summary = await t.summary((found) => found.rows?.length);
  if (sample.values.length) assert.equal(summary.rows[0].label, sample.values[0].label);
  assert.ok(Date.parse(summary.expiresAt) > Date.now());
  t.step('the desk shows readings only after they were turned on');

  await app.getByRole('button', { name: list.label, exact: true }).click();
  await t.checkFaults(app, desk, service, source.name);
  t.step('every failure is explained and keeps the dated answer');

  const phone = await t.phone();
  const pocket = await t.open(phone);
  await pocket.getByRole('button', { name: list.label, exact: true }).tap();
  await pocket.getByRole('button', { name: 'Favorites', exact: true }).tap();
  await pocket.getByRole('button', { name: starts(second) }).tap();
  await pocket.getByRole('heading', { name: second }).waitFor();
  await t.shot(phone, 'phone');
  t.step('the phone shows the same favorite');

  // Another service, chosen on another device. Nothing read from the first may
  // stay, or be asked for.
  const other = await t.use(createExample({ token: 'other-key' })).start();
  await t.connect({ endpoint: other.url });
  await t.connect({ secret: 'other-key' });
  await app.getByRole('button', { name: 'Refresh now' }).click();
  await app.getByText(`The ${source.name} connection changed.`).waitFor();
  assert.equal(await app.getByText(first).count(), 0);
  await app.getByRole('button', { name: 'Start again' }).click();
  await app.getByRole('button', { name: starts(first) }).waitFor();
  await app.getByRole('button', { name: `Add ${second} to favorites` }).waitFor({ state: 'attached' });
  assert.ok(other.requests.every((request) => request.authorized), 'the first key never reached the second service');
  await t.disconnect();
  await app.getByRole('button', { name: 'Refresh now' }).click();
  await app.getByRole('button', { name: 'Try demo' }).waitFor();
  t.step('changing or ending the connection leaves nothing behind');

  await t.checkShapes(desk, async (view) => {
    await view.getByRole('button', { name: 'Try demo' }).click();
    await view.getByRole('button', { name: list.label, exact: true }).click();
    await view.getByRole('button', { name: starts(second) }).click();
    await view.getByRole('heading', { name: second }).waitFor();
  });
  t.step('fits every window');
});
