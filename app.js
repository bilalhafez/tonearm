import * as core from './core.js';
import { Library, Downloads } from './library.js';
import { Player } from './player.js';
import { asDownload, isFree, keyOf, unpack } from './sync.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const count = n => (n === 1 ? '1 song' : `${n} songs`);
const megabytes = b => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z', library: 'M4 4v16M9 4v16M14 4l6 16', free: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  play: 'M7 4l13 8-13 8z', pause: 'M8 5v14M16 5v14', next: 'M5 5l10 7-10 7zM19 5v14', prev: 'M19 5L9 12l10 7zM5 5v14', stop: 'M6 6h12v12H6z',
  shuffle: 'M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3', repeat: 'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3',
  heart: 'M12 20C5 15 3 12 3 8.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 9 1.5C21 12 19 15 12 20z', more: 'M5 11.5v1M12 11.5v1M19 11.5v1', plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7', down: 'M5 9l7 7 7-7', list: 'M4 6h16M4 12h16M4 18h10', moon: 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z', check: 'M4 12l5 5L20 6',
  note: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', edit: 'M4 20l1-5L16 4l4 4L9 19z',
  sync: 'M4 10a8 8 0 0 1 14-4l2 2M20 3v5h-5M20 14a8 8 0 0 1-14 4l-2-2M4 21v-5h5',
  gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', retry: 'M4 12a8 8 0 1 0 3-6M4 4v4h4', sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4', x: 'M6 6l12 12M18 6L6 18',
};
const icon = (name, solid) => `<svg viewBox="0 0 24 24" aria-hidden="true"${solid ? ' class="solid"' : ''}><path d="${ICONS[name]}"/></svg>`;
const iconButton = (act, name, label, { arg = '', on = false, solid = false } = {}) =>
  `<button class="icon${on ? ' on' : ''}" data-act="${act}" data-arg="${esc(arg)}" aria-label="${esc(label)}">${icon(name, solid)}</button>`;
