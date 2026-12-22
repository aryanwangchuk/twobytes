import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect, fix, parseShape, shapeName } from '../src/index.js';

const load = (f) => new Uint8Array(readFileSync(new URL(`files/${f}`, import.meta.url)));
const as = (b) => ({ size: b.length, read: async (at, n) => b.slice(at, at + n) });
const apply = async (b, o) => { const r = await fix(as(b), o); return { r, out: Uint8Array.from(Buffer.concat(r.parts.map((p) => (p instanceof Uint8Array ? p : b.subarray(p.from, p.to))))) }; };
const text = (b) => Buffer.from(b).toString('latin1');
/** The picture data, as the index points at it. */
const firstFrame = (b) => { const s = Buffer.from(b), at = s.readUInt32BE(s.indexOf('stco') + 12), z = s.indexOf('stsz'), len = s.readUInt32BE(z + 8) || s.readUInt32BE(z + 16); return s.subarray(at, at + len).toString('hex'); };

test('a wrong HEVC label is found and fixed by changing two bytes', async () => {
  for (const f of ['hev1.mp4', 'pieces.mp4']) {
    const b = load(f), i = await inspect(as(b));
    assert.deepEqual(i.faults.map((x) => x.id), ['label']);
    const { r, out } = await apply(b);
    assert.equal(r.count, 2); assert.equal(out.length, b.length);
    assert.equal(out.filter((x, k) => x !== b[k]).length, 2);
    assert.deepEqual((await inspect(as(out))).faults, []);
    assert.equal((await apply(out)).r.same, true);
  }
});
test('missing decoder settings are copied from the picture into the header', async () => {
  const b = load('no-settings.mp4'), { r, out } = await apply(b);
  assert.ok(r.grew > 50); assert.equal(out.length, b.length + r.grew);
  assert.equal(firstFrame(out), firstFrame(b));
  const again = await apply(out); assert.equal(again.r.same, true);
});
test('a longer header before the picture keeps the index right', async () => {
  // Without its pasp box this file has to grow, and its header comes first.
  const b = load('h264.mp4'), p = text(b).indexOf('pasp'); b[p] = 0x78;
  const { r, out } = await apply(b, { shape: [4, 3] });
  assert.equal(r.grew, 16); assert.ok(text(out).indexOf('moov') < text(out).indexOf('mdat'));
  assert.equal(firstFrame(out), firstFrame(b)); assert.equal(shapeName((await inspect(as(out))).shape), '4:3');
});
test('turns add up and come back to the start', async () => {
  let b = load('h264.mp4'); const first = b;
  for (const want of [90, 180, 270, 0]) { b = (await apply(b, { turn: 90 })).out; const i = await inspect(as(b)); assert.equal(i.rotation, want); assert.equal(shapeName(i.shape), want % 180 ? '9:16' : '16:9'); }
  assert.deepEqual(b, first);
  assert.deepEqual((await apply(b, { turn: 270 })).out, (await apply((await apply(b, { turn: 180 })).out, { turn: 90 })).out);
});
test('the shape is how it looks on screen, whichever way it is turned', async () => {
  for (const f of ['h264.mp4', 'hev1.mp4', 'wide.mov']) for (const turn of [0, 90, 180, 270]) for (const s of [[4, 3], [9, 16], [239, 100]]) {
    const { out } = await apply(load(f), { turn, shape: s }), i = await inspect(as(out));
    assert.ok(Math.abs(i.shape / (s[0] / s[1]) - 1) < 0.001, `${f} ${turn} ${s} ${i.shape}`); assert.equal(i.rotation, turn); assert.deepEqual(i.faults, []);
  }
});
test('files with nothing wrong are left alone', async () => {
  for (const f of ['h264.mp4', 'wide.mov']) { const b = load(f); assert.deepEqual((await inspect(as(b))).faults, []); assert.equal((await apply(b)).r.same, true); }
  assert.equal(shapeName((await inspect(as(load('wide.mov')))).shape), '2.39:1');
});
test('files it cannot fix say why', async () => {
  const b = load('h264.mp4');
  await assert.rejects(inspect(as(new Uint8Array(0))), /not an MP4/);
  await assert.rejects(inspect(as(Uint8Array.from({ length: 64 }, () => 7))), /not an MP4/);
  await assert.rejects(inspect(as(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, ...Array(60).fill(0)]))), /MKV/);
  await assert.rejects(inspect(as(b.slice(0, 200))), /end of this file is missing/);
  const cut = load('no-settings.mp4'); await assert.rejects(inspect(as(cut.slice(0, text(cut).indexOf('moov') - 4))), /no index/);
});
test('damaged headers never hang or crash the reader', async () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (const f of ['h264.mp4', 'no-settings.mp4', 'pieces.mp4', 'wide.mov']) for (let k = 0; k < 400; k++) {
    const b = load(f); for (let j = 0; j < 1 + rnd(6); j++) b[rnd(b.length)] = rnd(256);
    try { await inspect(as(b)); await apply(b, { turn: 90, shape: [4, 3] }); } catch (e) { assert.equal(e.constructor.name, 'NotFixable', `${f} ${k}: ${e.stack}`); }
  }
});
test('shapes are read the usual ways', () => {
  assert.deepEqual(parseShape('16:9'), [16, 9]); assert.deepEqual(parseShape('2.39'), [2.39, 1]); assert.deepEqual(parseShape('4x3'), [4, 3]);
  for (const bad of ['', 'wide', '0:1', '100:1']) assert.throws(() => parseShape(bad));
});
test('the command saves a copy, keeps the original and its date, and never overwrites', () => {
  const dir = mkdtempSync(join(tmpdir(), 'twobytes-')), f = join(dir, 'a.mp4'), bin = new URL('../bin/twobytes.js', import.meta.url).pathname;
  const run = (...a) => spawnSync(process.execPath, [bin, ...a], { encoding: 'utf8' });
  writeFileSync(f, load('hev1.mp4'));
  assert.equal(run('--check', f).status, 1);
  const r = run(f); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Changed 2 of 5,131 bytes/);
  assert.deepEqual(new Uint8Array(readFileSync(f)), load('hev1.mp4')); assert.equal(run('--check', join(dir, 'a-fixed.mp4')).status, 0);
  assert.equal(Math.round(statSync(join(dir, 'a-fixed.mp4')).mtimeMs / 1000), Math.round(statSync(f).mtimeMs / 1000));
  const twice = run(f); assert.equal(twice.status, 2); assert.match(twice.stderr, /already exists/);
  assert.equal(run('--in-place', f).status, 0); assert.deepEqual(readFileSync(f), readFileSync(join(dir, 'a-fixed.mp4')));
  assert.equal(run('--turn', '45', f).status, 2); assert.equal(run(join(dir, 'none.mp4')).status, 2);
});

