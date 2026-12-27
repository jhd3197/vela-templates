import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { notices, problems } from '../repository/common/tools/notices.mjs';

const MIT = 'MIT License\r\n\r\nCopyright (c) 2020 Sample Author\r\n\r\nPermission is hereby granted…\r\n';
const adapted = { name: 'Sample', use: 'adapted', version: '2.0', revision: 'a'.repeat(40), source: 'https://example.org/sample', license: 'MIT', copyright: 'Copyright (c) 2020 Sample Author', text: 'sample.LICENSE.txt', files: ['src/draw.js'], changes: 'Kept the drawing and removed the network.' };

async function folder(parts, files = { 'sample.LICENSE.txt': MIT }) {
  const made = await fs.mkdtemp(path.join(os.tmpdir(), 'vela-notices-'));
  await fs.writeFile(path.join(made, 'parts.json'), JSON.stringify({ own: 'The rest was written for Vela.', parts }));
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(made, name), text);
  return made;
}

test('the package and About carry the whole license and what was changed', async () => {
  const { txt, js } = await notices(await folder([adapted]));
  for (const piece of ['Copyright (c) 2020 Sample Author', 'Permission is hereby granted', 'src/draw.js', 'removed the network', 'did not make or check this app']) assert.ok(txt.includes(piece), piece);
  assert.ok(!txt.includes('\r'));
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'vela-notices-')), 'notices.mjs');
  await fs.writeFile(file, js);
  const { default: shown } = await import(`file:///${file.replaceAll('\\', '/').replace(/^\//, '')}`);
  assert.equal(shown.parts[0].text, MIT.replaceAll('\r\n', '\n'));
  assert.equal(shown.parts[0].files, undefined);
});

test('an incomplete entry says what is missing', async () => {
  assert.deepEqual(problems(adapted), []);
  assert.match(problems({ ...adapted, changes: '' })[0], /changes is missing/);
  assert.match(problems({ ...adapted, files: [] })[0], /files is missing/);
  assert.match(problems({ ...adapted, revision: undefined }).join(), /revision or integrity/);
  assert.match(problems({ ...adapted, use: 'borrowed' })[0], /use must be/);
  assert.match(problems({ ...adapted, licence: 'MIT' })[0], /is not a field/);
  await assert.rejects(notices(await folder([adapted], {})), /does not exist/);
  await assert.rejects(notices(await folder([{ ...adapted, copyright: 'Copyright (c) 1999 Somebody else' }])), /copyright line is not in/);
  await assert.rejects(notices(await folder([{ ...adapted, text: '../outside.txt' }])), /name of a file/);
});

test('a connected service needs no license text, because nothing of it is included', async () => {
  const { txt } = await notices(await folder([{ name: 'Service', use: 'service', source: 'https://example.org', license: 'MIT' }]));
  assert.match(txt, /Not included\. This app talks to it\./);
});

test('the starters say what they are made of', () => {
  execFileSync(process.execPath, ['scripts/starter-notices.mjs', '--check'], { cwd: path.resolve(import.meta.dirname, '..') });
});
