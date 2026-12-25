// One saved document, shared by every window and device that has the app open.
//
// Vela accepts a write only against the revision it was based on. When another
// client saved first, the answer is 409 and nothing is lost: the edits made here
// stay as a list of intents, and the owner chooses to put them on top of the
// newer document or to take the newer document as it is.

export function createDocument({ vela, initial, normalise = (value) => value }) {
  let saved = normalise(structuredClone(initial));
  let revision = 0;
  let pending = []; // edits not yet accepted by Vela
  let conflict = null; // { value, revision } of the newer document
  let error = null;
  let writing = null;
  let busy = false; // true from the moment a save starts, before `writing` is set
  let loaded = false;
  let detached = false; // a demo: change the screen, save nothing
  let line = 0; // counts demos started and ended: a save belongs to the one it began in
  const listeners = new Set();

  const applied = (base) =>
    pending.reduce((draft, edit) => edit(draft) ?? draft, structuredClone(base));
  const state = () => ({ value: applied(saved), revision, loaded, saving: busy, dirty: pending.length > 0, conflict, error, detached });
  const publish = () => listeners.forEach((listener) => listener(state()));
  const report = () => vela.setUnsavedChanges(!detached && pending.length > 0).catch(() => {});

  function take(answer) {
    saved = normalise(answer.value ?? structuredClone(initial));
    revision = answer.revision;
    loaded = true;
  }
  const read = async () => take(await vela.storage.read());

  async function flush() {
    if (detached || conflict || !pending.length) return;
    if (writing) return writing;
    busy = true;
    writing = (async () => {
      while (pending.length && !conflict && !detached) {
        const batch = pending.length;
        const mine = line;
        const value = applied(saved);
        publish();
        try {
          const answer = await vela.storage.write(value, revision);
          saved = normalise(answer.value ?? value);
          revision = answer.revision;
          // `pending` is no longer what was sent when a demo began meanwhile.
          if (mine === line) pending = pending.slice(batch);
          error = null;
        } catch (failure) {
          if (mine !== line) {
            // Those edits were given up with the screen they were made on.
            await read().catch(() => {});
            continue;
          }
          if (failure.status === 409) {
            const answer = await vela.storage.read();
            conflict = { value: normalise(answer.value ?? structuredClone(initial)), revision: answer.revision };
          }
          error = failure;
          throw failure;
        }
      }
    })().finally(() => {
      writing = null;
      busy = false;
      report();
      publish();
    });
    return writing;
  }

  // Vela asks this when a window with unsaved work is closing. It has to fail
  // out loud, or "Save and leave" would discard the edits it promised to keep.
  vela.onSave?.(async () => {
    if (conflict) throw new Error('Another device saved changes. Choose which to keep first.');
    await flush();
  });

  return {
    get value() {
      return applied(saved);
    },
    get state() {
      return state();
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state());
      return () => listeners.delete(listener);
    },
    async load() {
      await read();
      publish();
      return state().value;
    },
    // Pick up another device's changes, unless something here is unsaved.
    async sync() {
      if (detached || pending.length || writing || conflict) return;
      const before = revision;
      const answer = await vela.storage.read();
      // A save that began or ended meanwhile knows better than a slow read.
      if (detached || pending.length || writing || conflict || revision !== before || answer.revision === before) return;
      take(answer);
      publish();
    },
    // `edit` receives a copy and changes it, or returns a new one. It runs again if the document it
    // was made against moves, so it must say what to do, not what to end with.
    change(edit) {
      pending.push(edit);
      if (detached) {
        publish();
        return Promise.resolve();
      }
      report();
      const saving = flush();
      publish();
      return saving;
    },
    retry: () => {
      error = null;
      return flush();
    },
    // Put the edits made here on top of the newer document.
    keepMine() {
      if (!conflict) return Promise.resolve();
      saved = conflict.value;
      revision = conflict.revision;
      conflict = null;
      error = null;
      return flush();
    },
    // Take the newer document and forget the edits made here.
    takeTheirs() {
      if (!conflict) return;
      saved = conflict.value;
      revision = conflict.revision;
      conflict = null;
      error = null;
      pending = [];
      report();
      publish();
    },
    // A demo document lives in this window only. Turning it off drops it.
    detach(value) {
      detached = true;
      line += 1;
      pending = value ? [() => structuredClone(value)] : [];
      publish();
    },
    attach() {
      detached = false;
      line += 1;
      pending = [];
      publish();
    },
  };
}