const hue = seed => [...String(seed)].reduce((n, c) => (n * 33 + c.codePointAt(0)) >>> 0, 5381) % 360;
const art = (seed, url) => `<span class="art" style="--hue:${hue(seed)}">${icon('note')}${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
document.addEventListener('error', e => { if (e.target.matches?.('.art img')) e.target.remove(); }, true);

const library = new Library(), downloads = new Downloads(library), player = new Player(library);
const preview = new Audio();
let previewing = '';
const saved = JSON.parse(localStorage.getItem('tonearm') || '{}');
const state = { tab: 'home', stack: [], section: saved.section || 'songs', order: saved.order || 'title', search: '', queueOpen: false, editing: false, dragging: false };
let sites = JSON.parse(localStorage.getItem('tonearm-sites') || '[]');
const free = { typed: '', genre: '', page: 0, albums: [], more: true, loading: false, error: '', ticket: 0, open: new Map(), songs: [], finding: false, loose: false };
let shown = []; // Songs on screen, in order: what a tap on one of them plays.
let filesAlbum = ''; // The album that chosen files go into, if you picked one.
let confirmed; // What the open sheet's main button does.

const GENRES = ['pop', 'house', 'ambient', 'electronic', 'techno', 'hip hop', 'jazz', 'rock', 'folk', 'classical', 'experimental', 'dub'];
const isApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// --- Pieces ---

const songRow = (t, i, numbered) => `<li><button class="row" data-act="playAt" data-arg="${i}">
  ${numbered ? `<span class="num">${t.number || '–'}</span>` : art(t.album, library.artURL(t.art))}
  <span><span class="cut${player.track?.id === t.id ? ' on' : ''}">${esc(t.title)}</span><small class="cut">${esc(t.artist)}</small></span>
  <time>${core.clock(t.duration)}</time></button>${state.editing ? iconButton('dropFromList', 'x', `Remove ${t.title} from playlist`, { arg: t.id }) : iconButton('songMenu', 'more', `More for ${t.title}`, { arg: t.id })}</li>`;
const songs = (tracks, numbered) => { shown = tracks.map(t => t.id); return `<ul class="rows">${tracks.map((t, i) => songRow(t, i, numbered)).join('')}</ul>`; };
const playButtons = off => `<div class="pair"><button class="pill main" data-act="playAll"${off ? ' disabled' : ''}>${icon('play', true)}Play</button><button class="pill" data-act="shuffleAll"${off ? ' disabled' : ''}>${icon('shuffle')}Shuffle</button></div>`;
const tile = (act, arg, title, sub, cover, seed = title) => `<button class="tile" data-act="${act}" data-arg="${esc(arg)}">${art(seed, cover)}<b class="cut">${esc(title)}</b><small class="cut">${esc(sub)}</small></button>`;
const albumTile = a => tile('album', a.key, a.title, a.artist, library.artURL(a.art));
const emptyAlbums = () => { const full = new Set(library.tracks.map(t => t.album.toLowerCase())); return library.albums.filter(a => !full.has(a.name.toLowerCase())); };
const listArt = list => library.artURL(library.list(list.ids).find(t => t.art)?.art);
const header = (title, buttons = '') => `<header><h1>${esc(title)}</h1>${buttons}</header>`;
const backBar = (buttons = '') => `<header>${iconButton('back', 'back', 'Back')}<span style="flex:1"></span>${buttons}</header>`;
const hero = (title, sub, cover, extra) => `<div class="hero">${art(title, cover)}<div><h1>${esc(title)}</h1><p class="soft">${esc(sub)}</p></div>${extra}</div>`;
const empty = (title, text, button = '') => `<div class="empty"><h2>${title}</h2><p class="soft">${text}</p>${button}</div>`;
const getMusic = `<button class="pill main" data-act="tab" data-arg="free">${icon('free')}Download free music</button><button class="pill" data-act="addFiles">${icon('plus')}Add files from this device</button><button class="pill" data-act="sync">${icon('sync')}Get music from my other device</button>`;

// --- Screens ---

const screens = {
  home() {
    if (!library.tracks.length) return header('Home', iconButton('sync', 'sync', 'Sync iPhone and iPad') + iconButton('settings', 'gear', 'Settings')) + installNote() + empty('Get your first songs', 'Download free albums from the internet, or add music files you already have on this device.', getMusic);
    const newest = core.sortSongs(library.tracks, 'added'), all = new Map(core.albums(library.tracks).map(a => [a.key, a]));
    const recent = [...new Set(newest.map(t => t.album.toLowerCase()))].slice(0, 12).map(k => all.get(k));
    const liked = library.tracks.filter(t => t.favourite);
    return header('Home', iconButton('sync', 'sync', 'Sync iPhone and iPad') + iconButton('settings', 'gear', 'Settings')) + installNote()
      + `<div class="pair"><button class="pill main" data-act="shuffleEverything">${icon('shuffle')}Shuffle all</button><button class="pill" data-act="tab" data-arg="free">${icon('free')}Get free music</button></div>
      <section><h2>Recently added</h2><div class="shelf">${recent.map(albumTile).join('')}</div></section>`
      + (library.playlists.length ? `<section><h2>Playlists</h2><div class="shelf">${library.playlists.map(p => tile('playlist', p.id, p.name, count(library.list(p.ids).length), listArt(p))).join('')}</div></section>` : '')
      + (liked.length ? `<section><h2>Favourites</h2>${songs(liked)}</section>` : '');
  },

  library() {
    const found = core.matching(library.tracks, state.search), s = state.section;
    const body = {
      songs: () => { const list = core.sortSongs(found, state.order); return list.length ? playButtons() + songs(list) : ''; },
      albums: () => {
        const list = core.withEmpty(core.albums(found), emptyAlbums().filter(a => a.name.toLowerCase().includes(state.search.trim().toLowerCase())));
        if (!list.length && state.search) return '';
        return `<button class="pill" data-act="newAlbum">${icon('plus')}New album</button>${list.length ? `<div class="grid" style="margin-top:16px">${list.map(albumTile).join('')}</div>` : empty('No albums yet', 'Make one now and add music whenever you like.')}`;
      },
      artists: () => { const list = core.artists(found); return list.length ? `<ul class="rows">${list.map(a => `<li><button class="row" data-act="artist" data-arg="${esc(a.key)}"><span class="cut">${esc(a.name)}</span><small class="count">${count(a.tracks.length)}</small></button></li>`).join('')}</ul>` : ''; },
      playlists: () => {
        const list = library.playlists.filter(p => p.name.toLowerCase().includes(state.search.toLowerCase()));
        return `<button class="pill" data-act="newPlaylist">${icon('plus')}New playlist</button><ul class="rows" style="margin-top:12px">${list.map(p => `<li><button class="row" data-act="playlist" data-arg="${p.id}">${art(p.name, listArt(p))}<span class="cut">${esc(p.name)}</span><small class="count">${count(library.list(p.ids).length)}</small></button></li>`).join('')}</ul>`;
      },
    }[s]();
    return header('Library', (s === 'songs' ? iconButton('sort', 'sort', 'Sort songs') : '') + iconButton('addMusic', 'plus', 'Add music'))
      + `<input id="search" class="field" type="search" placeholder="Songs, artists, albums" aria-label="Search your library" value="${esc(state.search)}" autocomplete="off">
      <div class="chips">${['songs', 'albums', 'artists', 'playlists'].map(n => `<button data-act="section" data-arg="${n}" aria-pressed="${n === s}">${n[0].toUpperCase() + n.slice(1)}</button>`).join('')}</div>`
      + (body || (state.search ? empty('Nothing found', `No match for “${esc(state.search)}” in your library.`) : empty('No music yet', 'Songs you download or add are listed here.', getMusic)));
  },

  free() {
    const active = downloads.jobs.size;
    return header('Free Music', (active ? iconButton('downloads', 'free', `Downloads: ${active}`, { on: true }) : ''))
      + `<form data-act="findFree"><input id="findFree" class="field" type="search" enterkeyhint="search" placeholder="Song, artist or style" aria-label="Search free music" value="${esc(free.typed)}" autocomplete="off"></form>
      <p class="soft" style="margin-bottom:14px">Type a song's name, or tap an album. Downloaded songs go to your Library and play offline.</p>
      <p style="margin-bottom:14px"><button class="pill" data-act="sites">${icon('globe')}My websites</button></p>
      <div class="chips">${GENRES.map(g => `<button data-act="genre" data-arg="${g}" aria-pressed="${g === free.genre}">${g[0].toUpperCase() + g.slice(1)}</button>`).join('')}</div>
      ${free.songs.length ? `<section><h2>Songs</h2>${free.loose ? `<p class="soft">No exact match for “${esc(free.typed)}”. These are the closest free songs.</p>` : ''}<ul class="rows">${free.songs.map(freeRow).join('')}</ul></section>`
        : free.finding ? '<p class="soft" style="margin-bottom:16px">Looking for songs…</p>' : ''}
      ${free.typed && free.albums.length ? '<h2 style="margin-bottom:12px">Albums</h2>' : ''}
      <div class="grid">${free.albums.map(a => tile('freeAlbum', a.id, a.title, a.artist, core.coverURL(a.id))).join('')}</div>`
      + (free.error ? empty("Couldn't load free music", esc(free.error), '<button class="pill main" data-act="retryFree">Try again</button>')
        : free.loading ? '<p class="soft" style="text-align:center;padding:24px">Loading…</p>'
          : !free.albums.length ? empty('No free music found', 'Most famous songs are not given away for free, so they are not here. Try fewer words, another song, or a style.')
            : free.more ? '<p id="more" style="height:60px"></p>' : '');
  },

  album(key) {
    const a = core.albums(library.tracks.filter(t => t.album.toLowerCase() === key))[0];
    const made = library.albumName(key);
    if (!a && made) return backBar(iconButton('albumMenu', 'more', 'Album options', { arg: key })) + hero(made, 'No songs yet', undefined, `<button class="pill main" data-act="fillAlbum" data-arg="${esc(made)}">${icon('plus')}Add songs</button>`);
    if (!a) return backBar() + empty('This album was removed', 'Its songs are no longer in your library.');
    return backBar(iconButton('albumMenu', 'more', 'Album options', { arg: key })) + hero(a.title, a.artist, library.artURL(a.art), playButtons()) + songs(a.tracks, true);
  },

  artist(key) {
    const a = core.artists(library.tracks.filter(t => t.artist.toLowerCase() === key))[0];
    return a ? backBar() + header(a.name) + playButtons() + songs(a.tracks) : backBar() + empty('This artist was removed', 'Their songs are no longer in your library.');
  },

  playlist(id) {
    const p = library.playlist(id);
    if (!p) return backBar() + empty('This playlist was deleted', 'Your songs are still in the library.');
    const tracks = library.list(p.ids);
    return backBar(iconButton('playlistMenu', 'more', 'Playlist options', { arg: id })) + hero(p.name, count(tracks.length), listArt(p), playButtons(!tracks.length))
      + (state.editing ? '<p style="text-align:center"><button class="pill" data-act="doneEditing">Done</button></p>' : '')
      + (tracks.length ? songs(tracks) : empty('Nothing here yet', 'Tap the three dots beside any song, then “Add to playlist”.'));
  },

  sites() {
    return backBar() + header('My websites') + `<p class="soft" style="margin-bottom:14px">Save the sites where you get music. Tonearm opens them for you, but doesn't search them or check what they offer.</p>
      <button class="pill main" data-act="editSite" data-arg="">${icon('plus')}Add a website</button>
      <ul class="rows" style="margin:14px 0">${sites.map((s, i) => `<li><a class="row" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"><span class="num on">${icon('globe')}</span><span><span class="cut">${esc(s.name)}</span><small class="cut">${esc(new URL(s.url).host)}</small></span></a>${iconButton('siteMenu', 'more', `More for ${s.name}`, { arg: i })}</li>`).join('')}</ul>
      <div class="note"><b>Getting a song from a website into Tonearm</b><ol><li>Tap the site above and download the song there. If nothing downloads, open the site in Safari itself.</li><li>Safari saves it in the Files app, usually in Downloads.</li><li>Come back here, tap “Add files from this device” and choose the song.</li></ol>
      <p style="margin-top:12px"><button class="pill" data-act="addFiles">${icon('plus')}Add files from this device</button></p></div>`;
  },

  sync() {
    const all = library.tracks.filter(t => !isFree(t)), due = newForOther(), waiting = library.waiting, own = waiting.filter(t => !isFree(t)).length;
    return backBar() + header('iPhone and iPad') + `<p class="soft" style="margin-bottom:14px">Make both devices match: songs, playlists, favourites and deletions. Your music goes only where you send it, never anywhere public.</p>
      <div class="note"><b>1. On the device with the newest changes</b><p style="margin:6px 0 12px">Tap below, then choose AirDrop and your other device. Or choose “Save to Files” and pick OneDrive or iCloud Drive. OneDrive is listed there once its app is installed.</p>
        <button class="pill main" data-act="sendSync">${icon('sync')}Send to my other device</button>
        <p class="soft" style="margin-top:10px">${due.length ? `Includes ${count(due.length)} from your own files, ${megabytes(due.reduce((n, t) => n + t.bytes, 0))}.` : 'Includes your playlists, favourites and song list.'} Free downloads aren't in the file, because the other device downloads them itself.</p>
        ${due.length < all.length ? '<p style="margin-top:10px"><button class="pill" data-act="sendSync" data-arg="all">Send all my own files again</button></p>' : ''}</div>
      <div class="note"><b>2. On the other device</b><p style="margin:6px 0 12px">Open Tonearm, come to this page, tap below and choose the Tonearm file. It is in Files: under OneDrive or iCloud Drive if you saved it there, or usually under Downloads after AirDrop.</p>
        <button class="pill" data-act="openSync">${icon('plus')}Open the Tonearm file</button></div>
      <p class="soft" style="margin:14px 0">If you changed things on both devices, do the same once more in the other direction.</p>
      ${waiting.length ? `<section><h2>Still on their way</h2>${own ? `<p class="soft">${count(own)} of your own must be sent from the other device.</p>` : ''}<ul class="rows">${waiting.map(t => `<li><span class="row"><span><span class="cut">${esc(t.title)}</span><small class="cut">${esc(t.artist)}</small></span></span>${isFree(t) ? downloadButton(asDownload(t)) : ''}</li>`).join('')}</ul></section>` : ''}`;
  },

  freeAlbum(id) {
    const { album, tracks, error } = free.open.get(id);
    const left = (tracks || []).filter(t => !library.has(t.id) && !downloads.jobs.has(t.id));
    const button = tracks?.length ? `<button class="pill main" data-act="downloadAll" data-arg="${esc(id)}"${left.length ? '' : ' disabled'}>${icon('free')}${left.length ? `Download ${count(left.length)}` : 'Nothing left to download'}</button>` : '';
    return backBar() + hero(album.title, [album.artist, album.year].filter(Boolean).join(' · '), core.coverURL(id), button)
      + (downloads.active ? '<p class="note">Keep Tonearm open while songs download.</p>' : '')
      + (error ? empty("Couldn't load this album", esc(error), `<button class="pill main" data-act="retryAlbum" data-arg="${esc(id)}">Try again</button>`)
        : !tracks ? '<p class="soft" style="text-align:center">Loading…</p>'
          : tracks.length ? `<ul class="rows">${tracks.map(freeRow).join('')}</ul>` : empty('No songs to play', 'This release has no MP3 files.'))
      + `<section><h2>Credit</h2><p>${album.licence ? `<a href="${esc(album.licence)}" target="_blank" rel="noopener">${core.licenceName(album.licence)}</a> · ` : ''}<a href="https://archive.org/details/${encodeURIComponent(id)}" target="_blank" rel="noopener">Open on the Internet Archive</a></p></section>`;
  },
};

function freeRow(t) {
  const on = previewing === t.id;
  return `<li><button class="row" data-act="preview" data-arg="${esc(t.id)}" aria-label="${on ? 'Stop' : 'Preview'} ${esc(t.title)}"><span class="num on">${icon(on ? 'stop' : 'play', true)}</span>
    <span><span class="cut">${esc(t.title)}</span><small class="cut">${esc(t.artist)}</small></span><time>${t.duration ? core.clock(t.duration) : ''}</time></button>${downloadButton(t)}</li>`;
}
function downloadButton(t) {
  const job = downloads.jobs.get(t.id);
  if (library.has(t.id)) return `<span class="icon soft" role="img" aria-label="Downloaded">${icon('check')}</span>`;
  if (job?.error) return iconButton('download', 'retry', `Failed: ${job.error} Try again`, { arg: t.id, on: true });
  if (job) return `<button class="icon" data-act="cancel" data-arg="${esc(t.id)}" aria-label="Cancel download of ${esc(t.title)}"><span class="ring" data-job="${esc(t.id)}" style="--at:${job.progress * 100}%"></span></button>`;
  return iconButton('download', 'free', `Download ${t.title}`, { arg: t.id, on: true });
}

function installNote() {
  if (!isApple || installed || window.TONEARM_PREVIEW) return '';
  return `<div class="note"><b>Add Tonearm to your Home Screen before you add music</b><ol><li>Tap the Share button in Safari. It may be behind the three dots.</li><li>Tap “Add to Home Screen”, then “Add”.</li><li>Open Tonearm from its new icon.</li></ol><small>The Home Screen app keeps its own songs, so music added here won't show up there.</small></div>`;
}

