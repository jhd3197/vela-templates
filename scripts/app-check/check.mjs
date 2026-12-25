#!/usr/bin/env node
/* Check a Vela v2 app before anybody installs it.
 *
 *   node app-check/check.mjs <folder-or-zip> [--json]
 *
 * One implementation for the generator, every app's release and the catalog.
 * It reads files and runs nothing. Passing means the package is well formed:
 * the host reviews it again, and the owner decides what it may do. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaProblem, validate } from './schema.mjs';
import { MAX_BYTES, MAX_FILES, PackageProblem, nameProblem, readZip } from './zip.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The capabilities this contract describes. A host may support fewer. */
export const CAPABILITIES = {
  storage: 'Keep its own data on your Vela server',
  connections: 'Talk to the one service you connect it to',
  media: 'Show pictures or play media from that service',
  commands: 'Ask to change things you have allowed, one at a time',
  live: 'Receive changes from that service while it is open',
  actions: 'Offer or use actions between your apps',
  widgets: 'Show small summaries on your desk',
  topbar: 'Show small status items in the top bar',
  surfaces: 'Open windows drawn from its service',
  files: 'Save a file to this device when you ask it to',
  facts: 'Offer short facts that Ask can use, if you turn that on',
  metrics: 'Read how busy the Vela computer is',
};

const HOST_HEADERS = new Set(['host', 'cookie', 'connection', 'content-length', 'content-type', 'transfer-encoding',
  'upgrade', 'te', 'trailer', 'keep-alive', 'expect', 'proxy-authorization']);
// Never read out of an answer, even to put back into an address of the same service.
const HIDDEN_HEADERS = new Set(['set-cookie', 'authorization', 'www-authenticate']);
const CREDENTIALS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/, 'a GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{20,}\b/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google key'],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/, 'an API key'],
  [/\beyJ[A-Za-z0-9_-]{16,}\.eyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/, 'a signed token'],
];
const LEFTOVERS = [
  [/(^|\/)node_modules\//, 'installed dependencies'], [/(^|\/)\.[^/]+/, 'a hidden file or folder'],
  [/(^|\/)__pycache__\/|\.pyc$/, 'Python build output'],
  [/^(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig\.json|vite\.config\.[cm]?[jt]s|webpack\.config\.[cm]?js)$/, 'a build input'],
  [/\.(pem|key|p12|pfx|sqlite|sqlite3|db|log)$/i, 'private or generated data'],
  [/(^|\/)(Thumbs\.db|desktop\.ini)$/i, 'a system file'], [/\.(zip|tgz|gz|7z|rar|exe|dll|msi|sh|bat|cmd|ps1|py)$/i, 'an archive or program'],
];
const TEXT = /\.(html?|css|m?js|json|svg|txt|md|webmanifest)$/i;

function filesIn(folder) {
  const files = [], names = new Set();
  let total = 0;
  const walk = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = prefix + entry.name, full = path.join(directory, entry.name);
      const problem = nameProblem(name);
      if (problem) throw new PackageProblem('unsafe-name', name, 'a name every system can store', problem, 'Rename the file.');
      if (fs.lstatSync(full).isSymbolicLink()) throw new PackageProblem('link', name, 'ordinary files', 'a link', 'Copy the real file into the package.');
      if (entry.isDirectory()) { walk(full, name + '/'); continue; }
      if (!entry.isFile()) throw new PackageProblem('link', name, 'ordinary files', 'a special file');
      if (names.has(name.toLowerCase())) throw new PackageProblem('name-clash', name, 'names that differ by more than case', 'two entries with one name');
      names.add(name.toLowerCase());
      total += fs.statSync(full).size;
      if (names.size > MAX_FILES || total > MAX_BYTES) throw new PackageProblem('contents-too-large', null, `at most ${MAX_FILES} files and 32 MiB`, 'more', 'Remove dependencies, sources and large files.');
      files.push({ name, data: fs.readFileSync(full) });
    }
  };
  walk(folder, '');
  return files;
}

const holes = (text) => [...String(text).matchAll(/\{([a-z][a-zA-Z0-9]*)\}/g)].map((match) => match[1]);

