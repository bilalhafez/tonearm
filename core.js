// Logic with no browser in it, so it can be tested with `node --test`.

export const uid = () => crypto.randomUUID();

export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const t = Math.floor(seconds), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
  const two = n => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(t % 60)}` : `${m}:${two(t % 60)}`;
}

/** Reads "245.3", "4:05" or "1:02:03". The Internet Archive uses all three. */
export function parseTime(text) {
  if (!text) return 0;
  const total = String(text).split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return Number.isFinite(total) ? total : 0;
}

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** "example.org/music" as a full web address, or '' if it isn't one. */
export function webAddress(typed) {
  const text = typed.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/]+:\d/.test(text) ? text : `https://${text}`);
    return /^https?:$/.test(url.protocol) && /[^.]\.[^.]/.test(url.hostname) && !url.username ? url.href : '';
  } catch { return ''; }
}

export function matching(tracks, text) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return words.length
    ? tracks.filter(t => { const all = plain(`${t.title} ${t.artist} ${t.album}`); return words.every(w => all.includes(w)); })
    : tracks;
}

export const sortSongs = (tracks, order) => [...tracks].sort(
  order === 'added' ? (a, b) => b.added - a.added
    : order === 'artist' ? (a, b) => byName(a.artist, b.artist) || byName(a.album, b.album) || (a.number || 1e9) - (b.number || 1e9)
      : (a, b) => byName(a.title, b.title));

function group(tracks, field) {
  const groups = new Map();
  for (const track of tracks) {
    const key = track[field].toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(track);
  }
  return [...groups];
}

/** Songs on the same album title are one album, even with different artists. */
export function albums(tracks) {
  return group(tracks, 'album').map(([key, songs]) => {
    songs.sort((a, b) => (a.number || 1e9) - (b.number || 1e9) || byName(a.title, b.title));
    const same = songs.every(s => s.artist === songs[0].artist);
    return { key, title: songs[0].album, artist: same ? songs[0].artist : 'Various artists', tracks: songs, art: songs.find(s => s.art)?.art };
  }).sort((a, b) => byName(a.title, b.title));
}

/** Adds the albums you made that have no songs yet. `made` is a list of { name }. */
export function withEmpty(list, made) {
  const empty = made.map(({ name }) => ({ key: name.toLowerCase(), title: name, artist: 'No songs yet', tracks: [] }));
  return [...list, ...empty].sort((a, b) => byName(a.title, b.title));
}

export const artists = tracks => group(tracks, 'artist')
  .map(([key, songs]) => ({ key, name: songs[0].artist, tracks: albums(songs).flatMap(a => a.tracks) }))
  .sort((a, b) => byName(a.name, b.name));

/** "CC BY-NC-SA 4.0" from "https://creativecommons.org/licenses/by-nc-sa/4.0/". */
export function licenceName(url) {
  const [, kind, code, version] = /creativecommons\.org\/(licenses|publicdomain)\/([^/]+)\/?([\d.]*)/.exec(url || '') || [];
  if (kind === 'licenses') return `CC ${code.toUpperCase()} ${version}`.trim();
  return kind ? (code === 'zero' ? 'CC0 (public domain)' : 'Public domain') : 'Licence';
}

/** The order songs play in. Each place has its own id, since a song can be queued twice. */
export class Queue {
  entries = []; index = 0; shuffled = false; repeat = 'off'; #original = [];

  static #entry = trackId => ({ id: uid(), trackId });
  get current() { return this.entries[this.index]; }
  get upNext() { return this.entries.slice(this.index + 1); }

