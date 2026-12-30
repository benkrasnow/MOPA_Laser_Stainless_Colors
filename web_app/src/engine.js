/* SteelColor web engine: colour maths, calibration grid, photo analysis, colour curve, image
 * pipeline and laser drivers. No DOM access: the same text runs in the page, in a worker and in
 * node (tests compare it with the Python program). */
const SC = (() => {
'use strict';

// ------------------------------------------------------------------ helpers
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;
function pyRound(x) {                       // round half to even, like Python's round()
  const r = Math.round(x);
  return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
function median(arr) {
  const a = Float64Array.from(arr).sort(), n = a.length;
  return n ? (n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : NaN;
}
function percentileSorted(a, p) {           // numpy's default (linear) percentile of a sorted array
  const k = (a.length - 1) * p / 100, i = Math.floor(k), j = Math.min(i + 1, a.length - 1);
  return a[i] + (a[j] - a[i]) * (k - i);
}

// ------------------------------------------------------------------ colour
const mul3 = (A, B) => A.map(r => B[0].map((_, j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const mulV = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  return [[A / D, (c * h - b * i) / D, (b * f - c * e) / D], [B / D, (a * i - c * g) / D, (c * d - a * f) / D],
    [C / D, (b * g - a * h) / D, (a * e - b * d) / D]];
}
const XYZ2RGB = [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]];
const D65 = [0.95047, 1.0, 1.08883], D50 = [0.96422, 1.0, 0.82521];
const BRAD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
function adaptM(src, dst) {
  const s = mulV(BRAD, src), d = mulV(BRAD, dst);
  return mul3(inv3(BRAD), mul3([[d[0] / s[0], 0, 0], [0, d[1] / s[1], 0], [0, 0, d[2] / s[2]]], BRAD));
}
const RGB2XYZ50 = mul3(adaptM(D65, D50), inv3(XYZ2RGB));      // linear sRGB -> XYZ (D50)
const XYZ502RGB = mul3(XYZ2RGB, adaptM(D50, D65));
const dec = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const enc = v => (v = clamp(v, 0, 1)) <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
const DEC8 = Float32Array.from({ length: 256 }, (_, i) => dec(i / 255));
const fLab = t => t > 216 / 24389 ? Math.cbrt(t) : t / (3 * 36 / 841) + 4 / 29;
const fInv = t => t > 6 / 29 ? t * t * t : 3 * 36 / 841 * (t - 4 / 29);
function xyzToLab(X, Y, Z) {
  const x = fLab(X / D50[0]), y = fLab(Y), z = fLab(Z / D50[2]);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function labToXyz(L, a, b) {
  const y = (L + 16) / 116;
  return [fInv(y + a / 500) * D50[0], fInv(y), fInv(y - b / 200) * D50[2]];
}
function linToLab(r, g, b) {
  const M = RGB2XYZ50;
  return xyzToLab(M[0][0] * r + M[0][1] * g + M[0][2] * b, M[1][0] * r + M[1][1] * g + M[1][2] * b,
    M[2][0] * r + M[2][1] * g + M[2][2] * b);
}
const labToLin = lab => mulV(XYZ502RGB, labToXyz(lab[0], lab[1], lab[2]));
const labToRgb8 = (lab, gain = 1) => labToLin(lab).map(v => Math.round(255 * enc(v * gain)));
/* Scale (<=1) that brings the brightest of these colours just inside the display: polished steel
 * patches are often brighter than the white paper (L* > 100) and would clip to pale pastels. */
function displayGain(labs) {
  let m = 0;
  for (const l of labs) m = Math.max(m, ...labToLin(l));
  return m > 0 ? Math.min(1, 1 / m) : 1;
}
const css = rgb => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

function deltaE2000(l1, l2) {
  const [L1, a1, b1] = l1, [L2, a2, b2] = l2, rad = Math.PI / 180, p7 = 25 ** 7;
  const Cb = (hyp(a1, b1) + hyp(a2, b2)) / 2, G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + p7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2, C1 = hyp(a1p, b1), C2 = hyp(a2p, b2);
  const h1 = (Math.atan2(b1, a1p) / rad + 360) % 360, h2 = (Math.atan2(b2, a2p) / rad + 360) % 360;
  let dh = h2 - h1;
  dh = C1 * C2 === 0 ? 0 : dh > 180 ? dh - 360 : dh < -180 ? dh + 360 : dh;
  const dL = L2 - L1, dC = C2 - C1, dH = 2 * Math.sqrt(C1 * C2) * Math.sin(dh / 2 * rad);
  const Lm = (L1 + L2) / 2, Cm = (C1 + C2) / 2, hs = h1 + h2;
  const hm = C1 * C2 === 0 ? hs : Math.abs(h1 - h2) > 180 ? (hs < 360 ? hs + 360 : hs - 360) / 2 : hs / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad)
    - 0.2 * Math.cos((4 * hm - 63) * rad);
  const Sl = 1 + 0.015 * (Lm - 50) ** 2 / Math.sqrt(20 + (Lm - 50) ** 2), Sc = 1 + 0.045 * Cm, Sh = 1 + 0.015 * Cm * T;
  const Rt = -Math.sin(2 * 30 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad) * 2 * Math.sqrt(Cm ** 7 / (Cm ** 7 + p7));
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

// ------------------------------------------------------------------ frequency steps
/* The controller times pulses with a clock: the period is a whole number of ticks
 * (EZCAD2 boards: 50 ns, so 500 kHz = 40 ticks and the next steps are 488 and 513 kHz). */
const ticksOf = (f, tick) => Math.max(1, pyRound(tick / f));
const realFreq = (f, tick) => tick / ticksOf(f, tick);

// ------------------------------------------------------------------ calibration grid
/* design: { name, vary:'power'|'pulse', rows:[{power,pulse}], freqs:[kHz], speed, interval, bidir,
 *           patch, pitch, mark (corner square), margin, black } ; origin = centre, +y up, mm */
/* How many different frequencies the laser can make from lo to hi (one per whole clock tick of period). */
const freqCount = (lo, hi, tick) => ticksOf(lo, tick) - ticksOf(hi, tick) + 1;
/* n different real frequencies from lo to hi, as evenly spaced as the laser's steps allow; all of them if there are fewer than n. */
function gridFreqs(lo, hi, n, tick) {
  const a = ticksOf(lo, tick), b = ticksOf(hi, tick); n = Math.min(n, a - b + 1);
  if (n <= 1) return [tick / a];
  const t = Array.from({ length: n }, (_, i) => ticksOf(lo + (hi - lo) * i / (n - 1), tick));
  for (let i = 1; i < n; i++) t[i] = Math.min(t[i], t[i - 1] - 1);
  t[n - 1] = b; for (let i = n - 2; i >= 0; i--) t[i] = Math.max(t[i], t[i + 1] + 1);
  return t.map(q => tick / q);
}
function gridGeom(d) {
  const W = d.freqs.length * d.pitch, H = d.rows.length * d.pitch, off = d.margin + d.mark / 2;
  const hw = W / 2 + off, hh = H / 2 + off, cx = d.cx || 0, cy = d.cy || 0;
  const marks = [[cx - hw, cy + hh], [cx + hw, cy + hh], [cx + hw, cy - hh], [cx - hw, cy - hh]];
  return {
    W, H, marks, dot: [marks[0][0] + d.mark * 1.25, marks[0][1]], dotSize: d.mark / 2,
    cell: (r, c) => [cx - W / 2 + (c + 0.5) * d.pitch, cy + H / 2 - (r + 0.5) * d.pitch],
    bbox: [cx - hw - d.mark / 2, cy - hh - d.mark / 2, cx + hw + d.mark / 2, cy + hh + d.mark / 2],
    lineMm: W - (d.pitch - d.patch),
  };
}
/* Accept a grid file saved by the Python program (factorial, frequency across). */
function importPythonGrid(j) {
  const s = j.spec, cols = s.cols, cells = j.cells;
  if (s.col_widths || (s.path_mode && s.path_mode !== 'continuous')) throw new Error('This kind of grid is not supported here.');
  if (s.layout !== 'compact') throw new Error('This grid uses the old wide layout, which is not supported here.');
  const rows = [], bare = [], freqs = Array.from({ length: cols }, (_, i) => (cells.find((c, k) => c && k % cols === i) || {}).freq_khz);
  for (let r = 0; r < s.rows; r++) {
    const row = cells.slice(r * cols, (r + 1) * cols), a = row.find(c => c);
    if (!a || row.some((c, i) => c && (Math.abs(c.freq_khz - freqs[i]) > 0.01 || c.power !== a.power || c.pulse_ns !== a.pulse_ns)))
      throw new Error('Only grids with frequency across and one power or pulse width per row can be used.');
    row.forEach((c, i) => { if (!c) bare.push(r + ',' + i); });
    rows.push({ power: a.power, pulse: a.pulse_ns });
  }
  const c0 = cells.find(c => c), up = freqs[0] < freqs[freqs.length - 1];
  if (!up) throw new Error('Frequency must increase from left to right.');
  return { name: j.name, vary: new Set(rows.map(r => r.pulse)).size > 1 ? 'pulse' : 'power', rows, freqs, speed: c0.speed,
    interval: s.line_interval, bidir: c0.bidir !== false, patch: s.patch_mm, pitch: s.pitch_mm, mark: s.fiducial_mm,
    margin: s.margin_mm, bare, created: j.created };
}

// ------------------------------------------------------------------ photo analysis
function solve(A, b) {                      // Gaussian elimination with pivoting
  const n = b.length;
  A = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let k = i + 1; k < n; k++) {
      const f = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = A[i][n];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}
function homography(src, dst) {             // 4 point pairs -> function (x,y) => [u,v]
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(u, v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return (x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  };
}
/* Connected components of a 0/1 mask. eight: diagonal neighbours count. Returns labels (0 = background)
 * and per-label [area, x0, y0, x1, y1, sumx, sumy]. */
function components(mask, W, H, eight) {
  const lab = new Int32Array(W * H), stack = new Int32Array(W * H), st = [null];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s]) continue;
    const id = st.length;
    let n = 0, area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, sx = 0, sy = 0;
    stack[n++] = s; lab[s] = id;
    while (n) {
      const p = stack[--n], x = p % W, y = (p - x) / W;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!eight && dx && dy)) continue;
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = Y * W + X;
        if (mask[q] && !lab[q]) { lab[q] = id; stack[n++] = q; }
      }
    }
    st.push([area, x0, y0, x1, y1, sx, sy]);
  }
  return { lab, st };
}
/* Find the grid's four corner squares (TL, TR, BR, BL in photo pixels), or null. The grid's own
 * geometry says how long its sides are and where the small dot sits. The plate may be tilted, but the
 * photo must be the right way up. Tries dark marks and bright marks. */
function detectMarks(img, design) {
  const S = Math.max(1, Math.max(img.width, img.height) / 1100, Math.sqrt(img.width * img.height / 400000)), W = Math.floor(img.width / S), H = Math.floor(img.height / S);
  const g0 = new Uint8Array(W * H), w0 = new Uint8Array(W * H), d = img.data;   // brightness, and warm against cool
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xa = Math.floor(x * S), ya = Math.floor(y * S), xb = Math.max(xa + 1, Math.floor((x + 1) * S)), yb = Math.max(ya + 1, Math.floor((y + 1) * S));
    let s = 0, t = 0, n = 0;
    for (let v = ya; v < yb; v++) for (let u = xa; u < xb; u++) { const i = 4 * (v * img.width + u); s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; t += d[i] - d[i + 2]; n++; }
    g0[y * W + x] = s / n; w0[y * W + x] = clamp(128 + 1.5 * t / n, 0, 255);
  }
  // Uneven light means no single brightness level shows every mark, so blobs are collected over many
  // levels. Morphology first removes brushing scratches between marks and streaks inside them.
  const G = gridGeom(design), full = Math.max(W, H) * design.mark / Math.max(G.bbox[2] - G.bbox[0], G.bbox[3] - G.bbox[1]);
  const all = [], gf = new Float32Array(g0);
  gf.warm = new Float32Array(w0);                        // brown marks can be as bright as the steel but never as cool
  let best = null;
  for (const k of [2, 3]) {
  for (const [src, bright] of [[g0, true], [g0, false], [w0, true], [w0, false]]) {
    const g = bright ? src : src.map(v => 255 - v), m = minmax(minmax(minmax(minmax(g, W, H, k, true), W, H, k, false), W, H, k, false), W, H, k, true);
    const hist = new Uint32Array(256);
    for (const v of m) hist[v]++;
    const pct = p => { let s = 0; for (let i = 0; i < 256; i++) { s += hist[i]; if (s >= p * m.length / 100) return i; } return 255; };
    const lo = pct(2), hi = pct(98), levels = new Set();
    for (let i = 1; i <= 11; i++) levels.add(Math.round(lo + (hi - lo) * (i / 12) ** 1.3));
    for (const thr of levels) all.push(...blobsAt(m, W, H, thr).filter(b => b.a > (0.12 * full) ** 2 && b.a < (1.15 * full) ** 2));
  }
  const rank = b => b.q * b.a ** 0.25;                   // whole squares before pieces of them
  all.sort((a, b) => rank(b) - rank(a));
  const blobs = [], cand = [];
  for (const b of all) if (!blobs.some(o => hyp(o.x - b.x, o.y - b.y) < 0.5 * Math.sqrt(Math.min(o.a, b.a)))) blobs.push(b);
  const score = pts => gridContrast(gf, W, H, design, pts);
  const step1 = pts => hyp(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) / (G.marks[1][0] - G.marks[0][0]);   // pixels per mm
  const widen = c => {                                   // corners can start a patch or more away: move sides, then single corners
    const h = design.pitch * step1(c.pts) / 3;
    let { v, pts } = c;
    for (let it = 0, moved = true; moved && it < 3; it++) {
      moved = false;
      for (const set of [[0, 3], [1, 2], [0, 1], [2, 3], [0, 1, 2, 3], [0], [1], [2], [3]]) {
        const o = pts;
        for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) { const q = o.map((p, k) => set.includes(k) ? [p[0] + a * h, p[1] + b * h] : p), u = score(q); if (u > v + 1e-6) { v = u; pts = q; moved = true; } }
      }
    }
    return climb(pts, v);
  };
  const settle = pts => {                                // finish on the center of each mark that was seen as a clean square
    const r = design.mark * step1(pts);
    return pts.map(p => {
      const o = all.filter(b => hyp(b.x - p[0], b.y - p[1]) < 0.45 * r && b.q > 0.7 && b.a > 0.55 * r * r && b.a < 1.4 * r * r).sort((a, b) => b.q - a.q)[0];
      return o ? [o.x, o.y] : p;
    });
  };
  const climb = (pts, v) => {                           // slide the corners until patches and gaps line up best
    for (const step of [4, 2, 1, 0.5]) for (let it = 0, moved = true; moved && it < 8; it++) {
      moved = false;
      for (let i = 0; i < 4; i++) for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const q = pts.map((p, k) => k === i ? [p[0] + dx, p[1] + dy] : p), u = score(q);
        if (u > v + 1e-6) { v = u; pts = q; moved = true; }
      }
    }
    return { v, pts };
  };
  const tryAll = sets => { for (const pts of sets) { const v = score(pts); if (v > 0) cand.push({ v, pts }); } };
  if (design.rows.length > 2) tryAll(latticeSets(blobs, design));
  if (!cand.length || design.rows.length < 5) tryAll(markSets(blobs, design));
  cand.sort((a, b) => b.v - a.v);
  const distinct = (list, n, dist) => { const o = []; for (const c of list) { if (o.length === n) break; if (!o.some(e => e.pts.every((p, i) => hyp(p[0] - c.pts[i][0], p[1] - c.pts[i][1]) < dist))) o.push(c); } return o; };
  const tops = distinct(distinct(cand, 60, 3).map(c => climb(c.pts, c.v)).sort((a, b) => b.v - a.v), 8, 4);
  for (const c of tops) {
    const r = c.v > 0.92 ? c : widen(c);
    if (upright(r.pts) && (!best || r.v > best.v)) best = r;
    if (best && best.v > 0.9) break;
  }
  if (best && best.v > 0.7) { best.pts = settle(best.pts); break; }
  best = null;
  }
  return best && best.pts.map(p => [(p[0] + 0.5) * S - 0.5, (p[1] + 0.5) * S - 0.5]);
}
/* How well a corner placement explains the photo, 0..1: patches, corner marks and the dot must differ
 * in brightness from the gaps beside them. */
