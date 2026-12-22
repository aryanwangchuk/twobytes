/*
 * Reads and rewrites the header of an MP4 or MOV file. The picture and sound are never touched.
 * A file is given as { size, read(offset, length) }, so only the header is ever loaded, however large the file is.
 */
const str = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const i32 = (b, i) => (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
const u64 = (b, i) => u32(b, i) * 2 ** 32 + u32(b, i + 4);
const put32 = (b, i, v) => { b[i] = v >>> 24; b[i + 1] = v >>> 16; b[i + 2] = v >>> 8; b[i + 3] = v; };
const put64 = (b, i, v) => { put32(b, i, Math.floor(v / 2 ** 32)); put32(b, i + 4, v % 2 ** 32); };
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

const MAX_HEADER = 512e6;

function* boxes(b, at, end) {
  while (at + 8 <= end) {
    let size = u32(b, at), head = 8;
    if (size === 1) { size = u64(b, at + 8); head = 16; } else if (size === 0) size = end - at;
    if (size < head || at + size > end) return;
    yield { type: str(b, at + 4), at, body: at + head, end: at + size };
    at += size;
  }
}
const find = (b, box, ...path) => {
  let here = box;
  for (const type of path) { here = here && [...boxes(b, here.body, here.end)].find((x) => x.type === type); }
  return here;
};
/** Boxes inside a picture description start after 78 fixed bytes. */
const inside = (b, entry) => [...boxes(b, entry.body + 78, entry.end)];

export class NotFixable extends Error {}

/** Find the header. Returns { moov: Uint8Array, at, fragmented }. */
async function header(file) {
  const first = await file.read(0, 16);
  if (u32(first, 0) === 0x1a45dfa3) throw new NotFixable('This is an MKV or WebM file. Only MP4 and MOV files have this kind of label.');
  if (str(first, 0) === 'RIFF') throw new NotFixable('This is an AVI file. Only MP4 and MOV files have this kind of label.');
  let at = 0, moov = null, fragmented = false, known = 0, data = null, front = 0, loose = false;
  for (let n = 0; at + 8 <= file.size && n < 1e5; n++) {
    const h = await file.read(at, 16);
    let size = u32(h, 0);
    const type = str(h, 4);
    if (size === 1) size = u64(h, 8); else if (size === 0) size = file.size - at;
    if (['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'moof', 'uuid', 'pnot', 'styp', 'sidx', 'meta'].includes(type)) known++;
    if (!known || size < 8) break;
    if (type === 'ftyp' && at === 0) front = size;
    if (type === 'mdat') data ??= at;
    if (type === 'meta') loose = true;
    if (type === 'moov') {
      if (at + size > file.size) throw new NotFixable('The end of this file is missing, so it cannot be read. Copy it again from the original.');
      if (size > MAX_HEADER) throw new NotFixable('The header of this file is too large to be real.');
      moov = { moov: await file.read(at, size), at, late: data !== null };
    }
    // Everything twobytes needs is in the header, so stop once it is clear how the file is laid out.
    if (type === 'moof') { fragmented = true; if (moov) break; }
    at += size;
  }
  if (!known) throw new NotFixable('This is not an MP4 or MOV file.');
  if (!moov) throw new NotFixable('This file has no index, usually because the recording stopped before it was finished. A new label cannot repair that.');
  const root = { body: 0, end: moov.moov.length }, top = find(moov.moov, root, 'moov');
  return { ...moov, front, loose, fragmented: fragmented || !!find(moov.moov, top, 'mvex') };
}

function tracks(b) {
  const moov = find(b, { body: 0, end: b.length }, 'moov');
  return [...boxes(b, moov.body, moov.end)].filter((x) => x.type === 'trak').map((trak) => {
    const hdlr = find(b, trak, 'mdia', 'hdlr'), stbl = find(b, trak, 'mdia', 'minf', 'stbl'), stsd = stbl && find(b, stbl, 'stsd'), tkhd = find(b, trak, 'tkhd');
    return { trak, tkhd, stbl, stsd, kind: hdlr && str(b, hdlr.body + 8), entries: stsd ? [...boxes(b, stsd.body + 8, stsd.end)] : [] };
  });
}
// An attached cover image is also a video track. The film is the largest one that is not a still.
const main = (b) => tracks(b).filter((t) => t.kind === 'vide' && t.tkhd && t.entries.length).sort((x, y) => pixels(b, y) - pixels(b, x))[0];
const pixels = (b, t) => (/^(jpeg|png |mjp)/.test(t.entries[0].type) ? 0 : u16(b, t.entries[0].body + 24) * u16(b, t.entries[0].body + 26) + 1);
const matrixAt = (b, t) => t.tkhd.body + (b[t.tkhd.body] === 1 ? 52 : 40);

const NAMES = { avc1: 'H.264', avc3: 'H.264', hvc1: 'HEVC', hev1: 'HEVC', dvh1: 'Dolby Vision', dvhe: 'Dolby Vision', av01: 'AV1', vp09: 'VP9', vp08: 'VP8', mp4v: 'MPEG-4', jpeg: 'JPEG', apcn: 'ProRes 422', apch: 'ProRes 422 HQ', apcs: 'ProRes 422 LT', apco: 'ProRes 422 Proxy', ap4h: 'ProRes 4444', ap4x: 'ProRes 4444 XQ' };
/** Same picture format, but Apple's software only opens the name on the right. */
const RENAME = { hev1: 'hvc1', dvhe: 'dvh1' };

/** Which of the decoder's settings (VPS, SPS, PPS) an HEVC description holds. */
function settings(b, hvcC) {
  const have = new Set();
  let p = hvcC.body + 23;
  for (let n = b[hvcC.body + 22]; n > 0 && p + 3 <= hvcC.end; n--) {
    const type = b[p] & 63, count = u16(b, p + 1);
    p += 3;
    for (let k = 0; k < count && p + 2 <= hvcC.end; k++) p += 2 + u16(b, p);
    if (count) have.add(type);
  }
  return have;
}
const complete = (b, entry) => { const c = inside(b, entry).find((x) => x.type === 'hvcC'); return !!c && [32, 33, 34].every((t) => settings(b, c).has(t)); };

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function describe(b, t) {
  const e = t.entries[0], m = matrixAt(b, t), width = u16(b, e.body + 24), height = u16(b, e.body + 26);
  const [a, bb, c, d] = [0, 4, 12, 16].map((k) => i32(b, m + k) / 65536);
  const pasp = inside(b, e).find((x) => x.type === 'pasp');
  const par = pasp && u32(b, pasp.body) && u32(b, pasp.body + 4) ? u32(b, pasp.body) / u32(b, pasp.body + 4) : null;
  const tw = u32(b, m + 36) / 65536, th = u32(b, m + 40) / 65536;
  const labelled = tw && th ? tw / th : width / height, pixel = (width / height) * (par ?? 1);
  const rotation = (Math.round(Math.atan2(bb, a) / (Math.PI / 2)) * 90 + 360) % 360;
  const shape = par ? pixel : labelled;
  return {
    tag: e.type, codec: NAMES[e.type] ?? e.type, width, height, rotation, mirrored: a * d - bb * c < 0,
    shape: rotation % 180 ? 1 / shape : shape,
    // Two places hold the shape. When they differ, players disagree about it. A track that only repeats the pixel size is normal in a MOV.
    shapesDisagree: par !== null && Math.abs(pixel / labelled - 1) > 0.05 && !(tw === width && th === height),
  };
}

/** What the file says about itself, and what is wrong with it. */
export async function inspect(file) {
  const { moov, at, fragmented, late } = await header(file);
  const t = main(moov);
  if (!t) throw new NotFixable('There is no picture in this file, only sound or data.');
  const info = { ...describe(moov, t), size: file.size, headerAt: at, fragmented, late: late && !fragmented };
  const faults = [];
  if (t.entries.some((e) => e.type === 'encv')) throw new NotFixable('This file is copy-protected, so it can only be played where it was bought.');
  const bad = t.entries.filter((e) => RENAME[e.type]);
  if (bad.length) {
    const ready = bad.every((e) => complete(moov, e));
    faults.push({ id: 'label', fixable: ready || !fragmented, title: 'Will not open on a Mac, iPhone or iPad', detail: `The picture is ${info.codec}, which Apple devices play, but it is labelled ${bad[0].type}. They only open it under the name ${RENAME[bad[0].type]}.` });
  }
  if (info.shapesDisagree) faults.push({ id: 'shape', fixable: false, title: 'Says two different shapes', detail: 'Some players will show it stretched or squashed. Choose the right shape to settle it.' });
  let note = '';
  if (/^vp0/.test(info.tag)) note = `${info.codec} in an MP4 does not open in QuickTime or on most Apple devices. That needs converting, not a new label.`;
  if (info.tag === 'av01') note = 'AV1 opens only on newer Apple devices. Others need it converted, and a new label will not help.';
  return { ...info, faults, note };
}

/** Add bytes at the end of a picture description, growing every box around it. */
function insert(b, at, extra) {
  const out = new Uint8Array(b.length + extra.length);
  out.set(b.subarray(0, at)); out.set(extra, at); out.set(b.subarray(at), at + extra.length);
  (function grow(from, end) {
    for (const x of boxes(b, from, end)) {
      if (!(x.at < at && at <= x.end)) continue;
      if (u32(b, x.at) === 1) put64(out, x.at + 8, x.end - x.at + extra.length);
      else if (u32(b, x.at) !== 0) put32(out, x.at, x.end - x.at + extra.length);
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(x.type)) grow(x.body, x.end);
      else if (x.type === 'stsd') grow(x.body + 8, x.end);
      return;
    }
  })(0, b.length);
  return out;
}

function setMatrix(b, t, [a, bb, c, d]) {
  const m = matrixAt(b, t), w = u32(b, m + 36) / 65536, h = u32(b, m + 40) / 65536;
  const xs = [0, a * w, c * h, a * w + c * h], ys = [0, bb * w, d * h, bb * w + d * h];
  // Turning about the corner swings the picture out of view, so bring it back.
  [[0, a], [4, bb], [12, c], [16, d], [24, -Math.min(...xs)], [28, -Math.min(...ys)]].forEach(([k, v]) => put32(b, m + k, Math.round(v * 65536)));
}
const getMatrix = (b, t) => [0, 4, 12, 16].map((k) => i32(b, matrixAt(b, t) + k) / 65536);

/** The decoder's settings are sometimes only at the front of the picture data. Copy them into the header. */
async function gatherSettings(file, b, t, entry) {
  const hvcC = inside(b, entry).find((x) => x.type === 'hvcC');
  const co = find(b, t.stbl, 'stco') ?? find(b, t.stbl, 'co64'), sz = find(b, t.stbl, 'stsz');
  if (!hvcC || !co || !sz || !u32(b, co.body + 4)) return null;
  const at = co.type === 'co64' ? u64(b, co.body + 8) : u32(b, co.body + 8), len = u32(b, sz.body + 4) || u32(b, sz.body + 12);
  const s = await file.read(at, Math.min(len, 64e6)), n = (b[hvcC.body + 21] & 3) + 1, sets = new Map();
  for (let p = 0; p + n < s.length;) {
    let size = 0;
    for (let k = 0; k < n; k++) size = size * 256 + s[p + k];
    p += n;
    if (!size || p + size > s.length) break;
    const type = (s[p] >> 1) & 63;
    if (type >= 32 && type <= 34) sets.set(type, [...(sets.get(type) ?? []), s.slice(p, p + size)]);
    p += size;
  }
  if (sets.size < 3) return null;
  const out = [];
  for (const type of [32, 33, 34]) { const list = sets.get(type); out.push(0x80 | type, list.length >> 8, list.length & 255); for (const x of list) out.push(x.length >> 8, x.length & 255, ...x); }
  return { hvcC, bytes: Uint8Array.from(out) };
}

/**
 * Make a corrected header.
 *   label: give HEVC the name Apple's software opens
 *   turn:  90, 180 or 270 degrees clockwise from how it looks now
 *   shape: [16, 9] and so on, as it should look on screen
 *   front: put the index before the picture, so a web page can start playing at once
 * Returns { parts, changed, grew }. Parts are, in order, pieces of the original ({ from, to }) and new bytes.
 */
export async function fix(file, { label = true, turn = 0, shape = null, front = false } = {}) {
  const { moov: old, at, fragmented, late, front: start, loose } = await header(file);
  let b = old.slice(), t = main(b);
  if (!t) throw new NotFixable('There is no picture in this file.');
  const grow = (where, extra) => {
    if (fragmented) throw new NotFixable('This file is stored in pieces for streaming, and its header has no room for this change.');
    b = insert(b, where, extra); t = main(b);
  };
  if (label) for (let i = 0; i < t.entries.length; i++) {
    const to = RENAME[t.entries[i].type];
    if (!to) continue;
    if (!complete(b, t.entries[i])) {
      const found = fragmented ? null : await gatherSettings(file, b, t, t.entries[i]);
      if (!found || i > 0) throw new NotFixable('The label is wrong, but this file also lacks the settings a decoder needs, so a new label alone would not make it play.');
      b[found.hvcC.body + 22] = 0;
      // Anything already listed is replaced by the full set from the picture data.
      const spare = found.hvcC.end - (found.hvcC.body + 23);
      if (spare) throw new NotFixable('This file lists only some of the settings a decoder needs, so a new label alone would not make it play.');
      grow(found.hvcC.end, found.bytes);
      b[found.hvcC.body + 22] = 3;
      put32(b, found.hvcC.at, found.hvcC.end - found.hvcC.at + found.bytes.length);
    }
    b.set(bytes(to), t.entries[i].at + 4);
  }
  if (shape) {
    const sideways = (describe(b, t).rotation + turn) % 180 !== 0;
    const [w, h] = sideways ? [shape[1], shape[0]] : shape;
    for (let i = 0; i < t.entries.length; i++) {
      const e = t.entries[i], cw = u16(b, e.body + 24), ch = u16(b, e.body + 26);
      let [n, d] = [Math.round(w * ch * 1000), Math.round(h * cw * 1000)];
      const g = gcd(n, d); n /= g; d /= g;
      const pasp = inside(b, e).find((x) => x.type === 'pasp');
      if (pasp) { put32(b, pasp.body, n); put32(b, pasp.body + 4, d); }
      else if (n !== d) { const box = new Uint8Array(16); put32(box, 0, 16); box.set(bytes('pasp'), 4); put32(box, 8, n); put32(box, 12, d); grow(e.end, box); }
    }
    const e = t.entries[0], m = matrixAt(b, t), ch = u16(b, e.body + 26);
    put32(b, m + 36, Math.round((ch * w / h) * 65536)); put32(b, m + 40, ch * 65536);
    // Files from Apple's own software hold the shape a third time.
    for (const name of ['clef', 'prof']) { const x = find(b, t.trak, 'tapt', name); if (x) { put32(b, x.body + 4, Math.round((ch * w / h) * 65536)); put32(b, x.body + 8, ch * 65536); } }
    setMatrix(b, t, getMatrix(b, t));
  }
  for (let k = ((turn % 360) + 360) % 360; k > 0; k -= 90) { const [a, bb, c, d] = getMatrix(b, t); setMatrix(b, t, [-bb, a, -d, c]); }

  const grew = b.length - old.length, moved = front && late && !fragmented;
  if (moved && loose) throw new NotFixable('This file keeps extra data outside its index, so the index cannot be moved safely.');
  if (grew || moved) {
    // The picture data moved along, so every address pointing past the header moves with it.
    for (const { stbl } of tracks(b)) for (const x of stbl ? boxes(b, stbl.body, stbl.end) : []) {
      if (x.type !== 'stco' && x.type !== 'co64') continue;
      const wide = x.type === 'co64' ? 8 : 4;
      for (let i = 0, p = x.body + 8; i < u32(b, x.body + 4) && p + wide <= x.end; i++, p += wide) {
        const v = wide === 8 ? u64(b, p) : u32(b, p);
        // With the index in front, everything it passed moves back by its length.
        const by = v >= at ? grew : moved && v >= start ? b.length : 0;
        if (!by) continue;
        if (wide === 4 && v + by > 0xffffffff) throw new NotFixable('This file is too large for its own index to hold the change.');
        if (wide === 8) put64(b, p, v + by); else put32(b, p, v + by);
      }
    }
  }
  const changed = [];
  if (!grew && !moved) for (let i = 0; i < b.length; i++) if (b[i] !== old[i]) {
    const last = changed[changed.length - 1];
    if (last && last.at + last.now.length === at + i) { last.was.push(old[i]); last.now.push(b[i]); } else changed.push({ at: at + i, was: [old[i]], now: [b[i]] });
  }
  const same = !grew && !moved && !changed.length, rest = { from: at + old.length, to: file.size };
  return { same, grew, moved, changed, count: grew || moved ? null : changed.reduce((n, c) => n + c.now.length, 0), parts: moved ? [{ from: 0, to: start }, b, { from: start, to: at }, rest] : [{ from: 0, to: at }, b, rest] };
}
