#!/usr/bin/env node
/* Turn an app folder into the ZIP people install.
 *
 *   node scripts/pack.mjs <app-folder> [--out DIR] [--license FILE]
 *
 * The same files give the same bytes on every computer, so a digest you wrote
 * down stays true. The folder is checked first and the finished ZIP again. */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkApp, describe } from './app-check/check.mjs';
import { writeZip } from './app-check/zip.mjs';

async function read(folder, prefix = '') {
  const files = [];
  for (const entry of await fs.readdir(path.join(folder, prefix), { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...(await read(folder, `${name}/`)));
    else files.push({ name, data: await fs.readFile(path.join(folder, name)) });
  }
  return files;
}

/** { ok, file, sha256, bytes, check } — `check` holds what was wrong, if anything. */
export async function pack(folder, { out = path.join(folder, '..', 'dist'), license } = {}) {
  const first = await checkApp(folder);
  if (!first.ok) return { ok: false, check: first };
  const files = await read(folder);
  if (license && !files.some((file) => file.name === 'LICENSE')) files.push({ name: 'LICENSE', data: await fs.readFile(license) });
  const bytes = writeZip(files);
  const name = `${first.app.id}-${first.app.version}.zip`;
  await fs.mkdir(out, { recursive: true });
  const file = path.join(out, name);
  await fs.writeFile(file, bytes);
  const check = await checkApp(file);
  if (!check.ok) {
    await fs.rm(file);
    return { ok: false, check };
  }
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  await fs.writeFile(`${file}.sha256`, `${sha256}  ${name}\n`);
  return { ok: true, file, sha256, bytes: bytes.length, check };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, ...rest] = process.argv.slice(2);
  const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  if (!folder || folder.startsWith('--')) {
    console.error('Usage: node scripts/pack.mjs <app-folder> [--out DIR] [--license FILE]');
    process.exit(2);
  }
  const result = await pack(folder, { out: option('--out'), license: option('--license') });
  console.log(describe(result.check));
  if (result.ok) console.log(result.file);
  process.exitCode = result.ok ? 0 : 1;
}
