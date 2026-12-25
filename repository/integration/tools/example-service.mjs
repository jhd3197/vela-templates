// A pretend service with the answers from the app's own demo. Tests and
// `vela-app preview` connect the app to this instead of a real one.
//
//   node tools/example-service.mjs [port] [key]
import { pathToFileURL } from 'node:url';
import { answers } from '../__ID__/sample.js';
import { createMockService } from './mock-service.mjs';

const PAGE = 2;

export function createExample({ token = 'test-key' } = {}) {
  const data = answers();
  const service = createMockService({
    auth: { header: 'X-API-Key', token },
    unauthorized: { status: 401, body: { message: 'Unknown key' } },
    routes: [
      ['GET', /^\/api\/status$/, () => ({ body: data['/api/status'] })],
      // Two at a time, so reading the next part is tried as well.
      ['GET', /^\/api\/items$/, ({ query }) => {
        const from = Number(query.get('cursor') || 0);
        const { items } = data['/api/items'];
        return { body: { items: items.slice(from, from + PAGE), next: from + PAGE < items.length ? String(from + PAGE) : null } };
      }],
    ],
  });
  service.data = data;
  return service;
}
export const createService = createExample;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const service = await createExample({ token: process.argv[3] || 'test-key' }).start(Number(process.argv[2]) || 8099);
  console.log(`Pretend service at ${service.url}. Key: ${service.token}`);
}