function gridContrast(g, W, H, design, pts, marksOnly) {
  const G = gridGeom(design), T = homography(G.marks, pts), nr = design.rows.length, nc = design.freqs.length;
  if (!T) return 0;
  const at = (x, y, g) => { const p = T(x, y), X = p[0], Y = p[1]; if (!(X >= 0 && Y >= 0 && X < W - 1 && Y < H - 1)) return NaN; const a = X | 0, b = Y | 0, u = X - a, v = Y - b, i = b * W + a; return (g[i] * (1 - u) + g[i + 1] * u) * (1 - v) + (g[i + W] * (1 - u) + g[i + W + 1] * u) * v; };
  const box = (x, y, inner, outer) => Math.max(box1(g, x, y, inner, outer), g.warm ? box1(g.warm, x, y, inner, outer) : 0);
  const box1 = (g, x, y, inner, outer) => {
    let a = 0, b = 0;
    for (const [u, v] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) a += at(x + u * inner, y + v * inner, g);
    for (const t of [-0.8, -0.3, 0.3, 0.8]) b += at(x + outer, y + t * outer, g) + at(x - outer, y + t * outer, g) + at(x + t * outer, y + outer, g) + at(x + t * outer, y - outer, g);
    return Math.min(1, Math.abs(a / 9 - b / 16) / 25);
  };
  let s = 0, n = 0;
  const mk = G.marks.map(p => box(...p, design.mark * 0.38, design.mark * 0.65) || 0), so = [...mk].sort((a, b) => a - b), m = (so[0] + so[1] + so[2] + so[3]) / 4;
  if (marksOnly) return mk;
  if (!(so[1] > 0.12)) return 0;                         // one corner may still be off
  let blank = 0;                                         // the steel just outside the outer patches is bare
  for (const t of [-0.8, -0.45, -0.1, 0.25, 0.6, 0.85]) for (const e of [-1, 1]) {
    blank += (box((design.cx || 0) + t * G.W / 2, (design.cy || 0) + e * (G.H / 2 + design.pitch / 2), design.patch * 0.42, design.pitch / 2) || 0)
      + (box((design.cx || 0) + e * (G.W / 2 + design.pitch / 2), (design.cy || 0) + t * G.H / 2, design.patch * 0.42, design.pitch / 2) || 0);
  }
  if ((blank /= 24) > 0.4) return 0;
  const dot = box(...G.dot, G.dotSize * 0.35, G.dotSize * 0.72) || 0;
  for (let r = 0; r < nr; r += Math.ceil(nr / 8)) for (let c = 0; c < nc; c += Math.ceil(nc / 16)) { const v = box(...G.cell(r, c), design.patch * 0.42, design.pitch / 2); if (!(v >= 0)) return 0; s += v; n++; }
  return 0.6 * s / n + 0.2 * m + 0.2 * Math.min(1, 1.3 * dot) - 0.5 * blank;
}
/* Follow the regular pattern of patches from blob to blob, fit it, and place the grid on it in every
 * position and rotation that covers it. */
