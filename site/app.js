import { inspect, fix, shapeName, SHAPES } from '../src/index.js';
import { sample } from './sample.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const reader = (file) => ({ size: file.size, read: async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer()) });
const n = (x) => x.toLocaleString();

async function add(file) {
  const card = el('div', { className: 'card film' });
  $('films').prepend(card);
  let info;
  try { info = await inspect(reader(file)); } catch (e) {
    card.classList.remove('film');
    card.append(el('p', { className: 'soft name', textContent: file.name, style: 'margin:0 0 6px' }), el('p', { className: 'removed', textContent: e.name === 'NotReadableError' ? 'This file could not be read.' : e.message, style: 'margin:0' }));
    return card;
  }
  const label = info.faults.find((f) => f.id === 'label'), other = info.faults.find((f) => f !== label);
  const stage = el('div', { className: 'stage' }), title = el('h2'), detail = el('p', { className: 'soft' }), small = el('p', { className: 'soft small' });
  const save = el('button', { className: 'main', textContent: 'Save the fixed video' });
  const shape = el('select', {}, el('option', { value: '', textContent: `As it is (${shapeName(info.shape)})` }), ...SHAPES.map(([name, w, h]) => el('option', { value: `${w}:${h}`, textContent: name })));
  const web = el('input', { type: 'checkbox' });
  web.onchange = () => draw();
  let turn = 0, url, turnNow = 0;
  const turnBy = (d) => { turn = (turn + d + 360) % 360; draw(); };
  const left = el('button', { textContent: 'Left', ariaLabel: 'Turn left' }), right = el('button', { textContent: 'Right', ariaLabel: 'Turn right' });
  left.onclick = () => turnBy(270); right.onclick = () => turnBy(90); shape.onchange = () => draw();
  card.append(stage, el('div', {}, el('p', { className: 'soft name', textContent: `${file.name}, ${info.codec}` }), title, detail,
    el('div', { className: 'rows' }, el('div', {}, 'Turn', el('span', {}, left, right)), el('label', { style: 'display:contents' }, el('div', {}, 'Shape', shape)),
    info.late ? el('label', { style: 'display:contents' }, el('div', {}, 'Start sooner on web pages', web)) : ''), save, small));

  async function draw() {
    const mine = ++turnNow, chosen = shape.value ? shape.value.split(':').map(Number) : null;
    let r, problem = '';
    try { r = await fix(reader(file), { turn, shape: chosen, front: web.checked }); } catch (e) { problem = e.message; }
    if (mine !== turnNow) return;
    const changed = r && !r.same;
    title.textContent = label ? label.title : other ? other.title : changed ? 'Ready to save' : info.note ? 'Not a label problem' : 'Nothing wrong with its labels';
    title.className = label || other ? 'removed' : '';
    detail.textContent = problem || (label ?? other)?.detail || info.note || (changed ? 'The new copy will play the way you see it here.' : 'If it plays sideways or stretched, set it right below.');
    save.disabled = !changed;
    save.textContent = changed ? (label ? 'Save the fixed video' : 'Save the new copy') : 'Nothing to save yet';
    small.textContent = changed ? (r.moved ? 'Moves the index to the front of the file, so a page can start playing it at once. The picture and sound stay the same.' : r.grew ? `Adds ${r.grew} bytes to the header. The picture and sound stay the same.` : `Changes ${r.count} of ${n(file.size)} bytes. The picture and sound stay the same.`) : '';
    // The pieces of the original are only pointed at, so even a very large file is ready at once.
    const out = r ? new Blob(r.parts.map((p) => (p instanceof Uint8Array ? p : file.slice(p.from, p.to))), { type: /\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4' }) : file;
    const old = url; url = URL.createObjectURL(out);
    const video = el('video', { muted: true, playsInline: true, controls: true, preload: 'auto', src: url });
    video.onerror = () => { if (mine === turnNow) stage.replaceChildren(el('p', { textContent: 'This browser cannot preview the video. The saved copy is not affected.' })); };
    stage.replaceChildren(video);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 60000);
    save.onclick = () => { el('a', { href: url, download: file.name.replace(/(\.[^.]*)?$/, (x) => `-fixed${x || '.mp4'}`) }).click(); };
  }
  await draw();
  return card;
}

async function take(files) {
  let card;
  for (const f of [...files].reverse()) card = await add(f);
  card?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
const input = $('well').querySelector('input');
input.onchange = async () => { await take(input.files); input.value = ''; };
$('try').onclick = () => { $('try').parentElement.hidden = true; take([new File([Uint8Array.from(atob(sample), (c) => c.charCodeAt(0))], 'broken-example.mp4')]); };
let depth = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('well').classList.add('over'); });
addEventListener('dragleave', () => { if (!--depth) $('well').classList.remove('over'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('well').classList.remove('over'); if (e.dataTransfer.files.length) take(e.dataTransfer.files); });
