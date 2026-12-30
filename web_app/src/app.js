'use strict';
const $ = id => document.getElementById(id), clamp = SC.clamp;
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  e.append(...kids.filter(k => k !== null && k !== undefined)); return e;
};
const fmt = (v, d = 3) => String(+(+v).toFixed(d));
const dur = s => s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
function toast(msg, bad) { const t = el('div', { className: 'toast' + (bad ? ' bad' : '') }, msg); $('toasts').append(t); setTimeout(() => t.remove(), bad ? 9000 : 4500); }
const logLines = [];
function log(m) { logLines.push(new Date().toLocaleTimeString() + '  ' + m); if (logLines.length > 300) logLines.shift(); const b = $('log'); if (b) { b.textContent = logLines.join('\n'); b.scrollTop = 1e6; } }
const download = (name, blob) => { const a = el('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const pickFile = accept => new Promise(res => { const i = el('input', { type: 'file', accept }); i.onchange = () => res(i.files[0]); i.click(); });
const safeName = s => s.replace(/[^\w\-. ]+/g, '_').trim() || 'steelcolor';

// ------------------------------------------------------------------ saved state
const KEY = 'steelcolor1';
let S;
{
  let o = {};
  try { o = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* start fresh */ }
  S = { page: 'create', open: { image: true, color: true, g1: true }, step: 'g1', machineId: 'gm100', machine: {}, practice: false, set: {}, black: {}, grid: {}, grids: [], library: [], colorsId: 'starter', edits: {}, lens: {}, ...o };
  if (!SC.MACHINES[S.machineId]) S.machineId = 'gm100';
  S.set = { ...SC.IMAGE_DEFAULTS, ...S.set }; S.set.cx = +S.set.cx || 0;
  S.grid = { ...SC.MACHINES[S.machineId].grid, ...S.grid }; S.black = { ...SC.MACHINES[S.machineId].black, ...S.black };
}
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Your browser is not saving settings: its storage for this page is full or blocked.', true); } }, 250); }
const M = () => ({ ...SC.MACHINES[S.machineId], ...S.machine[S.machineId] });
const TICK = () => M().tickKhz;
const starter = { ...DATA.starter, id: 'starter', points: DATA.starter.points.map(p => ({ ...p, f: SC.realFreq(p.f, SC.MACHINES.gm100.tickKhz) })) };
const colorSets = () => [starter, ...S.library];
const colors = () => colorSets().find(c => c.id === S.colorsId) || starter;

// ------------------------------------------------------------------ background workers
const workerMain = () => {
  const P = new SC.Pipeline(); let photo = null;
  self.onmessage = e => {
    const { id, op, a } = e.data;
    try {
      let r;
      if (op === 'image') P.setImage(a.img);
      else if (op === 'run') r = P.run(a.colors, a.tick, a.set, a.fills);
      else if (op === 'region') r = P.region(a.seed, a.tol);
      else if (op === 'photo') photo = a.img;
      else if (op === 'marks') r = SC.detectMarks(photo, a.design);
      else if (op === 'paper') r = SC.samplePaper(photo, a.x, a.y, a.rad);
      else if (op === 'extract') r = SC.extractGrid(photo, a.design, a.marks, a.paper);
      self.postMessage({ id, r });
    } catch (err) { self.postMessage({ id, err: err.message }); }
  };
};
function makeWorker() {
  const w = new Worker(URL.createObjectURL(new Blob([$('engine').textContent, `;(${workerMain})();`], { type: 'text/javascript' })));
  const wait = new Map(); let n = 0;
  w.onmessage = e => { const p = wait.get(e.data.id); wait.delete(e.data.id); e.data.err ? p[1](new Error(e.data.err)) : p[0](e.data.r); };
  w.onerror = e => { for (const p of wait.values()) p[1](new Error(e.message || 'Background worker failed')); wait.clear(); };
  return (op, a, transfer) => new Promise((ok, no) => { wait.set(++n, [ok, no]); w.postMessage({ id: n, op, a }, transfer || []); });
}
const imgWorker = makeWorker(), photoWorker = makeWorker();
// Timers in the page slow down when its tab is hidden; a worker's do not, and marking must keep pace.
const sleep = (() => {
  const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' }))), m = new Map(); let n = 0;
  w.onmessage = e => { m.get(e.data)(); m.delete(e.data); };
  return ms => new Promise(r => { m.set(++n, r); w.postMessage([n, ms]); });
})();

// ------------------------------------------------------------------ controls
// Every number has a text box that the mouse wheel cannot change.
const syncers = [];
function numBox(get, set, o = {}) {
  const i = el('input', { type: 'text', inputMode: 'decimal', 'aria-label': o.label || '' });
  const show = () => { if (document.activeElement !== i) { i.value = o.show ? o.show(get()) : fmt(get(), o.dec ?? 3); i.classList.remove('bad'); } };
  const commit = v => { set(clamp(v, o.min ?? -1e9, o.max ?? 1e9)); };
  i.oninput = () => { const v = parseFloat(i.value.replace(',', '.')); const ok = isFinite(v) && v >= (o.min ?? -1e9) && v <= (o.max ?? 1e9); i.classList.toggle('bad', !ok); if (ok) commit(v); };
  i.onblur = () => { const v = parseFloat(i.value.replace(',', '.')); if (isFinite(v)) commit(v); show(); };
  i.onkeydown = e => { const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (d) { e.preventDefault(); commit(get() + d * (o.step || 1)); i.value = fmt(get(), o.dec ?? 3); } if (e.key === 'Enter') i.blur(); };
  syncers.push(show); show();
  return i;
}
function control(label, get, set, o = {}) {            // label + optional slider + number box
  o.label = label;
  if (o.bounds) syncers.push(() => { if (C.cells && C.row >= 0) [o.min, o.max] = o.bounds(); });
  const box = numBox(get, set, o), sw = o.swatch ? el('i', { className: 'sw' }) : null, row = el('div', { className: 'row' });
  row.append(el('label', {}, label), el('div', { className: 'val' }, sw, box, o.unit || ''));
  if (o.slider !== false) {
    const r = el('input', { type: 'range', min: o.smin ?? o.min, max: o.smax ?? o.max, step: o.step || 1, 'aria-label': label });
    r.oninput = () => { set(+r.value); box.value = o.show ? o.show(get()) : fmt(get(), o.dec ?? 3); box.classList.remove('bad'); };
    r.onchange = () => { r.value = get(); };            // settle on the value really used
    const show = () => { if (o.bounds) { r.min = Math.floor(o.min); r.max = Math.ceil(o.max); } if (document.activeElement !== r) r.value = get(); };
    syncers.push(show); r.value = get(); row.append(r);
  }
  if (sw) { const f = () => { const c = o.swatch(); sw.style.background = c || 'transparent'; }; syncers.push(f); }
  if (o.hint) row.append(el('p', { className: 'hint' }, o.hint));
  return row;
}
function toggle(label, get, set, hint) {
  const i = el('input', { type: 'checkbox', checked: get() });
  i.onchange = () => set(i.checked); syncers.push(() => { i.checked = get(); });
  return el('label', { className: 'tog' }, i, el('span', {}, label, hint ? el('small', {}, hint) : null));
}
function choice(opts, get, set) {
  const d = el('div', { className: 'seg', style: 'margin-top:8px' }), bs = opts.map(([v, t]) => { const b = el('button', { type: 'button' }, t); b.onclick = () => { set(v); }; d.append(b); return [v, b]; });
  const show = () => bs.forEach(([v, b]) => b.setAttribute('aria-pressed', v === get()));
  syncers.push(show); show(); return d;
}
function select(opts, get, set) {                      // opts: () => [[value, text]]
  const s = el('select', {}); let last = '';
  s.onchange = () => set(s.value);
  s.onwheel = e => { if (document.activeElement === s) s.blur(); };
  const show = () => { const o = opts(), k = JSON.stringify(o); if (k !== last) { last = k; s.replaceChildren(...o.map(([v, t]) => el('option', { value: v }, t))); } s.value = get(); };
  syncers.push(show); show(); return s;
}
const more = (title, ...kids) => el('details', {}, el('summary', {}, title), ...kids);
const btn = (t, fn, cls = '') => el('button', { type: 'button', className: 'btn ' + cls, onclick: fn }, t);
const labelled = (t, ...e) => el('div', { style: 'margin-top:11px' }, el('div', { style: 'font-size:13.5px;margin-bottom:4px' }, t), ...e);
const hint = t => el('p', { className: 'hint', style: 'margin-top:9px' }, t);
const cards = {};
function card(id, page, title, sum, body, num) {
  const b = el('div', { className: 'body' }, ...body), s = el('span', { className: 'sum' }), n = num ? el('span', { className: 'num' }, String(num)) : null;
  const h = el('button', { type: 'button' }, n, el('h3', {}, title), s, el('i', { className: 'chev' })), c = el('section', { className: 'card' }, h, b);
  const show = () => { c.classList.toggle('open', !!S.open[id]); h.setAttribute('aria-expanded', !!S.open[id]); c.hidden = page !== 'both' && page !== S.page; s.textContent = sum ? sum() : ''; };
  h.onclick = () => { if (num) goStep(id, !S.open[id] || S.step !== id); else { S.open[id] = !S.open[id]; save(); show(); } };
  syncers.push(show); $('side').append(c); cards[id] = { c, show }; show();
}
let syncing = false;
function sync() { if (syncing) return; syncing = true; for (const f of syncers) f(); syncing = false; $('bSave').disabled = !I.src; dock(); }

// ------------------------------------------------------------------ canvas helpers
function fitCanvas(c) { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1, w = Math.round(r.width * d), h = Math.round(r.height * d); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, r.width, r.height); return [x, r.width, r.height]; }
const cvar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const numFont = px => `${px}px ${cvar('--num')}`;
/* Zoom and pan shared by several canvases. Content is iw x ih units; draw(ctx, name). */
class Viewer {
  constructor(canvases, draw, on = {}) {
    Object.assign(this, { canvases, draw, on, iw: 1, ih: 1, z: 1, x: 0.5, y: 0.5 });
    for (const [name, c] of Object.entries(canvases)) {
      let down = null;
      const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      c.addEventListener('wheel', e => { e.preventDefault(); const p = pt(e), a = this.toImg(c, ...p); this.z = clamp(this.z * Math.exp(-e.deltaY * 0.0015), 1, 60); const b = this.toImg(c, ...p); this.x += (a[0] - b[0]) / this.iw; this.y += (a[1] - b[1]) / this.ih; this.bound(); this.paint(); }, { passive: false });
      c.onpointerdown = e => { if (e.button) return; c.setPointerCapture(e.pointerId); const p = pt(e), i = this.toImg(c, ...p); down = { p, x: this.x, y: this.y, moved: false, grab: on.grab && on.grab(i, this.scale(c)) }; };
      c.onpointermove = e => {
        const p = pt(e), i = this.toImg(c, ...p);
        if (down) {
          if (Math.hypot(p[0] - down.p[0], p[1] - down.p[1]) > 4) down.moved = true;
          if (down.grab) { down.grab(i); return; }
          if (down.moved) { const s = this.scale(c); this.x = down.x - (p[0] - down.p[0]) / s / this.iw; this.y = down.y - (p[1] - down.p[1]) / s / this.ih; this.bound(); this.paint(); }
        }
        if (on.hover) on.hover(i, name);
      };
      c.onpointerup = () => { const d = down; down = null; if (d && d.grab) { if (on.drop) on.drop(); } else if (d && !d.moved && on.click) on.click(this.toImg(c, ...d.p), name); };
      c.onpointerleave = () => on.hover && on.hover(null, name);
      c.ondblclick = () => { this.z = 1; this.x = this.y = 0.5; this.paint(); };
      new ResizeObserver(() => this.paint()).observe(c);
    }
  }
  bound() { const m = 0.5 / this.z; this.x = clamp(this.x, Math.min(m, 0.5), Math.max(1 - m, 0.5)); this.y = clamp(this.y, Math.min(m, 0.5), Math.max(1 - m, 0.5)); if (this.z === 1) this.x = this.y = 0.5; }
  scale(c) { const r = c.getBoundingClientRect(); return Math.max(1e-6, Math.min((r.width - 28) / this.iw, (r.height - 28) / this.ih)) * this.z; }
  toImg(c, px, py) { const r = c.getBoundingClientRect(), s = this.scale(c); return [(px - r.width / 2) / s + this.x * this.iw, (py - r.height / 2) / s + this.y * this.ih]; }
  size(w, h) { if (w !== this.iw || h !== this.ih) { const keep = Math.abs(w / h / (this.iw / this.ih) - 1) < 0.02; this.iw = w; this.ih = h; if (!keep) { this.z = 1; this.x = this.y = 0.5; } } }
  paint() {
    if (this.q) return;
    this.q = requestAnimationFrame(() => {
      this.q = 0;
      for (const [name, c] of Object.entries(this.canvases)) { if (!c.offsetParent) continue; const [x, w, h] = fitCanvas(c), s = this.scale(c); x.translate(w / 2 - this.x * this.iw * s, h / 2 - this.y * this.ih * s); x.scale(s, s); this.draw(x, name, s); }
    });
  }
}
async function bitmapOf(file, maxPx) {
  const b = await createImageBitmap(file), k = Math.min(1, Math.sqrt(maxPx / (b.width * b.height))), w = Math.max(1, Math.round(b.width * k)), h = Math.max(1, Math.round(b.height * k));
  const c = el('canvas', { width: w, height: h }), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h);
  return { canvas: c, img: { width: w, height: h, data: d.data } };
}
function dropZone(view, zone, load) {
  zone.querySelector('input').onchange = e => { if (e.target.files[0]) load(e.target.files[0]); e.target.value = ''; };
  view.addEventListener('dragover', e => { e.preventDefault(); view.classList.add('over'); });
  view.addEventListener('dragleave', () => view.classList.remove('over'));
  view.addEventListener('drop', e => { e.preventDefault(); view.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) load(f); });
}
window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => e.preventDefault());