test('the index moves to the front and still points at the same picture', async () => {
  for (const f of ['hev1.mp4', 'no-settings.mp4']) {
    const b = Buffer.from(load(f)), at = b.indexOf('moov') - 4, len = b.readUInt32BE(at), ftyp = b.readUInt32BE(0);
    // Put the index last, as a camera does.
    const moov = Buffer.from(b.subarray(at, at + len)), k = moov.indexOf('stco'), early = at < b.indexOf('mdat');
    if (early) for (let i = 0; i < moov.readUInt32BE(k + 8); i++) moov.writeUInt32BE(moov.readUInt32BE(k + 12 + 4 * i) - len, k + 12 + 4 * i);
    const late = new Uint8Array(Buffer.concat([b.subarray(0, at), b.subarray(at + len), moov]));
    assert.equal((await inspect(as(late))).late, true); assert.equal(firstFrame(late), firstFrame(b));
    const { r, out } = await apply(late, { front: true });
    assert.equal(r.moved, true); assert.equal(out.length, late.length + r.grew); assert.equal(Buffer.from(out).indexOf('moov') - 4, ftyp);
    assert.equal(firstFrame(out), firstFrame(b)); assert.equal((await inspect(as(out))).late, false);
    assert.equal((await apply(out, { front: true })).r.same, true);
    assert.ok(!(await apply(late)).r.moved);
  }
});