function latticeSets(blobs, design) {
  const nr = design.rows.length, nc = design.freqs.length, G = gridGeom(design), sq = blobs.filter(b => b.q > 0.7), bestOf = [];
  const near = (x, y, tol, a) => { let o = null, d = tol; for (const b of sq) { const e = hyp(b.x - x, b.y - y); if (e < d && b.a > a / 2 && b.a < a * 2) { d = e; o = b; } } return o; };
  for (let s = 0; s < sq.length; s += Math.max(1, Math.floor(sq.length / 40))) {
    const b = sq[s], size = Math.sqrt(b.a);
    let n = null, dn = 1.65 * size;
    for (const o of sq) { const d = hyp(o.x - b.x, o.y - b.y); if (o !== b && d < dn && d > 1.02 * size && o.a > b.a / 2 && o.a < b.a * 2) { dn = d; n = o; } }
    if (!n) continue;
    const u = [n.x - b.x, n.y - b.y], seen = new Map([['0,0', { b, i: 0, j: 0, u, v: [-u[1], u[0]] }]]), used = new Set([b]), todo = [seen.get('0,0')];
    while (todo.length) {
      const c = todo.shift();
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const key = (c.i + di) + ',' + (c.j + dj);
        if (seen.has(key)) continue;
        const e = di ? c.u : c.v, g = di || dj, o = near(c.b.x + g * e[0], c.b.y + g * e[1], 0.3 * hyp(...e), c.b.a);
        if (!o || used.has(o)) continue;
        const m = [0.6 * e[0] + 0.4 * g * (o.x - c.b.x), 0.6 * e[1] + 0.4 * g * (o.y - c.b.y)], t = { b: o, i: c.i + di, j: c.j + dj, u: di ? m : c.u, v: di ? c.v : m };
        seen.set(key, t); used.add(o); todo.push(t);
      }
    }
    if (seen.size >= 9) bestOf.push([...seen.values()]);
  }
  bestOf.sort((a, b) => b.length - a.length);
  const out = [];
  // a few rows say little about perspective, so the plain (affine) fit is tried as well
  for (const pts of bestOf.slice(0, 1)) for (const fit of [fitAffine, fitHomography]) {
    const T = fit(pts.map(p => [p.i, p.j]), pts.map(p => [p.b.x, p.b.y]));
    if (!T) continue;
    const I = pts.map(p => p.i), J = pts.map(p => p.j), i0 = Math.min(...I), i1 = Math.max(...I), j0 = Math.min(...J), j1 = Math.max(...J);
    for (let k = 0; k < 4; k++) {
      const w = k % 2 ? nr : nc, h = k % 2 ? nc : nr, lo = (a, b, n) => Math.min(a, b - n + 1) - 1, hi = (a, b, n) => Math.max(a, b - n + 1) + 1;
      for (let oi = lo(i0, i1, w); oi <= hi(i0, i1, w); oi++) for (let oj = lo(j0, j1, h); oj <= hi(j0, j1, h); oj++) {
        const L = G.marks.map(m => {                     // mark position in columns / rows -> lattice, turned k quarter turns
          const c = (m[0] - (design.cx || 0) + G.W / 2) / design.pitch - 0.5, r = (G.H / 2 - m[1] + (design.cy || 0)) / design.pitch - 0.5;
          const [x, y] = k === 0 ? [c, r] : k === 1 ? [nr - 1 - r, c] : k === 2 ? [nc - 1 - c, nr - 1 - r] : [r, nc - 1 - c];
          return T(x + oi, y + oj);
        });
        if (upright(L)) out.push(L);
      }
    }
  }
  return out.slice(0, 40000);
}
function fitAffine(src, dst) {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [[0, 0, 0], [0, 0, 0]];
  src.forEach(([x, y], i) => { const q = [x, y, 1]; for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) A[r][c] += q[r] * q[c]; b[0][r] += q[r] * dst[i][0]; b[1][r] += q[r] * dst[i][1]; } });
  const u = solve(A.map(r => [...r]), [...b[0]]), v = solve(A.map(r => [...r]), [...b[1]]);
  return u && v && ((x, y) => [u[0] * x + u[1] * y + u[2], v[0] * x + v[1] * y + v[2]]);
}
function fitHomography(src, dst) {                      // least squares over many point pairs
  const sx = Math.max(1, ...src.map(p => Math.abs(p[0])), ...src.map(p => Math.abs(p[1]))), sd = Math.max(...dst.map(p => Math.max(p[0], p[1])));
  const A = Array.from({ length: 8 }, () => new Array(8).fill(0)), b = new Array(8).fill(0);
  src.forEach(([x, y], i) => {
    x /= sx; y /= sx;
    const u = dst[i][0] / sd, v = dst[i][1] / sd;
    for (const [q, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]]) for (let r = 0; r < 8; r++) { b[r] += q[r] * t; for (let c = 0; c < 8; c++) A[r][c] += q[r] * q[c]; }
  });
  const h = solve(A, b);
  return h && ((x, y) => { x /= sx; y /= sx; const w = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / w * sd, (h[3] * x + h[4] * y + h[5]) / w * sd]; });
}
/* Corner sets worth checking: two blobs whose spacing fits one side of the grid (for their size), a
 * third where the grid puts it, and the fourth from the photo or, if it was missed, completed as a
 * parallelogram. */
function markSets(all, design) {
  // corner marks stand alone; patches have same-size neighbours one pitch away
  const alone = b => { let n = 0; for (const o of all) if (o !== b && o.a > 0.45 * b.a && o.a < 2.2 * b.a && hyp(o.x - b.x, o.y - b.y) < 1.7 * Math.sqrt(b.a) && ++n > 1) return false; return true; };
  const blobs = all.filter(alone).slice(0, 420);
  const G = gridGeom(design), wmm = G.marks[1][0] - G.marks[0][0], hmm = G.marks[0][1] - G.marks[3][1], out = [], cell = 24, bins = new Map();
  for (const b of blobs) { const k = (b.x / cell | 0) + 4096 * (b.y / cell | 0); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(b); }
  const find = (x, y, tol, a) => {
    const o = [];
    for (let v = Math.max(0, (y - tol) / cell | 0); v <= (y + tol) / cell; v++) for (let u = Math.max(0, (x - tol) / cell | 0); u <= (x + tol) / cell; u++)
      for (const b of bins.get(u + 4096 * v) || []) if (hyp(b.x - x, b.y - y) < tol && b.a > a / 3 && b.a < a * 3) o.push(b);
    return o.sort((p, q) => hyp(p.x - x, p.y - y) - hyp(q.x - x, q.y - y)).slice(0, 2);
  };
  const long = wmm >= hmm ? 0 : 1, len = long ? hmm : wmm, oth = long ? wmm : hmm;
  for (const p of blobs) for (const q of blobs) {        // p -> q runs clockwise along a long side
    if (p === q || p.a > 3 * q.a || q.a > 3 * p.a) continue;
    const dx = (q.x - p.x) / len, dy = (q.y - p.y) / len, k = hyp(dx, dy), size = Math.sqrt(Math.sqrt(p.a * q.a));
    if (Math.abs(Math.log(size / (design.mark * k))) > 0.22) continue;
    const tol = Math.max(0.12 * oth * k, 0.6 * size), a = Math.sqrt(p.a * q.a);   // the other side lies to the right of p -> q
    const A = find(q.x - dy * oth, q.y + dx * oth, tol, a), B = find(p.x - dy * oth, p.y + dx * oth, tol, a);
    const add = (c, d) => { const P = [p, q, c, d].map(b => [b.x, b.y]); for (const rot of long ? [3, 1] : [0, 2]) { const s = [0, 1, 2, 3].map(i => P[(i + rot) % 4]); if (upright(s)) out.push(s); } };
    for (const c of A) add(c, { x: p.x + c.x - q.x, y: p.y + c.y - q.y });
    for (const d of B) { add({ x: q.x + d.x - p.x, y: q.y + d.y - p.y }, d); for (const c of A) add(c, d); }
    if (out.length > 60000) return out;
  }
  return out;
}
/* Corners run top left, top right, bottom right, bottom left. Upright: the left ones are left of the
 * right ones and the top ones above the bottom ones. */
function upright([a, b, c, d]) {
  const along = (p, q, k) => q[k] - p[k] > Math.abs(q[1 - k] - p[1 - k]);
  return along(a, b, 0) && along(d, c, 0) && along(a, d, 1) && along(b, c, 1);
}
function orderCorners(pts) {                            // the same four points, named by where they are
  const x = pts.reduce((s, p) => s + p[0], 0) / 4, y = pts.reduce((s, p) => s + p[1], 0) / 4;
  const r = [...pts].sort((p, q) => Math.atan2(p[1] - y, p[0] - x) - Math.atan2(q[1] - y, q[0] - x));
  const unit = (p, q, k) => (q[k] - p[k]) / (hyp(q[0] - p[0], q[1] - p[1]) || 1);
  const score = k => { const [a, b, c, d] = [0, 1, 2, 3].map(i => r[(i + k) % 4]); return unit(a, b, 0) + unit(d, c, 0) + unit(a, d, 1) + unit(b, c, 1); };
  const k = [0, 1, 2, 3].reduce((m, i) => score(i) > score(m) ? i : m, 0);
  return [0, 1, 2, 3].map(i => r[(i + k) % 4]);
}
function minmax(g, W, H, r, wantMax) {                  // (2r+1) square dilation / erosion
  const op = wantMax ? Math.max : Math.min, a = new Uint8Array(g.length), b = new Uint8Array(g.length);
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { let v = g[p]; for (let i = Math.max(-r, -x), e = Math.min(r, W - 1 - x); i <= e; i++) v = op(v, g[p + i]); a[p] = v; }
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { let v = a[p]; for (let i = Math.max(-r, -y), e = Math.min(r, H - 1 - y); i <= e; i++) v = op(v, a[p + i * W]); b[p] = v; }
  return b;
}
function blobsAt(g, W, H, thr) {
  const m = new Uint8Array(W * H), out = [];
  for (let i = 0; i < m.length; i++) m[i] = g[i] > thr ? 1 : 0;
  for (const s of components(m, W, H, true).st.slice(1)) {
    const w = s[3] - s[1] + 1, h = s[4] - s[2] + 1;
    if (s[0] >= 12 && w / h > 0.5 && w / h < 2 && s[0] / (w * h) > 0.6) out.push({ a: s[0], x: s[5] / s[0], y: s[6] / s[0], q: s[0] / (w * h) * Math.min(w / h, h / w) });
  }
  return out;
}
/* Paper colour around a clicked point: median encoded RGB (0..1) in a small disc, and the
 * fraction of clipped pixels. */
function samplePaper(img, x, y, rad) {
  const ch = [[], [], []], step = Math.max(1, Math.floor(rad / 25));
  let clip = 0, n = 0;
  for (let v = -rad; v <= rad; v += step) for (let u = -rad; u <= rad; u += step) {
    const X = Math.round(x + u), Y = Math.round(y + v);
    if (u * u + v * v > rad * rad || X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
    const i = 4 * (Y * img.width + X);
    for (let c = 0; c < 3; c++) ch[c].push(img.data[i + c]);
    if (Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) >= 253) clip++;
    n++;
  }
  if (!n) return null;
  return { rgb: ch.map(c => median(c) / 255), clipped: clip / n };
}
function bilinear(img, x, y, out) {
  x = clamp(x, 0, img.width - 1.001); y = clamp(y, 0, img.height - 1.001);
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, W = img.width, d = img.data;
  const i = 4 * (y0 * W + x0), j = i + 4 * W;
  for (let c = 0; c < 3; c++) out[c] = ((d[i + c] * (1 - fx) + d[i + 4 + c] * fx) * (1 - fy) + (d[j + c] * (1 - fx) + d[j + 4 + c] * fx) * fy) / 255;
}
/* Median colour of every patch, relative to the white paper (taken as 90 % reflecting).
 * Returns { cells:[row][col] = {lab, spread}, thumbs } ; thumbs = rectified photo rows (RGBA). */
