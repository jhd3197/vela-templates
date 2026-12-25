// The service this app reads, and which of its answers to show. For a service
// that answers with plain JSON this file is all there is to change. When it
// needs more than that, change adapter.js, which reads this.
//
// A pointer such as "/disk/free" walks into the answer: first "disk", then
// "free". An empty pointer is the whole answer.
export default {
  name: 'Example service',
  // What the owner has to paste, in the service's own words. Null for a
  // service that needs nothing; then remove connection.secret in app.json too.
  secret: 'API key',

  // A cheap request that only works when the address and the key are right.
  probe: '/api/status',

  // Single readings, shown as tiles. Several may come from one path.
  values: [
    { id: 'version', label: 'Version', path: '/api/status', pointer: '/version' },
    { id: 'free', label: 'Free space', path: '/api/status', pointer: '/disk/free', unit: 'GB' },
  ],

  // One list, or null. `page` is for services that answer in parts: the query
  // name that asks for the next part, and where its value is in the answer.
  list: {
    label: 'Items',
    path: '/api/items',
    query: { limit: 50 },
    items: '/items',
    page: { query: 'cursor', next: '/next' },
    id: '/id',
    title: '/name',
    text: '/status',
    at: '/updated',
    more: [
      { label: 'Owner', pointer: '/owner' },
      { label: 'Size', pointer: '/size', unit: 'MB' },
    ],
    // The item's own page in the service, or null. {id} is replaced.
    link: '/items/{id}',
  },
};
