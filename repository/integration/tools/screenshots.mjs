// What the pictures in the listing show. The app is already connected to the
// pretend service, so nothing real can appear in them.
import { demo } from '../__ID__/demo.js';
import source from '../__ID__/source.js';

export async function prepare({ app, device }) {
  if (device === 'phone' || !source.list) return;
  const { title } = demo().items[1];
  await app.getByRole('button', { name: source.list.label, exact: true }).click();
  await app.locator('.row-main', { hasText: title }).first().click();
  await app.getByRole('heading', { name: title }).waitFor();
}
