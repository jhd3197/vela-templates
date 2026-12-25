// What the pictures in the listing show: made-up things, added by hand.
import list from '../__ID__/fields.js';

export async function prepare({ app, device }) {
  if (device === 'desktop') {
    for (const name of ['Third example', 'Second example', 'First example']) {
      await app.getByLabel(`New ${list.one}`).fill(name);
      await app.getByLabel(`New ${list.one}`).press('Enter');
      await app.getByRole('button', { name: new RegExp(`^${name}`) }).waitFor();
    }
    await app.getByRole('button', { name: /^First example/ }).click();
  }
  await app.getByText('First example').first().waitFor();
}