function extractGrid(img, design, marks, paperRgb) {
  const G = gridGeom(design), T = homography(G.marks, marks);
  if (!T) throw new Error('The four corners do not form a grid outline.');
  const gain = paperRgb.map(v => 0.9 / Math.max(dec(v), 1e-6)), n = 18, half = design.patch * 0.3, px = [0, 0, 0];
  const cells = design.rows.map((_, r) => design.freqs.map((_, c) => {
    const [cx, cy] = G.cell(r, c), X = [], Y = [], Z = [], M = RGB2XYZ50;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      bilinear(img, ...T(cx + ((i + 0.5) / n * 2 - 1) * half, cy + ((j + 0.5) / n * 2 - 1) * half), px);
      const R = dec(px[0]) * gain[0], g = dec(px[1]) * gain[1], B = dec(px[2]) * gain[2];
      X.push(M[0][0] * R + M[0][1] * g + M[0][2] * B); Y.push(M[1][0] * R + M[1][1] * g + M[1][2] * B); Z.push(M[2][0] * R + M[2][1] * g + M[2][2] * B);
    }
    const lab = xyzToLab(median(X), median(Y), median(Z));
    const de = X.map((x, i) => { const l = xyzToLab(x, Y[i], Z[i]); return hyp(l[0] - lab[0], l[1] - lab[1], l[2] - lab[2]); }).sort((a, b) => a - b);
    return { lab, spread: percentileSorted(de, 75) };
  }));
  const ppm = 10, tw = Math.round(G.W * ppm), th = Math.round(design.pitch * ppm);
  const thumbs = design.rows.map((_, r) => {
    const t = new Uint8ClampedArray(tw * th * 4), x0 = G.cell(r, 0)[0] - design.pitch / 2, y0 = G.cell(r, 0)[1] + design.pitch / 2;
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) {
      bilinear(img, ...T(x0 + (i + 0.5) / ppm, y0 - (j + 0.5) / ppm), px);
      const k = 4 * (j * tw + i);
      t[k] = px[0] * 255; t[k + 1] = px[1] * 255; t[k + 2] = px[2] * 255; t[k + 3] = 255;
    }
    return { width: tw, height: th, data: t };
  });
  return { cells, thumbs };
}
/* How good a row is for images: share of the hue circle it reaches, weighted by saturation. */
function rowScore(labs) {
  const N = 24, bin = new Float64Array(N);
  let cmax = 0;
  const add = l => {
    const C = hyp(l[1], l[2]), h = Math.floor(((Math.atan2(l[2], l[1]) / (2 * Math.PI)) + 1) % 1 * N) % N;
    cmax = Math.max(cmax, C);
    if (C >= 8) bin[h] = Math.max(bin[h], Math.min(1, C / 30));
  };
  labs.forEach((l, i) => {                               // walk between neighbours: the colours in between are reachable
    add(l);
    if (i) for (let t = 0.125; t < 1; t += 0.125) add(l.map((v, k) => labs[i - 1][k] * (1 - t) + v * t));
  });
  return { span: bin.reduce((a, b) => a + b, 0) / N, vivid: cmax };
}

// ------------------------------------------------------------------ colour curve (frequency -> Lab)
function cholesky(A, n) {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i * n + j];
    for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j) { if (s <= 0) return null; L[i * n + i] = Math.sqrt(s); } else L[i * n + j] = s / L[j * n + j];
  }
  return L;
}
function cholSolve(L, n, b) {
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k]; x[i] /= L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k]; x[i] /= L[i * n + i]; }
  return x;
}
function nelderMead(f, x0, step, iters) {
  const n = x0.length;
  let S = [x0, ...x0.map((_, i) => x0.map((v, j) => j === i ? v + step[j] : v))].map(x => ({ x, y: f(x) }));
  for (let it = 0; it < iters; it++) {
    S.sort((a, b) => a.y - b.y);
    if (S[n].y - S[0].y < 1e-7) break;
    const c = x0.map((_, j) => S.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n), at = t => { const x = c.map((v, j) => v + t * (S[n].x[j] - v)); return { x, y: f(x) }; };
    const r = at(-1);
    if (r.y < S[0].y) { const e = at(-2); S[n] = e.y < r.y ? e : r; }
    else if (r.y < S[n - 1].y) S[n] = r;
    else { const k = at(r.y < S[n].y ? -0.5 : 0.5); if (k.y < Math.min(r.y, S[n].y)) S[n] = k; else S = S.map((p, i) => i ? (x => ({ x, y: f(x) }))(p.x.map((v, j) => (v + S[0].x[j]) / 2)) : p); }
  }
  S.sort((a, b) => a.y - b.y);
  return S[0];
}
/* Smooth curve through the measured patches of one row: Gaussian-process regression on log
 * frequency (same model as the Python program; the noise level is learned from the data). */
function fitCurve(points) {
  const P = points.filter(p => !p.excluded), n = P.length;
  if (n < 6) throw new Error('At least 6 patches are needed to fit the colors.');
  const x = P.map(p => Math.log(p.f)), mx = x.reduce((a, b) => a + b) / n, sx = Math.sqrt(x.reduce((s, v) => s + (v - mx) ** 2, 0) / n) || 1;
  const xn = x.map(v => (v - mx) / sx), ym = [0, 1, 2].map(k => P.reduce((s, p) => s + p.lab[k], 0) / n);
  const ys = [0, 1, 2].map(k => Math.sqrt(P.reduce((s, p) => s + (p.lab[k] - ym[k]) ** 2, 0) / n) || 1);
  const Y = [0, 1, 2].map(k => P.map(p => (p.lab[k] - ym[k]) / ys[k]));
  const lim = [[Math.log(1e-2), Math.log(1e3)], [Math.log(5e-2), Math.log(1e4)], [Math.log(1e-5), 0]];
  const build = t => {
    const [c, l, w] = t.map((v, i) => Math.exp(clamp(v, ...lim[i]))), K = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) K[i * n + j] = c * Math.exp(-0.5 * ((xn[i] - xn[j]) / l) ** 2) + (i === j ? w + 1e-10 : 0);
    return { c, l, L: cholesky(K, n) };
  };
  const nll = t => {
    const { L } = build(t);
    if (!L) return 1e9;
    let s = 0;
    for (const y of Y) { const a = cholSolve(L, n, y); for (let i = 0; i < n; i++) s += 0.5 * y[i] * a[i]; }
    for (let i = 0; i < n; i++) s += 3 * Math.log(L[i * n + i]);
    return s + t.reduce((q, v, i) => q + Math.max(0, lim[i][0] - v, v - lim[i][1]) ** 2, 0);
  };
  let best = null;
  for (const s of [[0, 0, -3], [1, -1, -5], [1, -1.5, -2]]) { const r = nelderMead(nll, s, [1, 0.7, 1], 220); if (!best || r.y < best.y) best = r; }
  const { c, l, L } = build(best.x), al = Y.map(y => cholSolve(L, n, y));
  const predict = f => {
    const u = (Math.log(f) - mx) / sx, out = [0, 0, 0];
    for (let i = 0; i < n; i++) { const k = c * Math.exp(-0.5 * ((u - xn[i]) / l) ** 2); for (let q = 0; q < 3; q++) out[q] += k * al[q][i]; }
    return out.map((v, q) => v * ys[q] + ym[q]);
  };
  let err = 0;                                          // leave-one-out error, closed form
  for (let i = 0; i < n; i++) {
    const e = new Float64Array(n); e[i] = 1;
    const kii = cholSolve(L, n, e)[i];
    err += deltaE2000(P[i].lab, P[i].lab.map((v, q) => v - al[q][i] / kii * ys[q]));
  }
  const fs = P.map(p => p.f);
  return { predict, err: err / n, fmin: Math.min(...fs), fmax: Math.max(...fs) };
}
const GREY_C = 8;
/* The reachable settings, sorted by frequency. sub = 4: quarter steps between the controller's
 * whole-tick frequencies, made by alternating the two neighbours from scan line to scan line. */
/* Screen only: steel looks more colorful by eye than its measured colors do on a monitor. Matching and
 * laser output use lab, never this. */
const SHOW_SATURATION = 1.25;
function makePalette(colors, tick, fine) {
  const m = fitCurve(colors.points), sub = fine ? 4 : 1, hi = ticksOf(m.fmin, tick), lo = ticksOf(m.fmax, tick);
  const n = (hi - lo) * sub + 1, q = new Float64Array(n), f = new Float64Array(n), lab = [];
  for (let i = 0; i < n; i++) { q[i] = hi - i / sub; f[i] = tick / q[i]; lab.push(m.predict(f[i])); }
  const gain = displayGain(lab), rgb = lab.map(l => labToRgb8(l, gain));
  const show = lab.map(l => labToRgb8([l[0], l[1] * SHOW_SATURATION, l[2] * SHOW_SATURATION], gain).map(v => clamp(v || 0, 0, 255)));
  return { n, q, f, lab, rgb, show, gain, gap: hueGap(lab), err: m.err };
}
function nearestF(f, v) {                               // index of the nearest value in sorted f
  let a = 0, b = f.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (f[m] <= v) a = m; else b = m; }
  return v - f[a] <= f[b] - v ? a : b;
}
/* Largest arc of hues the palette lacks: {lo, hi, lo/hi anchor hues}, or null. */
function hueGap(lab, minGap = 60, reach = 35) {
  const hue = l => (Math.atan2(l[2], l[1]) * 180 / Math.PI + 360) % 360, C = lab.map(l => hyp(l[1], l[2]));
  const sel = lab.map((l, i) => ({ h: hue(l), C: C[i] })).filter(o => o.C >= GREY_C), h = sel.map(o => o.h).sort((a, b) => a - b);
  if (h.length < 2) return null;
  let k = 0, g = -1;
  h.forEach((v, i) => { const d = (i + 1 < h.length ? h[i + 1] : h[0] + 360) - v; if (d > g) { g = d; k = i; } });
  if (g < minGap) return null;
  const lo = h[k], hi = h[(k + 1) % h.length];
  const anchor = (e, s) => { let b = null; for (const o of sel) if (((o.h - e) * s % 360 + 360) % 360 <= reach && (!b || o.C > b.C)) b = o; return b ? b.h : e; };
  return { lo, hi, alo: anchor(lo, -1), ahi: anchor(hi, 1) };
}