// ------------------------------------------------------------------ palette on the page (one frequency axis)
let palKey = '', pal = null;
function palette() {
  const k = JSON.stringify([colors().points, TICK(), S.set.fineSteps]);
  if (k !== palKey) { pal = SC.makePalette(colors(), TICK(), S.set.fineSteps); palKey = k; drawTemper(); }
  return pal;
}
function drawStrip(c, p, h) { const [x, w] = fitCanvas(c); const f0 = p.f[0], f1 = p.f[p.n - 1]; for (let i = 0; i < w; i++) { x.fillStyle = SC.css(p.show[SC.nearestF(p.f, f0 + (f1 - f0) * (i + 0.5) / w)]); x.fillRect(i, 0, 1.5, h); } return [x, w]; }
function drawTemper() { if (pal) drawStrip($('temper'), pal, 7); }
const freqCss = f => SC.css(palette().show[SC.nearestF(palette().f, f)]);

// ------------------------------------------------------------------ image page: live preview
const I = { src: null, name: '', key: '', res: null, prev: null, fills: [], sel: -1, painting: false, region: null, busy: false, dirty: false };
const imgView = new Viewer({ orig: $('origCanvas'), prev: $('prevCanvas') }, (x, name, s) => {
  if (!I.src) return;
  const { iw, ih } = imgView;
  x.imageSmoothingQuality = 'high';
  if (name === 'orig') { x.drawImage(I.src.canvas, 0, 0, iw, ih); if (I.region) { x.imageSmoothingEnabled = false; x.drawImage(I.region, 0, 0, iw, ih); } }
  else if (I.prev) { x.imageSmoothingEnabled = s < 1.5; x.drawImage(I.prev, 0, 0, iw, ih); }
  if (I.hover) { x.strokeStyle = '#000'; x.lineWidth = 3 / s; const [u, v] = I.hover, r = 7 / s; for (const c of ['#000', '#fff']) { x.strokeStyle = c; x.lineWidth = (c === '#000' ? 3 : 1.2) / s; x.beginPath(); x.moveTo(u - r, v); x.lineTo(u + r, v); x.moveTo(u, v - r); x.lineTo(u, v + r); x.stroke(); } }
}, { hover: p => { I.hover = p && p[0] >= 0 && p[1] >= 0 && p[0] < imgView.iw && p[1] < imgView.ih ? p : null; hoverImage(); imgView.paint(); }, click: clickImage });

