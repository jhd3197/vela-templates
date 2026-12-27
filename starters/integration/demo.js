// The demo runs made-up answers through the same adapter as real ones, so it
// cannot show something the app cannot read.
import { at, item, plain } from './adapter.js';
import { answers } from './sample.js';
import source from './source.js';

export function demo() {
  const sample = answers();
  return {
    values: source.values.map(({ id, label, path, pointer, unit = '' }) => ({ id, label, unit, value: plain(at(sample[path], pointer)) })),
    items: source.list ? (at(sample[source.list.path], source.list.items) || []).map(item).filter(Boolean) : [],
    next: null,
    parts: 1,
  };
}
