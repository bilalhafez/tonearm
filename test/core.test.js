import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue, findSongs, mainWords, albums, clock, licenceName, matching, parseSearch, parseTime, parseTracks, saveURL, searchURL, searchWords, webAddress } from '../core.js';

const ids = ['a', 'b', 'c', 'd', 'e'];
const order = q => q.entries.map(e => e.trackId).join('');
const started = (at = 0, list = ids) => { const q = new Queue(); q.start(list, at); return q; };

test('plays in order, then stops', () => {
  const q = started(3);
  assert.equal(q.advance(true), true);
  assert.equal(q.current.trackId, 'e');
  assert.equal(q.peek(), undefined);
  assert.equal(q.advance(true), false);
});
test('repeat all wraps, repeat one only applies when a song ends by itself', () => {
  const q = started(4);
  q.repeat = 'all';
  assert.equal(q.peek().trackId, 'a');
  q.advance(true); assert.equal(q.current.trackId, 'a');
  q.back(); assert.equal(q.current.trackId, 'e');
  q.repeat = 'one';
  q.advance(true); assert.equal(q.current.trackId, 'e');
  q.advance(false); assert.equal(q.current.trackId, 'a');
});
test('shuffle keeps the current song and can be undone', () => {
  const q = started(2);
  q.toggleShuffle();
  assert.equal(q.current.trackId, 'c');
  assert.equal(new Set(q.entries.map(e => e.trackId)).size, 5);
  q.advance(true);
  const playing = q.current.trackId;
  q.toggleShuffle();
  assert.equal(order(q), 'abcde');
  assert.equal(q.current.trackId, playing);
});
test('play next, add to queue and remove', () => {
  const q = started(1, ['a', 'b', 'c']);
  q.add(['y'], false); q.add(['x'], true);
  assert.equal(order(q), 'abxcy');
  q.removeEntry(q.upNext[0].id);
  assert.equal(order(q), 'abcy');
  q.removeEntry(q.current.id);
  assert.equal(order(q), 'abcy');
});
test('removing deleted songs keeps the place', () => {
  const q = started(3);
  assert.equal(q.removeTrack('b'), false);
  assert.equal(q.current.trackId, 'd');
  assert.equal(q.removeTrack('d'), true);
  assert.equal(q.current.trackId, 'e');
  ['a', 'c', 'e'].forEach(id => q.removeTrack(id));
  assert.equal(q.current, undefined);
});
test('adding to an empty queue', () => { const q = new Queue(); q.add(['a'], true); assert.equal(q.current.trackId, 'a'); });

test('search text cannot change the query', () => {
  assert.deepEqual(searchWords('AC/DC "live") OR (x'), ['ac', 'dc', 'live', 'x']);
  const q = new URL(searchURL(searchWords('sun & moon'), 'jazz', 2)).searchParams.get('q');
  assert.match(q, /title:\(sun AND moon\)/);
  assert.match(q, /licenseurl:/);
});
test('search results come as text, numbers or lists', () => {
  const [one, two] = parseSearch({ response: { docs: [{ identifier: 'a', title: 'One', creator: ['X', 'Y'], year: 2009 }, { identifier: 'b' }] } });
  assert.equal(one.artist, 'X, Y'); assert.equal(one.year, '2009'); assert.equal(two.title, 'b');
});
test('takes the best MP3 of each song', () => {
  const tracks = parseTracks({ files: [
    { name: '02 Two.flac', format: 'Flac', title: 'Two', track: '2/2', length: '61.5' }, { name: '02 Two.mp3', format: 'VBR MP3', size: '2000' },
    { name: '02 Two_64kb.mp3', format: '64Kbps MP3' }, { name: '01_One.mp3', format: '128Kbps MP3', track: '01', length: '4:05', creator: 'Guest' }, { name: 'c.jpg' }] },
  { id: 'demo', title: 'Demo', artist: 'Band' });
  assert.deepEqual(tracks.map(t => [t.file, t.title, t.artist, t.number, t.duration]), [['01_One.mp3', '01 One', 'Guest', 1, 245], ['02 Two.mp3', 'Two', 'Band', 2, 61.5]]);
  assert.equal(saveURL('demo', 'a b/c#1.mp3'), 'https://archive.org/cors/demo/a%20b/c%231.mp3');
  assert.deepEqual(parseTracks({}, { id: 'x' }), []);
});
test('albums, search and small text', () => {
  const s = (title, artist, album, number) => ({ title, artist, album, number });
  const [mix] = albums([s('b', 'X', 'Mix', 2), s('a', 'Y', 'mix', 1), s('c', 'X', 'Solo')]);
  assert.equal(mix.artist, 'Various artists'); assert.equal(mix.tracks[0].title, 'a');
  assert.equal(matching([s('Halo', 'Beyoncé', 'I'), s('Hello', 'Adele', '25')], 'beyonce halo').length, 1);
  assert.equal(clock(3725), '1:02:05'); assert.equal(clock(NaN), '0:00'); assert.equal(parseTime('1:02:03'), 3723); assert.equal(parseTime('x'), 0);
  assert.equal(licenceName('http://creativecommons.org/licenses/by-nc-sa/3.0/'), 'CC BY-NC-SA 3.0');
});
test('finds songs by name', () => {
  const s = (title, artist, albumId = title) => ({ title, artist, albumId });
  const list = [s('Jessica ti amo and Euphor R@MIX!!', 'Ignazio Vinciguerra'), s('Gratis', 'Tiamo'), s('Ti amo', 'Someone'), s('April Showers', 'ProleteR', 'x'), ...['A', 'B', 'C', 'D'].map(t => s(t, 'ProleteR', 'x'))];
  const find = typed => findSongs(list, searchWords(typed)).map(t => t.title);
  assert.deepEqual(find('ti amo remix'), ['Jessica ti amo and Euphor R@MIX!!', 'Ti amo']);
  assert.deepEqual(find('proleter april'), ['April Showers']);
  assert.equal(find('proleter').length, 3);
  assert.deepEqual(mainWords(['remix']), ['remix']);
});
test('album titles drop a repeated artist name', () => {
  assert.equal(parseSearch({ response: { docs: [{ identifier: 'j', title: 'Ann - Blue', creator: 'Ann' }] } })[0].title, 'Blue');
});
test('web addresses', () => {
  assert.equal(webAddress(' example.org/music '), 'https://example.org/music');
  assert.equal(webAddress('http://a.example.org:8080/x'), 'http://a.example.org:8080/x');
  assert.equal(webAddress('example.org:8080'), 'https://example.org:8080/');
  for (const bad of ['', 'hello', 'javascript:alert(1)', 'data:text/html,x', 'https://', 'file:///a.b', 'two words.org']) assert.equal(webAddress(bad), '', bad);
});
