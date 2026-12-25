#!/usr/bin/env node
/* What the starters are made of, for an app without a repository around it.
 *
 *   node scripts/starter-notices.mjs            write notices.js and THIRD-PARTY.txt
 *   node scripts/starter-notices.mjs --check    fail if a starter differs */
import fs from 'node:fs/promises';
import { notices } from '../repository/common/tools/notices.mjs';

const root = new URL('../', import.meta.url);
const { txt, js } = await notices(decodeURIComponent(new URL('repository/common/third-party', root).pathname).replace(/^\/(?=[A-Za-z]:)/, ''));
for (const starter of ['local', 'integration'])
  for (const [name, text] of [['notices.js', js], ['THIRD-PARTY.txt', txt]]) {
    const file = new URL(`starters/${starter}/${name}`, root);
    if (!process.argv.includes('--check')) await fs.writeFile(file, text);
    else if ((await fs.readFile(file, 'utf8').catch(() => '')).replace(/\r\n/g, '\n') !== text) {
      console.error(`starters/${starter}/${name} differs. Run: node scripts/starter-notices.mjs`);
      process.exitCode = 1;
    }
  }