/** Whether `METHOD /path` is allowed by an entry such as `GET /api/*`. */
export function allows(entry, method, requested) {
  const [verb, pattern] = entry.split(' ');
  if (verb !== method) return false;
  const want = pattern.split('/'), have = requested.split('/');
  for (let index = 0; index < want.length; index++) {
    if (want[index] === '**' && index === want.length - 1) return have.length > index && have.slice(index).some(Boolean);
    if (index >= have.length || (want[index] === '*' ? !have[index] : want[index] !== have[index])) return false;
  }
  return want.length === have.length;
}

/** What the manifest asks for, in words an owner reads. Used to compare two releases. */
export function permissions(manifest) {
  const asked = [], add = (id, text) => asked.push({ id, text });
  const wanted = manifest.capabilities || {};
  for (const name of [...(wanted.required || []), ...(wanted.optional || [])])
    add(`capability:${name}`, (CAPABILITIES[name] || `Use "${name}"`) + ((wanted.optional || []).includes(name) ? ' (optional)' : ''));
  const link = manifest.connection;
  if (link?.provider === 'ollama') add('connection:ollama', 'Read model information from an Ollama server you choose');
  if (link?.provider === 'mqtt') add('connection:mqtt', 'Listen to MQTT topics you choose, without publishing');
  if (link?.provider === 'http') {
    add(`connection:${link.selfHosted ? 'yours' : link.baseUrl}`, link.selfHosted ? 'Connect to a server you choose' : `Connect to ${new URL(link.baseUrl).host}`);
    const methods = link.methods || ['GET'];
    for (const method of methods) add(`method:${method}`, ['GET', 'PROPFIND'].includes(method) ? 'Read from that service' : `Send ${method} requests to that service`);
    for (const entry of link.allow || []) add(`allow:${entry}`, `Only: ${entry}`);
    if (!link.allow) add('allow:any', 'Any address on that service');
    if (link.secret) add('secret', `Use the ${link.secret.label} you save in Vela`);
    for (const item of link.secret?.login?.fields || []) add(`secret:${item.id}`, `Use the ${item.label} you save in Vela`);
    for (const media of link.media || []) {
      add(`media:${media.id}`, `Show ${media.types.join(', ')} from ${media.path}`);
      for (const [name, from] of Object.entries(media.fetched || {})) add(`media:${media.id}:${name}:${from.path}`, `Let Vela read ${from.header} from ${from.path} for those pictures`);
    }
    for (const command of link.commands || []) add(`command:${command.id}:${Object.keys(command.states)}`, `Ask to: ${command.title} (${Object.values(command.states).map((state) => state.title).join(', ')})`);
    for (const read of link.live?.reads || []) add(`live:${read}`, `Follow ${read} from that service`);
  }
  for (const request of manifest.actionRequests || []) add(`request:${request.app}/${request.action}`, `Ask to run ${request.action} in ${request.app}`);
  for (const request of manifest.commandRequests || []) add(`change:${request.app}/${request.command}`, `Ask for "${request.command}" changes through ${request.app}`);
  for (const action of manifest.actions || []) add(`action:${action.id}`, `Offer "${action.title}" to other apps`);
  if (manifest.runtime?.process) add('native', 'Run a program with your computer account');
  return asked;
}

/** The values a sign-in body names are the ones the owner is asked for, and the other way round. */
function checkSignIn(login, at, report) {
  const where = '/connection/secret/login', fields = login.fields || [];
  const named = Object.entries(login.body).flatMap(([key, value]) => (/^\$[A-Za-z][A-Za-z0-9_]*$/.test(value) && value !== '$secret' ? [[key, value.slice(1)]] : []));
  for (const [key, id] of named) {
    if (fields.some((item) => item.id === id)) continue;
    // Without fields this was always fixed text, so an older manifest stays valid.
    report({ level: login.fields ? 'error' : 'warning', code: 'unknown-value', file: 'app.json', field: `${where}/body/${key}`,
      expected: '"$secret", "$<id>" of an entry in login.fields, or fixed text', actual: `"$${id}"`,
      hint: login.fields ? 'Declare it in login.fields, or correct the name.' : 'It is sent exactly as written. Declare login.fields if the owner should enter it.' });
  }
  fields.forEach((item, index) => {
    if (!named.some(([, id]) => id === item.id)) at(`${where}/fields/${index}`, 'unused-value', `"$${item.id}" in the sign-in body`, 'nowhere', 'Remove the field, or use it. Never ask for a value that is not needed.');
  });
}

