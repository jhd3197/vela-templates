// The packaged app in a real, disposable Vela.
//
//   python scripts/automation.py build && node tests/browser/app.e2e.mjs
import assert from 'node:assert/strict';
import list from '../../__ID__/fields.js';
import { bench } from '../../tools/bench.mjs';

const [title] = list.fields;

await bench(async (t) => {
  const desk = await t.client();
  await t.installByHand(desk);
  let app = await t.open(desk);
  await app.getByText('Nothing here yet.').waitFor();
  await t.shot(desk, 'empty');
  t.step('installed the ZIP and opened an empty list');

  const add = app.getByLabel(`New ${list.one}`);
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await add.fill(name);
    await add.press('Enter');
    await app.getByRole('button', { name: new RegExp(`^${name}`) }).waitFor();
  }
  await app.getByRole('button', { name: /^Beta/ }).click();
  await app.getByLabel(title.label, { exact: true }).fill('Beta two');
  await app.getByLabel(title.label, { exact: true }).press('Tab');
  await app.getByRole('heading', { name: 'Beta two' }).waitFor();
  await t.shot(desk, 'item');
  await desk.keyboard.press('Escape');
  await app.getByRole('heading', { name: 'Beta two' }).waitFor({ state: 'detached' });
  t.step('added three with the keyboard and changed one');

  // A phone reads what was saved, and removes something by touch.
  const phone = await t.phone();
  const pocket = await t.open(phone);
  await pocket.getByRole('button', { name: /^Beta two/ }).tap();
  await pocket.getByRole('button', { name: `Remove ${list.one}` }).tap();
  await pocket.getByRole('button', { name: 'Undo' }).tap();
  await pocket.getByRole('button', { name: /^Beta two/ }).waitFor();
  await t.shot(phone, 'phone');
  t.step('the phone shows the same list, and removing can be undone');

  // Both change it from the same version. Neither may lose its change.
  await pocket.getByLabel(`New ${list.one}`).fill('From the phone');
  await pocket.getByRole('button', { name: 'Add', exact: true }).tap();
  await pocket.getByRole('button', { name: /^From the phone/ }).waitFor();
  await add.fill('From the desk');
  await add.press('Enter');
  await app.getByText('Another device saved changes here.').waitFor();
  await app.getByRole('button', { name: 'Add my change to theirs' }).click();
  await app.getByRole('button', { name: /^From the phone/ }).waitFor();
  await app.getByRole('button', { name: /^From the desk/ }).waitFor();
  t.step('two devices changed the list at once and both changes are kept');

  await app.getByLabel(/^Search/).fill('alpha');
  await app.getByRole('button', { name: /^Beta two/ }).waitFor({ state: 'detached' });
  assert.equal(await app.locator('.rows .row').count(), 1);
  await app.getByLabel(/^Search/).fill('');

  const summary = await t.summary((found) => found.rows?.length >= 4);
  assert.ok(summary.rows.some((row) => row.label === 'Alpha') || summary.rows.at(-1).label.endsWith('more'));
  t.step('search works and the desk shows what is next');

  await t.vela.restart();
  app = await t.open(desk);
  await app.getByRole('button', { name: /^From the desk/ }).waitFor();
  t.step('everything is there after Vela restarts');

  await t.checkShapes(desk, async (view) => {
    await view.getByRole('button', { name: /^Alpha/ }).click();
    await view.getByRole('heading', { name: 'Alpha' }).waitFor();
  });
  t.step('fits every window');
});
