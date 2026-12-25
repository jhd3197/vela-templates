// Pictures from the connected service. The page cannot fetch them, so Vela
// hands out an address for each that works in this window for a few minutes.
// This asks for them in groups, keeps each until just before it ends, and
// shows a plain symbol when there is no picture.
import { h, icon } from './vela-ui.js';

const GROUP = 50;
const AGED_MS = 60_000;
const SOON_MS = 3_000;

/**
 * changed  a picture became known or was lost, so draw again
 * standIn  (id, params) => address, or false for one without a picture. Used
 *          instead of asking Vela, for a demo that draws its own. Null asks.
 * refused  () => true while the service refuses the key. What is on screen
 *          stays, and nothing else is loaded with a key that does not work.
 */
export function createPictures({ vela, changed = () => {}, standIn = () => null, refused = () => false, now = () => Date.now(), later = setTimeout }) {
  const known = new Map(); // key -> { url, at, until, shown } or { missing, until }
  const wanted = new Map();
  const failed = new Set(); // failed once: the next time is believed for longer
  let asking = false;
  let round = 0;

  // A busy moment is not a missing picture, so the first failure is tried again.
  function without(keys, ms) {
    const again = keys.filter((key) => !failed.has(key));
    for (const key of keys) known.set(key, { missing: true, until: now() + (failed.has(key) ? ms : SOON_MS) });
    again.forEach((key) => failed.add(key));
    const mine = round;
    if (again.length) later(() => mine === round && changed(), SOON_MS);
  }

  async function ask() {
    if (asking || !wanted.size) return;
    asking = true;
    const mine = round;
    const group = [...wanted].slice(0, GROUP);
    group.forEach(([key]) => wanted.delete(key));
    try {
      const { items } = await vela.media.open(group.map(([, item]) => item));
      if (mine === round) group.forEach(([key], index) => known.set(key, { url: items[index].url, at: now(), until: now() + (items[index].expiresIn - 30) * 1000 }));
    } catch {
      // Not connected, not allowed, or too many at once. The symbol stays.
      if (mine === round) without(group.map(([key]) => key), 60_000);
    }
    if (mine !== round) return;
    asking = false;
    changed();
    ask();
  }

  const same = (key, src) => known.get(key)?.url === src && known.get(key);
  // One that was shown before, or was asked for a while ago, has only ended:
  // ask for another. One that fails at once has no picture behind it.
  function lost(key, src) {
    const found = same(key, src);
    if (!found) return;
    if (found.shown || now() - found.at > AGED_MS) known.delete(key);
    else without([key], 300_000);
    changed();
  }

  return {
    url(id, params) {
      const made = standIn(id, params);
      if (made || made === false) return made || null;
      const key = JSON.stringify([id, params]);
      const found = known.get(key);
      if (refused()) return found?.shown ? found.url : null;
      // One that is on screen stays: a newer address would only load it twice.
      if (found && (found.shown || found.until > now())) return found.url || null;
      if (!wanted.size) queueMicrotask(ask);
      wanted.set(key, { id, params });
      return found?.url || null;
    },
    /** Whether there is no picture, and not only none yet. */
    missing(id, params) {
      if (standIn(id, params) === false) return true;
      const found = known.get(JSON.stringify([id, params]));
      return Boolean(found?.missing && found.until > now());
    },
    // What became of an address. `picture` says so by itself.
    shown(id, params, src) {
      const found = same(JSON.stringify([id, params]), src);
      if (found) found.shown = true;
      failed.delete(JSON.stringify([id, params]));
    },
    lost: (id, params, src) => lost(JSON.stringify([id, params]), src),
    // A picture, or `glyph` while there is none. `label` is for people who
    // cannot see it; leave it out when the text beside it already says it.
    picture(id, params, { label = '', glyph = 'image', class: extra = '' } = {}) {
      const src = params ? this.url(id, params) : null;
      return h('span', { class: `picture ${extra}`, ...(src ? {} : { role: label ? 'img' : undefined, 'aria-label': label || undefined }) },
        src ? h('img', { src, alt: label, loading: 'lazy', decoding: 'async', draggable: 'false', onLoad: () => this.shown(id, params, src), onError: () => this.lost(id, params, src) }) : icon(glyph));
    },
    // The connection changed: nothing from before may be shown again.
    forget() {
      round += 1;
      asking = false;
      known.clear();
      wanted.clear();
      failed.clear();
    },
  };
}
