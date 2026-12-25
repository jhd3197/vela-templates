// A disposable Vela for tests: temporary data, a spare loopback port, the real
// dashboard and the real package. It never touches an installed Vela.
//
//   VELA_ROOT    a Vela checkout with web/dist built (default: ../vela), or the
//                Vela Server program from a release
//   VELA_PYTHON  the Python that can run a checkout (default: its .venv)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = path.join(appRoot, 'release.json');
export const appFolder = existsSync(release) ? path.join(appRoot, JSON.parse(readFileSync(release, 'utf8')).app_dir) : appRoot;
export const velaRoot = path.resolve(process.env.VELA_ROOT || path.join(appRoot, '../vela'));
const program = path.extname(velaRoot) === '.exe' || (existsSync(velaRoot) && !existsSync(path.join(velaRoot, 'vela')) && !existsSync(path.join(velaRoot, 'web')));
const venv = path.join(velaRoot, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const python = process.env.VELA_PYTHON || (existsSync(venv) ? venv : 'python');

export function loadPlaywright() {
  for (const from of [path.join(appRoot, 'package.json'), path.join(velaRoot, 'web/package.json')]) {
    try {
      return createRequire(from)('playwright');
    } catch {
      /* try the next place */
    }
  }
  throw new Error('Playwright is not installed. Run: npm --prefix <vela>/web install --no-save playwright');
}

export const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const PREFIX = 'vela-app-test-';
// A new Vela downloads its wallpapers. A test has no use for them and stays offline.
const NOWHERE = 'offline://';

export async function startVela({ env = {}, keep } = {}) {
  if (!existsSync(velaRoot)) throw new Error(`No Vela at ${velaRoot}. Set VELA_ROOT to a Vela checkout or to the Vela Server program.`);
  if (!program && !existsSync(path.join(velaRoot, 'web/dist/index.html'))) throw new Error(`Build the dashboard first: npm --prefix ${path.join(velaRoot, 'web')} run build`);
  const temp = keep || (await fs.mkdtemp(path.join(os.tmpdir(), PREFIX)));
  await fs.mkdir(path.join(temp, 'apps'), { recursive: true });
  let port = await freePort();
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VELA_')));
  let child;
  let output = '';
  let base = `http://127.0.0.1:${port}`;
  let token;

  const begin = async () => {
    const before = output.length;
    // Tests that run side by side can be handed the same port. The one that
    // answers has to be the Vela started here, not somebody else's.
    const listening = () => output.slice(before).includes(`running on ${base}`);
    child = spawn(program ? velaRoot : python, [...(program ? [] : ['-m', 'vela']), '--host', '127.0.0.1', '--port', String(port), '--no-open-browser', '--no-tray'], {
      cwd: program ? temp : velaRoot,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...inherited, VELA_DATA_DIR: path.join(temp, 'data'), VELA_APPS_DIR: path.join(temp, 'apps'), PYTHONDONTWRITEBYTECODE: '1', VELA_WALLPAPER_BASE_URL: NOWHERE, ...env },
    });
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    // A busy computer can take most of a minute to start one.
    for (const until = Date.now() + 60_000; ; ) {
      if (child.exitCode !== null) throw new Error(`Vela stopped:\n${output}`);
      try {
        if (listening() && (await fetch(`${base}/api/health`)).ok) break;
      } catch {
        /* not listening yet */
      }
      if (Date.now() > until) {
        await end();
        throw new Error(`Vela did not start within a minute:\n${output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    token = (await (await fetch(`${base}/api/session`, { headers: { 'X-Vela-Bootstrap': '1' } })).json()).token;
  };
  const end = async () => {
    if (child && child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
  };
  for (let attempt = 1; ; attempt++) {
    try {
      await begin();
      break;
    } catch (error) {
      if (attempt === 3 || !/address already in use|10048|Errno 98|Errno 48/.test(output)) throw error;
      port = await freePort();
      base = `http://127.0.0.1:${port}`;
      output = '';
    }
  }

  const api = async (route, { method = 'GET', body, file, raw } = {}) => {
    const response = await fetch(base + route, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(file ? { 'Content-Type': 'application/zip' } : body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: file || (body !== undefined ? JSON.stringify(body) : undefined),
    });
    if (raw) return response;
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(answer?.detail || `${method} ${route}: ${response.status}`), { status: response.status });
    return answer;
  };

  return {
    base,
    api,
    temp,
    output: () => output,
    restart: async () => {
      await end();
      await begin();
    },
    // Through the same review a person sees, but over the API.
    install: async (archive) => {
      const review = await api('/api/releases/upload', { method: 'POST', file: await fs.readFile(archive) });
      await api(`/api/releases/${review.review}/commit`, { method: 'POST', body: { capabilities: review.capabilities, operations: review.operations } });
      return review;
    },
    stop: async () => {
      await end();
      if (keep) return;
      if (path.dirname(temp) !== path.resolve(os.tmpdir()) || !path.basename(temp).startsWith(PREFIX)) throw new Error('Unexpected cleanup target');
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
