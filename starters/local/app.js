import list from './fields.js';
import notices from './notices.js';
import { about } from './vela-about.js';
import { copyBox, fileName, saveFile } from './vela-files.js';
import { createShell } from './vela-shell.js';
import { ago, button, entry, h, icon, iconButton, search, select, toast } from './vela-ui.js';
import { edits, find, initial, isDone, MAX_ITEMS, nameOf, newId, normalise, toCsv, today } from './model.js';

const screen = { query: '', show: 'open', choices: {}, order: 'added' };
const [title, ...others] = list.fields;
const choices = others.filter((field) => field.type === 'choice');

const day = (value) => new Date(`${value}T00:00`).toLocaleDateString(window.Vela?.context?.locale || undefined, { dateStyle: 'medium' });
const shown = (field, value) => (field.type === 'date' ? day(value) : field.type === 'check' ? field.label : field.unit ? `${value} ${field.unit}` : String(value));

/* ---------- the list ---------- */

function change(name, value) {
  screen[name] = value;
  shell.render();
}

function remove(items) {
  shell.view.open = null;
  shell.save(edits.remove(items.map((item) => item.id)));
  toast(items.length === 1 ? `${nameOf(list, items[0])} removed` : `${items.length} removed`, () => shell.save(edits.restore(items)));
}

function row(item) {
  const done = isDone(list, item);
  const late = list.done && !done && others.find((field) => field.type === 'date' && item.values[field.id] && item.values[field.id] < today());
  const facts = others.filter((field) => field.id !== list.done && field.type !== 'note' && item.values[field.id] !== undefined && item.values[field.id] !== false);
  return h('li', { class: `row${done ? ' row-done' : ''}`, key: item.id },
    list.done && h('input', { type: 'checkbox', checked: done, 'aria-label': `${nameOf(list, item)} is done`, onChange: (event) => shell.save(edits.set(list, item.id, list.done, event.target.checked)) }),
    h('button', { type: 'button', class: 'row-main', 'aria-pressed': shell.view.open === item.id ? 'true' : 'false', onClick: () => shell.open(item.id) },
      h('span', { class: 'row-text' },
        h('span', { class: 'row-name' }, nameOf(list, item)),
        facts.length > 0 && h('span', { class: 'row-id' }, facts.map((field) => `${field === late ? 'Late: ' : ''}${shown(field, item.values[field.id])}`).join(' · '))),
      icon('right')));
}

function items() {
  const all = shell.value.items;
  const found = find(list, all, screen);
  const finished = list.done ? all.filter((item) => isDone(list, item)) : [];
  const searching = screen.query || Object.values(screen.choices).some(Boolean);
  return [
    entry({
      id: 'new', label: `New ${list.one}`, action: 'Add', maxlength: 200, disabled: all.length >= MAX_ITEMS,
      onEnter: (text, input) => {
        if (!text) return;
        input.value = '';
        shell.save(edits.add(list, newId(), { [title.id]: text, ...screen.choices }, Date.now()));
      },
    }),
    all.length >= MAX_ITEMS && h('p', { class: 'dim', role: 'status' }, `This list is full at ${MAX_ITEMS}. Remove something to add more.`),
    all.length > 0 && h('div', { class: 'filters' },
      search(`Search ${list.many.toLowerCase()}`, screen.query, (value) => change('query', value)),
      list.done && select('Show', [['open', 'To do'], ['done', 'Done'], ['all', 'All']], screen.show, (value) => change('show', value)),
      choices.map((field) => select(field.label, [['', `Any ${field.label.toLowerCase()}`], ...field.options.map((option) => [option, option])], screen.choices[field.id] || '', (value) => change('choices', { ...screen.choices, [field.id]: value }))),
      select('Order', [['added', 'Newest first'], [title.id, 'By name'], ...others.filter((field) => ['date', 'number'].includes(field.type)).map((field) => [field.id, `By ${field.label.toLowerCase()}`])], screen.order, (value) => change('order', value))),
    found.length > 0
      ? h('ul', { class: 'rows' }, found.map(row))
      : h('p', { class: 'vela-note' }, !all.length ? 'Nothing here yet. Add the first one above.' : searching ? 'Nothing matches.' : screen.show === 'done' ? 'Nothing finished yet.' : 'Everything is done.'),
    screen.show !== 'open' && finished.length > 0 && h('div', {}, button(`Remove ${finished.length} finished`, () => remove(finished))),
  ];
}