function changed() { save(); sync(); recompute(); }
async function recompute() {
  if (!I.src) return;
  if (I.busy) { I.dirty = true; return; }
  I.busy = true;
  const spin = setTimeout(() => { $('busy').hidden = false; }, 120);
  try {
    do {
      I.dirty = false;
      const set = { ...S.set }, px = Math.round(set.widthMm / set.pixelMm), n = px * px * I.src.img.height / I.src.img.width;
      if (n > 6e6) { toast(`That is ${(n / 1e6).toFixed(0)} million dots. Use a larger dot size or a smaller picture (limit 6 million).`, true); break; }
      const c = colors(), r = await imgWorker('run', { colors: c, tick: TICK(), set, fills: I.fills });
      I.res = r; I.resSet = set; I.resColors = c;
      const cv = el('canvas', { width: r.W, height: r.H }); cv.getContext('2d').putImageData(new ImageData(r.rgba, r.W, r.H), 0, 0);
      I.prev = cv; I.job = null; imgView.size(r.W, r.H); imgView.paint(); hoverImage(); sync();
    } while (I.dirty);
  } catch (e) { toast('Preview failed: ' + e.message, true); log(e.stack || e.message); }
  clearTimeout(spin); $('busy').hidden = true; I.busy = false;
}
const hash = d => { let h = 2166136261; const st = Math.max(4, Math.floor(d.length / 40000)); for (let i = 0; i < d.length; i += st) h = Math.imul(h ^ d[i], 16777619); return (h >>> 0).toString(36); };
async function useImage(src, name, saved) {              // saved: fills and width from a project file
  I.src = src; I.name = name; I.key = name + '#' + hash(src.img.data); I.res = I.prev = I.region = I.job = null; I.sel = -1; I.painting = false;
  if (saved) S.edits[I.key] = { ...saved, t: Date.now() };
  const ed = S.edits[I.key]; I.fills = ed ? ed.fills : []; if (ed) S.set.widthMm = ed.widthMm;
  imgView.size(src.img.width, src.img.height); $('imageDrop').hidden = true; imgView.paint(); sync(); paintBar();
  if (!saved && ed && ed.fills.length) toast(`Restored ${ed.fills.length} painted area${ed.fills.length > 1 ? 's' : ''} for this picture.`);
  imgWorker('image', { img: src.img }); recompute();
}
// project file: the picture itself, its color set, all picture settings and the painted areas
const PROJECT = '.steelcolor';
const toBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function saveProject() {
  if (!I.src) return toast('Choose a picture first.');
  const src = I.src, name = I.name, { id, ...cs } = colors();
  const p = { type: 'steelcolor-project', version: 1, saved: new Date().toISOString(), name, colors: cs, starter: id === 'starter', set: { ...S.set }, black: { ...S.black }, fills: I.fills };
  const file = safeName(name.replace(/\.\w+$/, '')) + PROJECT;
  try {
    let h = null;                                        // ask where to save first: the browser only allows it right after the click
    if (window.showSaveFilePicker) h = await showSaveFilePicker({ suggestedName: file, types: [{ description: 'SteelColor project', accept: { 'application/json': [PROJECT] } }] });
    const pic = src.file || await new Promise(r => src.canvas.toBlob(r, 'image/png'));
    p.image = { type: pic.type || 'image/png', data: await toBase64(pic) };
    const blob = new Blob([JSON.stringify(p)], { type: 'application/json' });
    if (h) { const w = await h.createWritable(); await w.write(blob); await w.close(); } else download(file, blob);
    toast(`Saved ${h ? h.name : file}.`);
  } catch (e) { if (e.name !== 'AbortError') toast('The project was not saved: ' + e.message, true); }
}
function checkColors(c) {
  if (!c || !Array.isArray(c.points) || !(c.power > 0) || !(c.pulse > 0) || !(c.speed > 0) || !(c.interval > 0)) throw new Error('Its color set is missing or damaged.');
  SC.fitCurve(c.points); return c;
}
async function openProject(file) {
  let p, src, cs;
  try {                                                 // read and check everything before changing anything
    try { p = JSON.parse(await file.text()); } catch (e) { p = null; }
    if (!p || p.type !== 'steelcolor-project' || !p.image || !p.set) throw new Error('That is not a SteelColor project file.');
    if (p.version > 1) throw new Error('That project was saved by a newer version of this app.');
    cs = checkColors(p.colors);
    const pic = new Blob([Uint8Array.from(atob(p.image.data), c => c.charCodeAt(0))], { type: String(p.image.type) });
    src = await bitmapOf(pic, 12e6); src.file = pic;
  } catch (e) { return toast('Could not open the project. ' + e.message, true); }
  const take = (to, from, base) => { for (const k of Object.keys(base)) to[k] = typeof from[k] === typeof base[k] && (typeof base[k] !== 'number' || isFinite(from[k])) ? from[k] : base[k]; };
  take(S.set, p.set, SC.IMAGE_DEFAULTS); S.set.cx = +S.set.cx || 0; S.set.cy = +S.set.cy || 0;
  S.set.pixelMm = clamp(S.set.pixelMm, 0.02, 1); S.set.widthMm = clamp(S.set.widthMm, 2, 240);
  const b = SC.MACHINES[S.machineId].black; take(S.black, p.black || {}, b);
  for (const [k, lo, hi] of [['power', 0.5, 100], ['freq', 1, 4000], ['speed', 10, 7000], ['interval', 0.0005, 0.2]]) S.black[k] = clamp(S.black[k], lo, hi);
  if (!M().pulses.includes(S.black.pulse)) S.black.pulse = b.pulse;
  const same = c => JSON.stringify([c.points, c.power, c.pulse, c.speed, c.interval, c.bidir]) === JSON.stringify([cs.points, cs.power, cs.pulse, cs.speed, cs.interval, cs.bidir]);
  let c = colorSets().find(same);                       // reuse the color set if this browser already has it
  if (!c) { c = { ...cs, name: String(cs.name || 'Project colors'), id: Date.now().toString(36) }; S.library = [c, ...S.library]; }
  S.colorsId = c.id;
  const fills = (Array.isArray(p.fills) ? p.fills : []).filter(f => f && Array.isArray(f.seed) && f.seed.length === 2 && f.seed.every(v => v >= 0 && v < 1) && f.tol > 0 && f.f > 0).map(f => ({ seed: f.seed, tol: f.tol, f: f.f }));
  S.page = 'create'; await useImage(src, String(p.name || file.name), { fills, widthMm: S.set.widthMm });
  save(); showPage(); toast(`Opened ${file.name}.`);
}
async function loadImage(file) { if (file.name.toLowerCase().endsWith(PROJECT)) return openProject(file); try { const src = await bitmapOf(file, 12e6); src.file = file; await useImage(src, file.name); } catch (e) { toast('That file could not be opened as a picture.', true); } }
function saveEdits() { if (!I.key) return; S.edits[I.key] = { fills: I.fills, widthMm: S.set.widthMm, t: Date.now() }; const k = Object.entries(S.edits).sort((a, b) => b[1].t - a[1].t).slice(60); for (const [n] of k) delete S.edits[n]; save(); }
function testPicture() {
  const c = el('canvas', { width: 800, height: 400 }), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 400);
  g.addColorStop(0, '#7fd4c4'); g.addColorStop(1, '#2f8f86'); x.fillStyle = g; x.fillRect(0, 0, 800, 400);
  const w = x.createConicGradient(0, 205, 200); for (let i = 0; i <= 12; i++) w.addColorStop(i / 12, `hsl(${i * 30} 85% 52%)`); x.fillStyle = w; x.beginPath(); x.arc(205, 200, 150, 0, 7); x.fill();
  ['#e02b20', '#f3b71c', '#2351c4', '#8a2fb5', '#111', '#f5f5f5', '#888', '#e8743b'].forEach((f, i) => { x.fillStyle = f; x.fillRect(430 + (i % 4) * 85, 60 + (i >> 2) * 85, 72, 72); });
  const l = x.createLinearGradient(430, 0, 757, 0); l.addColorStop(0, '#d9261c'); l.addColorStop(0.5, '#f7c51e'); l.addColorStop(1, '#1e55d0'); x.fillStyle = l; x.fillRect(430, 250, 327, 90);
  useImage({ canvas: c, img: { width: 800, height: 400, data: x.getImageData(0, 0, 800, 400).data } }, 'Color test picture');
}
const settingText = (f, c) => `${fmt(c.power, 1)} %   ${Math.round(f)} kHz   ${c.pulse} ns   ${fmt(c.speed)} mm/s   ${fmt(c.interval, 4)} mm`;
function readout(color, text, extra) { $('readout').replaceChildren(...(text ? [color ? el('i', { style: `background:${color}` }) : '', text, el('span', {}, extra || '')] : [el('span', {}, extra || '')])); }
function hoverImage() {
  if (S.page !== 'create') return;
  const r = I.res, m = $('temperMark');
  if (!I.hover || !r) { m.hidden = true; readout('', '', I.src ? 'Point at the picture to see its laser settings. Scroll to zoom, drag to move, double-click to fit.' : ''); return; }
  const x = Math.floor(I.hover[0] / imgView.iw * r.W), y = Math.floor(I.hover[1] / imgView.ih * r.H), k = y * r.W + x, i = r.idx[k], f = r.pal.f[i], b = r.mask && r.mask[k];
  m.hidden = false; m.style.left = 100 * (f - r.pal.f[0]) / (r.pal.f[r.pal.n - 1] - r.pal.f[0]) + '%';
  readout(SC.css(r.pal.show[i]), settingText(f, I.resColors), b ? `then black pass: ${S.black.power} %, ${S.black.freq} kHz, ${S.black.pulse} ns` : `${(100 * r.counts[i] / r.idx.length).toFixed(1)} % of the picture`);
}
// paint bucket: click an area, then slide its color along the frequency strip
function clickImage(p) {
  if (!I.res) return;
  const u = p[0] / imgView.iw, v = p[1] / imgView.ih;
  if (!I.painting || u < 0 || v < 0 || u >= 1 || v >= 1) return;
  const r = I.res, i = r.idx[Math.floor(v * r.H) * r.W + Math.floor(u * r.W)];
  I.fills = [...I.fills, { seed: [(Math.floor(u * r.W) + 0.5) / r.W, (Math.floor(v * r.H) + 0.5) / r.H], tol: S.fillTol || 30, f: r.pal.f[i] }];
  I.painting = false; selectFill(I.fills.length - 1); fillChanged();
}
function selectFill(i) { I.sel = i; if (i >= 0) I.painting = false; sync(); paintBar(); showRegion(); }
function fillChanged() { saveEdits(); sync(); recompute(); showRegion(); }
async function showRegion() {
  const f = I.fills[I.sel];
  if (!f) { I.region = null; imgView.paint(); return; }
  const r = await imgWorker('region', { seed: f.seed, tol: f.tol });
  if (!r || I.fills[I.sel] !== f) return;
  const d = new ImageData(r.W, r.H), m = r.mask;
  for (let k = 0; k < m.length; k++) if (m[k]) { const x = k % r.W, y = (k - x) / r.W, e = !x || !y || x === r.W - 1 || y === r.H - 1 || !m[k - 1] || !m[k + 1] || !m[k - r.W] || !m[k + r.W]; d.data.set(e ? [255, 255, 255, 255] : (x + y) % 6 < 2 ? [255, 255, 255, 150] : [0, 0, 0, 40], 4 * k); }
  I.region = el('canvas', { width: r.W, height: r.H }); I.region.getContext('2d').putImageData(d, 0, 0); imgView.paint();
}
let barStrip = null;
function paintBar() {
  const b = $('paintbar'), f = I.fills[I.sel]; $('vImage').classList.toggle('paint', I.painting); barStrip = null;
  b.hidden = !f && !I.painting;
  if (I.painting) { b.replaceChildren(el('span', {}, 'Click the area you want to recolor, in either picture.'), btn('Cancel', () => { I.painting = false; paintBar(); sync(); })); return; }
  if (!f) return;
  const c = el('canvas', { 'aria-label': 'Color along the frequency range' }), lab = el('span', { style: 'font-family:var(--num);min-width:74px;text-align:right' });
  const cur = () => I.fills[I.sel], put = o => { I.fills = I.fills.map((q, k) => k === I.sel ? { ...q, ...o } : q); fillChanged(); };
  barStrip = () => { if (!cur()) return; const p = palette(), [x, w] = drawStrip(c, p, 34), u = (cur().f - p.f[0]) / (p.f[p.n - 1] - p.f[0]) * w; x.lineWidth = 5; x.strokeStyle = '#000'; x.strokeRect(u - 6, 3, 12, 28); x.lineWidth = 2; x.strokeStyle = '#fff'; x.strokeRect(u - 6, 3, 12, 28); lab.textContent = Math.round(cur().f) + ' kHz'; };
  const mv = e => { const r = c.getBoundingClientRect(), p = palette(); put({ f: p.f[0] + clamp((e.clientX - r.left) / r.width, 0, 1) * (p.f[p.n - 1] - p.f[0]) }); barStrip(); };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); mv(e); c.onpointermove = mv; }; c.onpointerup = () => { c.onpointermove = null; };
  const tol = control('Area reach', () => (cur() || { tol: 30 }).tol, v => { S.fillTol = v; put({ tol: v }); }, { min: 1, max: 100, step: 1, dec: 0 }); tol.style.margin = 0;
  b.replaceChildren(c, lab, tol, el('div', { className: 'btns' }, btn('Remove', () => { I.fills = I.fills.filter((_, k) => k !== I.sel); selectFill(-1); fillChanged(); }), btn('Done', () => selectFill(-1), 'pri')));
  requestAnimationFrame(barStrip);
}

// ------------------------------------------------------------------ calibrate page
const STEPS = ['g1', 'g2', 'g3', 'g4'], VIEW = { g1: 'vGrid', g2: 'vPhoto', g3: 'vRows', g4: 'vModel' };
const C = { design: null, photo: null, marks: null, paper: null, cells: null, row: -1, ex: new Set(), lo: 0, hi: 1e9, fit: null, name: '', hover: null, state: '' };
function goStep(id, open = true) { for (const s of STEPS) S.open[s] = false; S.open[id] = open; S.step = id; save(); showPage(); }
function gridDesign() {
  const g = S.grid, m = M(), freqs = SC.gridFreqs(Math.min(g.freqLo, g.freqHi), Math.max(g.freqLo, g.freqHi), g.nCols, m.tickKhz), n = g.nRows;
  const rows = g.vary === 'pulse' ? [...g.pulses].sort((a, b) => b - a).map(p => ({ power: g.power, pulse: p })) : Array.from({ length: n }, (_, i) => ({ power: +(n === 1 ? g.powerLo : g.powerHi - (g.powerHi - g.powerLo) * i / (n - 1)).toFixed(3), pulse: g.pulse }));
  return { name: '', vary: g.vary, rows, freqs, speed: g.speed, interval: g.interval, bidir: true, patch: g.patch, pitch: +(g.patch + 0.4).toFixed(3), mark: 1.6, margin: 1 };
}
function gridProblem(d) {
  if (!d.rows.length) return 'Choose at least one pulse width.';
  const m = M(), top = Math.max(...d.freqs); for (const r of d.rows) if (top > m.freqMax(r.pulse)) return `${r.pulse} ns pulses go up to ${m.freqMax(r.pulse)} kHz on this laser.`;
  return '';
}
const rowName = r => `${fmt(r.power, 2)} %, ${r.pulse} ns`;
const gridLabel = d => `${d.rows.length} × ${d.freqs.length}: ${d.vary === 'pulse' ? `${d.rows.map(r => r.pulse).join(', ')} ns at ${fmt(d.rows[0].power, 2)} %` : `${[...new Set([d.rows[d.rows.length - 1].power, d.rows[0].power].map(p => fmt(p, 2)))].join('–')} % at ${d.rows[0].pulse} ns`}`;
const gridView = new Viewer({ g: $('gridCanvas') }, (x, _, s) => {
  const d = gridDesign(), G = SC.gridGeom(d), b = G.bbox, X = u => u - b[0] + 9, Y = v => b[3] - v + 4.5, k = 1 / s;
  const gr = x.createLinearGradient(0, 0, 0, b[3] - b[1] + 6); gr.addColorStop(0, '#5a636b'); gr.addColorStop(1, '#485058'); x.fillStyle = gr; x.fillRect(X(b[0]) - 1.5, Y(b[3]) - 1.5, b[2] - b[0] + 3, b[3] - b[1] + 3);
  x.fillStyle = '#c9a87c'; for (const [u, v] of G.marks) x.fillRect(X(u) - d.mark / 2, Y(v) - d.mark / 2, d.mark, d.mark); x.fillRect(X(G.dot[0]) - G.dotSize / 2, Y(G.dot[1]) - G.dotSize / 2, G.dotSize, G.dotSize);
  d.rows.forEach((r, i) => d.freqs.forEach((f, j) => { const [u, v] = G.cell(i, j), h = C.hover && C.hover[0] === i && C.hover[1] === j; x.fillStyle = h ? '#fff' : '#9aa4ac'; x.fillRect(X(u) - d.patch / 2, Y(v) - d.patch / 2, d.patch, d.patch); }));
  x.fillStyle = cvar('--ink'); x.font = numFont(Math.min(1.3, 14 * k)); x.textAlign = 'right'; x.textBaseline = 'middle';
  d.rows.forEach((r, i) => x.fillText(d.vary === 'pulse' ? r.pulse + ' ns' : fmt(r.power, 2) + ' %', X(b[0]) - 2.1, Y(G.cell(i, 0)[1])));
  x.textAlign = 'center'; const st = Math.max(1, Math.ceil(46 * k / d.pitch)); d.freqs.forEach((f, j) => { if (j % st === 0) x.fillText(Math.round(f) + '', X(G.cell(0, j)[0]), Y(b[3]) - 2.6); }); x.fillText('kHz', X(b[2]) + 1.5, Y(b[3]) - 2.6);
}, { hover: p => { const d = gridDesign(), G = SC.gridGeom(d); C.hover = null; if (p) { const j = Math.floor((p[0] - 9 + G.bbox[0] + G.W / 2) / d.pitch), i = Math.floor((G.H / 2 - (G.bbox[3] + 4.5 - p[1])) / d.pitch); if (i >= 0 && j >= 0 && i < d.rows.length && j < d.freqs.length) C.hover = [i, j]; } if (C.hover) readout('', settingText(d.freqs[C.hover[1]], { ...d, ...d.rows[C.hover[0]] }), `row ${C.hover[0] + 1}, column ${C.hover[1] + 1}`); else readout('', '', 'Each square is marked with one setting. Point at a square to see it.'); gridView.paint(); } });
function gridChanged() { save(); const b = SC.gridGeom(gridDesign()).bbox; gridView.size(b[2] - b[0] + 14, b[3] - b[1] + 9); gridView.paint(); sync(); }
function keepGrid(d) { const same = g => JSON.stringify([g.rows, g.freqs, g.patch, g.speed, g.interval]) === JSON.stringify([d.rows, d.freqs, d.patch, d.speed, d.interval]); const old = S.grids.find(same); if (old) { S.grids = [old, ...S.grids.filter(g => g !== old)]; return old; } const g = { ...d, id: Date.now().toString(36), created: new Date().toISOString() }; S.grids = [g, ...S.grids].slice(0, 30); save(); return g; }

