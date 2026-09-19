#!/usr/bin/env node
// Check a managed-web-app package before handing it to Vela.
//
// Everything here is checkable without a Vela and without the network: the
// manifest's shape, the placeholders that have to be replaced, the paths that
// have to exist, and the digest and size of any archive the package carries.
// What it cannot know is whether the application behaves through a gateway --
// PACKAGING.md's checklist is the rest, and `--probe` covers the one part of it
// that is mechanical.
//
//   node validate.mjs .
//   node validate.mjs . --probe http://127.0.0.1:8080
//
// Exits non-zero with one line per problem. No dependencies.

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const PLACEHOLDER_DIGEST = '0'.repeat(64);
const SUBSTITUTIONS = ['port', 'host', 'dataDir', 'codeDir', 'appId', 'publicUrl'];
const OPERATING_SYSTEMS = ['windows', 'macos', 'linux'];
const ARCHITECTURES = ['x64', 'arm64', 'armv7'];
const FORMATS = ['zip', 'tar.gz'];

const problems = [];
const notes = [];
const fail = (message) => problems.push(message);
const note = (message) => notes.push(message);

function relativePath(value, what) {
  if (typeof value !== 'string' || !value) return fail(`${what} must be a relative path`);
  if (value.startsWith('/') || value.includes('\\') || value.includes(':')) {
    return fail(`${what} must be a relative path inside the package: ${value}`);
  }
  if (value.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    return fail(`${what} must not climb out of the package: ${value}`);
  }
  return value;
}

function placeholders(value, what) {
  for (const [, name] of value.matchAll(/\{([A-Za-z]+)\}/g)) {
    if (!SUBSTITUTIONS.includes(name)) {
      fail(`${what} uses {${name}}, which Vela cannot fill. Known: ${SUBSTITUTIONS.map((n) => `{${n}}`).join(', ')}`);
    }
  }
}

async function exists(folder, name) {
  try {
    await fs.access(path.join(folder, name));
    return true;
  } catch {
    return false;
  }
}

async function digestAndSize(file) {
  const hash = createHash('sha256');
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return { sha256: hash.digest('hex'), size: total };
  } finally {
    await handle.close();
  }
}

