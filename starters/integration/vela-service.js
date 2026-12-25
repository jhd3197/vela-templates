// The lifecycle of an app that reads a service through Vela.
//
// The page has no network. `Vela.connections.invoke('request', …)` asks the Vela
// server to make a call to the address the owner saved, with the credential the
// owner saved, and returns the service's own answer. This file turns that into
// the states a person needs to see:
//
//   starting   nothing known yet
//   setup      the owner has not finished connecting it in App settings
//   ready      the last refresh worked
//   stale      a refresh failed; the previous readings are still here, dated
//   failed     a refresh failed and there is nothing earlier to show
//   denied     the service refused the saved credential; polling has stopped
//   revoked    Vela itself no longer allows this window to ask
//
// Nothing here knows which service it is. Paths and parsing live in adapter.js.

export const POLL_MS = 30_000;
export const MAX_BACKOFF_MS = 300_000;
// An app that reads seldom still notices this soon that its owner connected
// something else, or nothing. Only Vela is asked.
export const CHECK_MS = 30_000;
export const CONCURRENCY = 2;

export class ServiceError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'ServiceError';
    this.kind = kind;
    this.status = status;
  }
}

// Asking again will not help until a person does something.
const NEEDS_OWNER = new Set(['setup', 'denied', 'revoked']);

// Vela could not, or would not, make the call.
export function errorFromVela(error, name) {
  const status = Number(error?.status) || 0;
  const detail = String(error?.message || '');
  if (status === 409) return new ServiceError('setup', `Finish connecting ${name} in App settings.`, status);
  if (status === 401 || status === 403 || status === 404)
    return new ServiceError('revoked', `Vela no longer allows this window to read ${name}. Reopen the app.`, status);
  if (status === 408 || status === 504) return new ServiceError('timeout', `${name} took too long to answer.`, status);
  if (status === 429) return new ServiceError('limited', 'Too many requests at once. Trying again shortly.', status);
  if (status === 502 && /more than \d+ MiB/.test(detail))
    return new ServiceError('too-large', `${name} sent more than Vela accepts in one answer.`, status);
  if (status === 502) return new ServiceError('offline', `Vela could not reach ${name}.`, status);
  // The dashboard page could not reach the Vela server at all.
  if (status === 503 && /vela did not answer/i.test(detail)) return new ServiceError('offline', detail, status);
  // The same from Vela 0.3 and earlier, in the words of the browser.
  if (/failed to fetch|networkerror|load failed/i.test(detail))
    return new ServiceError('offline', 'Vela did not answer. Check that its server is running.', status);
  return new ServiceError('refused', detail || `Vela refused this request to ${name}.`, status);
}

// The service answered, and the answer was not the thing asked for.
export function errorFromReply(reply, name) {
  const status = Number(reply?.status) || 0;
  if (status >= 200 && status < 300) return null;
  if (status === 401) return new ServiceError('denied', `${name} did not accept the saved credential.`, status);
  if (status === 403) return new ServiceError('denied', `${name} says this credential may not read that.`, status);
  if (status === 404) return new ServiceError('missing', `${name} no longer has this.`, status);
  if (status === 429) return new ServiceError('limited', `${name} asked for fewer requests.`, status);
  if (status >= 300 && status < 400)
    return new ServiceError('moved', `${name} answered from another address. Save its final address in App settings.`, status);
  if (status >= 500) return new ServiceError('offline', `${name} reported a problem of its own (${status}).`, status);
  return new ServiceError('refused', `${name} refused the request (${status}).`, status);
}

// What the owner's saved connection currently is. It changes when the address
// or the credential does, so two accounts on one server are never confused. The
// value is opaque: it identifies a binding and reveals nothing about it.
export function bindingOf(status) {
  if (!status?.connected) return null;
  return status.revision || [status.endpoint || '', status.checked_at || ''].join('|');
}

// A short, stable stand-in for a binding, small enough to save beside what the
// owner chose on it. It is only ever compared with itself.
export function fingerprint(binding) {
  if (!binding) return null;
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const character of binding) {
    const code = character.codePointAt(0);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return ((a >>> 0).toString(36) + (b >>> 0).toString(36)).slice(0, 32);
}