// --- Drawing ---

const page = () => state.stack.at(-1) || { name: state.tab };
function draw() {
  const now = page(), field = document.activeElement?.id, caret = document.activeElement?.selectionStart;
  const chips = document.querySelector('.chips')?.scrollLeft, shelves = [...document.querySelectorAll('.shelf')].map(s => s.scrollLeft);
  shown = [];
  $('view').innerHTML = screens[now.name](now.arg);
  $('tabs').innerHTML = [['home', 'Home'], ['library', 'Library'], ['free', 'Free Music']].map(([id, name]) => `<button data-act="tab" data-arg="${id}"${state.tab === id ? ' aria-current="page"' : ''}>${icon(id)}${name}</button>`).join('');
  if (['search', 'findFree'].includes(field) && $(field)) { $(field).focus(); $(field).setSelectionRange(caret, caret); }
  if (chips) document.querySelector('.chips')?.scrollTo(chips, 0);
  document.querySelectorAll('.shelf').forEach((s, i) => s.scrollTo(shelves[i] || 0, 0));
  if ($('more')) watchEnd.observe($('more'));
  drawMini();
}
function go(name, arg) { page().scroll = scrollY; state.editing = false; if (!state.stack.length) state.rootScroll = scrollY; state.stack.push({ name, arg }); draw(); scrollTo(0, 0); $('view').focus({ preventScroll: true }); }