  start(ids, at = 0, shuffle = this.shuffled, random = false) {
    this.entries = ids.map(Queue.#entry);
    this.#original = [...this.entries];
    this.index = random ? Math.floor(Math.random() * ids.length) : at;
    this.shuffled = shuffle;
    if (shuffle) this.#shuffle();
  }

  #shuffle() {
    if (!this.current) return;
    const [now] = this.entries.splice(this.index, 1);
    for (let i = this.entries.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.entries[i], this.entries[j]] = [this.entries[j], this.entries[i]];
    }
    this.entries.unshift(now);
    this.index = 0;
  }

  toggleShuffle() {
    this.shuffled = !this.shuffled;
    if (this.shuffled) return this.#shuffle();
    const id = this.current?.id;
    this.entries = [...this.#original];
    this.index = Math.max(0, this.entries.findIndex(e => e.id === id));
  }

  /** What plays when this song ends by itself, or undefined to stop. */
  peek() {
    if (this.repeat === 'one') return this.current;
    return this.entries[this.index + 1] ?? (this.repeat === 'all' ? this.entries[0] : undefined);
  }

  /** `automatic` means the song ended by itself: the only time repeat-one applies. */
  advance(automatic) {
    if (!this.entries.length) return false;
    if (automatic && this.repeat === 'one') return true;
    if (this.index + 1 < this.entries.length) this.index++;
    else if (this.repeat === 'off') return false;
    else this.index = 0;
    return true;
  }

  back() {
    if (this.index > 0) this.index--;
    else if (this.repeat === 'all') this.index = Math.max(0, this.entries.length - 1);
  }

  jump(id) { const i = this.entries.findIndex(e => e.id === id); if (i >= 0) this.index = i; }

  add(ids, next) {
    const fresh = ids.map(Queue.#entry);
    const home = this.#original.findIndex(e => e.id === this.current?.id) + 1;
    this.entries.splice(next ? this.index + 1 : this.entries.length, 0, ...fresh);
    this.#original.splice(next ? home : this.#original.length, 0, ...fresh);
  }

  removeEntry(id) {
    const at = this.entries.findIndex(e => e.id === id);
    if (at <= this.index) return;
    this.entries.splice(at, 1);
    this.#original = this.#original.filter(e => e.id !== id);
  }

  /** Drops a deleted song. True if it was the one playing. */
  removeTrack(trackId) {
    const wasCurrent = this.current?.trackId === trackId;
    const before = this.entries.slice(0, this.index).filter(e => e.trackId === trackId).length;
    this.entries = this.entries.filter(e => e.trackId !== trackId);
    this.#original = this.#original.filter(e => e.trackId !== trackId);
    this.index = Math.max(0, Math.min(this.index - before, this.entries.length - 1));
    return wasCurrent;
  }
}

// --- Internet Archive -------------------------------------------------------

export const PAGE = 40;
const text = v => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v));

/** Letters and digits only, so nothing typed can be read as search syntax. */
export const searchWords = typed => (typed.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => !['and', 'or', 'not'].includes(w));

// Words people add to a search that rarely appear in the song's real name.
const EXTRA = new Set(['remix', 'mix', 'version', 'song', 'songs', 'music', 'mp3', 'free', 'download', 'official', 'video', 'audio', 'lyrics', 'full', 'hd', 'by']);
/** The words that name the song: "ti amo remix" is "ti amo". */
export function mainWords(words) {
  const main = words.filter(w => !EXTRA.has(w));
  return main.length ? main : words;
}

/**
 * Looks in two collections that artists and labels publish to for free, and
 * only at releases that carry a Creative Commons or public domain licence.
 * Descriptions are searched too, because they usually list the songs.
 */
export function searchURL(words, genre, page) {
  const q = ['collection:(netlabels OR jamendo-albums)', 'mediatype:audio', 'licenseurl:(*creativecommons.org*)'];
  if (words.length) {
    const all = words.join(' AND '), phrase = `"${words.join(' ')}"`;
    q.push(`(title:(${phrase})^20 OR title:(${all})^10 OR creator:(${all})^8 OR description:(${phrase})^6 OR subject:(${all})^2 OR (${all}))`);
  }
  if (genre) q.push(`subject:("${genre}")`);
  const ask = { q: q.join(' AND '), 'fl[]': 'identifier,title,creator,year,licenseurl', rows: PAGE, page, output: 'json' };
  if (!words.length) ask['sort[]'] = 'downloads desc'; // With words, best match first.
  return 'https://archive.org/advancedsearch.php?' + new URLSearchParams(ask);
}

