// What each handoff would send, worked out without the program it is for.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) => readFileSync(new URL(`../recipes/handoffs/${name}`, import.meta.url), 'utf8');
const FIELDS = ['id', 'title', 'text'];

test('Node-RED sends one body with an id of its own, and keeps the secret out of the file', () => {
  const flow = JSON.parse(read('node-red.json'));
  const [tab, ...nodes] = flow;
  const ids = new Set(flow.map(({ id }) => id));
  assert.equal(ids.size, flow.length);
  for (const node of nodes) {
    assert.equal(node.z, tab.id);
    for (const next of node.wires.flat()) assert.ok(ids.has(next));
  }
  assert.deepEqual(tab.env.find(({ name }) => name === 'VELA_SECRET'), { name: 'VELA_SECRET', value: '', type: 'cred' });
  const run = new Function('msg', 'env', nodes.find(({ type }) => type === 'function').func);
  const values = { VELA_ADDRESS: 'http://127.0.0.1:1/hook', VELA_SECRET: 'kept-in-node-red' };
  const send = (msg) => run(msg, { get: (name) => values[name] });
  const first = send({ _msgid: 'a1', topic: 'Backup finished', payload: '3 GB' });
  assert.deepEqual([first.method, first.url, first.headers['X-Vela-Automation-Secret']], ['POST', values.VELA_ADDRESS, values.VELA_SECRET]);
  assert.deepEqual(first.payload, { id: 'a1', title: 'Backup finished', text: '3 GB' });
  assert.notDeepEqual(send({ _msgid: 'a2', topic: 'Backup finished', payload: '3 GB' }).payload, first.payload);
  // The request step takes all of that from the message.
  assert.equal(nodes.find(({ type }) => type === 'http request').method, 'use');
});

test('n8n sends the same fields, with the secret in a credential', () => {
  const flow = JSON.parse(read('n8n.json'));
  const step = flow.nodes.find(({ type }) => type === 'n8n-nodes-base.httpRequest');
  assert.deepEqual([step.parameters.method, step.parameters.genericAuthType, step.parameters.specifyBody], ['POST', 'httpHeaderAuth', 'json']);
  assert.equal(step.credentials, undefined);
  const expression = step.parameters.jsonBody.match(/^=\{\{ (.*) \}\}$/)[1];
  const body = JSON.parse(new Function('$execution', '$workflow', '$now', `return ${expression}`)({ id: '231' }, { name: 'Nightly "backup"' }, { toISO: () => '2026-12-25T10:00:00.000Z' }));
  assert.deepEqual([Object.keys(body), body.id, body.title], [FIELDS, '231', 'Nightly "backup"']);
  for (const outputs of Object.values(flow.connections)) for (const { node } of outputs.main.flat()) assert.ok(flow.nodes.some(({ name }) => name === node));
});

test('Home Assistant sends the same fields, with the secret in secrets.yaml', () => {
  const text = read('home-assistant.yaml');
  assert.match(text, /X-Vela-Automation-Secret: !secret vela_secret/);
  assert.deepEqual([...text.match(/payload: '(.*)'/)[1].matchAll(/"(\w+)": \1/g)].map(([, name]) => name), FIELDS);
  for (const field of FIELDS) assert.match(text, new RegExp(`^        ${field}: `, 'm'));
});