// photo: corner marks (found automatically, draggable) and one click on the white paper
const COR = ['top left', 'top right', 'bottom right', 'bottom left'];
const photoView = new Viewer({ p: $('photoCanvas') }, (x, _, s) => {
  if (!C.photo) return;
  x.imageSmoothingQuality = 'high'; x.drawImage(C.photo.canvas, 0, 0); const k = 1 / s, d = C.design;
  if (C.marks && d) {
    const G = SC.gridGeom(d), T = SC.homography(G.marks, C.marks);
    if (T) d.rows.forEach((r, i) => d.freqs.forEach((f, j) => {
      const [u, v] = G.cell(i, j), h = d.patch / 2, q = [[-h, -h], [h, -h], [h, h], [-h, h]], path = w => { x.beginPath(); q.forEach(([a, b], n) => { const p = T(u + a * w, v + b * w); n ? x.lineTo(...p) : x.moveTo(...p); }); x.closePath(); };
      path(1); x.strokeStyle = '#fff'; x.lineWidth = 1.2 * k; x.stroke();
      if (C.cells) { path(0.42); x.fillStyle = SC.css(SC.labToRgb8(C.cells[i][j].lab, C.gain)); x.fill(); x.strokeStyle = '#0007'; x.lineWidth = k; x.stroke(); }
    }));
    C.marks.forEach((m, i) => { for (const [c, w] of [['#000', 4], ['#ffd24a', 2]]) { x.strokeStyle = c; x.lineWidth = w * k; x.beginPath(); x.arc(m[0], m[1], 13 * k, 0, 7); x.stroke(); } x.font = numFont(14 * k); x.textAlign = 'center'; x.lineWidth = 4 * k; x.strokeStyle = '#000'; const y = m[1] + (i < 2 ? -20 : 30) * k; x.strokeText(COR[i], m[0], y); x.fillStyle = '#ffd24a'; x.fillText(COR[i], m[0], y); });
  }
  if (C.placing) for (const m of C.placing) for (const [c, w] of [['#000', 4], ['#ffd24a', 2]]) { x.strokeStyle = c; x.lineWidth = w * k; x.beginPath(); x.arc(m[0], m[1], 13 * k, 0, 7); x.stroke(); }
  if (C.paper) { for (const [c, w] of [['#000', 4], ['#fff', 2]]) { x.strokeStyle = c; x.lineWidth = w * k; x.beginPath(); x.arc(C.paper.x, C.paper.y, C.paper.rad, 0, 7); x.stroke(); } }
}, {
  grab: (p, s) => { if (!C.marks) return null; const i = C.marks.findIndex(m => Math.hypot(m[0] - p[0], m[1] - p[1]) < 18 / s); let at = i; return i < 0 ? null : q => { C.marks = SC.orderCorners(C.marks.map((m, k) => k === at ? q : m)); at = C.marks.indexOf(q); C.cells = null; photoView.paint(); }; },
  drop: () => extract(),
  click: async p => { if (!C.photo || p[0] < 0 || p[1] < 0 || p[0] >= photoView.iw || p[1] >= photoView.ih) return; if (C.placing) { C.placing.push(p); photoView.paint(); if (C.placing.length === 4) { C.marks = SC.orderCorners(C.placing); C.placing = null; extract(); } tips(); return; } const rad = Math.max(8, photoView.iw * 0.012), r = await photoWorker('paper', { x: p[0], y: p[1], rad }); if (r) { C.paper = { x: p[0], y: p[1], rad, ...r }; photoView.paint(); extract(); } },
  hover: p => { if (!C.cells || !p) { readout('', '', C.photo ? 'Drag a yellow ring to adjust a corner. Click the paper again to re-sample it.' : ''); return; } const d = C.design, G = SC.gridGeom(d), T = SC.homography(C.marks, G.marks), q = T(...p), j = Math.floor((q[0] + G.W / 2) / d.pitch), i = Math.floor((G.H / 2 - q[1]) / d.pitch); if (i >= 0 && j >= 0 && i < d.rows.length && j < d.freqs.length) readout(SC.css(SC.labToRgb8(C.cells[i][j].lab, C.gain)), settingText(d.freqs[j], { ...d, ...d.rows[i] }), `row ${i + 1}, column ${j + 1}`); else readout('', '', ''); },
});
function tips() {
  const t = $('photoTip'), add = (...k) => t.replaceChildren(...k); t.hidden = !C.photo;
  if (C.state === 'busy') return add(el('i', { className: 'spin' }), 'Looking for the four corner marks');
  if (C.placing) return add(el('span', {}, 'Click the four corner marks, in any order. ', el('b', {}, `${4 - C.placing.length} to go.`)));
  const manual = btn('Set corners by hand', () => { C.placing = []; C.marks = C.cells = null; photoView.paint(); tips(); });
  const turn = btn('Rotate photo', rotatePhoto);
  if (!C.marks) return add(el('span', {}, 'The corner marks were not found. Check that the right grid is selected and the photo is the right way up, or set the corners by hand.'), turn, manual);
  if (!C.paper) return add(el('span', {}, 'Now ', el('b', {}, 'click the white paper'), ' to set the color balance. The small extra square belongs at the top left; rotate the photo if it is elsewhere.'), turn, manual);
  if (C.paper.clipped > 0.02) return add(el('span', {}, 'The paper is overexposed there, so colors will be off. Click a darker part, or take a darker photo.'), manual);
  add(el('span', {}, el('b', {}, 'Colors read.'), ' The small inner squares should match the patches around them.'), btn('Compare rows', () => goStep('g3'), 'pri'));
}
async function loadPhoto(file) {
  try { C.photo = await bitmapOf(file, 16e6); } catch (e) { return toast('That file could not be opened as a photo.', true); }
  C.marks = C.paper = C.cells = C.placing = null; C.row = -1; C.fit = null; photoView.size(C.photo.img.width, C.photo.img.height); $('photoDrop').hidden = true;
  photoWorker('photo', { img: C.photo.img }); findMarks();
}
function rotatePhoto() {
  const o = C.photo.canvas, c = el('canvas', { width: o.height, height: o.width }), x = c.getContext('2d', { willReadFrequently: true });
  x.translate(o.height, 0); x.rotate(Math.PI / 2); x.drawImage(o, 0, 0);
  C.photo = { canvas: c, img: { width: c.width, height: c.height, data: x.getImageData(0, 0, c.width, c.height).data } };
  C.paper = null; photoView.size(c.width, c.height); photoWorker('photo', { img: C.photo.img }); findMarks();
}
async function findMarks() {
  if (!C.photo || !C.design) return;
  C.state = 'busy'; C.marks = C.cells = null; tips(); photoView.paint(); sync();
  try { C.marks = await photoWorker('marks', { design: C.design }); } catch (e) { log(e.message); }
  C.state = ''; tips(); photoView.paint(); extract();
}
async function extract() {
  sync(); tips();
  if (!C.marks || !C.paper) return;
  try {
    const r = await photoWorker('extract', { design: C.design, marks: C.marks, paper: C.paper.rgb });
    C.cells = r.cells; C.thumbs = r.thumbs; C.gain = SC.displayGain(r.cells.flat().map(c => c.lab));
    const bare = new Set(C.design.bare || []); C.scores = r.cells.map((row, i) => SC.rowScore(row.filter((_, j) => !bare.has(i + ',' + j)).map(c => c.lab)));
    C.best = C.scores.reduce((b, s, i) => s.span > C.scores[b].span ? i : b, 0); if (C.row >= 0) fitRow();
  } catch (e) { toast(e.message, true); }
  photoView.paint(); tips(); sync(); drawRows();
}
function useGrid(g) { C.design = g; C.cells = null; C.row = -1; C.fit = null; findMarks(); sync(); }
function drawRows() {
  const v = $('vRows'); if (S.page !== 'calibrate' || S.step !== 'g3') return;
  if (!C.cells) { v.replaceChildren(el('h2', {}, 'No colors yet'), el('p', { className: 'lead' }, 'Add a photo of a marked grid in step 2. Its rows will be compared here.'), btn('Go to the photo', () => goStep('g2'), 'pri')); return; }
  const d = C.design;
  v.replaceChildren(el('h2', {}, 'Pick the row with the widest range of colors'), el('p', { className: 'lead' }, 'Pictures use one power and one pulse width, and frequency alone picks the color. Each row shows the photo above and the measured colors below.'),
    ...d.rows.map((r, i) => {
      const t = C.thumbs[i], a = el('canvas', { width: t.width, height: t.height }), b = el('canvas', { width: d.freqs.length, height: 1, style: 'height:22px;image-rendering:pixelated' });
      a.getContext('2d').putImageData(new ImageData(t.data, t.width, t.height), 0, 0); const x = b.getContext('2d'); C.cells[i].forEach((c, j) => { x.fillStyle = SC.css(SC.labToRgb8(c.lab, C.gain)); x.fillRect(j, 0, 1, 1); });
      const s = C.scores[i], card = el('button', { type: 'button', className: 'rowcard' + (C.row === i ? ' sel' : '') }, el('div', {}, el('h4', {}, d.vary === 'pulse' ? r.pulse + ' ns' : fmt(r.power, 2) + ' %'), el('small', {}, d.vary === 'pulse' ? fmt(r.power, 2) + ' % power' : r.pulse + ' ns pulses'), i === C.best && d.rows.length > 1 ? el('div', { className: 'best' }, 'Widest range') : null), el('div', { className: 'strip' }, a, b), el('div', {}, el('small', {}, `Color range ${Math.round(100 * s.span)} %`), el('div', { className: 'meter' }, el('i', { style: `width:${100 * s.span}%` })), el('small', {}, `Strongest color ${Math.round(s.vivid)}`)));
      if (i === C.best && C.row < 0) requestAnimationFrame(() => card.scrollIntoView({ block: 'center' }));
      card.onclick = () => { C.row = i; C.ex = new Set(); C.lo = 0; C.hi = 1e9; C.name = `${rowName(r)}`; fitRow(); goStep('g4'); }; return card;
    }));
}
function rowPoints() { const d = C.design, bare = new Set(d.bare || []), t = TICK(); return C.cells[C.row].map((c, j) => ({ f: SC.realFreq(d.freqs[j], t), lab: c.lab.map(v => +v.toFixed(3)), excluded: j < C.lo || j > C.hi || C.ex.has(j) || bare.has(C.row + ',' + j) })); }
const lastCol = () => C.design.freqs.length - 1, colFreq = j => SC.realFreq(C.design.freqs[clamp(j, 0, lastCol())], TICK());
const nearCol = f => C.design.freqs.reduce((b, _, j) => Math.abs(colFreq(j) - f) < Math.abs(colFreq(b) - f) ? j : b, 0);
function setRange(lo, hi) {                             // columns; the end being moved stops 6 patches from the other
  const n = lastCol(); C.lo = clamp(lo, 0, Math.max(0, n - 5)); C.hi = clamp(hi, Math.min(n, 5), n); fitRow();
}
function fitRow() {
  try { const pts = rowPoints(); C.fit = { pts, pal: SC.makePalette({ points: pts }, TICK(), true) }; } catch (e) { C.fit = { error: e.message, pts: rowPoints() }; }
  drawModel(); sync();
}
function drawModel() {
  const v = $('vModel'); if (S.page !== 'calibrate' || S.step !== 'g4') return;
  if (!C.fit) { v.replaceChildren(el('h2', {}, 'No row chosen yet'), el('p', { className: 'lead' }, 'Choose the best row in step 3 and its colors are fitted right away.'), btn('Compare rows', () => goStep('g3'), 'pri')); return; }
  if (C.fit.error) { v.replaceChildren(el('h2', {}, 'These patches cannot be fitted'), el('p', { className: 'lead' }, C.fit.error), btn('Use the whole row', () => { C.ex = new Set(); setRange(0, 1e9); }, 'pri')); return; }
  const strip = el('canvas', { style: 'height:150px' }), ab = el('canvas', { style: 'aspect-ratio:1' }), r = C.design.rows[C.row], p = C.fit.pal;
  v.replaceChildren(el('h2', {}, `Your colors at ${rowName(r)}`), el('p', { className: 'lead' }, 'The smooth band is what pictures can use. The squares are the patches you measured; click one that looks wrong, such as a scratched one, to leave it out.'), el('div', { className: 'plate' }, strip),
    el('div', { className: 'cols' }, el('div', { className: 'plate' }, ab), el('div', { className: 'plate' }, el('h4', { style: 'margin:0 0 6px;font:600 16px var(--num)' }, 'What this covers'), el('p', {}, coverText(p)), el('p', { className: 'hint' }, `Typical error ${p.err.toFixed(1)} ΔE when each patch is predicted from the others. Below about 3 is good.`), el('p', { className: 'hint' }, 'The chart shows hue as direction and strength as distance from the center.'))));
  requestAnimationFrame(() => {
    if (!ab.clientWidth) return;                        // already replaced by a newer drawing
    const [x, w] = fitCanvas(strip), f0 = colFreq(0), f1 = colFreq(lastCol()), used = f => f >= p.f[0] - 1e-6 && f <= p.f[p.n - 1] + 1e-6, px = f => (f - f0) / (f1 - f0) * w, sq = Math.min(26, w / C.fit.pts.length - 3), hits = [];
    for (let i = 0; i < w; i++) { const f = f0 + (f1 - f0) * (i + 0.5) / w; x.fillStyle = used(f) ? SC.css(p.rgb[SC.nearestF(p.f, f)]) : cvar('--field'); x.fillRect(i, 0, 1.5, 78); }
    x.fillStyle = cvar('--ink'); if (C.lo > 0) x.fillRect(px(p.f[0]) - 1, 0, 2, 84); if (C.hi < lastCol()) x.fillRect(px(p.f[p.n - 1]) - 1, 0, 2, 84);
    C.fit.pts.forEach((q, j) => { const u = clamp(px(q.f), sq / 2 + 1, w - sq / 2 - 1); x.globalAlpha = q.excluded ? 0.25 : 1; x.fillStyle = SC.css(SC.labToRgb8(q.lab, p.gain)); x.fillRect(u - sq / 2, 88, sq, 26); x.globalAlpha = 1; if (C.ex.has(j)) { x.strokeStyle = cvar('--stop'); x.lineWidth = 2; x.beginPath(); x.moveTo(u - sq / 2, 88); x.lineTo(u + sq / 2, 114); x.stroke(); } if (j >= C.lo && j <= C.hi) hits.push([u, j]); });
    x.fillStyle = cvar('--mute'); x.font = numFont(13); x.textAlign = 'center'; const st = [20, 50, 100, 200, 500].find(s => (f1 - f0) / s * 52 < w) || 1000; for (let f = Math.ceil(f0 / st) * st; f <= f1; f += st) { x.fillRect(px(f), 118, 1, 6); x.fillText(f + (f + st > f1 ? ' kHz' : ''), clamp(px(f), 20, w - 26), 140); }
    strip.style.cursor = 'pointer'; strip.onclick = e => { const b = strip.getBoundingClientRect(), u = e.clientX - b.left, t = e.clientY - b.top; const h = hits.find(([a]) => Math.abs(a - u) <= sq / 2 + 1); if (h && t > 84 && t < 118) { C.ex.has(h[1]) ? C.ex.delete(h[1]) : C.ex.add(h[1]); fitRow(); } };
    strip.onmousemove = e => { const b = strip.getBoundingClientRect(), f = f0 + (e.clientX - b.left) / b.width * (f1 - f0); if (!used(f)) readout('', '', 'Outside the frequencies you chose to use.'); else readout(SC.css(p.rgb[SC.nearestF(p.f, f)]), settingText(p.f[SC.nearestF(p.f, f)], { ...C.design, ...r })); };
    const [y, W] = fitCanvas(ab), m = Math.max(40, ...p.lab.map(l => Math.hypot(l[1], l[2]))) * 1.12, R = W / 2 - 14, X = a => W / 2 + a / m * R, Y = b => W / 2 - b / m * R;
    y.strokeStyle = cvar('--line'); for (let c = 20; c < m; c += 20) { y.beginPath(); y.arc(W / 2, W / 2, c / m * R, 0, 7); y.stroke(); }
    y.fillStyle = cvar('--mute'); y.font = numFont(13); y.textAlign = 'center'; for (const [h, n] of [[95, 'yellow'], [30, 'red'], [325, 'purple'], [270, 'blue'], [200, 'teal'], [145, 'green']]) { const t = h * Math.PI / 180; y.fillText(n, W / 2 + Math.cos(t) * (R - 8), W / 2 - Math.sin(t) * (R - 8) + 4); }
    y.lineWidth = 9; y.lineCap = 'round'; for (let i = 1; i < p.n; i++) { y.strokeStyle = SC.css(p.rgb[i]); y.beginPath(); y.moveTo(X(p.lab[i - 1][1]), Y(p.lab[i - 1][2])); y.lineTo(X(p.lab[i][1]), Y(p.lab[i][2])); y.stroke(); }
    for (const q of C.fit.pts) if (!q.excluded) { y.beginPath(); y.arc(X(q.lab[1]), Y(q.lab[2]), 4, 0, 7); y.fillStyle = SC.css(SC.labToRgb8(q.lab, p.gain)); y.fill(); y.lineWidth = 1.2; y.strokeStyle = cvar('--ink'); y.stroke(); }
  });
}
function coverText(p) {
  const n = [['red', 0, 55], ['gold', 55, 100], ['green', 100, 180], ['teal', 180, 245], ['blue', 245, 295], ['purple', 295, 345], ['red', 345, 360]], has = new Set(p.lab.filter(l => Math.hypot(l[1], l[2]) >= 12).map(l => { const h = (Math.atan2(l[2], l[1]) * 180 / Math.PI + 360) % 360; return n.find(q => h >= q[1] && h < q[2])[0]; }));
  const all = ['red', 'gold', 'green', 'teal', 'blue', 'purple'], miss = all.filter(c => !has.has(c)); return `Has ${all.filter(c => has.has(c)).join(', ') || 'only greys'}.` + (miss.length ? ` No ${miss.join(' or ')}: pictures use the nearest color instead.` : '');
}
function saveColors() {
  if (!C.fit || C.fit.error) return;
  const d = C.design, r = d.rows[C.row], c = { id: Date.now().toString(36), name: C.name || rowName(r), machine: S.machineId, power: r.power, pulse: r.pulse, speed: d.speed, interval: d.interval, bidir: d.bidir, points: C.fit.pts, created: new Date().toISOString() };
  S.library = [c, ...S.library]; S.colorsId = c.id; save(); toast(`Saved "${c.name}". Pictures now use these colors.`); S.page = 'create'; showPage(); changed();
}
function finerStrip() { const p = C.fit.pal, r = C.design.rows[C.row]; Object.assign(S.grid, { vary: 'power', nRows: 1, powerLo: r.power, powerHi: r.power, pulse: r.pulse, freqLo: Math.round(p.f[0]), freqHi: Math.round(p.f[p.n - 1]), nCols: 40, speed: C.design.speed, interval: C.design.interval }); gridChanged(); goStep('g1'); toast('Test grid set to a single finer row at this power and pulse width.'); }