const defaultClock = {
  now: () => Date.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (id) => clearTimeout(id),
};
const defaultView = {
  visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  onChange(run) {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  },
};

/**
 * name   what the owner calls the service
 * load   async ({ request, reason, state }) => data, for the real service
 * demo   () => data, synthetic and never mixed with real data
 * onReset({ from, to })  the binding changed: forget anything that came from it
 * explain (reply) => a better sentence for an answer that was not a good one,
 *         such as "It is still starting", or null
 */
export function createService({
  vela,
  name,
  load,
  demo,
  onReset = () => {},
  explain = () => null,
  pollMs = POLL_MS,
  clock = defaultClock,
  view = defaultView,
}) {
  let state = {
    mode: 'live',
    phase: 'starting',
    binding: null,
    endpoint: null,
    data: null,
    loadedAt: null,
    refreshing: false,
    error: null,
    nextAt: null,
  };
  const listeners = new Set();
  let generation = 0; // bumped whenever earlier answers stop counting
  let failures = 0;
  let timer = null;
  let cycle = null;
  let started = false;
  let active = 0;
  const waiting = [];

  const publish = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const slot = async () => {
    if (active >= CONCURRENCY) await new Promise((resolve) => waiting.push(resolve));
    active += 1;
    return () => {
      active -= 1;
      waiting.shift()?.();
    };
  };

  const superseded = () => new ServiceError('superseded', 'This answer belongs to an earlier connection.');

  // One mediated request. It throws a ServiceError for anything but a 2xx, and
  // for an answer that arrives after the connection it was asked of has gone.
  // `seconds` repeats what `connection.wait` in app.json gives a slow request.
  async function requestFor(mine, path, { query, method = 'GET', body, seconds } = {}) {
    if (state.mode === 'demo') throw new ServiceError('demo', 'The demo does not contact any service.');
    const release = await slot();
    try {
      if (mine !== generation) throw superseded();
      let reply;
      try {
        reply = await vela.connections.invoke('request', {
          method,
          path,
          ...(query ? { query } : {}),
          ...(body !== undefined ? { body } : {}),
        }, { seconds });
      } catch (error) {
        if (mine !== generation) throw superseded();
        throw errorFromVela(error, name);
      }
      if (mine !== generation) throw superseded();
      const failure = errorFromReply(reply, name);
      if (failure) {
        failure.message = explain(reply) || failure.message;
        throw failure;
      }
      return reply;
    } finally {
      release();
    }
  }

  function schedule() {
    clock.clear(timer);
    timer = null;
    if (!started || !view.visible()) return;
    // While setup is unfinished only Vela is asked, which is cheap, so the app
    // comes to life soon after the owner saves the connection.
    if (state.phase === 'setup') {
      timer = clock.set(() => refresh('setup'), 3000);
      return;
    }
    if (state.mode === 'demo' || (state.error && NEEDS_OWNER.has(state.error.kind))) return;
    const wait = Math.min(pollMs * 2 ** Math.min(failures, 5), failures ? MAX_BACKOFF_MS : pollMs);
    const due = clock.now() + wait;
    publish({ nextAt: due });
    if (failures) timer = clock.set(() => refresh('timer'), wait);
    else waitUntil(due);
  }

  function waitUntil(due) {
    const left = due - clock.now();
    timer = clock.set(left > CHECK_MS ? () => stillConnected(due) : () => refresh('timer'), Math.min(left, CHECK_MS));
  }

  async function stillConnected(due) {
    const waited = timer;
    const status = await vela.connections.status().catch(() => null);
    // Something else was asked, or the app was put away, meanwhile.
    if (timer !== waited || cycle || !view.visible()) return;
    if (status && bindingOf(status) !== state.binding) refresh('changed');
    else waitUntil(due);
  }

  async function run(reason) {
    const mine = generation;
    publish({ refreshing: true });
    try {
      if (state.mode === 'demo') {
        const data = await demo();
        if (mine === generation) publish({ phase: 'ready', data, loadedAt: clock.now(), error: null });
        return;
      }
      let status;
      try {
        status = await vela.connections.status();
      } catch (error) {
        throw errorFromVela(error, name);
      }
      if (mine !== generation) return;
      const binding = bindingOf(status);
      if (binding !== state.binding) {
        const from = state.binding;
        generation += 1;
        failures = 0;
        publish({ binding, endpoint: status.endpoint || null, data: null, loadedAt: null, error: null });
        await onReset({ from, to: binding });
      }
      if (!binding) {
        publish({ phase: 'setup', endpoint: status.endpoint || null, addressSet: Boolean(status.addressSet) });
        return;
      }
      const current = generation;
      const data = await load({
        request: (path, options) => requestFor(current, path, options),
        reason,
        previous: state.data,
      });
      if (current !== generation) return;
      failures = 0;
      publish({ phase: 'ready', data, loadedAt: clock.now(), error: null });
    } catch (error) {
      if (error?.kind === 'superseded') return;
      const failure = error instanceof ServiceError ? error : new ServiceError('invalid', `${name} sent an answer this app does not understand.`);
      failures += 1;
      publish({
        phase: NEEDS_OWNER.has(failure.kind) ? failure.kind : state.data ? 'stale' : 'failed',
        // Access that was taken away also takes away what it let this app show.
        ...(failure.kind === 'revoked' ? { data: null, loadedAt: null } : {}),
        error: failure,
      });
    }
  }

  // One cycle at a time. Asking while one runs waits for it, then asks again
  // only if a person did the asking.
  function refresh(reason = 'person') {
    if (cycle) return reason === 'person' ? cycle.then(() => (cycle ? cycle : refresh('again'))) : cycle;
    clock.clear(timer);
    cycle = run(reason).finally(() => {
      cycle = null;
      publish({ refreshing: false });
      schedule();
    });
    return cycle;
  }

  const stopWatching = view.onChange(() => {
    if (!started) return;
    if (!view.visible()) {
      clock.clear(timer);
      timer = null;
      return;
    }
    // Back on screen. Setup and access may both have changed meanwhile.
    refresh('resume');
  });

  return {
    get state() {
      return state;
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    start() {
      started = true;
      return refresh('start');
    },
    refresh: () => {
      failures = 0;
      return refresh('person');
    },
    // Something newer than the last refresh arrived by itself. It counts as
    // current only while there is a whole picture for it to change.
    patch(change) {
      if (state.mode === 'demo' || !state.data) return;
      publish({ data: change(state.data) ?? state.data, loadedAt: clock.now(), phase: 'ready', error: null });
    },
    // Ask less often while changes arrive by themselves, and again when they stop.
    setPace(ms) {
      if (ms === pollMs) return;
      pollMs = ms;
      if (!cycle) schedule();
    },
    // Ask for one thing outside the refresh cycle, such as an opened detail.
    request: (path, options) => requestFor(generation, path, options),
    // The host says something about the connection changed.
    recheck: () => refresh('changed'),
    setDemo(on) {
      if ((state.mode === 'demo') === Boolean(on)) return Promise.resolve();
      generation += 1;
      failures = 0;
      publish({ mode: on ? 'demo' : 'live', phase: 'starting', binding: null, data: null, loadedAt: null, error: null });
      const again = () => refresh(on ? 'demo' : 'start');
      return cycle ? cycle.then(again) : again();
    },
    stop() {
      started = false;
      generation += 1;
      clock.clear(timer);
      timer = null;
      stopWatching();
      listeners.clear();
    },
  };
}

/**
 * `run`, one call at a time. A call that waits and has not looked at anything
 * yet serves everybody who asks for the same in the meantime.
 */
export function inTurn(run) {
  let turn = Promise.resolve();
  let waiting = null;
  return (how) => {
    if (waiting && waiting.how === how) return waiting.done;
    const mine = { how };
    mine.done = turn.then(() => {
      if (waiting === mine) waiting = null;
      return run(how);
    });
    waiting = mine;
    turn = mine.done.catch(() => {});
    return mine.done;
  };
}

// Run jobs in order with a small limit, keeping going past individual failures
// the caller says it can represent.
export async function settleAll(jobs, tolerate = () => false) {
  const results = await Promise.allSettled(jobs.map((job) => job()));
  const fatal = results.find((item) => item.status === 'rejected' && !tolerate(item.reason));
  if (fatal) throw fatal.reason;
  return results.map((item) => (item.status === 'fulfilled' ? { value: item.value } : { error: item.reason }));
}
