// What an app is made of, for its About section. `notices.js` holds the facts
// and the full license texts; tools/notices.mjs writes it from third-party/.
import { h } from './vela-ui.js';

export const USES = {
  adapted: ['Adapted from', 'Parts of its code were changed and are in this app.'],
  library: ['Uses', 'It is in this app unchanged.'],
  service: ['Reads from', 'This app talks to it. None of its code is in this app.'],
  program: ['Runs', 'Vela installs and runs the released program unchanged.'],
};

const line = (label, value) => value && h('div', {}, h('dt', {}, label), h('dd', {}, value));

function part(item) {
  const [how, meaning] = USES[item.use];
  const id = `about-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return h('details', { class: 'about-part', key: id },
    h('summary', {}, h('span', {}, `${how} ${item.name}`), h('span', { class: 'dim' }, [item.version, item.license].filter(Boolean).join(' · '))),
    h('div', { class: 'about-body' },
      h('p', {}, meaning),
      h('dl', { class: 'facts' }, line('Source', h('span', { class: 'mono' }, item.source)), line('Revision', item.revision && h('span', { class: 'mono' }, item.revision)), line('Changes', item.changes), line('Left out', item.omitted), line('Copyright', item.copyright)),
      item.text && h('pre', { class: 'about-license', tabindex: '0', 'aria-label': `License of ${item.name}` }, item.text)));
}

/** The About section. Shows only the app's own line when it has no other parts. */
export function about(notices, name = document.title) {
  const { own, parts } = notices;
  return h('section', { class: 'panel about', key: 'about', 'aria-label': 'About' },
    h('h2', {}, `About ${name}`),
    own && h('p', {}, own),
    parts.length > 0 && [
      h('p', { class: 'dim' }, 'The projects below belong to their own authors. They did not make or check this app. Open one to read its license.'),
      h('div', { class: 'about-parts' }, parts.map(part)),
    ]);
}
