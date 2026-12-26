// Everything is kept on this device, in the browser's own database.

const STORES = ['tracks', 'files', 'art', 'playlists'];
const opening = new Promise((resolve, reject) => {
  const ask = indexedDB.open('tonearm', 1);
  ask.onupgradeneeded = () => STORES.forEach(name => ask.result.createObjectStore(name, { keyPath: 'id' }));
  ask.onsuccess = () => resolve(ask.result);
  ask.onerror = () => reject(ask.error);
});

/** Runs `work` in one transaction: either all of it is saved or none of it. */
async function run(names, mode, work) {
  const db = await opening;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const request = work(...names.map(name => tx.objectStore(name)));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export const all = store => run([store], 'readonly', s => s.getAll());
export const get = (store, id) => run([store], 'readonly', s => s.get(id));
export const put = (store, value) => run([store], 'readwrite', s => s.put(value));
export const remove = (store, id) => run([store], 'readwrite', s => s.delete(id));

export const addSong = (track, blob, art) => run(['tracks', 'files', 'art'], 'readwrite', (tracks, files, arts) => {
  tracks.put(track);
  files.put({ id: track.id, blob });
  if (art) arts.put(art);
});

export const removeSong = (id, unusedArt) => run(['tracks', 'files', 'art'], 'readwrite', (tracks, files, arts) => {
  tracks.delete(id);
  files.delete(id);
  if (unusedArt) arts.delete(unusedArt);
});
