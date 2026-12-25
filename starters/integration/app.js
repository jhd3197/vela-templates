import source from './source.js';
import { NAME, ownPage, page, probe, read } from './adapter.js';
import { demo } from './demo.js';
import { edits, initial, normalise } from './preferences.js';
import notices from './notices.js';
import { about } from './vela-about.js';
import { createShell } from './vela-shell.js';
import { ago, button, clockTime, dateTime, h, icon, iconButton, search, toast } from './vela-ui.js';

const screen = { query: '', starred: false, loading: false };
const starred = (id) => shell.value.favorites.some((entry) => entry.id === id);

/* ---------- readings ---------- */

function readings({ data }) {
  return h('dl', { class: 'tiles' }, data.values.map(({ label, value, unit }) =>
    h('div', { class: `tile${value === null ? ' tile-none' : ''}` }, h('dt', {}, label), h('dd', {}, value === null ? 'Not reported' : value, value !== null && unit && h('span', { class: 'unit' }, ` ${unit}`)))));
}

/* ---------- the list ---------- */

function star(entry) {
  shell.save(starred(entry.id) ? edits.unstar(entry.id) : edits.star(entry.id, entry.title));
}

function row(entry) {
  const on = starred(entry.id);
  return h('li', { class: 'row', key: entry.id },
    h('button', { type: 'button', class: 'row-main', 'aria-pressed': shell.view.open === entry.id ? 'true' : 'false', onClick: () => shell.open(entry.id) },
      h('span', { class: 'row-text' }, h('span', { class: 'row-name' }, entry.title), h('span', { class: 'row-id' }, [entry.text, entry.at && ago(entry.at)].filter(Boolean).join(' · ')))),
    iconButton(on ? 'star-on' : 'star', on ? `Remove ${entry.title} from favorites` : `Add ${entry.title} to favorites`, () => star(entry), { 'aria-pressed': on ? 'true' : 'false' }));
}

async function more() {
  const { next } = shell.data;
  screen.loading = true;
  shell.render();
  try {
    const answer = await page(shell.service.request, next);
    shell.service.patch((data) => (data.next === next ? { ...data, items: [...data.items, ...answer.items.filter((entry) => !data.items.some((kept) => kept.id === entry.id))], next: answer.next, parts: data.parts + 1 } : data));
  } catch (error) {
    if (error.kind !== 'superseded') toast(error.message);
  }
  screen.loading = false;
  shell.render();
}

function items({ data, value }) {
  const words = screen.query.toLowerCase();
  // A favorite that is not on the parts read so far is still listed by name.
  const listed = screen.starred ? value.favorites.map((kept) => data.items.find((entry) => entry.id === kept.id) || { ...kept, text: 'Not in what was read', at: null, more: [] }) : data.items;
  const found = listed.filter((entry) => `${entry.title}\n${entry.text}`.toLowerCase().includes(words));
  return [
    h('div', { class: 'filters' },
      search(`Search ${source.list.label.toLowerCase()}`, screen.query, (text) => { screen.query = text; shell.render(); }),
      button('Favorites', () => { screen.starred = !screen.starred; shell.render(); }, { glyph: screen.starred ? 'star-on' : 'star', small: false, 'aria-pressed': screen.starred ? 'true' : 'false' })),
    found.length
      ? h('ul', { class: 'rows' }, found.map(row))
      : h('p', { class: 'vela-note' }, screen.starred && !value.favorites.length ? 'No favorites yet. Choose the star beside something.' : listed.length ? 'Nothing matches.' : `${NAME} has nothing to show here.`),
    data.next && !screen.starred && h('div', { class: 'filters' }, button(screen.loading ? 'Loading…' : 'Load more', more, { small: false, disabled: screen.loading }), words && h('span', { class: 'dim' }, 'Search looks through what is loaded.')),
  ];
}

