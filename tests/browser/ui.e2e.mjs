// What only a real page can show about the shared controls.
//
//   VELA_ROOT=../vela node tests/browser/ui.e2e.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = createRequire(path.resolve(process.env.VELA_ROOT || path.join(root, '../vela'), 'web/package.json'))('playwright');
const server = http.createServer(async (request, response) => {
  const name = path.basename(new URL(request.url, 'http://x').pathname);
  if (!name) return response.setHeader('content-type', 'text/html').end('<!doctype html><link rel="stylesheet" href="vela-app.css"><link rel="stylesheet" href="vela-shell.css"><main id="root"></main>');
  const body = await fs.readFile(path.join(root, 'kit', name)).catch(() => null);
  response.writeHead(body ? 200 : 404, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: process.env.VELA_BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 260, height: 600 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const draw = (parts) => page.evaluate(async (parts) => {
    const { h, mount } = await import('./vela-ui.js');
    const PARTS = {
      note: () => h('div', { key: 'note' }, 'Not saved'),
      plain: () => h('p', {}, 'Without a key'),
      list: () => h('ul', { key: 'list' }, h('li', {}, 'One')),
      fold: () => h('details', { key: 'fold' }, h('summary', {}, 'License'), h('p', {}, 'The words')),
      warn: () => h('div', { class: 'note note-warn', key: 'warn' }, h('p', {}, 'Not saved')),
      tall: () => h('div', { key: 'tall', style: 'height: 3000px' }),
      rows: () => h('ul', { class: 'rows', key: 'rows' }, h('li', { class: 'row', 'aria-current': 'true' }, 'Only one')),
      form: () => h('section', { key: 'form' }, h('input', { 'aria-label': 'New item', value: '' })),
    };
    mount(document.getElementById('root'), parts.map((part) => PARTS[part]()));
    return [...document.getElementById('root').children].map((child) => child.dataset.key ?? 'plain');
  }, parts);

  // Somebody types while a note above the field comes and goes.
  assert.deepEqual(await draw(['note', 'list', 'form']), ['note', 'list', 'form']);
  const field = page.getByLabel('New item');
  await field.pressSequentially('half a wo');
  const typing = async (parts) => {
    assert.deepEqual(await draw(parts), parts);
    assert.deepEqual([await field.inputValue(), await field.evaluate((element) => element === document.activeElement)], ['half a wo', true], parts.join(' '));
  };
  await typing(['list', 'form']);
  await typing(['note', 'list', 'form']);
  await typing(['plain', 'form', 'list']);
  await typing(['form', 'list']);
  await typing(['list', 'plain', 'form', 'note']);
  await field.pressSequentially('rd');
  assert.equal(await field.inputValue(), 'half a word');

  // A license somebody opened stays open when the page is drawn again.
  await draw(['fold', 'form']);
  await page.getByText('License').click();
  await draw(['note', 'fold', 'form']);
  assert.ok(await page.getByText('The words').isVisible(), 'a redraw closed the license');

  // A warning stays in view on a long screen, and a chosen row stays inside its border.
  await page.evaluate(() => { const root = document.getElementById('root'); root.className = 'screen'; root.style.cssText = 'height: 300px; overflow: auto; display: block'; });
  await draw(['warn', 'rows', 'tall']);
  assert.notEqual(await page.locator('.row').evaluate((row) => getComputedStyle(row).borderTopLeftRadius), '0px');
  await page.locator('#root').evaluate((root) => { root.scrollTop = 2000; });
  assert.ok((await page.getByText('Not saved').boundingBox()).y < 60, 'the warning scrolled away');
  await page.evaluate(() => { const root = document.getElementById('root'); root.className = ''; root.style.cssText = ''; });

  // A picture is ready at once, whether the browser can hand over bytes itself or not.
  for (const native of [true, false]) {
    const png = await page.evaluate(async (native) => {
      if (!native) delete Uint8Array.fromBase64;
      const canvas = Object.assign(document.createElement('canvas'), { width: 3, height: 2 });
      canvas.getContext('2d').fillRect(0, 0, 3, 2);
      canvas.toBlob = () => { throw new Error('waits for an idle page'); };
      const { pngOf } = await import('./vela-files.js');
      return [...new Uint8Array(await pngOf(canvas)).slice(0, 24)];
    }, native);
    assert.deepEqual(png.slice(0, 8), [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual([png[19], png[23]], [3, 2]);
  }

  // A message uses the width of a phone.
  await page.evaluate(async () => (await import('./vela-ui.js')).toast('Milk was taken off the list', () => {}));
  const { width, height } = await page.locator('.vela-toast').boundingBox();
  assert.ok(width > 200 && width <= 228 && height < 70, `the message is ${width} by ${height}`);
  console.log('PASS: typing and open parts survive a changing page, warnings stay in view, and messages fit a phone');
} finally {
  await browser.close();
  server.close();
}
