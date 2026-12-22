#!/usr/bin/env node
import { readFileSync, existsSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { open, copyFile, utimes, mkdir, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { inspect, fix, shapeName, parseShape } from '../src/index.js';

const HELP = `
  twobytes: fix a video's labels without re-encoding it

  twobytes <files>        Fix HEVC files that will not open on a Mac or iPhone
    --turn <degrees>      Also turn the picture clockwise: 90, 180 or 270
    --shape <w:h>         Also set the shape: 16:9, 4:3, 2.39 and so on
    --web                 Also move the index to the front, so web pages can play it at once
    --check               Only say what is wrong
    --out <folder>        Where to put the fixed copies
    --in-place            Change the original file instead of making a copy

  Fixed copies are saved next to the original as name-fixed.mp4.
  Exit codes: 0 fine or fixed, 1 --check found a fault, 2 something went wrong
`;
const color = (n) => (s) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${n}m${s}\x1b[0m` : s);
const red = color(31), green = color(32), dim = color(2), bold = color(1);
const clean = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
const n = (x) => x.toLocaleString('en-GB');

async function writeAll(h, bytes, at) { for (let p = 0; p < bytes.length;) p += (await h.write(bytes, p, bytes.length - p, at + p)).bytesWritten; }

/** A Mac can copy a file of any size at once, without using more disk, but Node does not ask it to. */
async function copy(from, to) {
  if (existsSync(to)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
  if (process.platform === 'darwin' && !from.startsWith('-') && spawnSync('/bin/cp', ['-c', from, to]).status === 0) return;
  await copyFile(from, to, constants.COPYFILE_FICLONE);
}

/** Only the header changes, so copy the file whole and write over the few bytes that differ. */
async function save(path, target, file, r) {
  if (!r.grew && !r.moved) {
    if (target !== path) await copy(path, target);
    const h = await open(target, 'r+');
    try { for (const c of r.changed) await writeAll(h, Uint8Array.from(c.now), c.at); } finally { await h.close(); }
    return;
  }
  const h = await open(target, 'wx');
  try {
    let at = 0;
    for (const p of r.parts) {
      if (p instanceof Uint8Array) { await writeAll(h, p, at); at += p.length; continue; }
      for (let q = p.from; q < p.to;) { const piece = await file.read(q, Math.min(8e6, p.to - q)); await writeAll(h, piece, at); q += piece.length; at += piece.length; }
    }
  } catch (e) { await h.close(); await rm(target, { force: true }); throw e; }
  await h.close();
}

async function one(path, o) {
  const h = await open(path, 'r');
  try {
    const stat = await h.stat();
    if (stat.isDirectory()) throw new Error('This is a folder. Give the files inside it.');
    const file = { size: stat.size, read: async (at, len) => {
      const b = new Uint8Array(Math.max(0, Math.min(len, stat.size - at)));
      for (let p = 0; p < b.length;) { const { bytesRead } = await h.read(b, p, b.length - p, at + p); if (!bytesRead) throw new Error('The file ended early.'); p += bytesRead; }
      return b;
    } };
    const i = await inspect(file), label = i.faults.find((f) => f.id === 'label');
    console.log(`\n  ${bold(clean(basename(path)))}  ${dim(`${i.codec} (${i.tag}), ${i.width}×${i.height}, looks ${shapeName(i.shape)}${i.rotation ? `, turned ${i.rotation}°` : ''}`)}`);
    for (const f of i.faults) console.log(`  ${red(f.title + '.')} ${f.detail}`);
    if (i.note) console.log(`  ${i.note}`);
    if (i.late && (o.check || o.web)) console.log(`  Its index is at the end, so on a web page it may be slow to start.${o.web ? '' : ' Use --web to move it to the front.'}`);
    if (o.check) { if (!i.faults.length && !i.note) console.log(`  ${green('Nothing wrong with its labels.')}`); return i.faults.length ? 1 : 0; }
    const r = await fix(file, { turn: Number(o.turn ?? 0), shape: o.shape && parseShape(o.shape), front: o.web });
    if (r.same) { if (!i.faults.length && !i.note) console.log(`  ${green('Nothing to fix.')}`); return 0; }
    if (o['in-place'] && (r.grew || r.moved)) throw new Error(`This fix ${r.moved ? 'moves the index' : 'makes the header longer'}, so it needs a new copy. Leave out --in-place.`);
    const ext = extname(path), target = o['in-place'] ? path : join(o.out ?? dirname(path), `${basename(path, ext)}-fixed${ext}`);
    try { await save(path, target, file, r); } catch (e) { throw e.code === 'EEXIST' ? new Error(`${target} already exists. Move it or use --out.`) : e; }
    await utimes(target, stat.atime, stat.mtime);
    console.log(`  ${green(label ? 'Fixed.' : 'Done.')} ${r.moved ? 'Moved the index to the front' : r.grew ? `Added ${r.grew} bytes to the header` : `Changed ${r.count} of ${n(stat.size)} bytes`}. ${dim(`Saved ${clean(target)}`)}`);
    return 0;
  } finally { await h.close(); }
}

try {
  const { values: o, positionals: files } = parseArgs({ allowPositionals: true, options: {
    turn: { type: 'string' }, shape: { type: 'string' }, check: { type: 'boolean' }, web: { type: 'boolean' }, out: { type: 'string' }, 'in-place': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (o.version) console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  else if (o.help || !files.length) console.log(HELP);
  else {
    if (o.turn && !['0', '90', '180', '270'].includes(o.turn)) throw new Error('--turn takes 90, 180 or 270.');
    if (o.shape) parseShape(o.shape);
    if (o.out && o['in-place']) throw new Error('Use --out or --in-place, not both.');
    if (o.out) await mkdir(o.out, { recursive: true });
    let code = 0;
    for (const f of files) {
      try { code = Math.max(code, await one(f, o)); }
      catch (e) { code = 2; console.error(`\n  ${bold(clean(basename(f)))}\n  ${red(e.code === 'ENOENT' ? 'No such file.' : clean(e.message))}`); }
    }
    console.log('');
    process.exitCode = code;
  }
} catch (e) { console.error(`\n  Error: ${clean(e.message)}\n`); process.exitCode = 2; }