// ------------------------------------------------------------------ image pipeline
function resizeToLab(img, W) {                          // Lanczos in linear light (as PIL), then Lab
  const H = Math.max(1, pyRound(img.height * W / img.width)), w = img.width, h = img.height, d = img.data;
  const weights = (nin, nout) => {
    const s = nin / nout, fs = Math.max(1, s), sup = 3 * fs, out = [];
    const L = t => t === 0 ? 1 : Math.abs(t) >= 3 ? 0 : 3 * Math.sin(Math.PI * t) * Math.sin(Math.PI * t / 3) / (Math.PI * t) ** 2;
    for (let i = 0; i < nout; i++) {
      const c = (i + 0.5) * s, a = Math.max(0, Math.trunc(c - sup + 0.5)), b = Math.min(nin, Math.trunc(c + sup + 0.5)), k = new Float32Array(b - a);
      let t = 0;
      for (let x = a; x < b; x++) t += k[x - a] = L((x - c + 0.5) / fs);
      for (let x = 0; x < k.length; x++) k[x] /= t;
      out.push([a, k]);
    }
    return out;
  };
  const wx = weights(w, W), wy = weights(h, H), tmp = new Float32Array(W * h * 3), row = new Float32Array(w * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {  // transparent areas are white
      const A = d[i + 3] / 255;
      for (let c = 0; c < 3; c++) row[3 * x + c] = DEC8[d[i + c]] * A + 1 - A;
    }
    for (let x = 0; x < W; x++) {
      const [a, k] = wx[x]; let r = 0, g = 0, b = 0;
      for (let j = 0, p = 3 * a; j < k.length; j++, p += 3) { r += row[p] * k[j]; g += row[p + 1] * k[j]; b += row[p + 2] * k[j]; }
      const o = 3 * (y * W + x); tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b;
    }
  }
  const lab = new Float32Array(W * H * 3), acc = new Float32Array(W * 3);
  for (let y = 0; y < H; y++) {
    acc.fill(0);
    const [a, k] = wy[y];
    for (let j = 0; j < k.length; j++) for (let x = 0, p = (a + j) * W * 3; x < 3 * W; x++) acc[x] += tmp[p + x] * k[j];
    for (let x = 0; x < W; x++) {
      const l = linToLab(clamp(acc[3 * x], 0, 1), clamp(acc[3 * x + 1], 0, 1), clamp(acc[3 * x + 2], 0, 1));
      lab.set(l, 3 * (y * W + x));
    }
  }
  return { lab, W, H };
}
function gaussLab(lab, W, H, sigma) {                   // scipy's gaussian_filter (reflecting border)
  if (sigma <= 0) return lab;
  const r = Math.trunc(4 * sigma + 0.5), k = new Float64Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-0.5 * (i / sigma) ** 2);
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const refl = (i, n) => { const p = 2 * n; i = ((i % p) + p) % p; return i < n ? i : p - 1 - i; };
  const run = (src, nLines, n, stepLine, step) => {
    const out = new Float32Array(src.length), ix = new Int32Array(n + 2 * r);
    for (let i = 0; i < ix.length; i++) ix[i] = refl(i - r, n) * step;
    for (let l = 0; l < nLines; l++) for (let i = 0, base = l * stepLine; i < n; i++) {
      let a = 0, b = 0, c = 0;
      for (let j = 0; j <= 2 * r; j++) { const p = base + ix[i + j], w = k[j]; a += src[p] * w; b += src[p + 1] * w; c += src[p + 2] * w; }
      const o = base + i * step; out[o] = a; out[o + 1] = b; out[o + 2] = c;
    }
    return out;
  };
  return run(run(lab, W, H, 3, 3 * W), H, W, 3 * W, 3);
}
const warpTarget = (pal, khz, anchor) => {
  if (!(khz > 0)) return anchor;
  const l = pal.lab[nearestF(pal.f, khz)];
  return (Math.atan2(l[2], l[1]) * 180 / Math.PI + 360) % 360;
};
/* Image colours -> palette index, hue first (see the Python "match" mapping). */
function matchPalette(src, W, H, Ls, pal, o) {
  const N = W * H, idx = new Uint16Array(N), n = pal.n, pL = new Float64Array(n), pa = new Float64Array(n), pb = new Float64Array(n), pc = new Float64Array(n);
  let Lmin = Infinity, Lmax = -Infinity, cmax = 1, anyCol = false;
  pal.lab.forEach((l, i) => { pL[i] = l[0]; pa[i] = l[1]; pb[i] = l[2]; pc[i] = hyp(l[1], l[2]); Lmin = Math.min(Lmin, l[0]); Lmax = Math.max(Lmax, l[0]); cmax = Math.max(cmax, pc[i]); if (pc[i] >= GREY_C) anyCol = true; });
  const s0 = percentileSorted(Ls, 0.5), s1 = percentileSorted(Ls, 99.5), rm = s1 - s0 > 1e-3 ? o.lightnessRemap : 0, sl = rm ? (Lmax - Lmin) / (s1 - s0) : 0;
  const gap = o.hueCutOn ? pal.gap : null, deg = 180 / Math.PI;
  let G = 0, tc = 0, alo = 0, ahi = 0;
  if (gap) {
    G = ((gap.hi - gap.lo) % 360 + 360) % 360; tc = ((o.hueCut - gap.lo) % 360 + 360) % 360 / G;
    if (tc > 1) tc = tc - 1 > 360 / G - tc ? 0 : 1;
    alo = warpTarget(pal, o.targetLow, gap.alo) / deg; ahi = warpTarget(pal, o.targetHigh, gap.ahi) / deg;
  }
  // Yellow lies just past the last gold the steel can make. Strongly colored pixels up to yellowTo degrees
  // stay gold whatever the green settings say; dull ones (olive, foliage) go with the greens.
  const yg = o.yellowOn ? pal.gap : null, yG = yg ? ((yg.hi - yg.lo) % 360 + 360) % 360 : 0, gold = yg ? yg.alo / deg : 0;
  const useGrey = o.greyChroma < 100 && anyCol, wL2 = o.lightnessWeight ** 2, wC2 = o.chromaWeight ** 2;
  let cap = 1 << 16, keys = new Int32Array(cap).fill(-1), vals = new Uint16Array(cap), used = 0;
  const slot = k => { let p = Math.imul(k, 0x9E3779B1) >>> 0 & cap - 1; while (keys[p] !== -1 && keys[p] !== k) p = p + 1 & cap - 1; return p; };
  for (let i = 0, j = 0; i < N; i++, j += 3) {
    let L = src[j], a = src[j + 1] * o.saturation, b = src[j + 2] * o.saturation;
    if (rm) L = (1 - rm) * L + rm * (Lmin + (L - s0) * sl);
    L += o.exposure;
    let C = Math.sqrt(a * a + b * b);
    if (C > 1e-9) {
      const C2 = C * (1 + o.vibrance * clamp(1 - C / cmax, 0, 1));
      let ca = a / C, cb = b / C;
      let keep = false;
      if (yg) {
        const h = (Math.atan2(b, a) * deg + 360) % 360, s = clamp((hyp(src[j + 1], src[j + 2]) - o.yellowMin) / 10 + 1, 0, 1);
        keep = s > 0 && h > 20 && h <= 80 + (o.yellowTo - 80) * s && ((h - yg.lo) % 360 + 360) % 360 < yG;
      }
      if (keep) { ca = Math.cos(gold); cb = Math.sin(gold); }
      else if (gap) {
        const t = (((Math.atan2(b, a) * deg - gap.lo) % 360 + 360) % 360) / G;
        if (t > 0 && t < 1) { const h = t < tc ? alo : ahi; ca = Math.cos(h); cb = Math.sin(h); }
      }
      a = C2 * ca; b = C2 * cb;
    }
    const iL = Math.round(L * 2), ia = Math.round(a * 2), ib = Math.round(b * 2);
    const key = (clamp(iL + 256, 0, 1023) * 1024 + clamp(ia + 512, 0, 1023)) * 1024 + clamp(ib + 512, 0, 1023);
    let p = slot(key);
    if (keys[p] === -1) {
      const uL = iL / 2, ua = ia / 2, ub = ib / 2, uc = Math.sqrt(ua * ua + ub * ub), noGrey = useGrey && uc >= o.greyChroma;
      let best = 0, bd = Infinity;
      for (let k = 0; k < n; k++) {
        if (noGrey && pc[k] < GREY_C) continue;
        const dL = uL - pL[k], dC = uc - pc[k], d = wL2 * dL * dL + wC2 * dC * dC + 2 * (uc * pc[k] - ua * pa[k] - ub * pb[k]);
        if (d < bd) { bd = d; best = k; }
      }
      keys[p] = key; vals[p] = best;
      if (++used > cap * 0.6) {
        const ok = keys, ov = vals; cap *= 2; keys = new Int32Array(cap).fill(-1); vals = new Uint16Array(cap);
        for (let q = 0; q < ok.length; q++) if (ok[q] !== -1) { const s = slot(ok[q]); keys[s] = ok[q]; vals[s] = ov[q]; }
        p = slot(key);
      }
    }
    idx[i] = vals[p];
  }
  return idx;
}
/* Paint bucket: pixels connected to the seed whose (lightly blurred) colour is close to it. */
function fillRegion(blur, W, H, seed, tol) {
  const x = clamp(pyRound(seed[0] * W - 0.5), 0, W - 1), y = clamp(pyRound(seed[1] * H - 0.5), 0, H - 1), s = y * W + x;
  const L = blur[3 * s], A = blur[3 * s + 1], B = blur[3 * s + 2], t2 = tol * tol, m = new Uint8Array(W * H), st = new Int32Array(W * H);
  const ok = p => { const i = 3 * p; return (blur[i] - L) ** 2 + (blur[i + 1] - A) ** 2 + (blur[i + 2] - B) ** 2 <= t2; };
  let n = 0;
  st[n++] = s; m[s] = 1;
  while (n) {
    const p = st[--n], X = p % W;
    if (X > 0 && !m[p - 1] && ok(p - 1)) { m[p - 1] = 1; st[n++] = p - 1; }
    if (X < W - 1 && !m[p + 1] && ok(p + 1)) { m[p + 1] = 1; st[n++] = p + 1; }
    if (p >= W && !m[p - W] && ok(p - W)) { m[p - W] = 1; st[n++] = p - W; }
    if (p < W * (H - 1) && !m[p + W] && ok(p + W)) { m[p + W] = 1; st[n++] = p + W; }
  }
  return m;
}
/* Would the settings between palette entries a and b look like in-between shades? (teal to grey:
 * yes; red to teal: no, that passes through purple and blue) */
function makeInbetween(pal, dev = 20) {
  const n = pal.n, memo = new Int8Array(n * n);
  return (a, b) => {
    if (a > b) [a, b] = [b, a];
    if (b - a < 2) return true;
    const k = a * n + b;
    if (!memo[k]) {
      const A = pal.lab[a], d = pal.lab[b].map((v, i) => v - A[i]), dd = Math.max(d[0] ** 2 + d[1] ** 2 + d[2] ** 2, 1e-9);
      memo[k] = 1;
      for (let i = a + 1; i < b; i++) {
        const e = pal.lab[i].map((v, q) => v - A[q]), t = clamp((e[0] * d[0] + e[1] * d[1] + e[2] * d[2]) / dd, 0, 1);
        if (hyp(e[0] - t * d[0], e[1] - t * d[1], e[2] - t * d[2]) > dev) { memo[k] = -1; break; }
      }
    }
    return memo[k] > 0;
  };
}
/* Blend the chosen frequencies inside regions of similar colour, without crossing edges of the
 * original (recursive domain-transform filter, Gastal & Oliveira 2011). */
