// Pictures from the connected service. The page cannot fetch them, so Vela
// hands out an address for each that works in this window for a few minutes.
// This asks for them in groups, keeps each until just before it ends, and
// shows a plain symbol when there is no picture.
import { h, icon } from './vela-ui.js';

const GROUP = 50;

export function createPictures({ vela, changed = () => {}, now = () => Date.now() }) {
  const known = new Map(); // key -> { url, until } or { missing, until }
  const wanted = new Map();
  let asking = false;
  let round = 0;

  async function ask() {
    if (asking || !wanted.size) return;
    asking = true;
    const mine = round;
    const group = [...wanted].slice(0, GROUP);
    group.forEach(([key]) => wanted.delete(key));
    try {
      const { items } = await vela.media.open(group.map(([, item]) => item));
      if (mine === round) group.forEach(([key], index) => known.set(key, { url: items[index].url, until: now() + (items[index].expiresIn - 30) * 1000 }));
    } catch {
      // Not connected, not allowed, or too many at once. The symbol stays.
      if (mine === round) group.forEach(([key]) => known.set(key, { missing: true, until: now() + 60_000 }));
    }
    asking = false;
    if (mine === round) changed();
    ask();
  }

  return {
    url(id, params) {
      const key = JSON.stringify([id, params]);
      const found = known.get(key);
      if (found && found.until > now()) return found.url || null;
      if (!wanted.size) queueMicrotask(ask);
      wanted.set(key, { id, params });
      return found?.url || null;
    },
    // A picture, or `glyph` while there is none. `label` is for people who
    // cannot see it; leave it out when the text beside it already says it.
    picture(id, params, { label = '', glyph = 'image', class: extra = '' } = {}) {
      const src = params ? this.url(id, params) : null;
      const key = JSON.stringify([id, params]);
      const failed = () => {
        known.set(key, { missing: true, until: now() + 300_000 });
        changed();
      };
      return h('span', { class: `picture ${extra}`, ...(src ? {} : { role: label ? 'img' : undefined, 'aria-label': label || undefined }) },
        src ? h('img', { src, alt: label, loading: 'lazy', decoding: 'async', draggable: 'false', onError: failed }) : icon(glyph));
    },
    // The connection changed: nothing from before may be shown again.
    forget() {
      round += 1;
      asking = false;
      known.clear();
      wanted.clear();
    },
  };
}