function one(id) {
  const entry = shell.data?.items.find((item) => item.id === id) || shell.value.favorites.find((item) => item.id === id);
  if (!entry) return null;
  const link = shell.demo ? null : ownPage(shell.service.state.endpoint, id);
  const on = starred(id);
  return {
    title: entry.title,
    body: [
      h('dl', { class: 'facts' },
        entry.text && h('div', {}, h('dt', {}, source.list.labels?.text || 'Status'), h('dd', {}, entry.text)),
        entry.at && h('div', {}, h('dt', {}, source.list.labels?.at || 'Changed'), h('dd', {}, dateTime(entry.at))),
        (entry.more || []).map(({ label, value, unit }) => h('div', {}, h('dt', {}, label), h('dd', {}, unit ? `${value} ${unit}` : value)))),
      h('div', { class: 'detail-actions' },
        button(on ? 'Remove from favorites' : 'Add to favorites', () => star(entry), { glyph: on ? 'star-on' : 'star' }),
        link && button(`Open in ${NAME}`, () => shell.vela.navigation.openLink(link).catch((error) => toast(error.message)), { glyph: 'external' })),
    ],
  };
}

/* ---------- options ---------- */

function options({ value, demo: isDemo, service }) {
  const { endpoint } = service.state;
  return [
    h('section', { class: 'panel' }, h('h2', {}, 'Connection'),
      h('p', {}, isDemo ? 'This is the demo. No service is contacted.' : `Reading from ${endpoint || NAME}. This app only reads.`),
      h('div', { class: 'note-actions' }, isDemo ? button('Leave demo', shell.leaveDemo) : [shell.settings(), button('Try demo', shell.enterDemo)])),
    h('section', { class: 'panel' }, h('h2', {}, 'Desk summary'),
      !shell.granted('widgets')
        ? h('p', { class: 'dim' }, 'This app was installed without permission to show summaries on the desk.')
        : h('label', { class: 'choice' }, h('input', { type: 'checkbox', checked: value.desk, disabled: isDemo, onChange: (event) => shell.save(edits.desk(event.target.checked)) }), h('span', {}, h('strong', {}, 'Show the readings on the desk'), h('span', { class: 'dim' }, 'Anyone who can see the desk can see them. They update while this app is open.')))),
    h('section', { class: 'panel' }, h('h2', {}, 'What is kept'), h('p', {}, `Vela saves your favorites and these options. What ${NAME} answers is not saved${source.secret ? `, and your ${source.secret} stays with Vela and never reaches this app` : ''}.`)),
    about(notices),
  ];
}

function desk({ value, data, service }) {
  if (!value.desk || !data) return { summary: {} };
  const { loadedAt } = service.state;
  const rows = data.values.slice(0, 5).map(({ label, value: reading, unit }) => ({ label, detail: reading === null ? 'Not reported' : unit ? `${reading} ${unit}` : reading }));
  if (!rows.length) rows.push({ label: source.list.label, detail: `${data.items.length}${data.next ? '+' : ''}` });
  return { summary: { rows: [...rows, { label: 'Updated', detail: clockTime(loadedAt) }], expiresAt: new Date(loadedAt + 5 * 60_000).toISOString() } };
}

const shell = createShell({
  name: document.title,
  tabs: [
    ...(source.values.length ? [{ id: 'readings', label: 'Readings', icon: 'meter', render: readings }] : []),
    ...(source.list ? [{ id: 'items', label: source.list.label, icon: 'list', render: items }] : []),
    { id: 'options', label: 'Options', icon: 'sliders', render: options, always: true },
  ],
  item: one,
  service: {
    name: NAME,
    secret: source.secret,
    load: async ({ request, reason, previous }) => {
      if (reason !== 'timer' || !previous) await probe(request);
      return read(request, previous?.parts || 1);
    },
    demo,
    setup: {
      title: `See ${NAME} here`,
      text: `This app reads from ${NAME}, which you already run or use. It cannot change anything there.`,
      steps: [
        ['Address.', `Where ${NAME} answers, such as https://service.example.com or http://192.168.1.20:8080. The Vela server has to be able to reach it.`],
        ...(source.secret ? [[`${source.secret}.`, `Create one in ${NAME} and paste it in the same place. Vela keeps it on the server, and this app never sees it.`]] : []),
      ],
    },
  },
  saved: {
    initial, normalise,
    tied: { what: 'favorites', inUse: (value) => value.favorites.length > 0, reset: (draft) => { draft.favorites = []; } },
  },
  desk,
});
shell.start();