function drawMini() {
  const t = player.track;
  $('mini').innerHTML = !t ? '' : `<button class="row" data-act="openPlayer" aria-label="Open player: ${esc(t.title)} by ${esc(t.artist)}">${art(t.album, library.artURL(t.art))}<span><b class="cut">${esc(t.title)}</b><small class="cut">${esc(t.artist)}</small></span></button>
    ${iconButton('toggle', player.playing ? 'pause' : 'play', player.playing ? 'Pause' : 'Play', { solid: !player.playing })}${iconButton('next', 'next', 'Next song', { solid: true })}`;
}

function drawNow() {
  const t = player.track, q = player.queue;
  if (!t) return $('now').close();
  $('now').style.setProperty('--hue', hue(t.album));
  const scroll = $('now').querySelector('.list')?.scrollTop;
  const queue = q.upNext.map(e => ({ e, t: library.track(e.trackId) })).filter(x => x.t);
  $('now').innerHTML = `<div class="stage">
    <div class="bar">${iconButton('closePlayer', 'down', 'Close player')}${iconButton('sleepMenu', 'moon', player.sleepAt ? 'Sleep timer is on' : 'Sleep timer', { on: !!player.sleepAt, solid: !!player.sleepAt })}</div>
    ${state.queueOpen ? `<div class="list"><h2>Up next</h2><ul class="rows">${queue.map(({ e, t: s }) => `<li><button class="row" data-act="jump" data-arg="${e.id}">${art(s.album, library.artURL(s.art))}<span><span class="cut">${esc(s.title)}</span><small class="cut">${esc(s.artist)}</small></span></button>${iconButton('unqueue', 'x', `Remove ${s.title} from the queue`, { arg: e.id })}</li>`).join('')}</ul>${queue.length ? '' : '<p class="soft">Nothing yet. Use “Play next” or “Add to queue” on any song.</p>'}</div>`
    : `<div class="cover">${art(t.album, library.artURL(t.art))}</div>`}
    <div class="bar title"><div style="flex:1"><h2 class="cut">${esc(t.title)}</h2><span class="soft cut">${esc(t.artist)}</span>${player.problem ? `<small class="danger">${esc(player.problem)}</small>` : ''}</div>
      ${iconButton('songMenu', 'more', 'More', { arg: t.id })}${iconButton('favourite', 'heart', t.favourite ? 'Remove from favourites' : 'Add to favourites', { arg: t.id, on: t.favourite, solid: t.favourite })}</div>
    <div class="seek"><input id="seek" type="range" min="0" step="any" aria-label="Position"><div class="times"><span id="at"></span><span id="left"></span></div></div>
    <div class="bar keys">${iconButton('shuffle', 'shuffle', `Shuffle is ${q.shuffled ? 'on' : 'off'}`, { on: q.shuffled })}
      <span class="big">${iconButton('previous', 'prev', 'Previous song', { solid: true })}</span>
      <button class="play" data-act="toggle" aria-label="${player.playing ? 'Pause' : 'Play'}">${icon(player.playing ? 'pause' : 'play', !player.playing)}</button>
      <span class="big">${iconButton('next', 'next', 'Next song', { solid: true })}</span>
      <span style="position:relative">${iconButton('repeat', 'repeat', `Repeat: ${q.repeat}`, { on: q.repeat !== 'off' })}${q.repeat === 'one' ? '<b class="on" style="position:absolute;top:2px;right:4px;font-size:12px" aria-hidden="true">1</b>' : ''}</span></div>
    <div class="bar foot"><span></span>${iconButton('queue', 'list', state.queueOpen ? 'Hide queue' : 'Show queue', { on: state.queueOpen })}</div></div>`;
  if (scroll) $('now').querySelector('.list')?.scrollTo(0, scroll);
  drawTime();
}
function drawTime() {
  const seek = $('seek');
  if (!seek || !$('now').open) return;
  seek.max = player.duration || 1;
  if (!state.dragging) seek.value = player.audio.currentTime;
  const at = Number(seek.value);
  seek.style.setProperty('--at', `${(at / seek.max) * 100}%`);
  seek.setAttribute('aria-valuetext', core.clock(at));
  $('at').textContent = core.clock(at);
  $('left').textContent = `-${core.clock(player.duration - at)}`;
}