// ------------------------------------------------------------------ laser
const L = { drv: null, name: '', running: '', t0: 0, est: 0, prog: 0, framed: '', loop: false };
class UsbTransport {
  static async open(m) {
    if (!navigator.usb) throw new Error('This browser cannot talk to USB devices. Open the page in Chrome or Edge on a computer.');
    const u = m.usb, known = (await navigator.usb.getDevices()).find(d => d.vendorId === u.vendorId && d.productId === u.productId);
    const dev = known || await navigator.usb.requestDevice({ filters: [{ vendorId: u.vendorId, productId: u.productId }] });
    try { await dev.open(); if (!dev.configuration) await dev.selectConfiguration(1); await dev.claimInterface(0); } catch (e) { try { await dev.close(); } catch (e2) { /* was not open */ } throw new Error('The laser is connected but another program is using it. Close LightBurn or EZCAD, then try again. (' + e.message + ')'); }
    return new UsbTransport(dev, u);
  }
  constructor(dev, u) { this.dev = dev; this.u = u; }
  limit(p, what) { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`The controller did not respond (${what}).`)), 5000); })]).finally(() => clearTimeout(t)); }
  async write(b) { const r = await this.limit(this.dev.transferOut(this.u.out, b), 'sending'); if (r.status !== 'ok' || r.bytesWritten !== b.length) throw new Error('USB transfer failed: ' + r.status); }
  async read(n) { const r = await this.limit(this.dev.transferIn(this.u.in, n), 'reading'); if (r.status !== 'ok' || r.data.byteLength < n) throw new Error('USB transfer failed: ' + r.status); return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength); }
  async close() { try { await this.dev.releaseInterface(0); } catch (e) { /* unplugged */ } try { await this.dev.close(); } catch (e) { /* unplugged */ } }
}
class PracticeTransport { async write(b) { this.n = (this.n || 0) + 1; if (b.length > 12) await sleep(2); } async read() { return new Uint8Array(Uint16Array.of(0, 0, 0, 0x20).buffer); } async close() {} }
const b64u16 = s => new Uint16Array(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer);
function lensTable(m) { if (m.lens === 'none') return null; if (m.lens === 'file' && S.lens[S.machineId]) return b64u16(S.lens[S.machineId]); return b64u16(DATA.lens); }
async function connect() {
  if (L.running) return;
  if (L.drv) { const d = L.drv; L.drv = null; L.framed = ''; await d.close(); log('Disconnected'); sync(); return; }
  const m = M(); L.busy = true; sync();
  let io;
  try {
    io = S.practice ? new PracticeTransport() : await UsbTransport.open(m);
    const d = new SC.DRIVERS[m.driver](m, io, sleep, log), info = await d.init(lensTable(m));
    L.drv = d; log(S.practice ? 'Practice mode: nothing is sent to a laser' : `Connected. Controller ${info.serial}, version ${info.version}`);
  } catch (e) { if (io) await io.close(); if (e.name !== 'NotFoundError') { toast(e.message, true); log(e.message); } else S.open.machine = true; }
  L.busy = false; sync();
}
if (navigator.usb) navigator.usb.addEventListener('disconnect', e => { if (L.drv && L.drv.io.dev === e.device) { L.drv = null; L.framed = ''; toast('The laser was unplugged or switched off.', true); sync(); } });
function currentJob() {
  if (S.page === 'calibrate') { const d = gridDesign(), k = JSON.stringify([d, S.black]); if (C.jobKey !== k) { C.jobKey = k; C.job = { job: SC.gridJob(d, S.black, TICK()), problem: gridProblem(d), grid: d }; C.job.est = SC.estimateJob(C.job.job); } return { title: 'Test grid', ...C.job }; }
  if (!I.res) return null;
  const k = JSON.stringify([S.black, S.set.cx, S.set.cy]);
  if (!I.job || I.jobKey !== k) { const s = { ...I.resSet, cx: S.set.cx, cy: S.set.cy }; I.jobKey = k; I.job = { job: SC.imageJob(I.res, s, I.resColors, S.black, TICK(), I.name) }; const c = I.resColors; if (c.power > 100 || I.res.pal.f[I.res.pal.n - 1] > M().freqMax(c.pulse) * 1.001) I.job.problem = 'These colors use settings beyond the limits of this laser.'; I.job.est = SC.estimateJob(I.job.job, M().timing); if (I.res.mask && S.black.freq > M().freqMax(S.black.pulse)) I.job.problem = `The black pass frequency is above this laser's limit for ${S.black.pulse} ns.`; }
  return { title: I.name, ...I.job, stale: I.busy };
}
const boxKey = j => S.page + j.job.bbox.map(v => v.toFixed(3)).join();
function jobProblem(j) { const h = M().fieldMm / 2, b = j.job.bbox; if (Math.min(b[0], b[1]) < -h || Math.max(b[2], b[3]) > h) return `Does not fit the ${fmt(M().fieldMm, 1)} mm field.`; return j.problem || ''; }
function dock() {
  const j = L.running === 'mark' ? null : currentJob(), chip = $('chip'), on = !!L.drv, bf = $('bFrame'), bs = $('bStart');
  chip.className = 'chip' + (on ? ' on' : '') + (L.running === 'mark' ? ' fire' : ''); $('chipText').textContent = `${M().name.split(' ').pop()}: ${L.running === 'mark' ? 'marking' : L.busy ? 'connecting' : on ? (S.practice ? 'practice mode' : 'connected') : 'connect'}`;
  if (L.running === 'mark') { $('bar').firstChild.style.width = 100 * L.prog + '%'; const left = Math.max(0, L.est - (Date.now() - L.t0) / 1000); $('jobName').textContent = 'Marking ' + L.name; $('jobInfo').textContent = `${Math.round(100 * L.prog)} % sent, about ${dur(left)} left`; }
  else {
    $('bar').firstChild.style.width = 0; let info = '', name = j ? j.title : 'Nothing to mark yet';
    if (j) { const b = j.job.bbox, p = jobProblem(j), k = boxKey(j); if (L.framed && L.framed !== k) L.framed = ''; info = p || `${fmt(b[2] - b[0], 1)} × ${fmt(b[3] - b[1], 1)} mm, about ${dur(j.est.seconds)}. ` + (L.running === 'frame' ? 'Framing with the red dot.' : !on ? 'Connect the laser to mark it.' : !L.framed ? 'Frame it to check the position.' : 'Ready.'); j.bad = !!p; }
    else info = S.page === 'create' ? 'Choose a picture first.' : '';
    $('jobName').textContent = name; $('jobInfo').textContent = info;
  }
  const can = on && j && !j.bad && !L.running;
  bf.textContent = L.running === 'frame' ? 'Stop framing' : 'Frame'; bf.disabled = L.running !== 'frame' && !can;
  bs.disabled = !(can && L.framed && !j.stale); $('bStop').disabled = !on;
}
async function frame() {
  if (L.running === 'frame') { L.loop = false; L.drv.stop(); return; }
  const j = currentJob(), k = boxKey(j); L.running = 'frame'; L.loop = true; L.framed = ''; sync();
  try { while (L.loop && L.drv) { if (!await L.drv.frame(j.job.bbox)) break; L.framed = k; sync(); } L.framed = k; } catch (e) { L.framed = ''; toast(e.message, true); log(e.message); }
  L.running = ''; sync();
}
async function start() {
  const j = currentJob(); if (!j || j.stale || !L.drv || L.framed !== boxKey(j) || L.running) return;
  const b = j.job.bbox, img = S.page === 'create', d = $('confirm');
  $('confirmBody').replaceChildren(el('dl', { className: 'kv' }, el('dt', {}, 'Job'), el('dd', {}, j.title), el('dt', {}, 'Area'), el('dd', {}, `${fmt(b[2] - b[0], 1)} × ${fmt(b[3] - b[1], 1)} mm`), el('dt', {}, 'Time'), el('dd', {}, 'about ' + dur(j.est.seconds)), ...(img ? [el('dt', {}, 'Colors'), el('dd', {}, I.resColors.name)] : [])), el('div', { className: 'note' }, S.practice ? 'Practice mode: nothing is sent to a laser.' : 'This is a class 4 laser. Close the enclosure or wear eye protection for its wavelength, run the extraction, and stay with the machine.'));
  d.returnValue = 'no'; d.showModal(); await new Promise(r => { d.onclose = r; });
  if (d.returnValue !== 'yes' || L.running || !L.drv) { sync(); return; }
  const made = img ? null : keepGrid(j.grid);
  Object.assign(L, { running: 'mark', t0: Date.now(), est: j.est.seconds, prog: 0, name: j.title }); sync(); log(`Started ${j.title}: ${dur(j.est.seconds)} estimated`);
  let lock = null, last = 0; try { lock = await navigator.wakeLock.request('screen'); } catch (e) { /* not supported */ }
  try {
    const ok = await L.drv.mark(j.job, p => { L.prog = p; if (Date.now() - last > 200) { last = Date.now(); dock(); } });
    const t = dur((Date.now() - L.t0) / 1000); log(ok ? `Finished in ${t}` : `Stopped after ${t}`); toast(ok ? `Finished in ${t}.` + (img ? '' : ' Take a photo with white paper beside the plate, then go to step 2.') : 'Stopped. The laser is off.'); if (ok && made) { L.running = ''; Object.assign(C, { design: made, photo: null, marks: null, paper: null, cells: null, placing: null, row: -1, fit: null }); $('photoDrop').hidden = false; if (S.page === 'calibrate') goStep('g2'); }
  } catch (e) { toast('Marking stopped: ' + e.message, true); log(e.message); }
  if (lock) lock.release(); L.running = ''; sync();
}
async function stop() { if (!L.drv) return; L.loop = false; log('Stop pressed'); try { await L.drv.stop(); } catch (e) { toast('The stop command did not get through: ' + e.message + ' Use the emergency stop on the laser.', true); } sync(); }
$('bFrame').onclick = frame; $('bStart').onclick = start; $('bStop').onclick = stop; $('chip').onclick = () => { if (!L.drv) connect(); else { S.open.machine = true; sync(); $('side').scrollTop = 0; } };
addEventListener('keydown', e => { if (e.key === 'Escape' && L.running) { e.preventDefault(); stop(); } });
addEventListener('beforeunload', e => { if (L.running === 'mark') { e.preventDefault(); e.returnValue = ''; } });

