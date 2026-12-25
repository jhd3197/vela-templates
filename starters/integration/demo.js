// Made-up answers in the service's own shape. The demo runs them through the
// same adapter as real ones, so it cannot show something the app cannot read.
import { item } from './adapter.js';
import source from './source.js';
import { at, plain } from './adapter.js';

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

export function demo() {
  const sample = answers();
  return {
    values: source.values.map(({ id, label, path, pointer, unit = '' }) => ({ id, label, unit, value: plain(at(sample[path], pointer)) })),
    items: source.list ? (at(sample[source.list.path], source.list.items) || []).map(item).filter(Boolean) : [],
    next: null,
    parts: 1,
  };
}