export const parseSearch = json => json.response.docs.map(d => {
  const artist = text(d.creator) || 'Unknown artist', title = text(d.title) || d.identifier;
  return {
    id: d.identifier, title: title.startsWith(`${artist} - `) ? title.slice(artist.length + 3) : title, artist,
    year: text(d.year), licence: Array.isArray(d.licenseurl) ? d.licenseurl[0] : d.licenseurl,
  };
});

const tokens = s => plain(s).match(/[\p{L}\p{N}@]+/gu) || [];
/** Same word, or the start of it. "R@MIX" counts as "remix". */
const fits = (token, word) => token === word || (word.length > 2 && [...word].every((c, i) => token[i] === c || token[i] === '@'));
const has = (list, words) => words.every(w => list.some(t => fits(t, w)));
export const isExact = (track, words) => has(tokens(`${track.title} ${track.artist}`), words.map(plain));

/** Songs that fit the words, best first. An artist's name alone brings a few of their songs. */
export function findSongs(tracks, words) {
  const main = mainWords(words).map(plain), perAlbum = new Map();
  const scored = tracks.flatMap(track => {
    const title = tokens(track.title), both = [...title, ...tokens(track.artist)];
    if (!main.length || !has(both, main)) return [];
    const inTitle = has(title, main);
    if (!inTitle && !main.some(w => has(title, [w]))) {
      const seen = perAlbum.get(track.albumId) || 0;
      perAlbum.set(track.albumId, seen + 1);
      if (seen >= 3) return [];
    }
    return [{ track, score: (isExact(track, words) ? 100 : 0) + (inTitle ? 50 : 0) + (title.join(' ').includes(main.join(' ')) ? 25 : 0) - title.length }];
  });
  return scored.sort((a, b) => b.score - a.score).map(x => x.track);
}

const path = (id, name) => `${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;
export const streamURL = (id, name) => `https://archive.org/download/${path(id, name)}`;
/** The same file from an address that lets a web app save it. */
export const saveURL = (id, name) => `https://archive.org/cors/${path(id, name)}`;
export const coverURL = id => `https://archive.org/services/img/${encodeURIComponent(id)}`;

function quality(file) {
  const label = `${file.format} ${file.name}`.toLowerCase();
  const rate = /(64|128|256|320)k/.exec(label);
  return rate ? Number(rate[1]) : label.includes('vbr') ? 200 : 190;
}

export const readableTitle = name => name.split('/').pop().replace(/\.[^.]+$/, '').replaceAll('_', ' ').trim();

/** The Archive keeps several versions of each song. This takes the best MP3 of each. */
export function parseTracks(json, album) {
  const versions = new Map();
  for (const file of json.files || []) {
    if (file.private === 'true') continue;
    const key = file.name.toLowerCase().replace(/\.[^.]+$/, '').replace(/_(vbr|64kb|128kb|256kb|320kb)$/, '');
    if (!versions.has(key)) versions.set(key, []);
    versions.get(key).push(file);
  }
  return [...versions.values()].flatMap(group => {
    const best = group.filter(f => /\.mp3$/i.test(f.name)).sort((a, b) => quality(b) - quality(a))[0];
    if (!best) return [];
    const field = name => text(best[name]) || text(group.find(f => f[name])?.[name]);
    return [{
      id: `${album.id}/${best.name}`, albumId: album.id, file: best.name, album: album.title, licence: album.licence,
      title: field('title') || readableTitle(best.name), artist: field('creator') || album.artist,
      number: parseInt(field('track')) || 0, duration: parseTime(field('length')), bytes: Number(best.size) || 0,
    }];
  }).sort((a, b) => (a.number || 1e9) - (b.number || 1e9) || byName(a.file, b.file));
}