// ------------------------------------------------------------------ cards
const set = (k, o = S.set, after = changed) => [() => o[k], v => { o[k] = v; after(); }];
const mset = k => [() => M()[k], v => { S.machine[S.machineId] = { ...S.machine[S.machineId], [k]: v }; save(); sync(); }];
const locked = () => !!L.drv;
const mOnly = f => v => { if (locked()) { toast('Disconnect the laser before changing its setup.'); sync(); return; } f(v); };
const mc = (label, k, o) => { const [g, s] = mset(k); return control(label, g, mOnly(s), { slider: false, ...o }); };
card('machine', 'both', 'Laser', () => `${M().name}${L.drv ? (S.practice ? ', practice' : ', connected') : ''}`, (() => {
  const b = btn('', connect, 'pri'); syncers.push(() => { b.textContent = L.drv ? 'Disconnect' : L.busy ? 'Connecting' : 'Connect'; b.disabled = !!L.running || !!L.busy; });
  const lens = select(() => [['builtin', SC.MACHINES[S.machineId].lensName], ...(S.lens[S.machineId] ? [['file', S.lens.name || 'Your file']] : []), ['none', 'No correction']], () => M().lens, mOnly(mset('lens')[1]));
  const open = btn('Load .cor file', mOnly(async () => { const f = await pickFile('.cor'); if (!f) return; try { const t = SC.readCor(await f.arrayBuffer()); S.lens[S.machineId] = btoa(String.fromCharCode(...new Uint8Array(t.buffer).subarray(0, 30000)) + String.fromCharCode(...new Uint8Array(t.buffer).subarray(30000))); S.lens.name = f.name; mset('lens')[1]('file'); } catch (e) { toast(e.message, true); } }));
  return [labelled('Machine', select(() => Object.entries(SC.MACHINES).map(([k, m]) => [k, m.name]), () => S.machineId, mOnly(v => { S.machineId = v; changed(); }))), (() => { const p = hint(''); syncers.push(() => { p.textContent = M().detail; }); return p; })(),
    el('div', { className: 'btns' }, b), toggle('Practice mode', () => S.practice, mOnly(v => { S.practice = v; save(); sync(); }), 'Try every step without a laser. Nothing is sent.'),
    navigator.usb ? hint('Close LightBurn and EZCAD first: only one program can use the laser. The USB driver that LightBurn installs works here too.') : el('div', { className: 'note bad' }, 'This browser cannot talk to the laser. Use Chrome or Edge on a computer. Everything else works.'),
    more('Lens and field', mc('Field size', 'fieldMm', { min: 20, max: 1000, unit: 'mm' }), el('div', { className: 'two' }, mc('Scale X', 'scaleX', { min: 0.8, max: 1.2, dec: 5, step: 0.001 }), mc('Scale Y', 'scaleY', { min: 0.8, max: 1.2, dec: 5, step: 0.001 })), labelled('Lens correction', lens), el('div', { className: 'btns' }, open),
      toggle('Swap X and Y', mset('swapXY')[0], mOnly(mset('swapXY')[1])), toggle('Flip X', mset('flipX')[0], mOnly(mset('flipX')[1])), toggle('Flip Y', mset('flipY')[0], mOnly(mset('flipY')[1])), el('div', { className: 'btns' }, btn('Reset to machine defaults', mOnly(() => { delete S.machine[S.machineId]; save(); sync(); })))),
    more('Activity log', el('div', { className: 'log', id: 'log' }))];
})());
// calibrate
const gset = k => set(k, S.grid, gridChanged), shown = (e, f) => { syncers.push(() => { e.hidden = !f(); }); return e; }, pulseSel = (g, s) => select(() => M().pulses.map(p => [String(p), p + ' ns']), () => String(g()), v => s(+v));
card('g1', 'calibrate', 'Test grid', () => gridLabel(gridDesign()), [
  labelled('Rows try different', choice([['power', 'Power'], ['pulse', 'Pulse width']], ...gset('vary'))),
  shown(el('div', {}, el('div', { className: 'two' }, control('Power from', ...gset('powerLo'), { min: 0.5, max: 100, unit: '%', slider: false }), control('to', ...gset('powerHi'), { min: 0.5, max: 100, unit: '%', slider: false })), control('Rows', () => S.grid.nRows, v => gset('nRows')[1](Math.round(v)), { min: 1, max: 20, step: 1, dec: 0 }), labelled('Pulse width', pulseSel(...gset('pulse')))), () => S.grid.vary === 'power'),
  shown(el('div', {}, labelled('Pulse widths', (() => { const d = el('div', { className: 'chips' }); syncers.push(() => d.replaceChildren(...M().pulses.map(p => { const b = el('button', { type: 'button', 'aria-pressed': S.grid.pulses.includes(p) }, p + ' ns'); b.onclick = () => { S.grid.pulses = S.grid.pulses.includes(p) ? S.grid.pulses.filter(q => q !== p) : [...S.grid.pulses, p]; gridChanged(); }; return b; }))); return d; })()), control('Power', ...gset('power'), { min: 0.5, max: 100, unit: '%', slider: false })), () => S.grid.vary === 'pulse'),
  el('div', { className: 'two' }, control('Frequency from', ...gset('freqLo'), { min: 1, max: 4000, step: 10, unit: 'kHz', slider: false }), control('to', ...gset('freqHi'), { min: 1, max: 4000, step: 10, unit: 'kHz', slider: false })),
  control('Columns', () => S.grid.nCols, v => gset('nCols')[1](Math.round(v)), { min: 6, max: 60, step: 1, dec: 0 }),
  (() => { const n = el('div', { className: 'note' }); syncers.push(() => { const d = gridDesign(), p = gridProblem(d); n.className = 'note' + (p ? ' bad' : ''); const lo = Math.min(S.grid.freqLo, S.grid.freqHi), hi = Math.max(S.grid.freqLo, S.grid.freqHi), c = SC.freqCount(lo, hi, TICK()); n.textContent = p || `The laser can make ${c} different frequencies between ${fmt(lo, 1)} and ${fmt(hi, 1)} kHz. ` + (c < S.grid.nCols ? `The grid uses all of them, so it has ${c} columns.` : `The grid uses ${d.freqs.length} of them, spaced as evenly as possible.`); }); return n; })(),
  more('Speed and size', control('Speed', ...gset('speed'), { min: 10, max: 7000, step: 50, unit: 'mm/s', slider: false }), control('Line spacing', ...gset('interval'), { min: 0.0005, max: 0.2, step: 0.0005, dec: 4, unit: 'mm', slider: false }), control('Patch size', ...gset('patch'), { min: 0.8, max: 6, step: 0.2, unit: 'mm', slider: false }), hint('Pictures use the same speed and line spacing as the grid they were calibrated with. Both change the colors.')),
  hint('Frame and start the grid from the bar at the bottom. Then photograph it.'),
], 1);
card('g2', 'calibrate', 'Photo', () => C.cells ? 'Colors read' : C.photo ? 'In progress' : 'No photo yet', [
  labelled('Which grid is in the photo?', select(() => [['', S.grids.length ? 'Choose a grid' : 'No grids marked yet'], ...S.grids.map(g => [g.id, `${gridLabel(g)}${g.created ? ', ' + new Date(g.created).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}`])], () => C.design ? C.design.id || '' : '', v => { const g = S.grids.find(q => q.id === v); if (g) useGrid(g); })),
  el('div', { className: 'btns' }, btn('Use the grid in step 1', () => useGrid(keepGrid(gridDesign()))), btn('Open grid file', async () => { const f = await pickFile('.json'); if (!f) return; try { const j = JSON.parse(await f.text()); useGrid(keepGrid(j.spec ? SC.importPythonGrid(j) : j.rows && j.freqs ? j : (() => { throw new Error('That is not a test grid file.'); })())); } catch (e) { toast(e.message, true); } })),
  el('div', { className: 'btns' }, btn('Choose photo', async () => { const f = await pickFile('image/*'); if (f) loadPhoto(f); }, 'pri'), btn('Save grid file', () => { const g = C.design || gridDesign(); download(safeName('grid ' + gridLabel(g).replace(/[:×]/g, '')) + '.json', new Blob([JSON.stringify(g)])); })),
  hint('Use soft, even light from a large source such as a light tent. Keep the white paper in the same light and do not let it blow out to pure white. A slightly dark photo is better than a bright one.'),
], 2);
card('g3', 'calibrate', 'Best row', () => C.row >= 0 && C.cells ? rowName(C.design.rows[C.row]) : '', [hint('The goal is one power and one pulse width that give as many different colors as possible. Click a row to choose it.')], 3);
const nameBox = el('input', { className: 'txt', type: 'text', 'aria-label': 'Name' }); nameBox.oninput = () => { C.name = nameBox.value; }; syncers.push(() => { if (document.activeElement !== nameBox) nameBox.value = C.name; });
card('g4', 'calibrate', 'Color model', () => C.fit && C.fit.pal ? `${Math.round(C.fit.pal.f[0])}–${Math.round(C.fit.pal.f[C.fit.pal.n - 1])} kHz` : '', [labelled('Name', nameBox),
  shown(el('div', {}, control('Lowest frequency', () => C.cells && C.row >= 0 ? colFreq(C.lo) : 0, v => { if (C.cells && C.row >= 0) setRange(Math.min(nearCol(v), Math.min(C.hi, lastCol()) - 5), C.hi); }, { min: 0, max: 1, bounds: () => [colFreq(0), colFreq(lastCol())], step: 1, dec: 0, unit: 'kHz' }),
    control('Highest frequency', () => C.cells && C.row >= 0 ? colFreq(C.hi) : 0, v => { if (C.cells && C.row >= 0) setRange(C.lo, Math.max(nearCol(v), C.lo + 5)); }, { min: 0, max: 1, bounds: () => [colFreq(0), colFreq(lastCol())], step: 1, dec: 0, unit: 'kHz' }),
    hint('Leave out weak or gray colors at either end of the row. The limits stop at measured patches, and pictures use only the frequencies between them.')), () => !!C.cells && C.row >= 0 && lastCol() > 5), (() => { const a = btn('Save and use for pictures', saveColors, 'pri'), b = btn('Mark a finer strip', finerStrip); syncers.push(() => { a.disabled = b.disabled = !(C.fit && C.fit.pal); }); return el('div', { className: 'btns' }, a, b); })(), hint('A finer strip repeats only this row with 40 frequencies. It gives a more accurate color model than one row of a large grid.')], 4);
