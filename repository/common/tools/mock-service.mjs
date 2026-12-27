// A small stand-in for a real service, for tests and local previews.
//
// Routes answer like the real thing. Everything that goes wrong in real life is
// switched on from a test through `faults`, never by a special route the app
// could come to depend on. It listens on loopback only.
import http from 'node:http';

export function createMockService({ auth, routes, unauthorized = { status: 401, body: 'Unauthorized' }, onUpgrade } = {}) {
  const service = {
    token: auth?.token,
    faults: {}, // offline, delayMs, status, invalidJson, redirect, oversize, match
    requests: [],
    port: 0,
  };
  const sockets = new Set();

  const answer = (response, { status = 200, body = null, headers = {} }) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    response.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', ...headers });
    response.end(text);
  };

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://mock');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    // Kept for assertions. The credential itself is not recorded, only whether
    // it was right.
    const authorized = !auth || request.headers[auth.header.toLowerCase()] === `${auth.prefix || ''}${service.token}`;
    service.requests.push({ method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), authorized, at: Date.now() });
    const { faults } = service;
    const hit = !faults.match || faults.match.test(url.pathname);
    if (hit && faults.offline) return request.socket.destroy();
    if (hit && faults.delayMs) await new Promise((resolve) => setTimeout(resolve, faults.delayMs));
    if (response.destroyed) return;
    if (hit && faults.redirect) return answer(response, { status: 302, body: '', headers: { location: faults.redirect } });
    if (hit && faults.status) return answer(response, { status: faults.status, body: { message: `Simulated ${faults.status}` } });
    if (hit && faults.invalidJson) {
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end('{"state": ');
    }
    if (hit && faults.oversize) {
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end(JSON.stringify('x'.repeat(faults.oversize)));
    }
    if (!authorized) return answer(response, unauthorized);
    let body;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        return answer(response, { status: 400, body: { message: 'Invalid JSON specified.' } });
      }
    }
    for (const [method, pattern, handler] of routes) {
      const match = method === request.method && pattern.exec(url.pathname);
      if (!match) continue;
      return answer(response, (await handler({ params: match.slice(1).map(decodeURIComponent), query: url.searchParams, body, headers: request.headers, service })) || {});
    }
    return answer(response, { status: 404, body: '404: Not Found' });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  if (onUpgrade) server.on('upgrade', (request, socket, head) => onUpgrade({ request, socket, head, service }));

  service.start = (port = 0) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        service.port = server.address().port;
        service.url = `http://127.0.0.1:${service.port}`;
        resolve(service);
      });
    });
  service.stop = () =>
    new Promise((resolve) => {
      sockets.forEach((socket) => socket.destroy());
      server.close(() => resolve());
    });
  return service;
}
