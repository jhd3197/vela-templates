// What the pictures in the listing show. The app is already connected to the
// pretend service, so nothing real can appear in them.
export async function prepare({ app, device }) {
  if (device === 'phone') return;
  await app.getByRole('button', { name: 'Items', exact: true }).click();
  await app.getByRole('button', { name: /^Recipes/ }).click();
  await app.getByRole('heading', { name: 'Recipes' }).waitFor();
}