syncers.push(() => { const d = { g1: S.grids.length > 0, g2: !!C.cells, g3: C.row >= 0, g4: S.library.length > 0 }; for (const k of STEPS) if (cards[k]) cards[k].c.classList.toggle('done', d[k] && !S.open[k]); });
// create
const colSel = select(() => colorSets().map(c => [c.id, c.name]), () => colors().id, v => { S.colorsId = v; changed(); paintBar(); });
card('image', 'create', 'Picture and size', () => I.src ? `${fmt(S.set.widthMm, 1)} mm wide` : '', [
  el('div', { className: 'btns', style: 'margin-top:6px' }, btn('Choose picture', async () => { const f = await pickFile('image/*'); if (f) loadImage(f); }), btn('Save preview', () => { if (I.prev) I.prev.toBlob(b => download(safeName(I.name.replace(/\.\w+$/, '')) + ' on steel.png', b)); })),
  control('Width', () => S.set.widthMm, v => { S.set.widthMm = v; if (I.key) saveEdits(); changed(); }, { min: 2, max: 240, smax: 150, step: 1, unit: 'mm' }),
  (() => { const h = hint(''); syncers.push(() => { h.textContent = I.src ? `Height ${fmt(S.set.widthMm * I.src.img.height / I.src.img.width, 1)} mm` : ''; }); return h; })(),
  labelled('Steel colors', colSel), shown(el('div', { className: 'note' }, 'These starter colors were measured on one GM100 and one sheet of 304 stainless. For good results on your own laser, make a test grid on the Calibrate page.'), () => colors().id === 'starter'),
  more('Position and dot size', control('Dot size', ...set('pixelMm'), { min: 0.02, max: 1, smin: 0.05, smax: 0.3, step: 0.01, unit: 'mm' }), el('div', { className: 'two' }, control('Center X', ...set('cx', S.set, () => { save(); sync(); }), { min: -200, max: 200, unit: 'mm', slider: false }), control('Center Y', ...set('cy', S.set, () => { save(); sync(); }), { min: -200, max: 200, unit: 'mm', slider: false }))),
  more('Share or remove color sets', el('div', { className: 'btns' }, btn('Export', () => { const c = colors(); download(safeName(c.name) + '.steelcolor.json', new Blob([JSON.stringify({ type: 'steelcolor-colors', ...c }, null, 1)])); }), btn('Import', async () => { const f = await pickFile('.json'); if (!f) return; try { const c = JSON.parse(await f.text()); if (c.type !== 'steelcolor-colors') throw new Error('That is not a color set file.'); checkColors(c); delete c.type; c.id = Date.now().toString(36); S.library = [c, ...S.library]; S.colorsId = c.id; changed(); } catch (e) { toast(e.message, true); } }),
    (() => { const b = btn('Remove', () => { const c = colors(); if (c.id !== 'starter' && confirm(`Remove "${c.name}"? This cannot be undone.`)) { S.library = S.library.filter(q => q.id !== c.id); S.colorsId = 'starter'; changed(); } }); syncers.push(() => { b.disabled = colors().id === 'starter'; }); return b; })())),
]);
const resetTo = keys => el('div', { className: 'btns' }, btn('Reset these', () => { for (const k of keys) S.set[k] = SC.IMAGE_DEFAULTS[k]; document.activeElement.blur(); changed(); }));
card('color', 'create', 'Color', () => `vibrance ${fmt(S.set.vibrance, 2)}`, [
  control('Vibrance', ...set('vibrance'), { min: 0, max: 3, smax: 2, step: 0.05, hint: 'Boosts dull colors more than strong ones.' }), control('Saturation', ...set('saturation'), { min: 0, max: 3, smax: 2, step: 0.05 }), control('Brightness', ...set('exposure'), { min: -50, max: 50, smin: -30, smax: 30, step: 1 }),
  control('Grays only below', ...set('greyChroma'), { min: 0, max: 100, smax: 40, step: 1, hint: 'Picture colors stronger than this never turn gray on the steel. Lower it to keep more color; 100 turns this off.' }),
  more('Fine control', control('Use full light-to-dark range', ...set('lightnessRemap'), { min: 0, max: 1, step: 0.05 }), control('Lightness priority', ...set('lightnessWeight'), { min: 0, max: 1, step: 0.05, hint: 'Lower values protect hue; higher values protect shading.' }), control('Strength priority', ...set('chromaWeight'), { min: 0, max: 1, step: 0.05, hint: 'How closely color strength must match, compared with hue.' })), resetTo(['vibrance', 'saturation', 'exposure', 'greyChroma', 'lightnessRemap', 'lightnessWeight', 'chromaWeight'])]);
