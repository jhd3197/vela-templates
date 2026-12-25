// What every browser test of an app does: a disposable Vela with the real ZIP,
// a browser that notices errors and requests to anywhere else, pictures, and
// the checks that are the same for every app. The test itself only says what
// is special about this one.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readZip, writeZip } from '../scripts/app-check/zip.mjs';
import { appFolder, appRoot, loadPlaywright, startVela } from './vela-harness.mjs';

export const SHAPES = [
  ['wide', 1600, 900, 'dark'],
  ['snapped', 720, 900, 'light'],
  ['small-phone', 320, 640, 'light'],
  ['landscape', 740, 360, 'dark'],
];

/** The same package with another manifest, for tests only. */
export async function repack(from, to, edit) {
  const files = readZip(await fs.readFile(from)).map((file) => (file.name === 'app.json' ? { ...file, data: Buffer.from(JSON.stringify(edit(JSON.parse(file.data)), null, 2)) } : file));
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.writeFile(to, writeZip(files));
  return to;
}
const later = (version) => version.replace(/\d+$/, (last) => Number(last) + 1);

export async function bench(run) {
  const manifest = JSON.parse(await fs.readFile(path.join(appFolder, 'app.json'), 'utf8'));
  const { id, name, version } = manifest;
  const archive = path.join(appRoot, `dist/${id}-${version}.zip`);
  const shots = process.env.SHOTS || path.join(appRoot, '.local/shots');
  await fs.mkdir(shots, { recursive: true });
  const errors = [];
  const outside = new Set();
  const allowed = new Set();
  const stops = [];
  // The browser first: without one there is nothing to stop afterwards.
  const browser = await loadPlaywright().chromium.launch({ channel: process.env.VELA_BROWSER_CHANNEL || 'chrome' });
  const vela = await startVela().catch(async (error) => {
    await browser.close();
    throw error;
  });

  const t = {
    vela, browser, manifest, archive, shots, id, name, version,
    step: (text) => console.log(`  ok  ${text}`),
    shot: (page, label) => page.screenshot({ path: path.join(shots, `${label}.png`) }),
    // A service this test started, stopped at the end whatever happens.
    use: (service) => (stops.push(service), service),

    client: async (viewport = { width: 1366, height: 900 }, extra = {}) => {
      const context = await browser.newContext({ viewport, ...extra });
      context.setDefaultTimeout(8000);
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (/^https?:$/.test(url.protocol) && url.origin !== vela.base && !allowed.has(url.origin)) outside.add(url.origin);
      });
      await page.addInitScript(() => {
        // Only the dashboard has storage. The app's sandbox has none.
        if (window === top) localStorage.setItem('vela.welcome.v1', 'done');
      });
      return page;
    },
    phone: () => t.client({ width: 390, height: 844 }, { isMobile: true, hasTouch: true }),

    // Marketplace, Add an app, Install from file, reviewed as a person would.
    installByHand: async (page, file = archive) => {
      await page.goto(`${vela.base}/library`);
      await page.getByRole('button', { name: 'Add an app', exact: true }).first().click();
      await page.getByLabel('Install from file', { exact: true }).setInputFiles(file);
      const review = page.getByRole('dialog', { name: 'Review release', exact: true });
      await review.getByText(name).first().waitFor();
      await review.getByRole('checkbox').check();
      await t.shot(page, 'review');
      await review.getByRole('button', { name: 'Install release' }).click();
      await review.waitFor({ state: 'hidden' });
    },
    open: async (page) => {
      await page.goto(`${vela.base}/app/${id}`);
      return page.frameLocator('iframe[title]').first();
    },
    connect: (body) => vela.api(`/api/apps/${id}/connection`, { method: 'PUT', body }),
    disconnect: () => vela.api(`/api/apps/${id}/connection`, { method: 'DELETE' }),
    // The summary on the desk, once it is what `accept` expects.
    summary: async (accept, widget = 0) => {
      let found;
      for (let attempt = 0; attempt < 60; attempt++) {
        found = (await vela.api(`/api/apps/${id}/widgets`)).widgets[widget]?.summary ?? {};
        if (accept(found)) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`The desk summary is ${JSON.stringify(found)}`);
    },

    // Every way an answer goes wrong, through Vela itself, and the way back.
    checkFaults: async (app, page, service, serviceName) => {
      for (const [faults, message] of [
        [{ offline: true }, `Vela could not reach ${serviceName}`],
        [{ status: 429 }, 'asked for fewer requests'],
        [{ invalidJson: true }, 'does not understand'],
        [{ redirect: 'https://elsewhere.example/' }, 'answered from another address'],
        [{ status: 500 }, 'reported a problem of its own'],
        [{ status: 401, body: 'no' }, 'did not accept'],
      ]) {
        service.faults = faults;
        await app.getByRole('button', { name: 'Refresh now' }).click();
        await app.getByText(message).first().waitFor({ timeout: 25_000 });
        // What was read before stays on screen, with its date.
        await app.getByText('What you see is from').waitFor();
      }
      await t.shot(page, 'refused');
      const asked = service.requests.length;
      await page.waitForTimeout(1500);
      assert.equal(service.requests.length, asked, 'a refused key must not be tried again by itself');
      service.faults = {};
      await app.getByRole('button', { name: 'Try now' }).click();
      await app.getByText('What you see is from').waitFor({ state: 'detached' });
    },

    // The life of an installed app: an update to a next version, a restart, the
    // way back, removal and a new installation. `look` has to find what the test
    // saved, in the app it is given. A removed app keeps its data in Vela, but
    // not its connection, so an app that reads a service connects again in `after`.
    checkLifecycle: async (page, look, { after = async () => {} } = {}) => {
      const next = later(version);
      const update = await repack(archive, path.join(shots, `../test-builds/${id}-${next}.zip`), (old) => ({ ...old, version: next }));
      const installed = async () => (await vela.api(`/api/apps/${id}`)).version;
      const check = async () => look(await t.open(page), page);
      await t.installByHand(page, update);
      assert.equal(await installed(), next);
      await check();
      await vela.restart();
      await check();
      t.step(`updated to ${next}, restarted, and everything is still there`);

      await page.goto(`${vela.base}/library?tab=installed`);
      await page.locator('.group-row').filter({ hasText: name }).first().click();
      await page.getByRole('button', { name: `Review rollback to ${version}`, exact: true }).click();
      const back = page.getByRole('dialog', { name: 'Review rollback', exact: true });
      await back.getByRole('checkbox').check();
      await back.getByRole('button', { name: 'Restore release' }).click();
      await back.waitFor({ state: 'hidden' });
      assert.equal(await installed(), version);
      await check();
      t.step(`went back to ${version} with the same data`);

      await vela.api(`/api/apps/${id}`, { method: 'DELETE' });
      assert.equal((await vela.api('/api/apps?installed=true')).apps.some((app) => app.id === id), false);
      await vela.install(archive);
      await after();
      await check();
      t.step('removed, installed again, and the saved data came back');
    },

    // A second Vela that grants nothing optional, as an older one would.
    withoutOptional: async (look) => {
      const bare = await repack(archive, path.join(shots, `../test-builds/${id}-bare.zip`), ({ widgets, topbar, ...old }) => ({ ...old, capabilities: { required: old.capabilities.required || [] } }));
      const other = await startVela();
      stops.push(other);
      await other.install(bare);
      const page = await t.client({ width: 1100, height: 800 });
      allowed.add(other.base);
      await page.goto(`${other.base}/app/${id}`);
      await look(page.frameLocator('iframe[title]').first(), page, other);
      t.step('works without the optional permissions, and says what is missing');
    },

    // What a button hands to the device: { name, bytes, text }.
    saved: async (page, press) => {
      // Together, so that a press that fails is what the test reports.
      const [download] = await Promise.all([page.waitForEvent('download'), press()]);
      const file = path.join(shots, `../saved/${download.suggestedFilename()}`);
      await download.saveAs(file);
      const bytes = await fs.readFile(file);
      return { name: download.suggestedFilename(), bytes, text: bytes.toString('utf8'), file };
    },

    // Every part the package contains is named under About, with its license.
    checkAbout: async (app) => {
      const { default: notices } = await import(pathToFileURL(path.join(appFolder, 'notices.js')).href);
      const entries = app.locator('.about-part');
      await entries.first().waitFor();
      assert.equal(await entries.count(), notices.parts.length);
      for (const [index, { name: part, text }] of notices.parts.entries()) {
        const entry = entries.nth(index);
        assert.ok((await entry.locator('summary span').first().innerText()).endsWith(` ${part}`), `About has no line of its own for ${part}`);
        await entry.locator('summary').click();
        if (text) assert.equal((await entry.locator('.about-license').innerText()).replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim(), part);
        await entry.locator('summary').click();
      }
      t.step(`About lists every project with its license (${notices.parts.length})`);
    },

    // Narrow, wide and low windows in both appearances, without the page or the
    // screen in it scrolling sideways. `prepare` brings the app to a screen
    // worth looking at.
    checkShapes: async (page, prepare) => {
      for (const [label, width, height, theme] of SHAPES) {
        await page.setViewportSize({ width, height });
        // The owner's setting decides, not what the browser prefers.
        await vela.api('/api/settings', { method: 'PATCH', body: { theme } });
        const app = await t.open(page);
        await app.locator(`[data-vela-theme='${theme}']`).waitFor({ state: 'attached' });
        await prepare(app, label);
        const over = await app.locator('body').evaluate((body) =>
          Math.max(document.documentElement.scrollWidth - body.clientWidth, ...Array.from(document.querySelectorAll('.screen'), (screen) => screen.scrollWidth - screen.clientWidth)));
        assert.ok(over <= 0, `${label} scrolls sideways by ${over}px`);
        await t.shot(page, `shape-${label}`);
      }
    },
  };

  try {
    await run(t);
    assert.deepEqual(errors, []);
    assert.deepEqual([...outside].filter((origin) => !/fonts\.(googleapis|gstatic)\.com/.test(origin)), [], 'the app contacted somewhere else');
    console.log(`PASS: ${name} ${version} from its ZIP. Screenshots in ${shots}`);
  } catch (error) {
    const open = browser.contexts().flatMap((context) => context.pages());
    for (const [index, page] of open.entries()) await page.screenshot({ path: path.join(shots, index ? `failure-${index + 1}.png` : 'failure.png') }).catch(() => {});
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await Promise.all([vela.stop(), ...stops.map((service) => service.stop())]);
  }
}