function sheet(html, onConfirm) {
  confirmed = onConfirm;
  $('sheet').innerHTML = html;
  if (!$('sheet').open) $('sheet').showModal();
}
const act = (name, arg, ic, label, danger) => `<button class="act${danger ? ' danger' : ''}" data-act="${name}" data-arg="${esc(arg)}">${icon(ic)}${esc(label)}</button>`;
const formSheet = (title, fields, button, save) => sheet(`<h2>${esc(title)}</h2><form data-act="confirm">${fields}<div class="pair"><button type="button" class="pill" data-act="closeSheet">Cancel</button><button class="pill main">${button}</button></div></form>`, save);
const input = (name, label, value = '') => `<label>${label}<input class="field" name="${name}" value="${esc(value)}" autocomplete="off"></label>`;
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000); }

// --- Free music ---

async function getJSON(url, limit = 30000) {
  const reply = await fetch(url, { signal: AbortSignal.timeout(limit) }).catch(() => { throw new Error('Check your internet connection and try again.'); });
  if (!reply.ok) throw new Error(`The Internet Archive didn't answer properly (code ${reply.status}). Try again in a minute.`);
  return reply.json();
}
async function loadFree(restart) {
  if (restart) Object.assign(free, { page: 0, albums: [], more: true, loading: false, songs: [], finding: false, loose: false });
  if (free.loading || !free.more) return;
  const ticket = ++free.ticket;
  Object.assign(free, { loading: true, error: '' });
  if (page().name === 'free') draw();
  try {
    const words = core.searchWords(free.typed), main = core.mainWords(words), ask = w => getJSON(core.searchURL(w, free.genre, free.page + 1)).then(core.parseSearch);
    // "ti amo remix" is searched as typed and as "ti amo", since few titles hold every word.
    const lists = await Promise.all(main.length < words.length ? [ask(words), ask(main)] : [ask(words)]);
    if (ticket !== free.ticket) return;
    const found = lists.flat().filter((a, i, all) => all.findIndex(b => b.id === a.id) === i);
    if (words.length && !free.page) findSongs(found.slice(0, 16), words, ticket);
    const known = new Set(free.albums.map(a => a.id));
    free.albums.push(...found.filter(a => !known.has(a.id)));
    free.page++;
    free.more = lists.some(l => l.length === core.PAGE);
  } catch (error) { if (ticket !== free.ticket) return; free.error = error.message; }
  free.loading = false;
  if (page().name === 'free') draw();
}
/** Opens the best albums to show the songs themselves, ready to play or download. */
async function findSongs(found, words, ticket) {
  free.finding = true;
  await Promise.all(found.map(async album => {
    if (free.open.get(album.id)?.tracks) return;
    try { free.open.set(album.id, { album, tracks: core.parseTracks(await getJSON(`https://archive.org/metadata/${encodeURIComponent(album.id)}`, 7000), album) }); } catch { /* The album is still listed below. */ }
  }));
  // Shown all at once, so the list doesn't move under your finger.
  if (ticket !== free.ticket) return;
  free.finding = false;
  free.songs = core.findSongs(found.flatMap(a => free.open.get(a.id)?.tracks || []), words).slice(0, 20);
  free.loose = free.songs.length > 0 && !core.isExact(free.songs[0], words);
  if (page().name === 'free') redraw();
}
const watchEnd = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) loadFree(); }, { rootMargin: '400px' });

async function loadAlbum(id) {
  const entry = free.open.get(id);
  entry.error = '';
  try { entry.tracks = core.parseTracks(await getJSON(`https://archive.org/metadata/${encodeURIComponent(id)}`), entry.album); } catch (error) { entry.error = error.message; }
  if (page().arg === id) draw();
}
const freeTrack = id => [...free.open.values()].flatMap(e => e.tracks || []).find(t => t.id === id) || downloads.jobs.get(id)?.song;
function stopPreview() { if (!previewing) return; previewing = ''; preview.pause(); preview.removeAttribute('src'); if (page().name.startsWith('free')) draw(); }
preview.addEventListener('ended', stopPreview);
preview.addEventListener('error', () => { if (previewing) { stopPreview(); toast("This preview couldn't be played."); } });

// --- What taps do ---

