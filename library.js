import * as db from './db.js';
import { readTags } from './tags.js';
import { uid, readableTitle, saveURL } from './core.js';

const PLAYABLE = /\.(mp3|m4a|m4b|aac|wav|aiff?|flac|caf)$/i;
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac', caf: 'audio/x-caf' };
const typeOf = name => TYPES[name.split('.').pop().toLowerCase()] || 'audio/mpeg';

/** Your songs and playlists. Emits "change" whenever they differ. */
export class Library extends EventTarget {
  tracks = []; playlists = [];
  #byId = new Map(); #art = new Map();

  async open() {
    const [tracks, playlists, art] = await Promise.all([db.all('tracks'), db.all('playlists'), db.all('art')]);
    this.tracks = tracks;
    this.playlists = playlists.sort((a, b) => a.made - b.made);
    tracks.forEach(t => this.#byId.set(t.id, t));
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

  // --- Adding ---

  async addFiles(files, onProgress) {
    const result = { added: 0, had: 0, failed: 0, full: false };
    for (const [i, file] of [...files].entries()) {
      onProgress(i + 1, files.length);
      if (!PLAYABLE.test(file.name)) { result.failed++; continue; }
      const origin = `${file.name}:${file.size}`;
      if (this.tracks.some(t => t.origin === origin)) { result.had++; continue; }
      try {
        const buffer = await file.arrayBuffer();
        const tags = readTags(buffer);
        await this.#save(new Blob([buffer], { type: typeOf(file.name) }), {
          title: tags.title || readableTitle(file.name), artist: tags.artist || 'Unknown artist',
          album: tags.album || 'Unknown album', number: tags.number || 0, origin,
        }, tags.art);
        result.added++;
      } catch (error) {
        if (error?.name === 'QuotaExceededError') { result.full = true; break; }
        result.failed++;
      }
    }
    if (result.added) this.#changed();
    return result;
  }

  async addDownload(song, buffer, cover) {
    if (this.has(song.id)) return;
    const { title, artist, album, number, licence, albumId, id } = song;
    await this.#save(new Blob([buffer], { type: 'audio/mpeg' }), { title, artist, album, number, licence, albumId, source: id }, readTags(buffer).art || cover);
    this.#changed();
  }

  async #save(blob, details, picture) {
    const duration = await lengthOf(blob);
    if (!duration) throw new Error('unplayable');
    const cover = picture && await shrink(picture);
    const art = cover && await fingerprint(cover);
    const track = { id: uid(), added: Date.now(), favourite: false, duration, bytes: blob.size, art, ...details };
    const isNewArt = art && !this.#art.has(art);
    await db.addSong(track, blob, isNewArt ? { id: art, blob: cover } : undefined);
    if (isNewArt) this.#art.set(art, URL.createObjectURL(cover));
    this.tracks.push(track);
    this.#byId.set(track.id, track);
  }

  // --- Changing ---

  async edit(id, changes) {
    const track = this.track(id);
    if (!track) return;
    await db.put('tracks', { ...track, ...changes });
    Object.assign(track, changes);
    this.#changed();
  }

  async remove(id) {
    const { art } = this.track(id);
    const lastUse = art && !this.tracks.some(t => t.id !== id && t.art === art);
    await db.removeSong(id, lastUse ? art : undefined);
    if (lastUse) { URL.revokeObjectURL(this.#art.get(art)); this.#art.delete(art); }
    this.tracks = this.tracks.filter(t => t.id !== id);
    this.#byId.delete(id);
    for (const list of this.playlists) if (list.ids.includes(id)) await this.savePlaylist({ ...list, ids: list.ids.filter(x => x !== id) });
    this.#changed();
  }

  async savePlaylist(list) {
    await db.put('playlists', list);
    const at = this.playlists.findIndex(p => p.id === list.id);
    if (at < 0) this.playlists.push(list); else this.playlists[at] = list;
    this.#changed();
  }

  async newPlaylist(name, ids = []) {
    const list = { id: uid(), name: name.trim() || 'New playlist', ids, made: Date.now() };
    await this.savePlaylist(list);
    return list;
  }

  async removePlaylist(id) {
    await db.remove('playlists', id);
    this.playlists = this.playlists.filter(p => p.id !== id);
    this.#changed();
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