async function main() {
  const [folderArg, ...rest] = process.argv.slice(2);
  const folder = path.resolve(folderArg || '.');
  const probeIndex = rest.indexOf('--probe');
  const probe = probeIndex >= 0 ? rest[probeIndex + 1] : null;

  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(folder, 'app.json'), 'utf8'));
  } catch (error) {
    console.error(`Could not read ${path.join(folder, 'app.json')}: ${error.message}`);
    process.exit(1);
  }

  if (manifest.schemaVersion !== 3) {
    fail(`schemaVersion must be 3 for a managed web app, not ${JSON.stringify(manifest.schemaVersion)}`);
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(manifest.id || '')) {
    fail('id must be a lowercase slug; it becomes the app\'s hostname');
  }
  if (manifest.compatibility?.managedService !== 1) {
    fail('compatibility.managedService must be 1 for this host revision');
  }
  if (manifest.view?.surface !== 'managed-web') fail('view.surface must be "managed-web"');
  if (manifest.integration && (manifest.integration.sdk || manifest.integration.agent)) {
    fail('integration.sdk and integration.agent can only be false');
  }
  for (const key of ['runtime', 'capabilities', 'widgets', 'actions', 'data']) {
    if (key in manifest) fail(`${key} belongs to a v2 SDK manifest and is not part of v3`);
  }

  // Anything still carrying a placeholder would be approved by a person who
  // could not possibly be approving what they think they are.
  const text = JSON.stringify(manifest);
  if (text.includes('REPLACE-ME')) fail('the manifest still contains REPLACE-ME');
  if (text.includes('example.invalid')) {
    fail('the manifest still points at example.invalid; use the real release URLs');
  }
  if (manifest.version === '0.0.0') fail('set version to the upstream release you are packaging');

  const service = manifest.service || {};
  if (service.trust !== 'trusted-native') fail('service.trust must be "trusted-native"');
  if (service.data?.backup && service.data.backup !== 'stop-and-copy') {
    fail('service.data.backup must be "stop-and-copy"');
  }
  relativePath(service.data?.directory, 'service.data.directory');
  if (manifest.source?.licenseFile) {
    const name = relativePath(manifest.source.licenseFile, 'source.licenseFile');
    if (name && !(await exists(folder, name))) fail(`source.licenseFile is missing: ${name}`);
  }
  if (manifest.icon) {
    const name = relativePath(manifest.icon, 'icon');
    if (name && !(await exists(folder, name))) fail(`icon is missing: ${name}`);
  }

  for (const [index, argument] of (service.command?.args || []).entries()) {
    placeholders(String(argument), `command argument ${index + 1}`);
  }
  for (const [name, value] of Object.entries(service.environment || {})) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) fail(`environment name ${name} must be UPPER_SNAKE_CASE`);
    placeholders(String(value), `environment value ${name}`);
  }
  if (!service.readiness?.path?.startsWith('/')) {
    fail('service.readiness.path must be an absolute path on the application');
  }

  const artifacts = service.artifacts || [];
  if (!artifacts.length) fail('declare at least one artifact');
  const seen = new Set();
  for (const artifact of artifacts) {
    const label = `${artifact.os} ${artifact.arch}`;
    if (!OPERATING_SYSTEMS.includes(artifact.os)) fail(`unknown os: ${artifact.os}`);
    if (!ARCHITECTURES.includes(artifact.arch)) fail(`unknown arch: ${artifact.arch}`);
    if (!FORMATS.includes(artifact.format)) fail(`${label}: format must be zip or tar.gz`);
    if (seen.has(label)) fail(`two artifacts claim ${label}`);
    seen.add(label);
    if (Boolean(artifact.file) === Boolean(artifact.url)) {
      fail(`${label}: give exactly one of file or url`);
    }
    if (artifact.url && !artifact.url.startsWith('https://')) {
      fail(`${label}: a release artifact must be downloaded over HTTPS`);
    }
    if (!/^[a-f0-9]{64}$/.test(artifact.sha256 || '')) fail(`${label}: sha256 must be 64 hex characters`);
    if (artifact.sha256 === PLACEHOLDER_DIGEST) {
      fail(`${label}: sha256 is still the placeholder; copy it from the upstream checksums file`);
    }
    if (!Number.isInteger(artifact.size) || artifact.size < 2) {
      fail(`${label}: size must be the archive's exact byte count`);
    }
    relativePath(artifact.executable, `${label} executable`);
    if (artifact.file) {
      const name = relativePath(artifact.file, `${label} file`);
      if (name && !(await exists(folder, name))) {
        fail(`${label}: the package does not contain ${name}`);
      } else if (name) {
        const actual = await digestAndSize(path.join(folder, name));
        if (actual.sha256 !== artifact.sha256) {
          fail(`${label}: ${name} is ${actual.sha256}, the manifest says ${artifact.sha256}`);
        }
        if (actual.size !== artifact.size) {
          fail(`${label}: ${name} is ${actual.size} bytes, the manifest says ${artifact.size}`);
        }
      }
    } else {
      note(`${label}: Vela downloads and verifies ${artifact.url} during the install review`);
    }
  }

  if (probe) {
    const target = new URL(service.readiness?.path || '/', probe).href;
    try {
      const response = await fetch(target, { redirect: 'manual' });
      const expected = service.readiness?.expectStatus || [200];
      if (expected.includes(response.status)) {
        note(`readiness: ${target} answered ${response.status}`);
      } else {
        fail(`readiness: ${target} answered ${response.status}, expected ${expected.join(' or ')}`);
      }
    } catch (error) {
      fail(`readiness: could not reach ${target}: ${error.message}`);
    }
  } else {
    note('readiness was not probed; start the application and pass --probe <its address>');
  }

  for (const message of notes) console.log(`note: ${message}`);
  if (problems.length) {
    for (const message of problems) console.error(`problem: ${message}`);
    console.error(`\n${problems.length} problem(s). See PACKAGING.md.`);
    process.exit(1);
  }
  console.log(`\nOK: ${manifest.id} v${manifest.version} is a well-formed managed web app package.`);
  console.log('Import the folder through Marketplace -> Add an app and walk the PACKAGING.md checklist.');
}

await main();
