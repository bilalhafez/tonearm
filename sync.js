// Brings two devices' libraries together. Pure logic and the transfer file's
// format; library.js does the saving.
//
// A song is recognised by its `key`, not its id, because the same song may have
// been added separately on each device. The newest change to a song or playlist
// wins, and `gone` remembers when things were deleted so they stay deleted.

export const keyOf = track => track.source || track.origin || track.id;
const FIELDS = ['id', 'added', 'updated', 'favourite', 'duration', 'bytes', 'art', 'title', 'artist', 'album', 'number', 'origin', 'licence', 'albumId', 'source'];

/** What one device knows. `held` lists the songs whose files it really has. */
export function snapshot({ tracks, waiting, playlists, albums = [], gone }) {
  const every = [...tracks, ...waiting], keys = new Map(every.map(t => [t.id, keyOf(t)]));
  return {
    songs: every.map(t => Object.fromEntries(FIELDS.filter(f => t[f] !== undefined).map(f => [f, t[f]]))),
    playlists: playlists.map(({ id, name, made, updated, ids }) => ({ id, name, made, updated: updated || made, keys: ids.map(i => keys.get(i)).filter(Boolean) })),
    albums: albums.map(a => ({ ...a })), gone: { ...gone }, held: tracks.map(keyOf),
  };
}

/** Albums you made are remembered by name, so an album can exist before it has songs. */
export const albumMark = name => `album:${name.toLowerCase()}`;

const touched = x => Math.max(x.updated || 0, x.added || x.made || 0);

export function merge(mine, theirs) {
  const gone = { ...mine.gone };
  for (const [key, time] of Object.entries(theirs.gone)) gone[key] = Math.max(gone[key] || 0, time);

  const songs = new Map(mine.songs.map(s => [keyOf(s), s]));
  for (const s of theirs.songs) {
    const own = songs.get(keyOf(s));
    if (!own) { songs.set(keyOf(s), s); continue; }
    const a = own.updated || 0, b = s.updated || 0, newer = b > a ? s : own;
    songs.set(keyOf(s), { ...own, title: newer.title, artist: newer.artist, album: newer.album, updated: Math.max(a, b),
      added: Math.max(own.added, s.added), favourite: a === b ? own.favourite || s.favourite : newer.favourite });
  }
  for (const [key, s] of songs) if (gone[key] >= touched(s)) songs.delete(key);

  const playlists = new Map(mine.playlists.map(p => [p.id, p]));
  for (const p of theirs.playlists) if (!playlists.has(p.id) || p.updated > playlists.get(p.id).updated) playlists.set(p.id, p);
  for (const [id, p] of playlists) if (gone[id] >= touched(p)) playlists.delete(id);

  const albums = new Map();
  for (const a of [...(mine.albums || []), ...(theirs.albums || [])]) {
    const key = albumMark(a.name);
    if (!(gone[key] >= a.made) && !(albums.get(key)?.made >= a.made)) albums.set(key, a);
  }

  return { songs: [...songs.values()], gone, albums: [...albums.values()], playlists: [...playlists.values()].map(p => ({ ...p, keys: p.keys.filter(k => songs.has(k)) })) };
}

// --- Transfer file: a marker, the length of the details, the details, then the songs ---

const MARK = 'TONEARM1';

/** `files` is a list of { key, blob, art, cover }. Blobs are only pointed to, so big libraries don't fill the memory. */
export function pack(details, files) {
  const blobs = [], covers = new Set(), list = [];
  for (const { key, blob, art, cover } of files) {
    list.push({ key, size: blob.size, type: blob.type });
    blobs.push(blob);
    if (cover && !covers.has(art)) { covers.add(art); list.push({ art, size: cover.size, type: cover.type }); blobs.push(cover); }
  }
  const text = new TextEncoder().encode(JSON.stringify({ ...details, files: list }));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, text.length);
  return new Blob([MARK, length.buffer, text, ...blobs], { type: 'application/octet-stream' });
}

export async function unpack(blob) {
  const head = await blob.slice(0, 12).arrayBuffer();
  if (head.byteLength < 12 || new TextDecoder().decode(head.slice(0, 8)) !== MARK) throw new Error('not-tonearm');
  let at = 12 + new DataView(head).getUint32(8);
  if (at > blob.size) throw new Error('incomplete');
  const raw = JSON.parse(await blob.slice(12, at).text()), files = new Map(), covers = new Map();
  for (const f of raw.files) {
    if (!(f.size >= 0) || at + f.size > blob.size) throw new Error('incomplete');
    const part = blob.slice(at, at + f.size, String(f.type));
    if (f.key) files.set(String(f.key), part); else covers.set(String(f.art), part);
    at += f.size;
  }
  return { theirs: clean(raw), files, covers };
}

/** The file could have been changed on its way here, so nothing in it is taken on trust. */
export function clean(raw) {
  const id = v => (/^[\w-]{1,64}$/.test(v) ? v : undefined), number = v => (Number.isFinite(v) && v > 0 ? v : 0), words = v => String(v ?? '').slice(0, 500);
  const maybe = v => (typeof v === 'string' && v ? v.slice(0, 1000) : undefined), list = v => (Array.isArray(v) ? v : []);
  return {
    songs: list(raw.songs).filter(s => id(s?.id)).map(s => ({
      id: s.id, added: number(s.added), updated: number(s.updated), favourite: s.favourite === true, duration: number(s.duration), bytes: number(s.bytes), number: number(s.number),
      title: words(s.title), artist: words(s.artist), album: words(s.album), art: id(s.art), origin: maybe(s.origin), source: maybe(s.source), albumId: maybe(s.albumId),
      licence: /^https?:\/\//.test(s.licence) ? maybe(s.licence) : undefined,
    })),
    playlists: list(raw.playlists).filter(p => id(p?.id)).map(p => ({ id: p.id, name: words(p.name), made: number(p.made), updated: number(p.updated), keys: list(p.keys).map(String) })),
    albums: list(raw.albums).filter(a => typeof a?.name === 'string' && a.name.trim()).map(a => ({ name: words(a.name), made: number(a.made) })),
    gone: Object.fromEntries(Object.entries(raw.gone || {}).map(([k, t]) => [k, number(t)])),
    held: list(raw.held).map(String),
  };
}

/** A free song another device has, in the form Downloads understands. */
export const asDownload = t => ({ id: t.source, albumId: t.albumId, file: t.source.slice(t.albumId.length + 1), title: t.title, artist: t.artist, album: t.album, number: t.number, licence: t.licence, bytes: t.bytes });
export const isFree = t => !!(t.source && t.albumId && t.source.startsWith(`${t.albumId}/`));