const gapText = () => { const g = palette().gap; return g ? `These colors have nothing between hue ${Math.round(g.lo)}° and ${Math.round(g.hi)}°.` : 'These colors cover every hue, so nothing is replaced.'; };
const anchorCss = side => { const p = palette(), k = side ? S.set.targetHigh : S.set.targetLow; if (k > 0) return freqCss(k); if (!p.gap) return ''; const h = side ? p.gap.ahi : p.gap.alo; let b = 0, d = 1e9; p.lab.forEach((l, i) => { const e = Math.hypot(l[1], l[2]) >= 8 ? Math.abs((Math.atan2(l[2], l[1]) * 180 / Math.PI - h + 540) % 360 - 180) : 1e9; if (e < d) { d = e; b = i; } }); return SC.css(p.show[b]); };
card('gap', 'create', 'Missing greens', () => S.set.hueCutOn ? `become ${S.set.targetHigh > 0 ? Math.round(S.set.targetHigh) + ' kHz' : 'nearest color'}` : 'off', [
  toggle('Replace hues the steel cannot make', ...set('hueCutOn'), 'Without this, greens tend to turn gray.'), (() => { const h = hint(''); syncers.push(() => { h.textContent = gapText(); }); return h; })(),
  toggle('Keep yellows and oranges', ...set('yellowOn'), 'Strong yellows stay gold, whatever the settings below say.'),
  more('What counts as yellow', control('Up to hue', ...set('yellowTo'), { min: 80, max: 150, step: 1, unit: '°', hint: 'Raise it if greenish yellows still turn teal.' }), control('Color strength above', ...set('yellowMin'), { min: 0, max: 120, smax: 80, step: 1, hint: 'Lower it to keep paler yellows. Too low, and olive backgrounds turn gold.' })),
  control('Greens and teals become', ...set('targetHigh'), { min: 0, max: 4000, smin: 0, smax: 900, step: 5, unit: 'kHz', swatch: () => anchorCss(1), hint: '0 picks the strongest color next to the gap.' }), control('Yellow-greens become', ...set('targetLow'), { min: 0, max: 4000, smin: 0, smax: 900, step: 5, unit: 'kHz', swatch: () => anchorCss(0) }),
  control('Divide them at hue', ...set('hueCut'), { min: 0, max: 360, smin: 60, smax: 220, step: 1, unit: '°', hint: 'Yellow is near 90°, green 135°, teal 200°. At 80° every missing hue goes to the first color.' }), resetTo(['hueCutOn', 'hueCut', 'targetHigh', 'targetLow', 'yellowOn', 'yellowTo', 'yellowMin'])]);
card('smooth', 'create', 'Smoothing', () => S.set.smoothMm > 0 ? `${fmt(S.set.smoothMm, 2)} mm` : 'off', [
  control('Blend distance', ...set('smoothMm'), { min: 0, max: 10, smax: 4, step: 0.1, unit: 'mm', hint: 'Turns sudden steps between two shades into a gradual change, without crossing edges in the picture.' }),
  toggle('In-between shades', ...set('fineSteps'), 'The laser has only a few dozen frequencies in this range. Alternating two neighbors from line to line, far finer than the beam, gives the shades between them. Turn off to use only the laser’s own steps.'),
  more('Fine control', control('Treat as an edge above', ...set('smoothEdge'), { min: 1, max: 100, smax: 60, step: 1, unit: 'ΔE' }), control('Largest jump to blend', ...set('smoothMaxKhz'), { min: 5, max: 2000, smax: 400, step: 5, unit: 'kHz' })), resetTo(['smoothMm', 'fineSteps', 'smoothEdge', 'smoothMaxKhz'])]);
card('paint', 'create', 'Paint bucket', () => I.fills.length ? `${I.fills.length} area${I.fills.length > 1 ? 's' : ''}` : '', [
  (() => { const b = btn('Recolor an area', () => { if (!I.res) return toast('Choose a picture first.'); I.sel = -1; I.region = null; I.painting = !I.painting; paintBar(); sync(); }, 'pri'); return el('div', { className: 'btns', style: 'margin-top:6px' }, b); })(),
  (() => { const u = el('ul', { className: 'fills' }); syncers.push(() => u.replaceChildren(...I.fills.map((f, i) => { const b = el('button', { type: 'button', 'aria-pressed': i === I.sel }, el('i', { style: `background:${freqCss(f.f)}` }), `Area ${i + 1}`, el('span', { style: 'margin-left:auto;color:var(--mute);font-family:var(--num)' }, Math.round(f.f) + ' kHz')); b.onclick = () => selectFill(i === I.sel ? -1 : i); return el('li', {}, b); }))); return u; })(),
  hint('Click an area in the picture, then slide its color. Painted areas blend into their surroundings and are remembered for this picture.')]);
const bset = k => set(k, S.black, () => { save(); sync(); });
card('black', 'create', 'Black outlines', () => S.set.blackOn ? (I.res ? `${(100 * I.res.black).toFixed(0)} % of the picture` : 'on') : 'off', [
  toggle('Mark black in a second pass', ...set('blackOn')), toggle('Dark areas', ...set('darkOn')), control('Darker than', ...set('darkL'), { min: 0, max: 100, smax: 60, step: 1, hint: 'Lightness in the original, 0 is black and 100 is white.' }),
  toggle('Lines between different colors', ...set('edgeOn')), control('Color difference needed', ...set('edgeDE'), { min: 1, max: 200, smin: 5, smax: 100, step: 1, hint: 'Lower values draw more lines.' }), control('Line width', ...set('edgeWidthMm'), { min: 0.02, max: 5, smin: 0.05, smax: 1, step: 0.05, unit: 'mm' }),
  more('Fine control', control('Ignore detail finer than', ...set('edgeSmoothMm'), { min: 0, max: 5, smax: 1, step: 0.05, unit: 'mm' }), control('Shortest line', ...set('edgeLenMm'), { min: 0, max: 100, smax: 5, step: 0.1, unit: 'mm' })),
  more('Laser setting for black', control('Power', ...bset('power'), { min: 0.5, max: 100, unit: '%', slider: false }), control('Frequency', ...bset('freq'), { min: 1, max: 4000, unit: 'kHz', step: 10, slider: false }), labelled('Pulse width', pulseSel(...bset('pulse'))), control('Speed', ...bset('speed'), { min: 10, max: 7000, unit: 'mm/s', step: 50, slider: false }), control('Line spacing', ...bset('interval'), { min: 0.0005, max: 0.2, dec: 4, step: 0.0005, unit: 'mm', slider: false }), hint('Also used for the corner marks of test grids.')),
  resetTo(['blackOn', 'darkOn', 'darkL', 'edgeOn', 'edgeDE', 'edgeWidthMm', 'edgeSmoothMm', 'edgeLenMm'])]);
card('path', 'create', 'Laser settings', () => { const c = colors(); return `${fmt(c.power, 2)} %, ${c.pulse} ns`; }, [(() => { const d = el('dl', { className: 'kv' }); syncers.push(() => { const c = colors(), p = palette(), n = Math.round(p.q[0] - p.q[p.n - 1]) + 1; d.replaceChildren(...[['Power', fmt(c.power, 2) + ' %'], ['Pulse width', c.pulse + ' ns'], ['Speed', fmt(c.speed) + ' mm/s'], ['Line spacing', fmt(c.interval, 4) + ' mm'], ['Lines', c.bidir ? 'back and forth' : 'one way'], ['Frequency', `${Math.round(p.f[0])}–${Math.round(p.f[p.n - 1])} kHz`], ['Laser steps in that range', String(n)]].flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])); }); return d; })(), hint('These come from the test grid the colors were measured on. Changing them would change the colors, so they are set on the Calibrate page.')]);

// ------------------------------------------------------------------ pages
function showPage() {
  for (const b of document.querySelectorAll('.nav button')) b.setAttribute('aria-pressed', b.dataset.page === S.page);
  const v = S.page === 'create' ? 'vImage' : VIEW[S.step]; for (const e of document.querySelectorAll('.view')) e.classList.toggle('on', e.id === v);
  $('project').hidden = S.page !== 'create'; $('temperMark').hidden = true; sync(); if (S.page === 'create') { imgView.paint(); hoverImage(); if (barStrip) requestAnimationFrame(barStrip); } else { readout('', '', ''); if (S.step === 'g1') gridChanged(); if (S.step === 'g2') { if (!C.design && S.grids.length) C.design = S.grids[0]; tips(); photoView.paint(); sync(); } drawRows(); drawModel(); }
}
for (const b of document.querySelectorAll('.nav button')) b.onclick = () => { S.page = b.dataset.page; save(); showPage(); };
$('bSave').onclick = saveProject; $('bOpen').onclick = async () => { const f = await pickFile(PROJECT); if (f) openProject(f); };
dropZone($('vImage'), $('imageDrop'), loadImage); dropZone($('vPhoto'), $('photoDrop'), loadPhoto);
$('testPic').onclick = e => { e.preventDefault(); testPicture(); };
addEventListener('resize', () => { drawTemper(); drawModel(); if (barStrip) barStrip(); }); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', showPage);
palette(); showPage();