function checkManifest(manifest, report) {
  const at = (field, code, expected, actual, hint) => report({ code, file: 'app.json', field, expected, actual, hint });
  const wanted = manifest.capabilities || {};
  const required = wanted.required || [], optional = wanted.optional || [];
  const granted = new Set([...required, ...optional]);
  required.filter((name) => !CAPABILITIES[name]).forEach((name) =>
    at('/capabilities/required', 'unknown-capability', `one of ${Object.keys(CAPABILITIES).join(', ')}`, `"${name}"`, 'No Vela host can install an app that requires it.'));
  optional.filter((name) => !CAPABILITIES[name]).forEach((name) =>
    report({ level: 'warning', code: 'unknown-capability', file: 'app.json', field: '/capabilities/optional', expected: 'a known capability', actual: `"${name}"`, hint: 'Hosts ignore it. Check the spelling.' }));
  for (const name of required.filter((item) => optional.includes(item))) at('/capabilities', 'repeated-capability', 'required or optional', `"${name}" in both`);
  const need = (present, field, capability) => {
    if (present && !granted.has(capability)) at(field, 'missing-capability', `the "${capability}" capability`, 'not requested', `Add "${capability}" to capabilities.required.`);
  };
  need(manifest.actions?.length || manifest.actionRequests?.length, '/actions', 'actions');
  need(manifest.actions?.length, '/actions', 'storage');
  need(manifest.commandRequests, '/commandRequests', 'commands');
  need(manifest.widgets, '/widgets', 'widgets');
  need(manifest.topbar, '/topbar', 'topbar');
  need(manifest.connection, '/connection', 'connections');
  if (manifest.commandRequests?.some((request) => request.app === manifest.id)) at('/commandRequests', 'own-command', 'another app', manifest.id, 'An app runs its own connection.commands without asking itself.');
  if (granted.has('storage') && !manifest.data) at('/data', 'missing-data', 'a data schemaVersion', 'missing', 'Declare data.schemaVersion and data.schema.');
  if (manifest.view.surface === 'embedded' && !Object.keys(manifest.runtime).length) at('/runtime', 'missing-runtime', 'an entry page', 'nothing');
  for (const [field, list] of [['/actions', manifest.actions], ['/widgets', manifest.widgets], ['/topbar/menus', manifest.topbar?.menus],
    ['/connection/media', manifest.connection?.media], ['/connection/commands', manifest.connection?.commands],
    ['/connection/secret/login/fields', manifest.connection?.secret?.login?.fields]]) {
    const ids = (list || []).map((item) => item.id);
    for (const id of new Set(ids.filter((item, index) => ids.indexOf(item) !== index))) at(field, 'repeated-id', 'one entry per id', `"${id}" twice`);
  }
  const own = `vela.${manifest.id}.`, legacy = manifest.data?.legacy, bundle = manifest.data?.legacyBundle;
  if (legacy && !legacy.key.startsWith(own)) at('/data/legacy/key', 'foreign-data', `a key starting with ${own}`, legacy.key);
  for (const key of Object.values(bundle?.keys || {})) if (!key.startsWith(own)) at('/data/legacyBundle/keys', 'foreign-data', `keys starting with ${own}`, key);
  if (legacy && bundle) at('/data', 'two-imports', 'legacy or legacyBundle', 'both');

  const link = manifest.connection;
  if (link?.provider === 'mqtt') { need(true, '/connection', 'live'); return; }
  if (link?.provider !== 'http') return;
  const secret = link.secret, methods = link.methods || ['GET'];
  for (const name of [...Object.keys(link.headers || {}), secret?.header, secret?.login?.header])
    if (name && HOST_HEADERS.has(name.toLowerCase())) at('/connection/headers', 'host-header', 'a header the host does not own', name);
  const secretHeader = (secret?.header || secret?.login?.header || '').toLowerCase();
  if (secretHeader && Object.keys(link.headers || {}).some((name) => name.toLowerCase() === secretHeader)) at('/connection/headers', 'secret-header', 'a header the secret does not use', secretHeader);
  if (secret?.login && Object.values(secret.login.body).filter((item) => item === '$secret').length !== 1)
    at('/connection/secret/login/body', 'login-secret', 'exactly one "$secret"', `${Object.values(secret.login.body).filter((item) => item === '$secret').length}`);
  if (secret?.login) checkSignIn(secret.login, at, report);
  if (secret?.login?.fields && link.live) at('/connection/live', 'live-sign-in', 'a key that is sent as it is', 'a sign-in with fields', 'The live connection signs in with the saved key itself.');
  (link.allow || []).forEach((entry, index) => {
    if (!methods.includes(entry.split(' ')[0])) at(`/connection/allow/${index}`, 'allow-method', `a method in connection.methods (${methods.join(', ')})`, entry);
  });
  for (const entry of Object.keys(link.wait || {}))
    if (!(link.allow || []).includes(entry)) at(`/connection/wait/${entry.replaceAll('~', '~0').replaceAll('/', '~1')}`, 'wait-unknown', 'an entry of connection.allow, written the same way', entry);
  for (const method of link.allow ? methods : [])
    if (!link.allow.some((entry) => entry.startsWith(method + ' '))) at('/connection/methods', 'unused-method', 'only methods that connection.allow uses', method, 'Ask for no more than the app needs.');
  need(link.media, '/connection/media', 'media');
  (link.media || []).forEach((media, index) => {
    const used = [media.path, ...Object.values(media.query || {})].flatMap(holes);
    for (const [name, from] of Object.entries(media.fetched || {})) {
      if (!used.includes(name)) at(`/connection/media/${index}/fetched`, 'unused-value', `{${name}} in the path or query`, 'nowhere', 'Remove it, or use it.');
      if (HIDDEN_HEADERS.has(from.header.toLowerCase())) at(`/connection/media/${index}/fetched/${name}/header`, 'host-header', 'a header made for this', from.header);
    }
  });
  need(link.commands, '/connection/commands', 'commands');
  need(link.live, '/connection/live', 'live');
  (link.commands || []).forEach((command, index) => {
    const field = `/connection/commands/${index}`;
    let fine = (command.target.pattern.match(/\][+*{]/g) || []).length <= 3;
    try { new RegExp(command.target.pattern, 'u'); } catch { fine = false; }
    if (!fine) at(`${field}/target/pattern`, 'bad-pattern', 'a valid expression with at most three repeats', command.target.pattern);
    const only = (text, where) => { for (const name of holes(text)) if (name !== 'target') at(where, 'unknown-value', '{target}', `{${name}}`); };
    if (command.target.name) only(command.target.name.path, `${field}/target/name/path`);
    for (const [id, state] of Object.entries(command.states)) {
      const where = `${field}/states/${id}`;
      only(state.request.path, `${where}/request/path`);
      if (state.confirm) only(state.confirm.path, `${where}/confirm/path`);
      if (state.confirm?.within && typeof state.confirm.equals !== 'number') at(`${where}/confirm/within`, 'not-a-number', 'a number in equals', JSON.stringify(state.confirm.equals));
      const body = Object.values(state.request.body || {});
      if (!holes(state.request.path).includes('target') && !body.includes('$target')) at(`${where}/request`, 'no-target', '{target} in the path or "$target" in the body', 'neither', 'Without it the change would not be limited to what the owner allowed.');
      if (body.some((item) => typeof item === 'string' && item.startsWith('$') && item !== '$target')) at(`${where}/request/body`, 'unknown-value', '"$target" or fixed text', 'another placeholder');
    }
  });
}

