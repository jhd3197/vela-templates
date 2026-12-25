// Made-up answers in the service's own shape, by path. The demo reads these, and
// so does the pretend service in the tests. Never put a real answer here.
export const answers = (now = Date.now()) => ({
  '/api/status': { version: '4.2.0', disk: { free: 128.5 } },
  '/api/items': {
    items: [
      { id: 'a1', name: 'Holiday plans', status: 'Ready', updated: new Date(now - 4 * 60_000).toISOString(), owner: 'Sam', size: 12 },
      { id: 'b2', name: 'Recipes', status: 'Updating', updated: new Date(now - 3 * 3600_000).toISOString(), owner: 'Robin', size: 3.4 },
      { id: 'c3', name: 'Old records', status: 'Not reachable', updated: new Date(now - 40 * 86400_000).toISOString(), owner: 'Sam', size: 840 },
    ],
    next: null,
  },
});