function smoothFrequency(idx, W, H, pal, guide, sigma, edge, maxKhz, filled) {
  const N = W * H, v = new Float32Array(N), dx = new Float32Array(N), dy = new Float32Array(N), ratio = sigma / Math.max(edge, 1e-6), f = pal.f;
  const between = filled && makeInbetween(pal);
  for (let i = 0; i < N; i++) v[i] = f[idx[i]];
  const dist = (p, q) => {                              // distance between neighbours; Infinity = never mix
    if (filled && (filled[p] || filled[q]) && between(idx[p], idx[q])) return 1;
    if (Math.abs(f[idx[p]] - f[idx[q]]) > maxKhz) return Infinity;
    const i = 3 * p, j = 3 * q;
    return 1 + ratio * (Math.abs(guide[i] - guide[j]) + Math.abs(guide[i + 1] - guide[j + 1]) + Math.abs(guide[i + 2] - guide[j + 2]));
  };
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { dx[p] = x ? dist(p, p - 1) : Infinity; dy[p] = y ? dist(p, p - W) : Infinity; }
  const V = new Float32Array(N);
  for (let it = 0; it < 3; it++) {
    const la = -Math.SQRT2 / (sigma * Math.sqrt(3) * 2 ** (2 - it) / Math.sqrt(63));
    for (let p = 0; p < N; p++) V[p] = Math.exp(la * dx[p]);
    for (let y = 0; y < H; y++) {
      const a = y * W, b = a + W;
      for (let p = a + 1; p < b; p++) v[p] += V[p] * (v[p - 1] - v[p]);
      for (let p = b - 2; p >= a; p--) v[p] += V[p + 1] * (v[p + 1] - v[p]);
    }
    for (let p = 0; p < N; p++) V[p] = Math.exp(la * dy[p]);
    for (let p = W; p < N; p++) v[p] += V[p] * (v[p - W] - v[p]);
    for (let p = N - W - 1; p >= 0; p--) v[p] += V[p + W] * (v[p + W] - v[p]);
  }
  const out = new Uint16Array(N);
  for (let i = 0; i < N; i++) out[i] = nearestF(f, v[i]);
  return out;
}
/* Lines along strong colour boundaries: thinned, short pieces dropped, drawn widthPx wide. */
function edgeMask(lab, W, H, thr, smoothPx, widthPx, minLen) {
  const s = gaussLab(lab, W, H, smoothPx), k = Math.max(1, Math.ceil(1.5 * smoothPx)), N = W * H, gx = new Float32Array(N), gy = new Float32Array(N);
  const d = (p, q) => { p *= 3; q *= 3; return Math.sqrt((s[p] - s[q]) ** 2 + (s[p + 1] - s[q + 1]) ** 2 + (s[p + 2] - s[q + 2]) ** 2); };
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
    gx[p] = d(y * W + Math.min(x + k, W - 1), y * W + Math.max(x - k, 0));
    gy[p] = d(Math.min(y + k, H - 1) * W + x, Math.max(y - k, 0) * W + x);
  }
  let thin = new Uint8Array(N);
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
    const a = gx[p], b = gy[p];
    if (Math.max(a, b) < thr) continue;
    thin[p] = a >= b ? +(a >= gx[x ? p - 1 : p] && a >= gx[x < W - 1 ? p + 1 : p]) : +(b >= gy[y ? p - W : p] && b >= gy[y < H - 1 ? p + W : p]);
  }
  if (minLen > 1) { const c = components(thin, W, H, true); for (let p = 0; p < N; p++) if (thin[p] && c.st[c.lab[p]][0] < minLen) thin[p] = 0; }
  if (widthPx > 1) {
    const r = (widthPx - 1) / 2 + 1e-6, R = Math.floor(r), off = [], out = new Uint8Array(N);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= r * r) off.push([x, y]);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) if (thin[p]) for (const [u, v] of off) { const X = x + u, Y = y + v; if (X >= 0 && Y >= 0 && X < W && Y < H) out[Y * W + X] = 1; }
    thin = out;
  }
  return thin;
}
const IMAGE_DEFAULTS = {
  widthMm: 40, pixelMm: 0.1, cx: 0, cy: 0,
  lightnessRemap: 1, exposure: 0, saturation: 1, vibrance: 0.3, lightnessWeight: 0.5, chromaWeight: 0.3, greyChroma: 10,
  hueCutOn: true, hueCut: 80, targetLow: 0, targetHigh: 620, yellowOn: true, yellowTo: 105, yellowMin: 40,
  smoothMm: 1, smoothEdge: 15, smoothMaxKhz: 100, fineSteps: true,
  blackOn: true, darkOn: true, darkL: 15, edgeOn: true, edgeDE: 40, edgeSmoothMm: 0.1, edgeWidthMm: 0.1, edgeLenMm: 0.5,
};
const BLACK_RGB = [26, 26, 28];
/* Holds one image and recomputes only the stages whose settings changed. */
class Pipeline {
  constructor() { this.img = null; this.c = {}; this.gen = 0; }
  setImage(img) { this.img = img; this.gen++; this.c = {}; }
  stage(name, key, fn) {
    key = JSON.stringify(key);
    const o = this.c[name];
    if (o && o.key === key) return o.val;
    const val = fn();
    this.c[name] = { key, val };
    return val;
  }
  /* colors: the chosen colour set; s: image settings; fills: [{seed,tol,f}] */
  run(colors, tick, s, fills) {
    const t0 = Date.now(), px = s.pixelMm, Wp = Math.max(1, pyRound(s.widthMm / px));
    const kp = [colors.points, tick, s.fineSteps], pal = this.stage('pal', kp, () => makePalette(colors, tick, s.fineSteps));
    const base = this.stage('lab', [this.gen, Wp], () => {
      const r = resizeToLab(this.img, Wp), L = new Float32Array(r.W * r.H);
      for (let i = 0; i < L.length; i++) L[i] = r.lab[3 * i];
      r.Ls = L.sort();
      return r;
    });
    const { lab, W, H } = base, kb = [this.gen, Wp];
    const km = [kb, kp, s.lightnessRemap, s.exposure, s.saturation, s.vibrance, s.lightnessWeight, s.chromaWeight, s.greyChroma, s.hueCutOn, s.hueCut, s.targetLow, s.targetHigh, s.yellowOn, s.yellowTo, s.yellowMin];
    const matched = this.stage('match', km, () => matchPalette(lab, W, H, base.Ls, pal, s));
    const kf = [km, fills.map(f => [f.seed, f.tol, f.f])];
    const filled = this.stage('fill', kf, () => {
      if (!fills.length) return { idx: matched, mask: null };
      const idx = matched.slice(), mask = new Uint8Array(W * H), bl = this.blur1(kb);
      for (const fl of fills) { const m = fillRegion(bl, W, H, fl.seed, fl.tol), v = nearestF(pal.f, fl.f); for (let i = 0; i < m.length; i++) if (m[i]) { idx[i] = v; mask[i] = 1; } }
      return { idx, mask };
    });
    const idx = this.stage('smooth', [kf, px, s.smoothMm, s.smoothEdge, s.smoothMaxKhz], () => s.smoothMm > 0
      ? smoothFrequency(filled.idx, W, H, pal, lab, s.smoothMm / px, s.smoothEdge, s.smoothMaxKhz, filled.mask) : filled.idx);
    const mask = this.stage('black', [kb, px, s.blackOn, s.darkOn, s.darkL, s.edgeOn, s.edgeDE, s.edgeSmoothMm, s.edgeWidthMm, s.edgeLenMm], () => {
      if (!s.blackOn || (!s.darkOn && !s.edgeOn)) return null;
      const m = s.edgeOn ? edgeMask(lab, W, H, s.edgeDE, s.edgeSmoothMm / px, Math.max(1, pyRound(s.edgeWidthMm / px)), s.edgeLenMm / px) : new Uint8Array(W * H);
      if (s.darkOn) for (let i = 0; i < m.length; i++) if (lab[3 * i] < s.darkL) m[i] = 1;
      return m.includes(1) ? m : null;
    });
    const out = new Uint8ClampedArray(W * H * 4), counts = new Uint32Array(pal.n);
    let nb = 0;
    for (let i = 0; i < idx.length; i++) {
      counts[idx[i]]++;
      const c = mask && mask[i] ? (nb++, BLACK_RGB) : pal.show[idx[i]], j = 4 * i;
      out[j] = c[0]; out[j + 1] = c[1]; out[j + 2] = c[2]; out[j + 3] = 255;
    }
    return { W, H, idx: idx.slice(), mask: mask && mask.slice(), rgba: out, pal, counts, black: nb / idx.length, ms: Date.now() - t0 };
  }
  blur1(kb) { return this.stage('blur1', kb, () => gaussLab(this.c.lab.val.lab, this.c.lab.val.W, this.c.lab.val.H, 1)); }
  region(seed, tol) {                                    // preview of a paint-bucket area
    const b = this.c.lab && this.c.lab.val;
    return b ? { W: b.W, H: b.H, mask: fillRegion(this.blur1(JSON.parse(this.c.lab.key)), b.W, b.H, seed, tol) } : null;
  }
}

// ------------------------------------------------------------------ laser jobs
/* A job is { name, bbox, passes:[pass] }. A pass is { lines(): iterator of lines, nLines, ... };
 * a line is { y, segs:[[x0, x1, setting]] } in mm, drawn in order with the laser on, where setting =
 * { power, ticks, pulse, speed }. Gaps between segments are crossed at scan speed, laser off. */
const TIMING = { laserOn: 100, laserOff: 100, polygon: 100, end: 100, jumpSpeed: 4000, jumpDelayMin: 200, jumpDelayMax: 400, jumpDelayDist: 1, openMo: 8000, lineEnd: 100, runIn: 0.3 };
const jumpDelay = (t, dist) => dist <= 0 ? 0 : t.jumpDelayMin + Math.min(1, dist / t.jumpDelayDist) * (t.jumpDelayMax - t.jumpDelayMin);

function lineLayout(extent, h) {                        // centred line positions from the top edge
  const n = Math.floor(extent / h + 1e-9);
  return { n, at: k => (extent - (n - 1) * h) / 2 + k * h };
}
const flip = segs => segs.map(([a, b, s]) => [b, a, s]).reverse();