/** Check one folder or ZIP. Resolves to a report; it never throws for a bad package. */
export async function checkApp(source, { schema } = {}) {
  const problems = [];
  const report = (problem) => problems.push({ level: 'error', file: null, field: null, hint: null, ...problem });
  const result = { ok: false, source: path.basename(source), app: null, sha256: null, bytes: null, files: 0, problems, permissions: [] };
  const finish = () => { result.ok = !problems.some((item) => item.level === 'error'); return result; };
  let files;
  try {
    const info = fs.statSync(source, { throwIfNoEntry: false });
    if (!info) throw new PackageProblem('missing', null, 'a folder or ZIP', 'nothing at that path');
    if (info.isDirectory()) files = filesIn(source);
    else {
      const bytes = fs.readFileSync(source);
      result.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      result.bytes = bytes.length;
      files = readZip(bytes);
    }
  } catch (error) {
    if (!(error instanceof PackageProblem)) throw error;
    report({ code: error.code, file: error.file, expected: error.expected, actual: error.actual, hint: error.hint });
    return finish();
  }
  result.files = files.length;
  const byName = new Map(files.map((file) => [file.name, file.data]));
  const json = (name, field) => {
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(byName.get(name))); } catch (error) {
      report({ code: 'bad-json', file: name, field, expected: 'JSON in UTF-8', actual: error.message });
    }
  };
  if (!byName.has('app.json')) {
    const nested = files.find((file) => /^[^/]+\/app\.json$/.test(file.name));
    report({ code: 'no-manifest', file: 'app.json', expected: 'app.json at the top of the package', actual: nested ? nested.name : 'none', hint: nested ? 'Pack the contents of the folder, not the folder itself.' : null });
    return finish();
  }
  const manifest = json('app.json');
  if (manifest === undefined) return finish();
  if (manifest?.schemaVersion !== 2) {
    report({ code: 'manifest-version', file: 'app.json', field: '/schemaVersion', expected: '2', actual: JSON.stringify(manifest?.schemaVersion) ?? 'missing',
      hint: manifest?.schemaVersion === 3 ? 'This is a managed web app. Check it with the validate.mjs beside it.' : null });
    return finish();
  }
  schema ||= JSON.parse(fs.readFileSync(path.join(here, '../manifest-v2.schema.json'), 'utf8'));
  const seen = new Set();
  for (const error of validate(schema, manifest)) {
    const key = error.path + error.expected;
    if (!seen.has(key)) report({ code: 'manifest', file: 'app.json', field: error.path || '/', expected: error.expected, actual: error.actual });
    seen.add(key);
  }
  if (problems.length) return finish();
  result.app = { id: manifest.id, name: manifest.name, version: manifest.version };
  result.permissions = permissions(manifest);
  checkManifest(manifest, report);

  const declared = (name, field, what) => {
    if (byName.has(name)) return true;
    const near = files.find((file) => file.name.toLowerCase() === name.toLowerCase());
    report({ code: 'missing-file', file: name, field, expected: what, actual: near ? `"${near.name}", which differs by case` : 'no such file' });
    return false;
  };
  const jsonSchema = (name, field) => {
    if (!name || !declared(name, field, 'a JSON Schema file')) return;
    const value = json(name, field);
    const problem = value === undefined ? null : schemaProblem(value);
    if (problem) report({ code: 'bad-schema', file: name, field, expected: 'a usable JSON Schema', actual: problem });
  };
  const data = manifest.data || {};
  if (manifest.icon && declared(manifest.icon, '/icon', 'the app icon') && !/\.(svg|png|webp|jpe?g)$/i.test(manifest.icon))
    report({ code: 'icon-type', file: manifest.icon, field: '/icon', expected: 'an SVG, PNG, WebP or JPEG', actual: path.extname(manifest.icon) || 'no extension' });
  jsonSchema(data.schema, '/data/schema');
  jsonSchema(data.legacy?.schema, '/data/legacy/schema');
  jsonSchema(data.legacyBundle?.schema, '/data/legacyBundle/schema');
  (manifest.actions || []).forEach((action, index) => {
    jsonSchema(action.inputSchema, `/actions/${index}/inputSchema`);
    jsonSchema(action.outputSchema, `/actions/${index}/outputSchema`);
  });
  const steps = data.migrations || [];
  steps.forEach((migration, index) => {
    const field = `/data/migrations/${index}`;
    if (migration.from >= migration.to || migration.to > data.schemaVersion) report({ code: 'migration-order', file: 'app.json', field, expected: `a step up, to at most ${data.schemaVersion}`, actual: `${migration.from} to ${migration.to}` });
    if (steps.some((other, position) => position < index && other.from === migration.from)) report({ code: 'migration-order', file: 'app.json', field, expected: 'one step from each version', actual: `two from ${migration.from}` });
    if (!declared(migration.file, `${field}/file`, 'a migration file')) return;
    const value = json(migration.file, field);
    if (value === undefined) return;
    const fine = Array.isArray(value) && value.length <= 100 && value.every((item) => item && ['add', 'replace', 'remove'].includes(item.op)
      && /^(\/[^/~]+)+$/.test(item.path || '') && ('value' in item) === (item.op !== 'remove')
      && Object.keys(item).every((key) => ['op', 'path', 'value'].includes(key)));
    if (!fine) report({ code: 'bad-migration', file: migration.file, field, expected: 'at most 100 add, replace or remove steps on object paths', actual: 'something else' });
  });

  const entry = manifest.runtime.static?.entry;
  if (entry && declared(entry, '/runtime/static/entry', 'the page Vela opens')) {
    const html = byName.get(entry).toString('utf8');
    if (!/<html|<!doctype html|<body|<script/i.test(html)) report({ code: 'entry-type', file: entry, field: '/runtime/static/entry', expected: 'an HTML page', actual: 'something else' });
    else if (!html.includes('_vela/sdk.js') && Object.keys(manifest.capabilities || {}).length) report({ level: 'warning', code: 'no-sdk', file: entry, expected: '<script src="_vela/sdk.js"></script>', actual: 'missing', hint: 'Without it the app cannot reach Vela.' });
  }
  const base = (name, link) => path.posix.normalize(path.posix.join(path.posix.dirname(name), decodeURIComponent(link.split(/[?#]/)[0])));
  for (const { name, data: bytes } of files) {
    const left = LEFTOVERS.find(([pattern]) => pattern.test(name));
    if (left) report({ code: 'unexpected-file', file: name, expected: 'only what the app needs to run', actual: left[1], hint: 'Remove it from the package.' });
    if (!TEXT.test(name)) continue;
    const text = bytes.toString('utf8');
    for (const [pattern, what] of CREDENTIALS) {
      const found = pattern.exec(text);
      if (found) report({ code: 'credential', file: name, field: `line ${text.slice(0, found.index).split('\n').length}`, expected: 'no credentials', actual: `what looks like ${what}`, hint: 'Remove it and revoke it. The owner saves keys in Vela.' });
    }
    const links = [];
    if (/\.html?$/i.test(name)) for (const [, tag, attributes] of text.matchAll(/<(script|link|img|source|video|audio|iframe)\b([^>]*)>/gi)) {
      const value = /\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1];
      if (value && !(tag.toLowerCase() === 'link' && /rel\s*=\s*["']?(canonical|author|license)/i.test(attributes))) links.push(value);
    }
    if (/\.css$/i.test(name)) for (const [, value] of text.matchAll(/(?:url\(\s*["']?|@import\s+["'])([^"')\s]+)/gi)) links.push(value);
    if (/\.m?js$/i.test(name)) for (const [, value] of text.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w*${}\s,]*?\sfrom\s*)?["']([^"'\n]+)["']/g)) links.push(value);
    for (const value of links) {
      if (/^(data:|blob:|#|\{|\$)/i.test(value)) continue;
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) {
        report({ code: 'outside-file', file: name, expected: 'files inside the package', actual: value.slice(0, 120), hint: 'Vela blocks requests from the page. Put the file in the package.' });
        continue;
      }
      let target;
      try { target = value.startsWith('/') ? null : base(name, value); } catch { target = null; }
      if (target === null) report({ code: 'missing-file', file: name, expected: 'a path relative to this file', actual: value });
      else if (!target.startsWith('_vela/') && !byName.has(target)) report({ code: 'missing-file', file: name, expected: 'a file in the package', actual: value });
    }
  }
  if (!files.some((file) => /^licen[cs]e(\.(md|txt))?$/i.test(file.name))) report({ level: 'warning', code: 'no-license', file: 'LICENSE', expected: 'a license file', actual: 'none', hint: 'Needed before the app is shared.' });
  return finish();
}

export function describe(result) {
  const lines = result.problems.map((item) => {
    const where = [item.file, item.field].filter(Boolean).join(' ');
    return `${item.level === 'error' ? 'PROBLEM' : 'NOTE   '} ${where || result.source}\n          expected ${item.expected}\n          found    ${item.actual}${item.hint ? `\n          ${item.hint}` : ''}`;
  });
  const name = result.app ? `${result.app.name} ${result.app.version}` : result.source;
  const count = result.problems.filter((item) => item.level === 'error').length;
  lines.push(result.ok ? `OK: ${name}, ${result.files} files${result.sha256 ? `, SHA-256 ${result.sha256}` : ''}` : `${count} ${count === 1 ? 'problem' : 'problems'} in ${name}`);
  return lines.join('\n');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), flags = args.filter((item) => item.startsWith('--')), [source, ...extra] = args.filter((item) => !item.startsWith('--'));
  if (!source || extra.length || flags.some((flag) => flag !== '--json')) {
    console.error('Usage: node app-check/check.mjs <folder-or-zip> [--json]');
    process.exit(2);
  }
  const result = await checkApp(source);
  console.log(flags.includes('--json') ? JSON.stringify(result, null, 2) : describe(result));
  process.exitCode = result.ok ? 0 : 1;
}
