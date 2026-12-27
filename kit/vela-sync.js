// Several devices use this app at once. The shared document asks its owner
// after every clash. Here nearly every change says what to do rather than what
// to end with, so it is put on top of what the other device saved without a
// question. An edit that would silently undo somebody's words has a `clash`
// check, and only then does the owner choose.

const LOST = /failed to fetch|networkerror|load failed|did not (answer|respond)/i;

// Reads and writes take turns, so a slow read cannot bring back an older
// document after a newer one was saved. A lost server is named as such.
export function steady(vela) {
  let last = Promise.resolve();
  const inTurn = (run) => (...args) => {
    const next = last.then(() => run(...args));
    last = next.catch(() => {});
    return next.catch((error) => {
      throw LOST.test(error.message) ? Object.assign(new Error('Vela cannot be reached right now.'), { status: 0 }) : error;
    });
  };
  const { read, write } = vela.storage;
  return Object.create(vela, { storage: { value: { ...vela.storage, read: inTurn(read), write: inTurn(write) } } });
}

/**
 * put(edit)  saves one edit and resolves to whether Vela has it
 * away       true while Vela cannot be reached
 * desk       (value) => ({ widgetId: summary }), published when it changed
 */
export function keepUp(shell, { desk, every = 5000 } = {}) {
  const { saved, vela } = shell;
  const mine = [];
  const shown = new Map();
  let joining = false;
  let away = false;

  async function publish() {
    const { loaded, dirty } = saved.state;
    if (!desk || !loaded || dirty || !shell.granted('widgets')) return;
    for (const [id, summary] of Object.entries(desk(saved.value))) {
      const next = JSON.stringify(summary);
      if (shown.get(id) === next) continue;
      shown.set(id, next);
      // The app works the same without the desk.
      await vela.widgets.publish(id, summary).catch(() => shown.delete(id));
    }
  }

  function setAway(next) {
    if (away === next) return;
    away = next;
    shell.render();
  }

  saved.subscribe((state) => {
    if (!state.dirty && !state.saving) mine.length = 0;
    if (state.conflict && !joining && !mine.some((edit) => edit.clash?.(state.conflict.value))) {
      joining = true;
      queueMicrotask(() => {
        joining = false;
        saved.keepMine().catch(() => {});
      });
    }
    publish();
  });

  async function settled() {
    for (;;) {
      const { dirty, saving, error, conflict } = saved.state;
      if (!dirty) return true;
      if (!saving && !joining && (error || conflict)) return false;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  async function look() {
    const { conflict, dirty, saving, error, loaded } = saved.state;
    if (!loaded || conflict || saving) return;
    try {
      if (dirty) {
        // Ask first whether Vela is there. Saving again blindly would make the
        // "not saved" note blink every few seconds.
        if (!error || [403, 413].includes(error.status)) return;
        await vela.storage.read();
        await saved.retry();
      } else if (document.visibilityState !== 'hidden') await saved.sync();
      else return;
      setAway(false);
    } catch (problem) {
      if (problem.status === 0) setAway(true);
    }
    publish();
  }
  const timer = setInterval(look, every);
  document.addEventListener('visibilitychange', look);

  return {
    put: (edit) => {
      mine.push(edit);
      return shell.save(edit).then((ok) => ok || settled());
    },
    look,
    stop: () => clearInterval(timer),
    get away() { return away; },
  };
}
