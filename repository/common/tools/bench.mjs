// What every browser test of an app does: a disposable Vela with the real ZIP,
// a browser that notices errors and requests to anywhere else, pictures, and
// the checks that are the same for every app. The test itself only says what
// is special about this one.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { appFolder, appRoot, loadPlaywright, startVela } from './vela-harness.mjs';

export const SHAPES = [
  ['wide', 1600, 900, 'dark'],
  ['snapped', 720, 900, 'light'],
  ['small-phone', 320, 640, 'light'],
  ['landscape', 740, 360, 'dark'],
];

export async function bench(run) {
  const manifest = JSON.parse(await fs.readFile(path.join(appFolder, 'app.json'), 'utf8'));
  const { id, name, version } = manifest;
  const archive = path.join(appRoot, `dist/${id}-${version}.zip`);
  const shots = process.env.SHOTS || path.join(appRoot, '.local/shots');
  await fs.mkdir(shots, { recursive: true });
  const errors = [];
  const outside = new Set();
  const stops = [];
  const vela = await startVela();
  const browser = await loadPlaywright().chromium.launch({ channel: process.env.VELA_BROWSER_CHANNEL || 'chrome' });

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
        if (/^https?:$/.test(url.protocol) && url.origin !== vela.base) outside.add(url.origin);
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

    // Narrow, wide and low windows in both appearances, without scrolling
    // sideways. `prepare` brings the app to a screen worth looking at.
    checkShapes: async (page, prepare) => {
      for (const [label, width, height, theme] of SHAPES) {
        await page.setViewportSize({ width, height });
        // The owner's setting decides, not what the browser prefers.
        await vela.api('/api/settings', { method: 'PATCH', body: { theme } });
        const app = await t.open(page);
        await app.locator(`[data-vela-theme='${theme}']`).waitFor({ state: 'attached' });
        await prepare(app, label);
        const over = await app.locator('body').evaluate((body) => document.documentElement.scrollWidth - body.clientWidth);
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
