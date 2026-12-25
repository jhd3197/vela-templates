// What the owner chose. Nothing the service said is saved.
export const MAX_FAVORITES = 100;
export const initial = { version: 1, connection: null, favorites: [], desk: false };

export function normalise(value) {
  const favorites = [];
  for (const entry of Array.isArray(value?.favorites) ? value.favorites : []) {
    if (!entry || typeof entry.id !== 'string' || favorites.some((kept) => kept.id === entry.id) || favorites.length >= MAX_FAVORITES) continue;
    favorites.push({ id: entry.id.slice(0, 200), title: String(entry.title || entry.id).slice(0, 200) });
  }
  return { version: 1, connection: typeof value?.connection === 'string' ? value.connection.slice(0, 32) : null, favorites, desk: value?.desk === true };
}

export const edits = {
  star: (id, title) => (draft) => {
    if (!draft.favorites.some((entry) => entry.id === id) && draft.favorites.length < MAX_FAVORITES) draft.favorites.push({ id, title });
  },
  unstar: (id) => (draft) => {
    draft.favorites = draft.favorites.filter((entry) => entry.id !== id);
  },
  desk: (on) => (draft) => {
    draft.desk = on;
  },
};