const actions = {
  tab(id) { const same = state.tab === id; state.tab = id; state.stack = []; state.editing = false; stopPreview(); draw(); scrollTo(0, 0); if (id === 'free' && !same && !free.page) loadFree(); },
  back() { state.editing = false; stopPreview(); state.stack.pop(); draw(); scrollTo(0, (state.stack.length ? page().scroll : state.rootScroll) || 0); },
  album: key => go('album', key), artist: key => go('artist', key), playlist: id => go('playlist', id),
  section(name) { state.section = name; remember(); draw(); },
  sort() { sheet(`<h2>Sort songs by</h2>${[['title', 'Title'], ['artist', 'Artist'], ['added', 'Recently added']].map(([id, name]) => act('setSort', id, state.order === id ? 'check' : 'sort', name)).join('')}`); },
  setSort(order) { state.order = order; remember(); $('sheet').close(); draw(); },
  addMusic() { sheet(`<h2>Add music</h2>${act('findFreeMusic', '', 'free', 'Download free music from the internet')}${act('addFiles', '', 'plus', 'Add files from this device')}`); },
  findFreeMusic() { $('sheet').close(); actions.tab('free'); },
  addFiles(album) { filesAlbum = album || ''; $('sheet').close(); $('files').click(); },

  playAt: i => { stopPreview(); player.play(shown, Number(i)); }, playAll: () => { stopPreview(); player.play(shown); }, shuffleAll: () => { stopPreview(); player.shuffle(shown); },
  shuffleEverything: () => { stopPreview(); player.shuffle(library.tracks.map(t => t.id)); },
  toggle() { stopPreview(); player.toggle(); }, next: () => player.next(), previous: () => player.previous(),
  shuffle() { player.queue.toggleShuffle(); player.queueChanged(); },
  repeat() { player.queue.repeat = { off: 'all', all: 'one', one: 'off' }[player.queue.repeat]; player.queueChanged(); },
  queue() { state.queueOpen = !state.queueOpen; drawNow(); },
  jump: id => player.jump(id), unqueue(id) { player.queue.removeEntry(id); player.queueChanged(); },
  openPlayer() { $('now').showModal(); drawNow(); }, closePlayer: () => $('now').close(),
  sleepMenu() { sheet(`<h2>Stop playing after</h2>${[15, 30, 45, 60].map(m => act('sleep', m, 'moon', `${m} minutes`)).join('')}${player.sleepAt ? act('sleep', 0, 'x', 'Turn off sleep timer') : ''}`); },
  sleep(m) { player.sleep(Number(m)); $('sheet').close(); toast(Number(m) ? `Music will stop in ${m} minutes.` : 'Sleep timer is off.'); },

  songMenu(id) {
    const t = library.track(id);
    sheet(`<h2 class="cut">${esc(t.title)}</h2>${act('playNext', id, 'next', 'Play next')}${act('addToQueue', id, 'list', 'Add to queue')}${act('pickPlaylist', id, 'plus', 'Add to playlist')}
      ${act('favourite', id, 'heart', t.favourite ? 'Remove from favourites' : 'Add to favourites')}${act('details', id, 'edit', 'Song details')}${act('deleteSong', id, 'bin', 'Delete song', true)}`);
  },
  playNext(id) { player.add([id], true); $('sheet').close(); toast('Playing next.'); },
  addToQueue(id) { player.add([id], false); $('sheet').close(); toast('Added to the queue.'); },
  async favourite(id) { $('sheet').close(); await library.edit(id, { favourite: !library.track(id).favourite }); },
  pickPlaylist(id) { sheet(`<h2>Add to playlist</h2>${library.playlists.map(p => act('addToPlaylist', `${p.id}|${id}`, 'list', p.name)).join('')}${act('newPlaylist', id, 'plus', 'New playlist')}`); },
  async addToPlaylist(arg) {
    const [listId, id] = arg.split('|'), p = library.playlist(listId);
    $('sheet').close();
    if (p.ids.includes(id)) return toast(`Already in ${p.name}.`);
    await library.savePlaylist({ ...p, ids: [...p.ids, id] });
    toast(`Added to ${p.name}.`);
  },
  newPlaylist(id) { formSheet('New playlist', input('name', 'Name'), 'Create', async f => { const p = await library.newPlaylist(f.name, id ? [id] : []); toast(`Created “${p.name}”.`); }); },
  playlistMenu(id) { sheet(`<h2>${esc(library.playlist(id).name)}</h2>${act('renamePlaylist', id, 'edit', 'Rename')}${act('editPlaylist', '', 'list', 'Remove songs')}${act('deletePlaylist', id, 'bin', 'Delete playlist', true)}`); },
  renamePlaylist(id) { const p = library.playlist(id); formSheet('Rename playlist', input('name', 'Name', p.name), 'Save', f => f.name.trim() && library.savePlaylist({ ...library.playlist(id), name: f.name.trim() })); },
  editPlaylist() { $('sheet').close(); state.editing = true; draw(); }, doneEditing() { state.editing = false; draw(); },
  dropFromList(id) { const p = library.playlist(page().arg); library.savePlaylist({ ...p, ids: p.ids.filter(x => x !== id) }); },
  deletePlaylist(id) { ask('Delete this playlist?', 'Your songs stay in the library.', 'Delete playlist', async () => { if (page().arg === id) actions.back(); await library.removePlaylist(id); }); },
  details(id) {
    const t = library.track(id);
    formSheet('Song details', input('title', 'Title', t.title) + input('artist', 'Artist', t.artist) + input('album', 'Album', t.album)
      + (t.licence || t.albumId ? `<p>Free download: <a href="${esc(t.licence)}" target="_blank" rel="noopener">${core.licenceName(t.licence)}</a>, from the <a href="https://archive.org/details/${encodeURIComponent(t.albumId)}" target="_blank" rel="noopener">Internet Archive</a>.</p>` : ''), 'Save',
    f => library.edit(id, { title: f.title.trim() || t.title, artist: f.artist.trim() || t.artist, album: f.album.trim() || t.album }));
  },
  newAlbum() {
    formSheet('New album', input('name', 'Name'), 'Create', f => {
      const name = f.name.trim(), old = library.albumName(name.toLowerCase());
      if (!name) return toast('Give the album a name first.');
      if (!old) library.newAlbum(name);
      showAlbum(name);
      toast(old ? 'You already have this album.' : `Created “${name}”.`);
    });
  },
  fillAlbum(name) { sheet(`<h2>Add songs to “${esc(name)}”</h2>${act('pickSongs', name, 'note', 'Choose from my library')}${act('addFiles', name, 'plus', 'Add files from this device')}`); },
  pickSongs(name) {
    const others = core.sortSongs(library.tracks.filter(t => t.album.toLowerCase() !== name.toLowerCase()), 'title');
    if (!others.length) { $('sheet').close(); return toast(library.tracks.length ? 'All your songs are already in this album.' : 'Your library has no songs yet.'); }
    formSheet(`Add songs to “${name}”`, `<p class="soft">A song can be in one album, so it moves here from its old one.</p><div class="picks">${others.map(t => `<label><input type="checkbox" name="${esc(t.id)}"><span><span class="cut">${esc(t.title)}</span><small class="cut">${esc(t.artist)} · ${esc(t.album)}</small></span></label>`).join('')}</div>`, 'Add', async f => {
      const ids = Object.keys(f);
      if (!ids.length) return toast('No songs chosen.');
      await library.moveToAlbum(ids, name);
      showAlbum(name);
      toast(`Added ${count(ids.length)}.`);
    });
  },
  albumMenu(key) {
    const name = library.albumName(key);
    sheet(`<h2 class="cut">${esc(name)}</h2>${act('fillAlbum', name, 'plus', 'Add songs')}${act('renameAlbum', key, 'edit', 'Rename')}${act('deleteAlbum', key, 'bin', 'Delete album', true)}`);
  },
  deleteAlbum(key) {
    const songs = library.tracks.filter(t => t.album.toLowerCase() === key);
    ask(`Delete “${library.albumName(key)}”?`, songs.length ? `This also deletes its ${count(songs.length)} from Tonearm and from your playlists.` : 'It has no songs.', 'Delete album', async () => {
      if (page().name === 'album' && page().arg === key) actions.back();
      const gone = await library.removeAlbum(key);
      gone.forEach(t => downloads.cancel(t.source));
      await player.tracksRemoved(gone.map(t => t.id));
    });
  },
  renameAlbum(key) {
    const old = library.albumName(key), here = page();
    formSheet('Rename album', input('name', 'Name', old), 'Save', async f => {
      const name = f.name.trim();
      if (!name || name === old) return;
      await library.renameAlbum(key, name);
      here.arg = name.toLowerCase(); // This page finds its album by name.
      draw();
    });
  },
  deleteSong(id) { ask(`Delete “${library.track(id).title}”?`, 'It will be removed from this device and from your playlists.', 'Delete song', async () => { await library.remove(id); await player.trackRemoved(id); }); },
  closeSheet: () => $('sheet').close(),
  async settings() {
    const { quota = 0, usage = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
    const kept = await navigator.storage?.persisted?.().catch(() => false);
    sheet(`<h2>Settings</h2><p>${count(library.tracks.length)}, ${megabytes(library.bytes)} on this device.${quota ? ` About ${megabytes(quota - usage)} left for more.` : ''}</p>
      <p style="margin-top:12px">Your music is stored only in this app on this device. Deleting the app deletes the songs in it, so keep your original files. To have it on your iPhone and iPad, use <button class="on" data-act="sync">Sync iPhone and iPad</button>.${kept ? '' : ' If the device runs very low on space, it may also clear them.'}</p>
      <p style="margin-top:12px" class="soft">Free Music lists releases published under free licences by <a href="https://archive.org/details/netlabels" target="_blank" rel="noopener">small labels</a> and <a href="https://archive.org/details/jamendo-albums" target="_blank" rel="noopener">Jamendo artists</a>, from the copies kept by the Internet Archive.</p>
      <div class="pair"><button class="pill main" data-act="closeSheet">Done</button></div>`);
  },

  sync: () => { $('sheet').close(); go('sync'); },
  async sendSync(all) {
    sheet('<h2>Getting your music ready</h2><p>One moment…</p>');
    const file = new File([await library.pack(all ? library.tracks.filter(t => !isFree(t)) : newForOther())], `Tonearm ${new Date().toISOString().slice(0, 10)}.tonearm`, { type: 'application/octet-stream' });
    // Sharing has to start inside a tap, so the file is made first and sent with a second tap.
    formSheet('Ready to send', `<p>${file.size > 1e6 ? megabytes(file.size) : 'Less than 1 MB'}. Choose AirDrop, or “Save to Files” and then OneDrive or iCloud Drive.</p>`, 'Send', () => {
      if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(error => { if (error.name !== 'AbortError') saveFile(file); });
      saveFile(file);
    });
  },
  openSync() { $('syncFile').click(); },
  sites: () => go('sites'),
  editSite(i) {
    const old = sites[i];
    formSheet(old ? 'Edit website' : 'Add a website', input('url', 'Web address', old?.url).replace('<input', '<input inputmode="url" autocapitalize="none" autocorrect="off" placeholder="example.org"') + input('name', 'Name (optional)', old?.name), 'Save', f => {
      const url = core.webAddress(f.url);
      if (!url) return toast('That isn’t a web address. It should look like example.org.');
      const site = { url, name: f.name.trim() || new URL(url).host.replace(/^www\./, '') };
      if (old) sites[i] = site; else sites.push(site);
      saveSites();
    });
  },
  siteMenu(i) { sheet(`<h2 class="cut">${esc(sites[i].name)}</h2>${act('editSite', i, 'edit', 'Edit')}${act('removeSite', i, 'bin', 'Remove website', true)}`); },
  removeSite(i) { sites.splice(i, 1); $('sheet').close(); saveSites(); },

  genre(g) { free.genre = free.genre === g ? '' : g; loadFree(true); }, retryFree: () => loadFree(true),
  freeAlbum(id) { if (!free.open.has(id)) free.open.set(id, { album: free.albums.find(a => a.id === id) }); go('freeAlbum', id); if (!free.open.get(id).tracks) loadAlbum(id); },
  retryAlbum(id) { loadAlbum(id); draw(); },
  preview(id) {
    if (previewing === id) return stopPreview();
    const t = freeTrack(id);
    player.audio.pause();
    previewing = id;
    preview.src = core.streamURL(t.albumId, t.file);
    preview.play().catch(() => {});
    draw();
  },
  download(id) { downloads.start([freeTrack(id) || asDownload(library.waiting.find(t => t.source === id))]); keepStorage(); }, cancel: id => downloads.cancel(id),
  downloadAll(id) { downloads.start(free.open.get(id).tracks); keepStorage(); },
  downloads: showDownloads,
};
function showAlbum(name) {
  const key = name.toLowerCase();
  if (page().name === 'album' && page().arg === key) draw(); else go('album', key);
}
/** Your own songs that the other device didn't have when it last sent its list. */
function newForOther() {
  const held = new Set(JSON.parse(localStorage.getItem('tonearm-other') || '[]'));
  return library.tracks.filter(t => !isFree(t) && !held.has(keyOf(t)));
}
function saveFile(file) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
const fetchWaiting = () => downloads.start(library.waiting.filter(isFree).map(asDownload));
async function takeSync(file) {
  sheet('<h2>Matching your devices</h2><p id="adding">Starting…</p>');
  try {
    const { theirs, files, covers } = await unpack(file);
    for (const id of await library.join(theirs)) await player.trackRemoved(id);
    const r = await library.receive(files, covers, (n, all) => { $('adding').textContent = `Song ${n} of ${all}. Keep Tonearm open.`; });
    localStorage.setItem('tonearm-other', JSON.stringify(theirs.held));
    fetchWaiting();
    const coming = library.waiting.filter(isFree).length;
    toast([r.added ? `Added ${count(r.added)}.` : 'This device is up to date.', coming && `Downloading ${coming} more. Keep Tonearm open.`, r.failed && `${r.failed} couldn't be played on this device.`, r.full && 'This device is out of space.'].filter(Boolean).join(' '));
  } catch (error) {
    toast(error.message === 'incomplete' ? 'That file isn’t complete. Send it again.' : error.message === 'not-tonearm' || error instanceof SyntaxError ? 'That isn’t a Tonearm file.' : error.name === 'QuotaExceededError' ? 'This device is out of space.' : 'That didn’t work. Please try again.');
  }
  $('sheet').close();
}
function showDownloads() {
  sheet(`<h2>Downloads</h2><p class="soft">Keep Tonearm open while songs download.</p><ul class="rows">${[...downloads.jobs.values()].map(j => `<li><span class="row"><span><span class="cut">${esc(j.song.title)}</span><small class="cut${j.error ? ' danger' : ''}">${esc(j.error || j.song.artist)}</small></span></span>${downloadButton(j.song)}</li>`).join('')}</ul>${downloads.jobs.size ? '' : '<p>All done. The songs are in your library.</p>'}<div class="pair"><button class="pill main" data-act="closeSheet">Done</button></div>`);
  $('sheet').dataset.showing = 'downloads';
}
function ask(title, text, button, yes) { sheet(`<h2>${esc(title)}</h2><p class="soft">${text}</p><form data-act="confirm"><div class="pair"><button type="button" class="pill" data-act="closeSheet">Cancel</button><button class="pill main">${button}</button></div></form>`, yes); }
const remember = () => localStorage.setItem('tonearm', JSON.stringify({ section: state.section, order: state.order }));
function saveSites() { localStorage.setItem('tonearm-sites', JSON.stringify(sites)); draw(); }
/** Asks the browser not to clear the songs when space runs low. */
const keepStorage = () => navigator.storage?.persist?.().catch(() => {});
const guard = work => Promise.resolve().then(work).catch(error => toast(error?.name === 'QuotaExceededError' ? 'This device is out of space.' : 'That didn’t work. Please try again.'));

document.addEventListener('click', e => {
  const target = e.target.closest('[data-act]');
  if (e.target === $('sheet')) { const box = $('sheet').getBoundingClientRect(); if (e.clientY < box.top || e.clientY > box.bottom || e.clientX < box.left || e.clientX > box.right) $('sheet').close(); return; }
  if (!target || target.tagName === 'FORM') return;
  // Called directly, not later: iOS only allows sound that starts inside the tap.
  try { actions[target.dataset.act](target.dataset.arg)?.catch?.(() => toast('That didn’t work. Please try again.')); } catch { toast('That didn’t work. Please try again.'); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.act === 'findFree') { free.typed = $('findFree').value; $('findFree').blur(); return loadFree(true); }
  const work = confirmed, values = Object.fromEntries(new FormData(e.target));
  $('sheet').close();
  guard(() => work(values));
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { state.search = e.target.value; draw(); }
  if (e.target.id === 'findFree' && !e.target.value && free.typed) { free.typed = ''; loadFree(true); }
  if (e.target.id === 'seek') { state.dragging = true; drawTime(); }
});
document.addEventListener('change', async e => {
  if (e.target.id === 'seek') { state.dragging = false; player.seek(Number(e.target.value)); }
  if (e.target.id === 'syncFile' && e.target.files.length) { const [file] = e.target.files; e.target.value = ''; keepStorage(); return takeSync(file); }
  if (e.target.id !== 'files' || !e.target.files.length) return;
  const files = [...e.target.files];
  e.target.value = '';
  keepStorage();
  sheet('<h2>Adding your music</h2><p id="adding">Starting…</p>');
  const r = await library.addFiles(files, (n, all) => { $('adding').textContent = `Song ${n} of ${all}. Keep Tonearm open.`; }, filesAlbum);
  $('sheet').close();
  if (filesAlbum && (r.added || r.had)) showAlbum(filesAlbum);
  toast([`Added ${count(r.added)}.`, r.had && `You already had ${r.had}.`, r.failed && `${r.failed} couldn't be played on this device.`, r.full && 'This device is out of space.'].filter(Boolean).join(' '));
});
$('sheet').addEventListener('close', () => { delete $('sheet').dataset.showing; });

let queued = false;
function redraw() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; draw(); if ($('now').open) drawNow(); }); }
library.addEventListener('change', redraw);
player.addEventListener('change', () => { if (player.problem && !$('now').open) { toast(player.problem); player.problem = ''; } redraw(); });
player.addEventListener('time', drawTime);
downloads.addEventListener('change', () => { redraw(); if ($('sheet').dataset.showing) showDownloads(); });
downloads.addEventListener('progress', ({ detail: job }) => document.querySelectorAll('[data-job]').forEach(r => { if (r.dataset.job === job.song.id) r.style.setProperty('--at', `${job.progress * 100}%`); }));

window.TONEARM_PREVIEW?.({ library, player });
try { await library.open(); draw(); if (library.waiting.length && navigator.onLine) fetchWaiting(); } catch { $('view').innerHTML = empty("Tonearm can't open its storage", 'Private browsing blocks it. Open Tonearm in a normal tab or from your Home Screen.'); }
if ('serviceWorker' in navigator && !window.TONEARM_PREVIEW) navigator.serviceWorker.register('sw.js');
