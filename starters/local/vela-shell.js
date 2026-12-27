// What every Vela app does around its own screens: first setup, tabs, the demo,
// saying what went wrong, one open item, saving, and the desk.
//
// An app brings its words, its screens and, when it reads a service, the code
// that talks to it. Leave out `service` for an app that works alone.
import { createDocument } from './vela-document.js';
import { createService, fingerprint, inTurn, ServiceError } from './vela-service.js';
import { button, clockTime, dateTime, h, icon, iconButton, mount, toast } from './vela-ui.js';

/**
 * name     the app's name
 * tabs     [{ id, label, icon, render(shell), always }]. `always` shows a tab
 *          that does not need the service's data.
 * item     (id, shell) => ({ title, body }), the item opened beside the screen
 * onOpen   (id, shell), when an item is opened, to read more about it
 * service  { name, load, demo, setup: { title, text, steps, note }, secret,
 *          pollMs, onReset, explain, live } for an app that reads a service
 * saved    { initial, normalise, sample, tied: { what, inUse, reset } }. `tied`
 *          marks choices that mean nothing on another account.
 * desk     (shell) => ({ widgetId: summary }). An empty summary clears it.
 * facts    (shell) => [fact], offered to Ask if the owner turned that on
 */
export function createShell(app) {
  const vela = app.vela || window.Vela;
  const root = document.getElementById('app');
  const view = { tab: app.tabs[0].id, open: null };
  const source = app.service || null;
  const tied = app.saved?.tied || null;
  let failure = null; // the saved document could not be read at all
  let opener = null;
  let follow = null; // { key, stop }

  const saved = app.saved ? createDocument({ vela, initial: app.saved.initial, normalise: app.saved.normalise }) : null;
  const service = source
    ? createService({ vela, name: source.name, load, demo: () => source.demo(shell), onReset, ...(source.explain ? { explain: source.explain } : {}), ...(source.pollMs ? { pollMs: source.pollMs } : {}) })
    : null;

  const isDemo = () => service?.state.mode === 'demo';
  const granted = (name) => Boolean(vela.context?.capabilities?.includes(name));
  // Choices made on one account mean nothing on another, even at the same
  // address. Until the owner says so, nothing they name is asked for.
  const needsReview = () => {
    const binding = service?.state.binding;
    return Boolean(tied && binding && !isDemo() && tied.inUse(saved.value) && saved.value.connection !== fingerprint(binding));
  };

  const shell = {
    vela, view, service, saved,
    get data() { return service?.state.data ?? null; },
    get value() { return saved?.value ?? null; },
    get demo() { return isDemo(); },
    get needsReview() { return needsReview(); },
    // The last refresh did not work, so what is on screen is dated.
    get heldBack() { return ['stale', 'denied'].includes(service?.state.phase); },
    granted, render, go, open, save, settings, refresh: () => service?.refresh(), leaveDemo, enterDemo, start,
  };

  /* ---------- reading ---------- */

  async function load(context) {
    await saved?.sync().catch(() => {});
    if (needsReview()) return null;
    return source.load({ ...context, shell });
  }

  async function onReset(change) {
    view.open = null;
    unfollow();
    source.onReset?.(change, shell);
    await publish(true);
  }

  function unfollow() {
    follow?.stop();
    follow = null;
    service?.setPace(source?.pollMs || 30_000);
  }

  // Changes that arrive by themselves, for an app that asked to follow some.
  function keepFollowing() {
    const { live } = source || {};
    if (!live || !granted('live') || typeof vela.live?.follow !== 'function') return;
    const wanted = isDemo() || needsReview() || !shell.data ? [] : [...new Set(live.targets(shell))].sort();
    const key = JSON.stringify([service.state.binding, wanted]);
    if (follow?.key === key) return;
    unfollow();
    if (!wanted.length) return;
    follow = {
      key,
      stop: vela.live.follow(live.read, wanted, (update) => {
        if (follow?.key !== key) return;
        // Still asked now and then, in case something was missed.
        service.setPace(update.state === 'live' ? 300_000 : source.pollMs || 30_000);
        if (Object.keys(update.values || {}).length) service.patch((data) => live.apply(data, update.values, shell));
      }),
    };
  }

  /* ---------- the desk, and Ask ---------- */

  const published = new Map();
  // Two at once could send an older summary after a newer one.
  const publish = inTurn(async (clear) => {
    if (!clear && (isDemo() || (service && service.state.phase !== 'ready') || (saved && !saved.state.loaded))) return;
    // A failed refresh leaves the last summary in place. It carries its own
    // time and expiry, so it goes stale by itself and does not lie meanwhile.
    const empty = clear || needsReview();
    const put = async (key, value, run) => {
      const next = JSON.stringify(value);
      if (published.get(key) === next || (empty && !published.has(key))) return;
      published.set(key, next);
      // The app works the same without the desk or Ask.
      await run().catch(() => published.delete(key));
    };
    if (app.desk && granted('widgets')) {
      const summaries = empty ? Object.fromEntries([...published.keys()].filter((key) => key !== '#facts').map((key) => [key, {}])) : app.desk(shell);
      for (const [id, summary] of Object.entries(summaries)) await put(id, summary, () => vela.widgets.publish(id, summary));
    }
    if (app.facts && granted('facts')) {
      const facts = empty ? [] : app.facts(shell);
      await put('#facts', facts, () => vela.facts.publish(facts));
    }
  });

  /* ---------- what is shown ---------- */

  function settings(kind, label = 'App settings') {
    return typeof vela.navigation?.openSettings === 'function'
      ? button(label, () => vela.navigation.openSettings().catch((error) => toast(error.message)), { kind })
      : null;
  }

  function notes() {
    const list = [];
    const say = (key, strong, text, ...actions) =>
      list.push(h('div', { class: `note ${key === 'demo' ? 'note-demo' : 'note-warn'}`, key, role: key === 'demo' ? undefined : 'alert' },
        h('p', {}, h('strong', {}, strong), text), actions.some(Boolean) && h('div', { class: 'note-actions' }, actions)));
    if (isDemo()) say('demo', 'Demo.', ` ${source.demoNote || 'Everything here is made up.'} Nothing is saved or shown on your desk.`, button('Leave demo', leaveDemo));
    const stored = saved?.state;
    if (stored?.conflict)
      say('conflict', 'Another device saved changes here.', ' Your last change is not saved yet.',
        button('Add my change to theirs', () => saved.keepMine().catch(() => {}), { kind: 'primary' }), button('Use theirs', () => saved.takeTheirs()));
    else if (stored?.error) say('unsaved', 'Your last change is not saved.', ` ${stored.error.message}`, button('Try again', () => saved.retry().catch(() => {})));
    if (!service) return list;
    if (needsReview())
      say('review', `The ${source.name} connection changed.`, ` Your ${tied.what} were chosen on the earlier one, so they are not being read.`,
        button(`Keep these ${tied.what}`, () => save(() => {}).then(() => service.recheck()), { kind: 'primary' }),
        button('Start again', () => save((draft) => tied.reset(draft)).then(() => service.recheck())));
    const { phase, error, loadedAt, nextAt, refreshing } = service.state;
    if (error && ['stale', 'failed', 'denied', 'revoked'].includes(phase))
      say('error', error.message,
        (loadedAt ? ` What you see is from ${dateTime(loadedAt)}.` : '') +
          (phase === 'denied' ? advice(error) : phase !== 'revoked' && nextAt ? ` Trying again at ${clockTime(nextAt, true)}.` : ''),
        button('Try now', () => service.refresh(), { disabled: refreshing }), settings());
    return list;
  }

  // A new key helps against one that is wrong, not against one that may not.
  const advice = ({ status }) => {
    const secret = source.secret || 'key';
    return status === 403 ? ` Allow it in ${source.name}, or save another ${secret} in App settings, then try again.` : ` Replace the ${secret} in App settings, then try again.`;
  };

  function setup() {
    const { title, text, steps = [], note } = source.setup;
    return h('section', { class: 'setup' },
      h('h1', {}, title),
      h('p', {}, text),
      h('ol', {}, steps.map(([strong, rest]) => h('li', {}, h('strong', {}, strong), ` ${rest}`))),
      note && h('p', { class: 'dim' }, note),
      h('div', { class: 'setup-actions' },
        settings('primary') || h('p', { class: 'dim' }, 'Enter them above this screen, or in App settings in the app menu. This screen continues by itself.'),
        source.demo && button('Try demo', enterDemo, { small: false })));
  }

  // Vela can draw the tabs in the bar of the window this app is in, which leaves
  // one bar there and not two. They stay here until it says that it does: an
  // older Vela does not know how, and an app that has the whole screen has no
  // window bar. `tab` is the one showing, or null during setup.
  const bar = { shown: false, sent: '' };
  function fillBar(tab) {
    if (typeof vela.tabs?.publish !== 'function') return;
    const state = {
      active: tab?.id || null,
      status: tab ? status().slice(0, 40) : '',
      action: tab && service ? { id: 'refresh', label: 'Refresh now', icon: 'refresh', disabled: Boolean(service.state.refreshing) } : null,
    };
    const tabs = tab ? app.tabs.map(({ id, label, icon }) => ({ id, label, icon })) : [];
    const sent = JSON.stringify([tabs, state]);
    if (sent === bar.sent || (!tab && !bar.sent)) return;
    bar.sent = sent;
    vela.tabs.publish(tabs, { ...state, onSelect: go, onAction: () => service?.refresh() })
      .then((answer) => Boolean(answer?.shown), () => false)
      .then((shown) => {
        if (shown === bar.shown) return;
        bar.shown = shown;
        render();
      });
  }

  function status() {
    if (saved?.state.saving) return 'Saving…';
    if (!service) return saved?.state.dirty ? 'Not saved' : '';
    const { phase, refreshing, loadedAt } = service.state;
    if (refreshing) return 'Refreshing…';
    if (phase === 'ready' && loadedAt) return `${follow ? 'Live' : 'Updated'} ${clockTime(loadedAt, true)}`;
    const secret = source.secret || 'key';
    return { stale: 'Not current', denied: `${secret[0].toUpperCase()}${secret.slice(1)} refused`, failed: 'Not reachable' }[phase] || '';
  }

  function screen(tab) {
    if (failure) return h('div', { class: 'note note-warn', role: 'alert' }, h('p', {}, h('strong', {}, 'Vela could not open what you saved.'), ` ${failure.message}`), button('Try again', () => start(true)));
    if (saved && !saved.state.loaded) return h('p', { class: 'vela-note', role: 'status' }, 'Opening…');
    if (service && !tab.always) {
      if (needsReview()) return null;
      if (!service.state.data) {
        const waiting = !['failed', 'denied', 'revoked'].includes(service.state.phase);
        return h('p', { class: 'vela-note', role: 'status' }, waiting ? `Reading from ${source.name}…` : 'Nothing earlier to show.');
      }
    }
    return tab.render(shell);
  }

  function aside() {
    if (view.open === null || !app.item) return null;
    const item = app.item(view.open, shell);
    if (!item) return null;
    return h('aside', { class: 'detail', key: 'detail', 'aria-label': item.title },
      h('div', { class: 'detail-head' }, iconButton('back', 'Back', () => open(null)), h('h2', { id: 'detail-title', tabindex: '-1' }, item.title)),
      h('div', { class: 'detail-body', key: `detail-${view.open}` }, item.body));
  }

  function render() {
    const phase = service?.state.phase;
    const unfinished = service && !isDemo() && (phase === 'setup' || phase === 'starting');
    const tab = app.tabs.find((item) => item.id === view.tab) || app.tabs[0];
    const detail = unfinished ? null : aside();
    document.body.classList.toggle('has-detail', Boolean(detail));
    fillBar(unfinished ? null : tab);
    document.body.classList.toggle('tabs-in-bar', bar.shown);
    mount(root,
      unfinished
        ? h('main', { class: 'screen screen-setup', key: 'setup' }, phase === 'starting' ? h('p', { class: 'vela-note', role: 'status' }, 'Checking the connection…') : setup())
        : [
            !bar.shown && h('nav', { class: 'tabs', 'aria-label': app.name, key: 'tabs' },
              app.tabs.map((item) => h('button', { type: 'button', class: 'tab', 'aria-current': item === tab ? 'page' : undefined, onClick: () => go(item.id) }, icon(item.icon), h('span', {}, item.label))),
              h('span', { class: 'tab-status', role: 'status' }, status()),
              service && iconButton('refresh', 'Refresh now', () => service.refresh(), { disabled: service.state.refreshing })),
            h('main', { class: 'screen', key: `screen-${tab.id}`, id: 'screen' }, notes(), screen(tab)),
            detail,
          ]);
  }

  /* ---------- what people do ---------- */

  function go(id) {
    view.tab = id;
    view.open = null;
    render();
    document.getElementById('screen')?.scrollTo(0, 0);
    app.tabs.find((item) => item.id === id)?.onShow?.(shell);
  }

  function open(id) {
    if (id !== null && view.open === null) opener = document.activeElement;
    view.open = id;
    if (id !== null) app.onOpen?.(id, shell);
    render();
    if (id !== null) document.getElementById('detail-title')?.focus();
    else if (opener?.isConnected) opener.focus();
  }

  // Resolves to whether it was saved. The screen changes at once either way,
  // and says so when Vela did not accept it.
  function save(edit) {
    return saved
      .change((draft) => {
        const next = edit(draft) ?? draft;
        const binding = service?.state.binding;
        if (tied && binding && !isDemo()) next.connection = fingerprint(binding);
        return next;
      })
      .then(() => publish())
      .then(() => true, (error) => {
        if (error.status !== 409) toast(`Not saved. ${error.message}`);
        return false;
      });
  }

  function enterDemo() {
    Object.assign(view, { tab: app.tabs[0].id, open: null });
    unfollow();
    source.onReset?.({ demo: true }, shell);
    if (saved) saved.detach(app.saved.sample?.() || structuredClone(app.saved.initial));
    return service.setDemo(true);
  }

  function leaveDemo() {
    Object.assign(view, { tab: app.tabs[0].id, open: null });
    source.onReset?.({ demo: false }, shell);
    saved?.attach();
    return service.setDemo(false);
  }

  /* ---------- begin ---------- */

  async function begin() {
    render();
    if (saved) await saved.load();
    failure = null;
    saved?.subscribe(render);
    if (!service) return publish();
    service.subscribe((state) => {
      render();
      if (state.refreshing) return;
      keepFollowing();
      if (state.phase === 'ready') publish();
    });
    let binding = vela.context?.connection ?? null;
    const changed = (next) => {
      if (next === binding) return;
      binding = next;
      service.recheck();
    };
    if (vela.connections.onChange) vela.connections.onChange(changed);
    else vela.onContext((context) => changed(context?.connection ?? null));
    return service.start();
  }

  async function start(again) {
    try {
      await vela.ready;
      if (!again) {
        const place = (context) => {
          const rect = context?.viewport?.hostControl;
          document.body.classList.toggle('has-host-control', Boolean(rect));
          document.body.style.setProperty('--host-control', rect ? `${Math.max(0, rect.y + rect.height + 8)}px` : '0px');
        };
        place(vela.context);
        vela.onContext((context) => { place(context); render(); });
        addEventListener('keydown', (event) => { if (event.key === 'Escape' && view.open !== null && !event.defaultPrevented) open(null); });
        document.addEventListener('visibilitychange', () => { if (!service && document.visibilityState !== 'hidden') saved?.sync().catch(() => {}); });
        // Times are relative to now, so they move even when nothing else does.
        setInterval(() => {
          if (document.visibilityState === 'hidden') return;
          if (!service) saved?.sync().catch(() => {});
          render();
        }, 30_000);
      }
      await begin();
    } catch (error) {
      failure = error;
      render();
    }
  }

  return shell;
}

export { ServiceError };
