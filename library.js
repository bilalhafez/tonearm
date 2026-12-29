import * as db from './db.js';
import { readTags } from './tags.js';
import { uid, readableTitle, saveURL } from './core.js';
import { albumMark, keyOf, merge, pack, snapshot } from './sync.js';

const PLAYABLE = /\.(mp3|m4a|m4b|aac|wav|aiff?|flac|caf)$/i;
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', caf: 'audio/x-caf' };
const typeOf = name => TYPES[name.split('.').pop().toLowerCase()] || 'audio/mpeg';

/** Your songs and playlists. Emits "change" whenever they differ. */
export class Library extends EventTarget {
  /** `waiting`: songs your other device has, whose files aren't here yet. */
  tracks = []; playlists = []; waiting = [];
  /** Albums you made, as { name, made }. They stay until you delete them, even without songs. */
  albums = JSON.parse(localStorage.getItem('tonearm-albums') || '[]');
  #gone = JSON.parse(localStorage.getItem('tonearm-gone') || '{}');
  #byId = new Map(); #art = new Map();

  async open() {
    const [tracks, playlists, art] = await Promise.all([db.all('tracks'), db.all('playlists'), db.all('art')]);
    this.tracks = tracks.filter(t => !t.away);
    this.waiting = tracks.filter(t => t.away);
    this.playlists = playlists.sort((a, b) => a.made - b.made);
    this.tracks.forEach(t => this.#byId.set(t.id, t));
    art.forEach(a => this.#art.set(a.id, URL.createObjectURL(a.blob)));
  }

  #changed() { this.dispatchEvent(new Event('change')); }
  track(id) { return this.#byId.get(id); }
  list(ids) { return ids.map(id => this.track(id)).filter(Boolean); }
  playlist(id) { return this.playlists.find(p => p.id === id); }
  artURL(id) { return this.#art.get(id); }
  has(source) { return this.tracks.some(t => t.source === source); }
  async file(id) { return (await db.get('files', id))?.blob; }
  get bytes() { return this.tracks.reduce((sum, t) => sum + (t.bytes || 0), 0); }

  #forget(key) { this.#gone[key] = Date.now(); localStorage.setItem('tonearm-gone', JSON.stringify(this.#gone)); }

  // --- Adding ---

  /** With `album`, the songs go into that album whatever their tags say. */
  async addFiles(files, onProgress, album) {
    const result = { added: 0, had: 0, failed: 0, full: false };
    for (const [i, file] of [...files].entries()) {
      onProgress(i + 1, files.length);
      if (!PLAYABLE.test(file.name)) { result.failed++; continue; }
      const origin = `${file.name}:${file.size}`;
      const had = this.tracks.find(t => t.origin === origin);
      if (had) { result.had++; if (album) await this.#move([had], album); continue; }
      try {
        const buffer = await file.arrayBuffer();
        const tags = readTags(buffer);
        await this.#save(new Blob([buffer], { type: typeOf(file.name) }), {
          title: tags.title || readableTitle(file.name), artist: tags.artist || 'Unknown artist',
          album: album || tags.album || 'Unknown album', number: tags.number || 0, origin,
        }, tags.art);
        result.added++;
      } catch (error) {
        if (error?.name === 'QuotaExceededError') { result.full = true; break; }
        result.failed++;
      }
    }
    if (result.added || (album && result.had)) this.#changed();
    return result;
  }

  async addDownload(song, buffer, cover) {
    if (this.has(song.id)) return;
    const { title, artist, album, number, licence, albumId, id } = song;
    await this.#save(new Blob([buffer], { type: 'audio/mpeg' }), { title, artist, album, number, licence, albumId, source: id }, readTags(buffer).art || cover);
    this.#changed();
  }

  async #save(blob, details, picture, ready) {
    const duration = await lengthOf(blob);
    if (!duration) throw new Error('unplayable');
    const cover = ready ? picture : picture && await shrink(picture);
    const art = cover && await fingerprint(cover);
    // A song that was waiting for its file keeps its place in playlists and favourites.
    const expected = this.waiting.find(t => keyOf(t) === keyOf(details));
    const track = { id: uid(), added: Date.now(), favourite: false, ...details, ...expected, duration, bytes: blob.size, art };
    delete track.away;
    const isNewArt = art && !this.#art.has(art);
    await db.addSong(track, blob, isNewArt ? { id: art, blob: cover } : undefined);
    if (isNewArt) this.#art.set(art, URL.createObjectURL(cover));
    this.waiting = this.waiting.filter(t => t.id !== track.id);
    this.tracks.push(track);
    this.#byId.set(track.id, track);
  }

  // --- Changing ---

  async edit(id, changes) {
    const track = this.track(id);
    if (!track) return;
    changes = { ...changes, updated: Date.now() };
    await db.put('tracks', { ...track, ...changes });
    Object.assign(track, changes);
    this.#changed();
  }

  async #move(tracks, album) {
    const updated = Date.now();
    for (const t of tracks) {
      await db.put('tracks', { ...t, album, updated });
      Object.assign(t, { album, updated });
    }
  }

  /** An album's songs, with those still waiting for their files, so the album stays together. */
  #inAlbum(key) { return [...this.tracks, ...this.waiting].filter(t => t.album.toLowerCase() === key); }

  /** An album's name as written, or undefined if there is no such album. */
  albumName(key) { return (this.tracks.find(t => t.album.toLowerCase() === key) || { album: this.#made(key)?.name }).album; }
  #made(key) { return this.albums.find(a => a.name.toLowerCase() === key); }
  #setAlbums(albums) { localStorage.setItem('tonearm-albums', JSON.stringify(albums)); this.albums = albums; }
  #dropAlbum(key) { this.#forget(albumMark(key)); this.#setAlbums(this.albums.filter(a => a.name.toLowerCase() !== key)); }

  newAlbum(name) { this.#setAlbums([...this.albums, { name, made: Date.now() }]); this.#changed(); }

  async moveToAlbum(ids, album) { await this.#move(this.list(ids), album); this.#changed(); }
  async renameAlbum(key, album) {
    await this.#move(this.#inAlbum(key), album);
    if (this.#made(key)) {
      const to = album.toLowerCase();
      if (to !== key) this.#dropAlbum(key);
      this.#setAlbums([...this.albums.filter(a => a.name.toLowerCase() !== to), { name: album, made: Date.now() }]);
    }
    this.#changed();
  }

  /** Deletes the album's songs. Returns them, so playback and downloads can let go of them. */
  async removeAlbum(key) {
    const songs = this.#inAlbum(key), ids = new Set(songs.map(t => t.id));
    for (const t of songs) {
      this.#forget(keyOf(t));
      if (this.track(t.id)) await this.#drop(t.id); else await db.remove('tracks', t.id);
    }
    this.waiting = this.waiting.filter(t => !ids.has(t.id));
    this.#dropAlbum(key);
    for (const list of [...this.playlists]) if (list.ids.some(id => ids.has(id))) await this.#put({ ...list, ids: list.ids.filter(id => !ids.has(id)) });
    this.#changed();
    return songs;
  }

  async remove(id) {
    this.#forget(keyOf(this.track(id)));
    await this.#drop(id);
    for (const list of this.playlists) if (list.ids.includes(id)) await this.#put({ ...list, ids: list.ids.filter(x => x !== id) });
    this.#changed();
  }

  async #drop(id) {
    const { art } = this.track(id);
    const lastUse = art && !this.tracks.some(t => t.id !== id && t.art === art);
    await db.removeSong(id, lastUse ? art : undefined);
    if (lastUse) { URL.revokeObjectURL(this.#art.get(art)); this.#art.delete(art); }
    this.tracks = this.tracks.filter(t => t.id !== id);
    this.#byId.delete(id);
  }

  async #put(list) {
    await db.put('playlists', list);
    const at = this.playlists.findIndex(p => p.id === list.id);
    if (at < 0) this.playlists.push(list); else this.playlists[at] = list;
  }

  async savePlaylist(list) {
    await this.#put({ ...list, updated: Date.now() });
    this.#changed();
  }

  async newPlaylist(name, ids = []) {
    const list = { id: uid(), name: name.trim() || 'New playlist', ids, made: Date.now() };
    await this.savePlaylist(list);
    return list;
  }

  async removePlaylist(id) {
    this.#forget(id);
    await this.#dropPlaylist(id);
    this.#changed();
  }

  async #dropPlaylist(id) {
    await db.remove('playlists', id);
    this.playlists = this.playlists.filter(p => p.id !== id);
  }

  // --- Your other device ---

  get snapshot() { return snapshot({ tracks: this.tracks, waiting: this.waiting, playlists: this.playlists, albums: this.albums, gone: this.#gone }); }

  /** A file with your playlists, favourites and song list, plus the songs in `tracks`. */
  async pack(tracks) {
    const files = await Promise.all(tracks.map(async t => ({ key: keyOf(t), blob: await this.file(t.id), art: t.art, cover: t.art && (await db.get('art', t.art))?.blob })));
    return pack(this.snapshot, files.filter(f => f.blob));
  }

  /** Takes over what the other device has. Songs without a file join `waiting`. Returns the ids of songs deleted there. */
  async join(theirs) {
    const both = merge(this.snapshot, theirs), kept = new Map(both.songs.map(s => [keyOf(s), s])), removed = [];
    for (const t of [...this.tracks]) {
      const s = kept.get(keyOf(t));
      if (!s) { removed.push(t.id); await this.#drop(t.id); continue; }
      const { title, artist, album, favourite, added, updated } = s;
      await db.put('tracks', { ...t, title, artist, album, favourite, added, updated });
      Object.assign(t, { title, artist, album, favourite, added, updated });
    }
    const here = new Set(this.tracks.map(keyOf));
    for (const t of this.waiting) if (!kept.has(keyOf(t))) await db.remove('tracks', t.id);
    this.waiting = both.songs.filter(s => !here.has(keyOf(s))).map(s => ({ ...s, away: true }));
    for (const t of this.waiting) await db.put('tracks', t);

    const ids = new Map([...this.tracks, ...this.waiting].map(t => [keyOf(t), t.id])), lists = new Set(both.playlists.map(p => p.id));
    for (const p of [...this.playlists]) if (!lists.has(p.id)) await this.#dropPlaylist(p.id);
    for (const { keys, ...p } of both.playlists) await this.#put({ ...p, ids: keys.map(k => ids.get(k)) });
    this.playlists.sort((a, b) => a.made - b.made);
    this.#setAlbums(both.albums);
    this.#gone = both.gone;
    localStorage.setItem('tonearm-gone', JSON.stringify(both.gone));
    this.#changed();
    return removed;
  }

  /** Gives waiting songs their files. */
  async receive(files, covers, onProgress) {
    const result = { added: 0, failed: 0, full: false }, due = this.waiting.filter(t => files.has(keyOf(t)));
    for (const [i, t] of due.entries()) {
      onProgress(i + 1, due.length);
      try {
        const blob = files.get(keyOf(t)), cover = covers.get(t.art);
        const copy = async b => new Blob([await b.arrayBuffer()], { type: b.type });
        await this.#save(await copy(blob), t, cover && await copy(cover), true);
        result.added++;
      } catch (error) {
        if (error?.name === 'QuotaExceededError') { result.full = true; break; }
        result.failed++;
      }
    }
    this.#changed();
    return result;
  }
}

/** Seconds, or 0 if this device can't play the file. */
function lengthOf(blob) {
  return new Promise(resolve => {
    const audio = new Audio(), url = URL.createObjectURL(blob);
    const done = value => { clearTimeout(timer); audio.removeAttribute('src'); URL.revokeObjectURL(url); resolve(value); };
    const timer = setTimeout(() => done(0), 15000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : 1);
    audio.onerror = () => done(0);
    audio.src = url;
  });
}

async function shrink(picture) {
  try {
    const image = await createImageBitmap(picture), scale = Math.min(1, 600 / Math.max(image.width, image.height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise(resolve => canvas.toBlob(b => resolve(b || undefined), 'image/jpeg', 0.85));
  } catch { return undefined; }
}

/** Same picture, same name: an album's songs share one stored cover. */
async function fingerprint(blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return [...hash.subarray(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Downloads free songs two at a time. iOS pauses them when the app isn't open. */
export class Downloads extends EventTarget {
  jobs = new Map(); #library; #covers = new Map();
  constructor(library) { super(); this.#library = library; }

  #changed() { this.dispatchEvent(new Event('change')); }
  get active() { return [...this.jobs.values()].filter(j => !j.error).length; }

  start(songs) {
    for (const song of songs) {
      const job = this.jobs.get(song.id);
      if (this.#library.has(song.id) || (job && !job.error)) continue;
      this.jobs.set(song.id, { song, progress: 0, error: '', stop: new AbortController(), running: false });
    }
    this.#pump();
    this.#changed();
  }

  cancel(id) { this.jobs.get(id)?.stop.abort(); this.jobs.delete(id); this.#pump(); this.#changed(); }

  #pump() {
    const jobs = [...this.jobs.values()];
    let running = jobs.filter(j => j.running).length;
    for (const job of jobs) if (!job.running && !job.error && running < 2) { running++; this.#run(job); }
  }

  async #run(job) {
    job.running = true;
    const { song, stop } = job, signal = stop.signal;
    try {
      const reply = await fetch(saveURL(song.albumId, song.file), { signal });
      if (!reply.ok) throw new Error(`The Internet Archive couldn't send this song (code ${reply.status}).`);
      const total = Number(reply.headers.get('content-length')) || song.bytes, parts = [];
      let got = 0, shown = 0;
      for (const reader = reply.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        job.progress = total ? Math.min(1, got / total) : 0;
        if (Date.now() - shown > 200) { shown = Date.now(); this.dispatchEvent(new CustomEvent('progress', { detail: job })); }
      }
      if (song.bytes && got < song.bytes * 0.98) throw new Error('The download stopped early.');
      const buffer = await new Blob(parts).arrayBuffer();
      await this.#library.addDownload(song, buffer, await this.#cover(song.albumId));
      this.jobs.delete(song.id);
    } catch (error) {
      if (!signal.aborted) job.error = error.name === 'QuotaExceededError' ? 'This device is out of space.'
        : error.message === 'unplayable' ? "This file can't be played."
          : error instanceof TypeError ? 'The connection was lost.' : error.message;
    }
    job.running = false;
    this.#pump();
    this.#changed();
  }

  #cover(albumId) {
    if (!this.#covers.has(albumId)) this.#covers.set(albumId, fetch(saveURL(albumId, '__ia_thumb.jpg')).then(r => (r.ok ? r.blob() : undefined)).catch(() => undefined));
    return this.#covers.get(albumId);
  }
}