/* ---------- one thing ---------- */

function control(field, item) {
  const value = item.values[field.id];
  const id = `field-${field.id}`;
  const save = (event) => {
    if (field === title && !event.target.value.trim()) event.target.value = nameOf(list, item);
    else shell.save(edits.set(list, item.id, field.id, field.type === 'check' ? event.target.checked : event.target.value));
  };
  if (field.type === 'check') return h('label', { class: 'choice' }, h('input', { id, type: 'checkbox', checked: value === true, onChange: save }), h('span', {}, field.label));
  const props = { id, class: 'vela-field', value: value ?? '', onChange: save };
  return h('label', {}, h('span', {}, field.unit ? `${field.label} (${field.unit})` : field.label),
    field.type === 'note'
      ? h('textarea', { ...props, rows: 5, maxlength: 5000 })
      : field.type === 'choice'
        ? h('select', props, [['', 'Not set'], ...[...new Set([...field.options, ...(value ? [value] : [])])].map((option) => [option, option])].map(([key, text]) => h('option', { value: key, selected: key === (value ?? '') }, text)))
        : h('input', { ...props, type: field.type === 'date' ? 'date' : 'text', inputmode: field.type === 'number' ? 'decimal' : undefined, maxlength: 200 }));
}

// The text worked out from one thing. It is shown even when a value cannot be
// used, with the reason instead.
function result(item) {
  let text;
  try {
    text = list.result.of({ ...item.values });
  } catch (error) {
    return h('p', { class: 'vela-note', role: 'status' }, error.message);
  }
  if (!text) return null;
  return [
    copyBox({ id: 'result', label: list.result.label, text, rows: Math.min(14, text.split('\n').length + 1) }),
    shell.granted('files') && h('div', { class: 'note-actions' }, button('Save as text', () => saveFile(fileName(nameOf(list, item), 'txt'), text), { glyph: 'download' })),
  ];
}

function one(id) {
  const item = shell.value.items.find((entry) => entry.id === id);
  if (!item) return null;
  return {
    title: nameOf(list, item),
    body: [
      h('div', { class: 'detail-form' }, list.fields.map((field) => control(field, item))),
      list.result && result(item),
      h('p', { class: 'dim' }, item.at ? `Added ${ago(item.at)}. Changes are saved when you leave a field.` : 'Changes are saved when you leave a field.'),
      h('div', { class: 'detail-actions' }, button(`Remove ${list.one}`, () => remove([item]), { glyph: 'trash' })),
    ],
  };
}

/* ---------- options ---------- */

function options() {
  const all = shell.value.items;
  const save = (ending, content) => saveFile(fileName(list.many, ending), content);
  return [
    h('section', { class: 'panel' }, h('h2', {}, 'Your copy'),
      shell.granted('files')
        ? [h('p', {}, `Save all ${all.length} ${list.many.toLowerCase()} to this device.`), h('div', { class: 'note-actions' }, button('Spreadsheet (CSV)', () => save('csv', toCsv(list, all)), { glyph: 'download' }), button('Everything (JSON)', () => save('json', JSON.stringify(shell.value, null, 2)), { glyph: 'download' }))]
        : h('p', { class: 'dim' }, 'This app was installed without permission to save files. Your list is still in Vela’s backups.')),
    h('section', { class: 'panel' }, h('h2', {}, 'What is kept'), h('p', {}, 'Vela keeps this list on your server and shows it on every device that uses it. Nothing is sent anywhere else.')),
    about(notices),
  ];
}

/* ---------- the desk ---------- */

function desk({ value }) {
  const open = value.items.filter((item) => !isDone(list, item));
  const due = others.find((field) => field.type === 'date');
  const first = find(list, open, { show: 'all', order: due ? due.id : 'added' }).slice(0, 4);
  return { list: open.length ? { rows: [...first.map((item) => ({ label: nameOf(list, item).slice(0, 80), detail: due && item.values[due.id] ? day(item.values[due.id]) : '' })), ...(open.length > first.length ? [{ label: `${open.length - first.length} more`, detail: '' }] : [])] } : {} };
}

const shell = createShell({
  name: document.title,
  tabs: [
    { id: 'items', label: list.many, icon: 'list', render: items },
    { id: 'options', label: 'Options', icon: 'sliders', render: options },
  ],
  item: one,
  saved: { initial, normalise },
  desk,
});
shell.start();