function squaresPass(rects, setting, interval) {        // filled rectangles, back and forth
  const L = rects.map(r => lineLayout(r[3] - r[1], interval));
  return {
    label: 'marks', nLines: L.reduce((s, l) => s + Math.max(1, l.n), 0),
    *lines() {
      for (let i = 0; i < rects.length; i++) for (let k = 0; k < L[i].n; k++) {
        const [x0, , x1, y1] = rects[i], y = y1 - L[i].at(k);
        yield { y, segs: k % 2 ? [[x1, x0, setting]] : [[x0, x1, setting]] };
      }
    },
  };
}
const sq = (x, y, h) => [x - h, y - h, x + h, y + h];

function gridJob(d, black, tick) {
  const G = gridGeom(d), g = (d.pitch - d.patch) / 2, res = 0.05, left = (d.cx || 0) - G.W / 2, top = (d.cy || 0) + G.H / 2;
  const marks = squaresPass([...G.marks.map(m => sq(m[0], m[1], d.mark / 2)), sq(G.dot[0], G.dot[1], G.dotSize / 2)],
    { power: black.power, ticks: ticksOf(black.freq, tick), pulse: black.pulse, speed: black.speed }, black.interval);
  const lay = lineLayout(G.H, d.interval), segs = d.rows.map(r => d.freqs.map((f, c) => [left + c * d.pitch + g, left + c * d.pitch + g + d.patch,
    { power: r.power, ticks: ticksOf(f, tick), pulse: r.pulse, speed: d.speed }]));
  const rp = Math.round(d.pitch / res), a = Math.round(g / res), b = Math.round((g + d.patch) / res);
  const grid = {
    label: 'patches', nLines: lay.n,
    *lines() {
      for (let k = 0; k < lay.n; k++) {
        const c = lay.at(k), pr = Math.floor(c / res), r = Math.min(d.rows.length - 1, Math.floor(pr / rp)), q = pr - r * rp;
        if (q < a || q >= b) continue;
        yield { y: top - c, segs: d.bidir && k % 2 ? flip(segs[r]) : segs[r] };
      }
    },
  };
  return { name: d.name || 'Test grid', bbox: G.bbox, passes: [marks, grid] };
}
/* r: Pipeline result, s: image settings, colors: colour set, black: black-pass recipe */
function imageJob(r, s, colors, black, tick, name) {
  const { W, H, idx, mask } = r, px = s.pixelMm, left = s.cx - W * px / 2, top = s.cy + H * px / 2, q = r.pal.q;
  const setOf = new Map(), setting = t => { let o = setOf.get(t); if (!o) setOf.set(t, o = { power: colors.power, ticks: t, pulse: colors.pulse, speed: colors.speed }); return o; };
  const pass = (label, interval, bidir, phases, rowSegs) => {
    const lay = lineLayout(H * px, interval);
    return {
      label, nLines: lay.n, interval, rowSegs,
      *lines() {
        let row = -1, cache = [];
        for (let k = 0; k < lay.n; k++) {
          const c = lay.at(k), rr = Math.min(Math.floor(c / px), H - 1);
          if (rr !== row) { row = rr; cache = []; }
          const ph = k % phases, segs = cache[ph] || (cache[ph] = rowSegs(rr, ph));
          if (segs.length) yield { y: top - c, segs: bidir && k % 2 ? flip(segs) : segs };
        }
      },
    };
  };
  const colour = pass('colours', colors.interval, colors.bidir, s.fineSteps ? 4 : 1, (y, ph) => {
    const out = [], ticks = i => { const v = q[i], b = Math.floor(v); return b + (ph < Math.round((v - b) * 4) ? 1 : 0); };
    for (let x = 0, a = 0, t = ticks(idx[y * W]); x < W; x++) {
      const u = x + 1 < W ? ticks(idx[y * W + x + 1]) : -1;
      if (u !== t) { out.push([left + a * px, left + (x + 1) * px, setting(t)]); a = x + 1; t = u; }
    }
    return out;
  });
  const passes = [colour];
  if (mask) {
    const bs = { power: black.power, ticks: ticksOf(black.freq, tick), pulse: black.pulse, speed: black.speed };
    passes.push(pass('black', black.interval, colors.bidir, 1, y => {
      const out = [];
      for (let x = 0; x < W; x++) if (mask[y * W + x]) { const a = x; while (x < W && mask[y * W + x]) x++; out.push([left + a * px, left + x * px, bs]); }
      return out;
    }));
  }
  return { name, bbox: [left, top - H * px, left + W * px, top], passes, imageRows: H, pixelMm: px };
}
/* Estimated seconds and number of setting changes. Image passes are costed one pixel row at a time. */
function estimateJob(job, t = TIMING) {
  let sec = 0, changes = 0, pulse = null, last = null, ticks = null;
  const addLine = (segs, times) => {
    const a = segs[0], b = segs[segs.length - 1], v = a[2].speed, j = last === null ? 0 : 0.002;
    let us = (Math.abs(b[1] - a[0]) + t.runIn) / v * 1e6 + segs.length * (t.laserOff) + t.laserOn * segs.length + t.lineEnd + (t.runIn + j) / t.jumpSpeed * 1e6 + jumpDelay(t, t.runIn);
    if (segs.length > 1) for (let i = 1; i < segs.length; i++) if (Math.abs(segs[i][0] - segs[i - 1][1]) < 1e-9) us -= t.laserOn + t.laserOff;
    for (const s of segs) { if (s[2].ticks !== ticks) { changes += times; ticks = s[2].ticks; } if (s[2].pulse !== pulse) { sec += 0.108; pulse = s[2].pulse; } }
    sec += us * 1e-6 * times; last = b[1];
  };
  for (const p of job.passes) {
    if (p.rowSegs) { const per = p.nLines / job.imageRows; for (let y = 0; y < job.imageRows; y++) { const g = p.rowSegs(y, 0); if (g.length) addLine(g, per); } }
    else for (const l of p.lines()) addLine(l.segs, 1);
  }
  return { seconds: sec, changes: Math.round(changes) };
}

// ------------------------------------------------------------------ BJJCZ (EZCAD2 / LMC) driver
/* Protocol after meerk40t's balormk (MIT); pulse-width sequence, speed units, delays and start-up
 * values from a USB capture of LightBurn driving a GM100 with a JPT M7. */
const LC = { jump: 0x8001, end: 0x8002, delay: 0x8004, mark: 0x8005, jumpSpeed: 0x8006, laserOn: 0x8007, laserOff: 0x8008, markSpeed: 0x800C, jumpDelay: 0x800D,
  polygon: 0x800F, port: 0x8011, current: 0x8012, period: 0x801B, openMo: 0x8021, pulseWidth: 0x8026, ready: 0x8051 };
const CC = { EnableLaser: 4, ExecuteList: 5, PwmPulseWidth: 6, GetVersion: 7, GetSerial: 9, WriteCorLine: 0x10, ResetList: 0x12, WriteCorTable: 0x15, ControlMode: 0x16,
  DelayMode: 0x17, EndOfList: 0x19, FirstPulseKiller: 0x1A, LaserMode: 0x1B, Timing: 0x1C, Standby: 0x1D, PwmHalfPeriod: 0x1E, StopExecute: 0x1F, WritePort: 0x21,
  Analog1: 0x22, Fpk2: 0x2E, Config1: 0x2F, Config2: 0x30, FlyRes: 0x32, SetMo: 0x33, EnableZ: 0x3A, Reset: 0x40 };
const PACKET = 0xC00, LIST_NOP = 0x8002;

