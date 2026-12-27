#!/usr/bin/env node
/* Draw the app's icon: one white symbol on the app's color.
 *
 *   node tools/draw-icon.mjs <symbol> [color]
 *
 * `symbol` is a name from vela-icons.js, or an SVG path drawn on a 256 grid.
 * The color comes from app.json unless you give one. Needs Playwright. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { appFolder, loadPlaywright } from './vela-harness.mjs';

const [symbol, chosen] = process.argv.slice(2);
if (!symbol) {
  console.error('Usage: node tools/draw-icon.mjs <symbol> [color]');
  process.exit(2);
}
const { ICONS } = await import(new URL(`file://${path.join(appFolder, 'vela-icons.js').replaceAll('\\', '/').replace(/^([^/])/, '/$1')}`));
const shape = Object.hasOwn(ICONS, symbol) ? ICONS[symbol] : symbol;
const color = chosen || JSON.parse(await fs.readFile(path.join(appFolder, 'app.json'), 'utf8')).color;
if (!/^#[0-9a-f]{3,6}$/i.test(color) || !/^[MmLlHhVvCcSsQqTtAaZz0-9 ,.-]+$/.test(shape)) {
  console.error(`"${symbol}" is not a symbol in vela-icons.js, or "${color}" is not a color such as #2f6fb0.`);
  process.exit(1);
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${color}"/><path fill="#fff" transform="translate(112 112) scale(1.125)" d="${shape}"/></svg>`;
const browser = await loadPlaywright().chromium.launch({ channel: process.env.VELA_BROWSER_CHANNEL || 'chrome' });
const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
await page.setContent(`<style>body{margin:0}svg{display:block;width:512px;height:512px}</style>${svg}`);
await page.screenshot({ path: path.join(appFolder, 'icon.png'), omitBackground: true });
await browser.close();
console.log(path.join(appFolder, 'icon.png'));
