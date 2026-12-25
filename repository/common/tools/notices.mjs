#!/usr/bin/env node
/* Say what an app is made of, in the package and under About.
 *
 *   node tools/notices.mjs            write THIRD-PARTY.txt and notices.js
 *   node tools/notices.mjs --check    fail if they are not up to date
 *
 * third-party/parts.json lists each project the app contains, changed or talks
 * to. The license files beside it are copied byte for byte from the project.
 *
 *   { "own": "What was written for this app.",
 *     "parts": [ { "name", "use", "version", "revision", "source", "license",
 *                  "copyright", "text", "files", "changes", "omitted", "integrity" } ] }
 *
 * use   adapted   code of it was changed and is in the app
 *       library   it is in the app unchanged
 *       service   the app talks to it, and none of it is in the app
 *       program   Vela installs and runs its release
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const USES = { adapted: 'Adapted. Parts of its code were changed and are in this app.', library: 'Included unchanged.', service: 'Not included. This app talks to it.', program: 'Installed and run by Vela, unchanged.' };
const FIELDS = ['name', 'use', 'version', 'revision', 'source', 'license', 'copyright', 'text', 'files', 'changes', 'omitted', 'integrity'];
const said = (value) => typeof value === 'string' && value.trim() !== '';

/** What is missing from one entry, in words. */
export function problems(part, index = 0) {
  const at = said(part?.name) ? part.name : `part ${index + 1}`;
  const wrong = [];
  const need = (field, why) => { if (!said(part[field])) wrong.push(`${at}: ${field} is missing. ${why}`); };
  for (const field of Object.keys(part || {})) if (!FIELDS.includes(field)) wrong.push(`${at}: "${field}" is not a field. Use ${FIELDS.join(', ')}.`);
  need('name', 'Name the project.');
  if (!Object.hasOwn(USES, part?.use)) wrong.push(`${at}: use must be ${Object.keys(USES).join(', ')}.`);
  need('license', 'Give its SPDX name, such as MIT.');
  if (!/^https:\/\/\S+$/.test(part?.source || '')) wrong.push(`${at}: source must be the https address of the project.`);
  if (part?.use === 'service') return wrong;
  if (!said(part?.revision) && !said(part?.integrity)) wrong.push(`${at}: revision or integrity is missing. Name exactly what was taken.`);
  need('copyright', 'Copy the line from its license.');
  need('text', 'Name its license file in third-party/.');
  if (part?.use === 'adapted') {
    need('changes', 'Say what was changed.');
    if (!Array.isArray(part.files) || !part.files.length || !part.files.every(said)) wrong.push(`${at}: files is missing. List the files that were used.`);
  }
  return wrong;
}

/** { txt, js } for a third-party folder, or an Error that says all that is wrong. */
export async function notices(folder) {
  const { own = '', parts = [] } = JSON.parse(await fs.readFile(path.join(folder, 'parts.json'), 'utf8'));
  const wrong = parts.flatMap(problems);
  const filled = [];
  for (const part of parts) {
    let text = null;
    if (said(part.text)) {
      if (path.basename(part.text) !== part.text) wrong.push(`${part.name}: text must be the name of a file in third-party/.`);
      else text = await fs.readFile(path.join(folder, part.text), 'utf8').catch(() => (wrong.push(`${part.name}: third-party/${part.text} does not exist.`), null));
      if (text !== null && said(part.copyright) && !text.replace(/\s+/g, ' ').includes(part.copyright.replace(/\s+/g, ' '))) wrong.push(`${part.name}: the copyright line is not in third-party/${part.text}.`);
    }
    filled.push({ ...part, text: text === null ? null : text.replace(/\r\n/g, '\n') });
  }
  if (wrong.length) throw new Error(wrong.join('\n'));
  const line = '='.repeat(72);
  const row = (label, value) => (value && (!Array.isArray(value) || value.length) ? [`${label}: ${Array.isArray(value) ? value.join(', ') : value}`] : []);
  const txt = [
    'The projects this app is made of', '', ...(own ? [own, ''] : []),
    ...(filled.length ? ['The projects below belong to their own authors, who did not make or check this app.'] : ['It contains no code of other projects.']), '',
    ...filled.flatMap((part) => [
      line, part.name, line, USES[part.use], '',
      ...row('Source', part.source), ...row('Version', part.version), ...row('Revision', part.revision), ...row('Integrity', part.integrity), ...row('License', part.license),
      ...row('Files used', part.files), ...row('Changes', part.changes), ...row('Left out', part.omitted), '',
      ...(part.text ? [part.text.trimEnd(), ''] : []),
    ]),
  ].join('\n');
  const shown = filled.map(({ files, integrity, ...part }) => Object.fromEntries(Object.entries(part).filter(([, value]) => value)));
  const js = `// Written by tools/notices.mjs from third-party/. Change it there.\nexport default ${JSON.stringify({ own, parts: shown }, null, 2)};\n`;
  return { txt, js };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(process.argv[1]), '..');
  try {
    const { app_dir: folder } = JSON.parse(await fs.readFile(path.join(root, 'release.json'), 'utf8'));
    const { txt, js } = await notices(path.join(root, 'third-party'));
    const files = [['THIRD-PARTY.txt', txt], ['notices.js', js]];
    if (process.argv.includes('--check')) {
      for (const [file, text] of files) {
        const there = await fs.readFile(path.join(root, folder, file), 'utf8').catch(() => '');
        if (there.replace(/\r\n/g, '\n') !== text) throw new Error(`${folder}/${file} is not up to date. Run: node tools/notices.mjs`);
      }
      console.log('The notices are up to date');
    } else {
      for (const [file, text] of files) await fs.writeFile(path.join(root, folder, file), text);
      console.log(`${folder}/THIRD-PARTY.txt and ${folder}/notices.js, SHA-256 ${createHash('sha256').update(txt).digest('hex').slice(0, 12)}`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
