import test from 'node:test';
import assert from 'node:assert/strict';
import { asDownload, clean, isFree, keyOf, merge, pack, snapshot, unpack } from '../sync.js';

const song = (id, more = {}) => ({ id, added: 10, favourite: false, title: id, artist: 'A', album: 'B', origin: `${id}.mp3:1`, ...more });
const device = (tracks = [], playlists = [], gone = {}, waiting = []) => snapshot({ tracks, playlists, gone, waiting });
const titles = m => m.songs.map(s => s.title).sort();

test('each device ends up with the songs of both, whichever goes first', () => {
  const a = device([song('x')]), b = device([song('y')]);
  assert.deepEqual(titles(merge(a, b)), ['x', 'y']);
  assert.deepEqual(titles(merge(b, a)), ['x', 'y']);
});
test('a song added separately on both devices appears once and keeps its own id', () => {
  const m = merge(device([song('x')]), device([song('q', { origin: 'x.mp3:1', favourite: true })]));
  assert.equal(m.songs.length, 1);
  assert.equal(m.songs[0].id, 'x');
  assert.equal(m.songs[0].favourite, true);
});
test('the newest change wins', () => {
  const old = device([song('x', { updated: 20, title: 'Old', favourite: true })]), recent = device([song('x', { updated: 30, title: 'New' })]);
  for (const m of [merge(old, recent), merge(recent, old)]) { assert.equal(m.songs[0].title, 'New'); assert.equal(m.songs[0].favourite, false); }
});
test('a deleted song stays deleted, unless it was added again later', () => {
  const kept = device([song('x')], [{ id: 'p', name: 'P', made: 5, ids: ['x'] }]), removed = device([], [], { 'x.mp3:1': 50 });
  for (const m of [merge(kept, removed), merge(removed, kept)]) { assert.equal(m.songs.length, 0); assert.deepEqual(m.playlists[0].keys, []); }
  assert.equal(merge(device([song('x', { added: 60 })]), removed).songs.length, 1);
});
test('playlists follow songs whose ids differ, and deletions carry over', () => {
  const list = { id: 'p', name: 'P', made: 5, ids: ['q'] };
  const m = merge(device([song('x')]), device([song('q', { origin: 'x.mp3:1' })], [list]));
  assert.deepEqual(m.playlists[0].keys, ['x.mp3:1']);
  assert.equal(merge(device([], [list]), device([], [], { p: 9 })).playlists.length, 0);
  assert.equal(merge(device([], [{ ...list, updated: 12 }]), device([], [], { p: 9 })).playlists.length, 1);
});
test('songs still waiting for their file are passed on but not counted as held', () => {
  const s = device([song('x')], [], {}, [song('w')]);
  assert.equal(s.songs.length, 2);
  assert.deepEqual(s.held, ['x.mp3:1']);
});
test('the transfer file gives back exactly what went in', async () => {
  const t = song('é', { id: 'x', art: 'c1' }), cover = new Blob(['cover'], { type: 'image/jpeg' });
  const file = pack(device([t]), [{ key: keyOf(t), blob: new Blob(['music'], { type: 'audio/mpeg' }), art: 'c1', cover }]);
  const { theirs, files, covers } = await unpack(file);
  assert.equal(theirs.songs[0].title, 'é');
  assert.equal(await files.get(keyOf(t)).text(), 'music');
  assert.equal(files.get(keyOf(t)).type, 'audio/mpeg');
  assert.equal(await covers.get('c1').text(), 'cover');
  await assert.rejects(unpack(file.slice(0, file.size - 3)), /incomplete/);
  await assert.rejects(unpack(new Blob(['ID3 some other file'])), /not-tonearm/);
});
test('nothing unsafe gets in from a changed file', () => {
  const c = clean({ songs: [song('"><b>'), song('ok', { licence: 'javascript:x', art: '"', added: 'z' }), null], playlists: [{ id: '<' }], gone: { a: 'x' } });
  assert.equal(c.songs.length, 1);
  assert.equal(c.songs[0].licence, undefined);
  assert.equal(c.songs[0].art, undefined);
  assert.equal(c.songs[0].added, 0);
  assert.equal(c.playlists.length, 0);
});
test('free songs can be fetched again from the Internet Archive', () => {
  const t = song('f', { origin: undefined, source: 'alb/d/s.mp3', albumId: 'alb' });
  assert.ok(isFree(t));
  assert.equal(asDownload(t).file, 'd/s.mp3');
  assert.equal(isFree(song('x')), false);
});

test('albums you made travel without songs, and stay deleted', () => {
  const lib = (albums, gone = {}) => snapshot({ tracks: [], waiting: [], playlists: [], albums, gone });
  const names = (a, b) => merge(a, b).albums.map(x => x.name).sort();
  assert.deepEqual(names(lib([{ name: 'Mine', made: 1 }]), lib([{ name: 'Yours', made: 2 }])), ['Mine', 'Yours']);
  assert.deepEqual(names(lib([{ name: 'mix', made: 1 }]), lib([{ name: 'MIX', made: 2 }])), ['MIX']);
  assert.deepEqual(names(lib([{ name: 'Old', made: 1 }]), lib([], { 'album:old': 5 })), []);
  assert.deepEqual(names(lib([{ name: 'Old', made: 9 }]), lib([], { 'album:old': 5 })), ['Old']);
  const { albums, ...older } = lib([]); // A file from a version without albums.
  assert.deepEqual(names(lib([{ name: 'Mine', made: 1 }]), clean(older)), ['Mine']);
  assert.deepEqual(clean({ albums: [{ name: 'A', made: 3 }, { name: 4 }, null] }).albums, [{ name: 'A', made: 3 }]);
});