function toGalvo(m, x, y) {
  x = x * m.scaleX + (m.offsetX || 0); y = y * m.scaleY + (m.offsetY || 0);
  if (m.rotate) { const r = m.rotate * Math.PI / 180; [x, y] = [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)]; }
  if (m.flipX) x = -x;
  if (m.flipY) y = -y;
  if (m.swapXY) [x, y] = [y, x];
  const s = 0xFFFF / m.fieldMm;
  return [pyRound(0x8000 + x * s), pyRound(0x8000 + y * s)];
}
/* Builds the board's command list, 256 commands to a packet. */
class ListWriter {
  constructor(m) { this.m = m; this.t = m.timing; this.full = []; this.st = {}; this.last = [0x8000, 0x8000]; this.marked = false; this.fresh(); }
  fresh() {
    this.buf = new Uint16Array(PACKET / 2);
    for (let i = 0; i < this.buf.length; i += 6) this.buf[i] = LIST_NOP;
    this.i = 0;
  }
  w(c, a = 0, b = 0, d = 0, e = 0) {
    const B = this.buf, i = this.i;
    B[i] = c; B[i + 1] = a; B[i + 2] = b; B[i + 3] = d; B[i + 4] = e; B[i + 5] = 0;
    if ((this.i += 6) >= B.length) this.flush();
  }
  flush() { if (this.i) { this.full.push(new Uint8Array(this.buf.buffer)); this.fresh(); } }
  take() { const p = this.full; this.full = []; return p; }
  once(c, v) { if (this.st[c] !== v) { this.st[c] = v; this.w(c, v); } }
  speed(c, mms) { this.once(c, Math.min(0xFFFF, Math.abs(Math.trunc(mms * this.m.speedUnits)))); }
  params(p) {
    const t = this.t;
    if (this.st.pw !== p.pulse) {                       // pulse width changes with the oscillator closed
      this.st.pw = p.pulse;
      this.w(LC.openMo, 0); this.w(LC.pulseWidth, 0, p.pulse); this.w(LC.delay, 10000); this.w(LC.openMo, 1); this.w(LC.delay, Math.trunc(t.openMo / 10));
    }
    this.once(LC.period, p.ticks);
    this.once(LC.current, pyRound(clamp(p.power, 0, 100) * 0xFFF / 100));
    this.speed(LC.markSpeed, p.speed);
    this.once(LC.laserOn, t.laserOn); this.once(LC.laserOff, t.laserOff); this.once(LC.polygon, pyRound(t.polygon / 10));
  }
  move(c, g) {
    const d = hyp(g[0] - this.last[0], g[1] - this.last[1]);
    if (d) { this.w(c, g[0], g[1], 0, Math.min(0xFFFF, pyRound(d))); this.last = g; }
    return d;
  }
  jump(g) {                                             // travel: jump speed and settling delay
    const d = hyp(g[0] - this.last[0], g[1] - this.last[1]), t = this.t;
    if (!d) return;
    if (this.marked && t.lineEnd) this.w(LC.delay, Math.trunc(t.lineEnd / 10));
    this.speed(LC.jumpSpeed, t.jumpSpeed);
    this.once(LC.jumpDelay, pyRound(jumpDelay(t, d / (0xFFFF / this.m.fieldMm)) / 10));
    this.move(LC.jump, g); this.marked = false;
  }
  glide(g) {                                            // laser off at scan speed, mirrors never slow down
    if (g[0] === this.last[0] && g[1] === this.last[1]) return;
    this.once(LC.jumpSpeed, this.st[LC.markSpeed]);
    this.once(LC.jumpDelay, 0);
    this.move(LC.jump, g); this.marked = false;
  }
  line(l) {
    let end = null;
    for (const [x0, x1, p] of l.segs) {
      this.params(p);
      if (end === null) {
        const dir = Math.sign(x1 - x0), r = toGalvo(this.m, x0 - this.t.runIn * dir, l.y), ok = v => v >= 0 && v <= 0xFFFF;
        if (this.t.runIn > 0 && ok(r[0]) && ok(r[1])) { this.jump(r); this.glide(toGalvo(this.m, x0, l.y)); } else this.jump(toGalvo(this.m, x0, l.y));
      } else if (x0 !== end) this.glide(toGalvo(this.m, x0, l.y));
      if (this.move(LC.mark, toGalvo(this.m, x1, l.y))) this.marked = true;
      end = x1;
    }
  }
}
function* markPackets(m, job) {                         // yields {data, progress}
  const L = new ListWriter(m), total = job.passes.reduce((s, p) => s + p.nLines, 0);
  let done = 0, seen = 0;
  L.w(LC.ready); L.speed(LC.jumpSpeed, m.timing.jumpSpeed);
  for (const p of job.passes) {
    seen = 0;
    for (const l of p.lines()) { L.line(l); seen++; for (const d of L.take()) yield { data: d, progress: (done + seen) / total }; }
    done += p.nLines;
  }
  if (L.marked && m.timing.lineEnd) L.w(LC.delay, Math.trunc(m.timing.lineEnd / 10));
  L.w(LC.delay, Math.trunc(m.timing.end / 10));
  L.jump([0x8000, 0x8000]);                             // park at the centre
  L.w(LC.end); L.flush();
  for (const d of L.take()) yield { data: d, progress: 1 };
}
function* framePackets(m, b, loops) {
  const L = new ListWriter(m), pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(p => toGalvo(m, ...p));
  L.w(LC.ready); L.w(LC.port, 1 << m.lightBit); L.speed(LC.jumpSpeed, m.timing.jumpSpeed);
  for (let i = 0; i < loops; i++) for (const p of pts) { L.jump(p); for (const d of L.take()) yield { data: d }; }
  L.w(LC.end); L.flush();
  for (const d of L.take()) yield { data: d };
}
class Stopped extends Error {}
/* transport: { write(Uint8Array), read(n) -> Uint8Array, close() }; sleep(ms) */
class BjjczDriver {
  constructor(machine, transport, sleep, log) { this.m = machine; this.io = transport; this.sleep = sleep; this.log = log || (() => {}); this.busy = false; this.stopFlag = false; this.chain = Promise.resolve(); }
  cmd(c, a = 0, b = 0, d = 0, e = 0, f = 0, read = true) {   // one exchange at a time
    const go = async () => {
      await this.io.write(new Uint8Array(Uint16Array.of(c, a, b, d, e, f).buffer));
      if (!read) return null;
      const r = await this.io.read(8);
      return new Uint16Array(r.buffer.slice(r.byteOffset, r.byteOffset + 8));
    };
    const p = this.chain.then(go);
    this.chain = p.catch(() => {});
    return p;
  }
  async init(corTable) {
    const m = this.m, b = m.board, serial = await this.cmd(CC.GetSerial), ver = await this.cmd(CC.GetVersion);
    await this.cmd(CC.Reset);
    if (corTable) {
      await this.cmd(CC.WriteCorTable, 1);
      for (let i = 0; i < corTable.length; i += 2) await this.cmd(CC.WriteCorLine, corTable[i], corTable[i + 1], i ? 1 : 0, 0, 0, false);
    } else await this.cmd(CC.WriteCorTable, 0);
    await this.cmd(CC.EnableLaser);
    await this.cmd(CC.ControlMode, b.controlMode); await this.cmd(CC.LaserMode, b.laserMode); await this.cmd(CC.DelayMode, b.delayMode); await this.cmd(CC.Timing, b.timingMode);
    await this.cmd(CC.Standby, ...b.standby); await this.cmd(CC.FirstPulseKiller, b.firstPulseKiller); await this.cmd(CC.PwmHalfPeriod, b.pwmHalfPeriod); await this.cmd(CC.PwmPulseWidth, b.pwmPulseWidth);
    await this.cmd(CC.Config1, b.config1); await this.cmd(CC.Config2, b.config2); await this.cmd(CC.SetMo, 0); await this.cmd(CC.Fpk2, ...b.fpk2); await this.cmd(CC.FlyRes, ...b.flyRes);
    await this.cmd(CC.EnableZ); await this.cmd(CC.Analog1, 0x7FF); await this.cmd(CC.EnableZ);
    await this.sleep(50);
    return { serial: [...serial].map(v => v.toString(16).padStart(4, '0')).join(''), version: ver[1] };
  }
  async status() { return (await this.cmd(CC.GetVersion))[3]; }
  check() { if (this.stopFlag) throw new Stopped(); }
  async ready() {
    const t0 = Date.now();
    for (let n = 0; ; n++) {
      this.check();
      if (await this.status() & 0x20) return;
      if (Date.now() - t0 > 30000) throw new Error('The controller stopped accepting data.');
      if (n > 3) await this.sleep(4);
    }
  }
  async play(packets, light, onProgress) {
    if (this.busy) throw new Error('The laser is busy.');
    this.busy = true; this.stopFlag = false;
    let sent = 0, running = false;
    try {
      await this.cmd(CC.ResetList);
      if (!light) { await this.cmd(CC.WritePort, 0); await this.cmd(CC.SetMo, 1); }
      for (const p of packets) {
        await this.ready(); this.check();
        await this.io.write(p.data);
        await this.cmd(CC.EndOfList, 0);
        if (++sent > 2 && !running) { await this.cmd(CC.ExecuteList); running = true; }
        if (onProgress) onProgress(p.progress);
      }
      if (!running && sent) await this.cmd(CC.ExecuteList);
      while (await this.status() & 0x04) { this.check(); await this.sleep(10); }
      this.check();
      if (!light) await this.cmd(CC.SetMo, 0);
      await this.cmd(CC.WritePort, 0);
      return true;
    } catch (e) {
      try { await this.abort(); } catch (e2) { this.log('Stop command failed: ' + e2.message); if (e instanceof Stopped) throw e2; }
      if (e instanceof Stopped) return false;
      throw e;
    } finally { this.busy = false; }
  }
  async abort() { await this.cmd(CC.StopExecute); await this.cmd(CC.SetMo, 0); await this.cmd(CC.ResetList); await this.cmd(CC.WritePort, 0); }
  stop() { this.stopFlag = true; if (!this.busy) return this.abort(); }
  mark(job, onProgress) { return this.play(markPackets(this.m, job), false, onProgress); }
  frame(bbox) {                                         // about 1.5 s of red-dot outline
    const t = this.m.timing, w = bbox[2] - bbox[0], h = bbox[3] - bbox[1], one = 2 * (w + h) / t.jumpSpeed + 2 * (jumpDelay(t, w) + jumpDelay(t, h)) * 1e-6;
    return this.play(framePackets(this.m, bbox, Math.max(1, Math.floor(1.5 / Math.max(one, 1e-4)))), true);
  }
  async close() { try { if (!this.busy) { await this.cmd(CC.SetMo, 0); await this.cmd(CC.WritePort, 0); } } catch (e) { /* unplugged */ } await this.io.close(); }
}
/* EZCAD .cor lens file -> table of 65x65 sign-magnitude (dx, dy) words */
function readCor(buf) {
  const v = new DataView(buf), encw = x => { x = pyRound(x); return x >= 0 ? x : -x + 0x8000; }, out = new Uint16Array(65 * 65 * 2);
  const name = String.fromCharCode(...new Uint16Array(buf.slice(0, 22))), float = name === 'LMC1COR_1.0', o = float ? 24 + 0x1F8 : 36, step = float ? 8 : 4;
  if (buf.byteLength < o + out.length * step) throw new Error('This is not a lens correction (.cor) file the app can read.');
  for (let i = 0; i < out.length; i++) out[i] = float ? encw(v.getFloat64(o + i * 8, true)) : encw(v.getInt32(o + i * 4, true));
  return out;
}

// ------------------------------------------------------------------ known machines
/* To support another laser: add an entry here (and a class to DRIVERS if its controller is not
 * the EZCAD2/LMC board). The page builds its menus and limits from these entries. */
const DRIVERS = { bjjcz: BjjczDriver };
const MACHINES = {
  gm100: {
    name: 'Cloudray GM100', detail: 'JPT M7 100 W MOPA, EZCAD2 board', driver: 'bjjcz', usb: { vendorId: 0x9588, productId: 0x9899, out: 2, in: 8 },
    tickKhz: 20000, pulses: [2, 4, 6, 9, 13, 20, 30, 45, 60, 80, 100, 150, 200, 250, 350, 500], freqMin: 1,
    freqMax: ns => ns <= 9 ? 4000 : ns <= 30 ? 3000 : ns <= 80 ? 2000 : ns <= 200 ? 1000 : 500,
    fieldMm: 242.6, scaleX: 0.99756, scaleY: 1, offsetX: 0, offsetY: 0, rotate: 0, swapXY: true, flipX: false, flipY: false, lens: 'builtin', lensName: 'F290 (built in)',
    lightBit: 8, speedUnits: 0.34525, timing: TIMING,
    board: { controlMode: 0, laserMode: 1, delayMode: 1, timingMode: 1, standby: [2000, 20, 1], firstPulseKiller: 200, pwmHalfPeriod: 3, pwmPulseWidth: 3, config1: 1, config2: 0, fpk2: [0xFFB, 1, 409, 100], flyRes: [0, 68, 1000, 24] },
    black: { power: 30, freq: 300, pulse: 60, speed: 800, interval: 0.003 },
    grid: { vary: 'power', powerLo: 14, powerHi: 24, nRows: 6, pulses: [4, 6, 9, 13], power: 18, pulse: 6, freqLo: 200, freqHi: 900, nCols: 30, speed: 800, interval: 0.002, patch: 1.6 },
  },
};

return { clamp, pyRound, dec, enc, labToRgb8, linToLab, displayGain, css, deltaE2000, ticksOf, realFreq, freqCount, gridFreqs, gridGeom, importPythonGrid, homography, upright, orderCorners, detectMarks,
  samplePaper, extractGrid, rowScore, fitCurve, makePalette, nearestF, hueGap, resizeToLab, matchPalette, smoothFrequency, edgeMask, fillRegion, IMAGE_DEFAULTS, Pipeline,
  gridJob, imageJob, estimateJob, markPackets, framePackets, toGalvo, readCor, BjjczDriver, DRIVERS, MACHINES, TIMING };
})();
if (typeof module !== 'undefined') module.exports = SC;
