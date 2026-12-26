// Reads title, artist, album, track number and cover from MP3, M4A and FLAC files.

const latin = new TextDecoder('windows-1252'), utf8 = new TextDecoder('utf-8');
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const clean = s => s.replace(/\0+$/, '').split('\0')[0].trim();

export function readTags(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  try {
    if (ascii(bytes, 0, 3) === 'ID3') return id3(bytes, view);
    if (ascii(bytes, 0, 4) === 'fLaC') return flac(bytes, view);
    if (ascii(bytes, 4, 4) === 'ftyp') return mp4(bytes, view);
  } catch { /* A damaged tag shouldn't stop the song from being added. */ }
  return {};
}

function id3(b, view) {
  const version = b[3], syncsafe = at => (b[at] << 21) | (b[at + 1] << 14) | (b[at + 2] << 7) | b[at + 3];
  const end = Math.min(10 + syncsafe(6), b.length);
  if (b[5] & 0x80 && version < 4) { // "Unsynchronised" tags have padding bytes to drop first.
    const out = [];
    for (let i = 10; i < end; i++) { out.push(b[i]); if (b[i] === 0xff && b[i + 1] === 0) i++; }
    b = Uint8Array.from([...b.subarray(0, 10), ...out]);
    view = new DataView(b.buffer);
    return frames(b, view, version, b.length, syncsafe);
  }
  return frames(b, view, version, end, syncsafe);
}

function frames(b, view, version, end, syncsafe) {
  const short = version === 2, tags = {};
  const names = short
    ? { TT2: 'title', TP1: 'artist', TAL: 'album', TRK: 'number', PIC: 'art' }
    : { TIT2: 'title', TPE1: 'artist', TALB: 'album', TRCK: 'number', APIC: 'art' };
  let at = 10;
  if (!short && b[5] & 0x40) at += version === 4 ? syncsafe(10) : view.getUint32(10) + 4;
  while (at + (short ? 6 : 10) < end && b[at]) {
    const name = names[ascii(b, at, short ? 3 : 4)];
    const size = short ? (b[at + 3] << 16) | (b[at + 4] << 8) | b[at + 5] : version === 4 ? syncsafe(at + 4) : view.getUint32(at + 4);
    const from = at + (short ? 6 : 10), data = b.subarray(from, Math.min(from + size, end));
    if (name === 'art') tags.art ??= picture(data, short);
    else if (name && !tags[name]) tags[name] = clean(decode(data.subarray(1), data[0]));
    at = from + size;
  }
  if (tags.number) tags.number = parseInt(tags.number) || 0;
  return tags;
}

function decode(data, encoding) {
  if (encoding === 3) return utf8.decode(data);
  if (encoding === 1 || encoding === 2) return new TextDecoder(data[0] === 0xfe || (encoding === 2 && data[0] !== 0xff) ? 'utf-16be' : 'utf-16le').decode(data);
  return latin.decode(data);
}

function picture(data, short) {
  let at = 1, type = 'image/jpeg';
  if (short) at += 3;
  else { const stop = data.indexOf(0, at); type = latin.decode(data.subarray(at, stop)) || type; at = stop + 1; }
  at++; // Kind of picture: front, back and so on.
  if (data[0] === 1 || data[0] === 2) { while (data[at] || data[at + 1]) at += 2; at += 2; }
  else at = data.indexOf(0, at) + 1;
  return new Blob([data.subarray(at)], { type: type.includes('/') ? type : 'image/jpeg' });
}

function flac(b, view) {
  const tags = {};
  for (let at = 4, last = false; !last && at + 4 <= b.length;) {
    last = !!(b[at] & 0x80);
    const kind = b[at] & 0x7f, size = view.getUint32(at) & 0xffffff;
    let p = at + 4;
    if (kind === 4) {
      p += 4 + view.getUint32(p, true);
      let count = view.getUint32(p, true); p += 4;
      while (count--) {
        const n = view.getUint32(p, true); p += 4;
        const line = utf8.decode(b.subarray(p, p + n)), cut = line.indexOf('='); p += n;
        const name = { title: 'title', artist: 'artist', album: 'album', tracknumber: 'number' }[line.slice(0, cut).toLowerCase()];
        if (name) tags[name] ??= line.slice(cut + 1).trim();
      }
    } else if (kind === 6) {
      const typeSize = view.getUint32(p + 4), type = ascii(b, p + 8, typeSize);
      p += 8 + typeSize; p += 4 + view.getUint32(p) + 16;
      const n = view.getUint32(p);
      tags.art ??= new Blob([b.subarray(p + 4, p + 4 + n)], { type });
    }
    at += 4 + size;
  }
  if (tags.number) tags.number = parseInt(tags.number) || 0;
  return tags;
}

function mp4(b, view) {
  const find = (from, to, name) => {
    for (let at = from; at + 8 <= to;) {
      let size = view.getUint32(at), head = 8;
      if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; }
      if (size === 0) size = to - at;
      if (size < head) return;
      if (latin.decode(b.subarray(at + 4, at + 8)) === name) return [at + head, Math.min(at + size, to)];
      at += size;
    }
  };
  let box = find(0, b.length, 'moov');
  for (const name of ['udta', 'meta', 'ilst']) box = box && find(box[0] + (name === 'ilst' ? 4 : 0), box[1], name);
  const tags = {};
  if (!box) return tags;
  for (const [atom, name] of [['©nam', 'title'], ['©ART', 'artist'], ['©alb', 'album'], ['trkn', 'number'], ['covr', 'art']]) {
    const item = find(...box, atom), data = item && find(...item, 'data');
    if (!data) continue;
    const value = b.subarray(data[0] + 8, data[1]);
    tags[name] = name === 'number' ? (value[2] << 8) | value[3]
      : name === 'art' ? new Blob([value], { type: value[0] === 0x89 ? 'image/png' : 'image/jpeg' })
        : utf8.decode(value).trim();
  }
  return tags;
}
