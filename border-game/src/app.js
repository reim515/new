import { geoAzimuthalEqualArea, geoNaturalEarth1, geoPath, geoCentroid, geoContains, geoGraticule10 } from 'd3-geo';
import { feature, merge, mesh } from 'topojson-client';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- data ----------
const topo = JSON.parse($('world').textContent);
const G = topo.objects.countries.geometries;
const C = G.map((g, i) => ({ i, g, ja: g.properties.ja, r: g.properties.r, a: g.properties.a, lp: g.properties.lp, n: g.properties.n, f: feature(topo, g) }));
const MIN_AREA = 2e-5; // ignore micro-states as playable pieces
const playable = C.filter(c => c.n.length && c.a > MIN_AREA);
const isPlayable = i => C[i].n.length && C[i].a > MIN_AREA;
const byJa = playable.slice().sort((a, b) => a.ja.localeCompare(b.ja, 'ja'));
const COLORS = ['#ff5d73', '#ffc531', '#36c978', '#8a6cff', '#ff8a3d', '#18bfc9'];
const REGIONS = [['all', '全世界'], ['Asia', 'アジア'], ['Europe', 'ヨーロッパ'], ['Africa', 'アフリカ'], ['Americas', 'アメリカ大陸']];
const COUNTS = [2, 3, 4, 5, 6, 0];
const MAXN = 6;
const TIERS = [
  { min: 97, t: '神！！', s: '地図そのもの…！完璧すぎる', c: 'god', fx: 'god' },
  { min: 92, t: '天才！', s: '国境マスターの称号を授けよう', c: 'hi', fx: 'great' },
  { min: 85, t: 'すごい！', s: 'かなりの地理通だね', c: 'mid', fx: 'good' },
  { min: 75, t: 'いいね！', s: 'だいたい合ってる！', c: 'ok', fx: 'nice' },
  { min: 60, t: 'おしい！', s: 'あと少しでピッタリ', c: 'ok', fx: 'close' },
  { min: 0, t: 'ドンマイ…', s: '正解の国境を見て覚えよう', c: 'low', fx: 'rain' },
];

// ---------- persistent prefs ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('kokkyo:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('kokkyo:' + k, JSON.stringify(v)); } catch { } },
};
const S = {
  screen: 'setup', mode: 'random', count: 3, region: 'all', picked: [], hard: false,
  tool: 'pen', active: 0, strokes: [], overrides: [], hist: [], view: 'compare',
  muted: store.get('muted', false), ...store.get('settings', {}),
};
S.picked = (S.picked || []).filter(i => C[i] && isPlayable(i)).slice(0, MAXN);
let stats = store.get('stats', { plays: 0, best: 0, sum: 0 });
let bests = store.get('bests', {});

// ---------- canvas / view ----------
const stage = $('stage'), cv = $('map'), ctx = cv.getContext('2d');
let dpr = 1, cw = 0, ch = 0, VW = 1000, VH = 700, k = 1, ox = 0, oy = 0;
let bk = 1, box = 0, boy = 0, z = 1, panx = 0, pany = 0; // fit transform + user zoom/pan
const ZMAX = 10;
let R = null;        // current round
let world = null;    // world (setup) view
let base = null;     // pre-rendered base layer
let P = null;        // current partition
let pal = {};
let anim = null;     // result reveal animation state

function readPalette() {
  const probe = document.createElement('i');
  document.body.appendChild(probe);
  for (const key of ['sea', 'sea2', 'land', 'ctx', 'ctxl', 'grat', 'coast', 'ink', 'pen', 'answer', 'accent']) {
    probe.style.color = `var(--${key})`;
    pal[key] = getComputedStyle(probe).color;
  }
  probe.remove();
}

function sizeCanvas() {
  const r = stage.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cw = Math.max(1, r.width); ch = Math.max(1, r.height);
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  fit();
}
function fit() {
  bk = Math.min(cw / VW, ch / VH) * dpr;
  box = (cw * dpr - VW * bk) / 2; boy = (ch * dpr - VH * bk) / 2;
  clampPan();
}
function applyZoom() { k = bk * z; ox = box * z + panx; oy = boy * z + pany; }
function clampPan() {
  // keep the centre of the screen over the map
  const mx = cv.width / 2, my = cv.height / 2;
  const l = box * z, r = (VW * bk + box) * z, t = boy * z, b = (VH * bk + boy) * z;
  panx = Math.min(mx - l, Math.max(mx - r, panx));
  pany = Math.min(my - t, Math.max(my - b, pany));
  if (z <= 1.0001) { z = 1; panx = 0; pany = 0; }
  applyZoom();
}
function resetZoom() { z = 1; panx = 0; pany = 0; applyZoom(); zoomUI(); }
const px = n => n * dpr / k; // css px -> logical units
function toLogical(e) {
  const r = cv.getBoundingClientRect();
  return { x: ((e.clientX - r.left) * dpr - ox) / k, y: ((e.clientY - r.top) * dpr - oy) / k };
}
function logicalDims() {
  const r = stage.getBoundingClientRect();
  const asp = Math.min(1.5, Math.max(0.55, r.height / Math.max(1, r.width)));
  return asp > 1 ? [Math.round(1200 / asp), 1200] : [1200, Math.round(1200 * asp)];
}
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// ---------- world (setup) view ----------
function buildWorld() {
  [VW, VH] = logicalDims(); fit();
  const proj = geoNaturalEarth1().rotate([-150, 0]).fitExtent([[10, 10], [VW - 10, VH - 10]], { type: 'Sphere' });
  world = { proj, path: geoPath(proj) };
}
let WORLD_IN = null, WORLD_OUT = null;
function renderWorld() {
  if (!world) return;
  const b = mkCanvas(cv.width, cv.height), c = b.getContext('2d');
  c.fillStyle = pal.sea; c.fillRect(0, 0, b.width, b.height);
  c.setTransform(k, 0, 0, k, ox, oy);
  const path = geoPath(world.proj, c);
  c.beginPath(); path(geoGraticule10()); c.strokeStyle = pal.grat; c.lineWidth = px(1); c.stroke();
  const picked = new Set(S.picked);
  const adj = new Set(); S.picked.forEach(i => C[i].n.forEach(j => { if (!picked.has(j) && isPlayable(j)) adj.add(j); }));
  for (const cc of C) {
    let fill = pal.ctx;
    if (S.mode === 'random' && S.region !== 'all' && cc.r === S.region) fill = pal.land;
    if (S.mode === 'random' && S.region === 'all' && cc.n.length) fill = pal.land;
    if (S.mode === 'manual') fill = adj.has(cc.i) ? '#ffe89a' : (isPlayable(cc.i) ? pal.land : pal.ctx);
    const pi = S.picked.indexOf(cc.i);
    if (S.mode === 'manual' && pi >= 0) fill = COLORS[pi];
    c.beginPath(); path(cc.f); c.fillStyle = fill; c.fill();
  }
  c.beginPath(); path(WORLD_IN || (WORLD_IN = mesh(topo, topo.objects.countries, (a, b2) => a !== b2))); c.strokeStyle = pal.ctxl; c.lineWidth = px(0.7); c.stroke();
  c.beginPath(); path(WORLD_OUT || (WORLD_OUT = mesh(topo, topo.objects.countries, (a, b2) => a === b2))); c.strokeStyle = pal.coast; c.globalAlpha = .35; c.lineWidth = px(0.8); c.stroke(); c.globalAlpha = 1;
  b.vz = z; b.vx = panx; b.vy = pany;
  base = b;
}

// ---------- round ----------
function buildRound(ids, dims) {
  [VW, VH] = dims || logicalDims(); z = 1; panx = 0; pany = 0; fit();
  const W = VW, H = VH, n = W * H;
  const geoms = ids.map(i => G[i]);
  const union = merge(topo, geoms);
  const cen = geoCentroid(union);
  const pad = Math.round(Math.min(W, H) * 0.07);
  const proj = geoAzimuthalEqualArea().rotate([-cen[0], -cen[1]]).clipAngle(150).fitExtent([[pad, pad], [W - pad, H - pad]], union);
  // rasterize truth
  const oc = mkCanvas(W, H), o = oc.getContext('2d', { willReadFrequently: true });
  const opath = geoPath(proj, o);
  const best = new Uint8Array(n), sum = new Uint16Array(n), truth = new Int8Array(n).fill(-1);
  ids.forEach((id, kk) => {
    o.clearRect(0, 0, W, H); o.beginPath(); opath(C[id].f); o.fillStyle = '#000'; o.fill();
    const d = o.getImageData(0, 0, W, H).data;
    for (let p = 0; p < n; p++) { const a = d[p * 4 + 3]; if (a) { sum[p] += a; if (a > best[p]) { best[p] = a; truth[p] = kk; } } }
  });
  const mask = new Uint8Array(n), tc = new Array(ids.length).fill(0);
  for (let p = 0; p < n; p++) { if (sum[p] >= 128) { mask[p] = 1; tc[truth[p]]++; } else truth[p] = -1; }
  // seeds (label points)
  const seeds = ids.map((id, kk) => {
    const q = proj(C[id].lp) || [W / 2, H / 2];
    let x = Math.round(q[0]), y = Math.round(q[1]);
    if (!(x >= 0 && y >= 0 && x < W && y < H && truth[y * W + x] === kk)) {
      let bd = Infinity, bx = x, by = y;
      for (let p = 0; p < n; p++) if (truth[p] === kk) { const px2 = p % W, py2 = (p / W) | 0, dd = (px2 - x) ** 2 + (py2 - y) ** 2; if (dd < bd) { bd = dd; bx = px2; by = py2; } }
      x = bx; y = by;
    }
    return { x, y };
  });
  const inner = mesh(topo, { type: 'GeometryCollection', geometries: geoms }, (a, b) => a !== b);
  const cmask = closeMask(mask, W, H, 4);
  return { ids, W, H, proj, union, inner, mask, cmask, truth, tc, seeds, key: ids.slice().sort((a, b) => a - b).join(',') };
}

// Morphological closing: fills sea gaps narrower than ~2r px (Bosphorus, Dardanelles, ...)
// so land split only by a hairline strait counts as connected when splitting territories.
function closeMask(mask, W, H, r) {
  const pass = (src, horiz, dil) => {
    const out = new Uint8Array(W * H), len = horiz ? W : H, lines = horiz ? H : W;
    for (let l = 0; l < lines; l++) {
      const at = i => horiz ? l * W + i : i * W + l;
      for (let i = 0; i < len; i++) {
        let v = dil ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const j = i + d; const s2 = j < 0 || j >= len ? (dil ? 0 : 1) : src[at(j)];
          if (dil ? s2 : !s2) { v = dil ? 1 : 0; break; }
        }
        out[at(i)] = v;
      }
    }
    return out;
  };
  const c = pass(pass(pass(pass(mask, true, true), false, true), true, false), false, false);
  for (let p = 0; p < W * H; p++) c[p] |= mask[p];
  return c;
}

function renderRoundBase() {
  const b = mkCanvas(cv.width, cv.height), c = b.getContext('2d');
  c.fillStyle = pal.sea; c.fillRect(0, 0, b.width, b.height);
  c.setTransform(k, 0, 0, k, ox, oy);
  const path = geoPath(R.proj, c);
  c.beginPath(); path(geoGraticule10()); c.strokeStyle = pal.grat; c.lineWidth = px(1); c.stroke();
  const inR = new Set(R.ids), inG = new Set(R.ids.map(i => G[i]));
  c.beginPath(); for (const cc of C) if (!inR.has(cc.i)) path(cc.f);
  c.fillStyle = pal.ctx; c.fill();
  c.beginPath(); path(R.ctxMesh || (R.ctxMesh = mesh(topo, topo.objects.countries, (a, b2) => !(inG.has(a) && inG.has(b2))))); c.strokeStyle = pal.ctxl; c.lineWidth = px(1); c.stroke();
  c.beginPath(); path(R.union); c.fillStyle = pal.land; c.fill();
  c.lineJoin = 'round'; c.strokeStyle = pal.coast; c.lineWidth = px(2.4); c.stroke();
  b.vz = z; b.vx = panx; b.vy = pany;
  base = b;
}

// ---------- partition (player's lines -> territories) ----------
const bcv = { c: null, o: null };
function strokeLine(o, pts) { o.beginPath(); o.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) o.lineTo(pts[i].x, pts[i].y); if (pts.length === 1) o.lineTo(pts[0].x + .01, pts[0].y); o.stroke(); }

const bw = w => Math.max(2.2, w); // lines must be >=2.2 raster px to block 4-way flood fill
function partition() {
  const { W, H, cmask: mask, mask: realMask, seeds } = R, n = W * H;
  if (!bcv.c || bcv.c.width !== W || bcv.c.height !== H) { bcv.c = mkCanvas(W, H); bcv.o = bcv.c.getContext('2d', { willReadFrequently: true }); }
  const o = bcv.o;
  o.clearRect(0, 0, W, H); o.lineCap = 'round'; o.lineJoin = 'round'; o.strokeStyle = '#000';
  for (const s of S.strokes) { o.lineWidth = bw(s.w); strokeLine(o, s.pts); }
  let d = o.getImageData(0, 0, W, H).data;
  let bar = new Uint8Array(n);
  for (let p = 0; p < n; p++) bar[p] = d[p * 4 + 3] > 16 ? 1 : 0;
  // auto-extend stroke ends that stop just short of a coast or another line
  const ext = [];
  for (const s of S.strokes) {
    if (s.pts.length < 2) continue;
    for (const end of [0, 1]) { const e = extendEnd(s, end, bar, mask, W, H); if (e) ext.push({ w: s.w, pts: e }); }
  }
  if (ext.length) {
    for (const e of ext) { o.lineWidth = bw(e.w); strokeLine(o, e.pts); }
    d = o.getImageData(0, 0, W, H).data;
    for (let p = 0; p < n; p++) bar[p] = d[p * 4 + 3] > 16 ? 1 : 0;
  }
  // connected components of open land
  const comp = new Int32Array(n).fill(-1), q = new Int32Array(n);
  let nc = 0;
  for (let p0 = 0; p0 < n; p0++) {
    if (!mask[p0] || bar[p0] || comp[p0] >= 0) continue;
    let h = 0, t = 0; q[t++] = p0; comp[p0] = nc;
    while (h < t) {
      const p = q[h++], x = p % W;
      if (x > 0) { const r = p - 1; if (mask[r] && !bar[r] && comp[r] < 0) { comp[r] = nc; q[t++] = r; } }
      if (x < W - 1) { const r = p + 1; if (mask[r] && !bar[r] && comp[r] < 0) { comp[r] = nc; q[t++] = r; } }
      if (p >= W) { const r = p - W; if (mask[r] && !bar[r] && comp[r] < 0) { comp[r] = nc; q[t++] = r; } }
      if (p < n - W) { const r = p + W; if (mask[r] && !bar[r] && comp[r] < 0) { comp[r] = nc; q[t++] = r; } }
    }
    nc++;
  }
  const compAt = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    for (let rr = 0; rr <= 14; rr++) for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== rr) continue;
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const c = comp[yy * W + xx]; if (c >= 0) return c;
    }
    return -1;
  };
  const cl = new Int8Array(nc).fill(-3), seedComp = R.hard ? [] : seeds.map(s => compAt(s.x, s.y));
  seedComp.forEach((c, kk) => { if (c < 0) return; cl[c] = cl[c] === -3 ? kk : (cl[c] === kk ? kk : -2); });
  // A sizeable piece that the player's lines cut off but that holds no country's dot
  // (e.g. Northern Ireland, peninsular Malaysia) is "undecided" (-4) until painted.
  // Small slivers and untouched islands are still given to their nearest neighbour.
  const csize = new Int32Array(nc), ctouch = new Uint8Array(nc);
  let land = 0;
  for (let p = 0; p < n; p++) {
    if (realMask[p]) land++;
    const c = comp[p]; if (c < 0) continue;
    csize[c]++;
    if (!ctouch[c]) { const x = p % W; if ((x > 0 && bar[p - 1]) || (x < W - 1 && bar[p + 1]) || (p >= W && bar[p - W]) || (p < n - W && bar[p + W])) ctouch[c] = 1; }
  }
  const minUndecided = Math.max(80, land * 0.0025);
  // hard mode: also the main landmass(es) before any line touches them; small untouched islands
  // follow whichever country is painted nearest
  for (let c = 0; c < nc; c++) if (cl[c] === -3 && csize[c] >= minUndecided && (ctouch[c] || (R.hard && csize[c] >= land * 0.15))) cl[c] = -4;
  for (const ov of S.overrides) { const c = compAt(ov.x, ov.y); if (c >= 0) cl[c] = ov.k; }
  const shared = [];
  for (let c = 0; c < nc; c++) if (cl[c] === -2) { const g = []; seedComp.forEach((sc, kk) => { if (sc === c) g.push(kk); }); shared.push(g); }
  // a "?" marker inside each undecided piece
  const und = new Map();
  for (let p = 0; p < n; p++) { const c = comp[p]; if (c >= 0 && cl[c] === -4) { let u = und.get(c); if (!u) und.set(c, u = { sx: 0, sy: 0, n: 0, px: [] }); u.sx += p % W; u.sy += (p / W) | 0; u.n++; if (u.n % 7 === 1) u.px.push(p); } }
  const qmarks = [...und.values()].map(u => {
    const cx = u.sx / u.n, cy = u.sy / u.n; let best = u.px[0], bd = Infinity;
    for (const p of u.px) { const d = (p % W - cx) ** 2 + (((p / W) | 0) - cy) ** 2; if (d < bd) { bd = d; best = p; } }
    return { x: best % W, y: (best / W) | 0 };
  });
  const undecided = qmarks.length;
  // labels; then grow into unlabeled land (line pixels, seedless pieces)
  const lab = new Int8Array(n).fill(-1);
  let h = 0, t = 0, pending = 0;
  for (let p = 0; p < n; p++) {
    if (!mask[p]) continue;
    const c = comp[p], L = c >= 0 ? cl[c] : -3;
    lab[p] = L; if (L !== -3) q[t++] = p; else pending++;
  }
  const grow = (inside) => {
    while (h < t) {
      const p = q[h++], x = p % W, L = lab[p];
      const nb = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p >= W ? p - W : -1, p < n - W ? p + W : -1];
      for (const r of nb) { if (r < 0) continue; if (inside ? (mask[r] && lab[r] === -3) : tmp[r] === -3) { if (inside) { lab[r] = L; pending--; } else tmp[r] = L; q[t++] = r; } }
    }
  };
  let tmp = null;
  grow(true);
  if (pending > 0) { // islands not touching anything: nearest labeled land, across the sea
    tmp = new Int8Array(n).fill(-3); h = 0; t = 0;
    for (let p = 0; p < n; p++) if (mask[p] && lab[p] !== -3) { tmp[p] = lab[p]; q[t++] = p; }
    const lab0 = lab; // reuse grow with tmp
    while (h < t) {
      const p = q[h++], x = p % W, L = tmp[p];
      if (x > 0 && tmp[p - 1] === -3) { tmp[p - 1] = L; q[t++] = p - 1; }
      if (x < W - 1 && tmp[p + 1] === -3) { tmp[p + 1] = L; q[t++] = p + 1; }
      if (p >= W && tmp[p - W] === -3) { tmp[p - W] = L; q[t++] = p - W; }
      if (p < n - W && tmp[p + W] === -3) { tmp[p + W] = L; q[t++] = p + W; }
    }
    for (let p = 0; p < n; p++) if (mask[p] && lab0[p] === -3) lab0[p] = tmp[p] === -3 ? -2 : tmp[p];
  }
  for (let p = 0; p < n; p++) if (!realMask[p]) lab[p] = -1; // strait fill is for connectivity only
  P = { lab, ext, shared, undecided, qmarks, img: labelImage(lab, false) };
}

function extendEnd(s, end, bar, mask, W, H) {
  const pts = s.pts, m = pts.length;
  const A = end ? pts[m - 1] : pts[0];
  const ax = Math.round(A.x), ay = Math.round(A.y);
  if (ax < 0 || ay < 0 || ax >= W || ay >= H || !mask[ay * W + ax]) return null;
  let B = null;
  for (let j = 1; j < m; j++) { const Q = end ? pts[m - 1 - j] : pts[j]; if (Math.hypot(Q.x - A.x, Q.y - A.y) >= 10) { B = Q; break; } }
  if (!B) B = end ? pts[0] : pts[m - 1];
  let dx = A.x - B.x, dy = A.y - B.y; const L = Math.hypot(dx, dy); if (L < 2) return null;
  dx /= L; dy /= L;
  const maxT = Math.max(10, px(36)), skip = bw(s.w) + 2;
  for (let t = 1; t <= maxT; t++) {
    const x = A.x + dx * t, y = A.y + dy * t, xi = Math.round(x), yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= W || yi >= H) return [A, { x, y }];
    const p = yi * W + xi;
    if (!mask[p]) return [A, { x: x + dx * 2, y: y + dy * 2 }];
    if (t > skip && bar[p]) return [A, { x: x + dx, y: y + dy }];
  }
  return null;
}

function hexRGB(h) { const v = parseInt(h.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
function labelImage(lab, wrongOnly) {
  const { W, H, truth } = R, img = new ImageData(W, H), d = img.data, rgb = COLORS.map(hexRGB);
  for (let p = 0; p < W * H; p++) {
    const L = lab[p]; if (L === -1) continue;
    const x = p % W, y = (p / W) | 0, i = p * 4;
    if (wrongOnly) {
      if (L === truth[p]) continue;
      const st = ((x + y) >> 2) & 1;
      d[i] = 230; d[i + 1] = 20; d[i + 2] = 60; d[i + 3] = st ? 150 : 60;
    } else if (L >= 0) {
      d[i] = rgb[L][0]; d[i + 1] = rgb[L][1]; d[i + 2] = rgb[L][2]; d[i + 3] = 120;
    } else if (L === -4) {
      const st = ((x - y) >> 2) & 3;
      d[i] = 19; d[i + 1] = 36; d[i + 2] = 58; d[i + 3] = st === 0 ? 120 : 12;
    } else {
      const st = ((x + y) >> 3) & 1;
      d[i] = 120; d[i + 1] = 135; d[i + 2] = 150; d[i + 3] = st ? 120 : 45;
    }
  }
  const c = mkCanvas(W, H); c.getContext('2d').putImageData(img, 0, 0); return c;
}

// ---------- drawing ----------
let raf = 0;
const draw = () => { if (!raf) raf = requestAnimationFrame(frame); };
function frame(now) {
  raf = 0;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pal.sea; ctx.fillRect(0, 0, cv.width, cv.height);
  if (base) {
    const r = z / base.vz;
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(r, 0, 0, r, panx - base.vx * r, pany - base.vy * r);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  if (!R || S.screen === 'setup') return;
  ctx.setTransform(k, 0, 0, k, ox, oy);
  ctx.imageSmoothingEnabled = true;
  const res = S.screen === 'result', view = S.view;
  if (!res || view !== 'answer') { if (P && (res || S.strokes.length || S.overrides.length)) ctx.drawImage(P.img, 0, 0); }
  if (res && view === 'answer') ctx.drawImage(R.truthImg, 0, 0);
  if (res && view === 'compare') ctx.drawImage(R.wrongImg, 0, 0);
  // player's lines
  if (!res || view !== 'answer') {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = pal.pen;
    for (const s of S.strokes) { ctx.lineWidth = s.w; strokeLine(ctx, s.pts); }
    if (cur) { ctx.lineWidth = cur.w; strokeLine(ctx, cur.pts); }
    if (P && !res) {
      ctx.setLineDash([px(3), px(4)]); ctx.globalAlpha = .7;
      for (const e of P.ext) { ctx.lineWidth = e.w * .7; strokeLine(ctx, e.pts); }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
  }
  // true borders, revealed with a sweep
  if (res && (view !== 'mine')) {
    let prog = 1;
    if (anim) { prog = Math.min(1, (now - anim.t0) / 900); if (prog < 1) draw(); else anim = null; }
    ctx.save();
    ctx.beginPath(); ctx.rect(-VW, -VH, VW * (1 + 2 * prog), VH * 3); ctx.clip();
    const path = geoPath(R.proj, ctx);
    ctx.beginPath(); path(R.inner);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fff'; ctx.lineWidth = px(6.5); ctx.stroke();
    ctx.strokeStyle = pal.answer; ctx.lineWidth = px(3.5); ctx.stroke();
    ctx.restore();
  }
  // fill markers (overrides)
  if (!res) for (const ov of S.overrides) {
    ctx.beginPath(); ctx.arc(ov.x, ov.y, px(R.hard ? 7 : 5), 0, 7); ctx.fillStyle = COLORS[ov.k]; ctx.fill();
    ctx.lineWidth = px(2); ctx.strokeStyle = pal.pen; ctx.stroke();
    if (R.hard) nameTag(C[R.ids[ov.k]].ja, ov.x, ov.y - px(10));
  }
  // "?" on pieces that still need a country
  if (!res && P && P.qmarks) {
    ctx.font = `900 ${px(15)}px "M PLUS Rounded 1c",system-ui,sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const q of P.qmarks) {
      ctx.beginPath(); ctx.arc(q.x, q.y, px(12), 0, 7); ctx.fillStyle = '#13243a'; ctx.fill();
      ctx.lineWidth = px(2.5); ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText('？', q.x, q.y + px(1));
    }
  }
  // seeds + names (hidden while playing hard mode)
  if (R.hard && !res) return;
  R.seeds.forEach((s, kk) => {
    ctx.beginPath(); ctx.arc(s.x, s.y, px(7), 0, 7); ctx.fillStyle = COLORS[kk]; ctx.fill();
    ctx.lineWidth = px(2.5); ctx.strokeStyle = '#fff'; ctx.stroke();
    nameTag(C[R.ids[kk]].ja, s.x, s.y - px(10));
  });
}
function nameTag(name, x, y) {
  ctx.font = `800 ${px(14)}px "M PLUS Rounded 1c",system-ui,sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.lineWidth = px(4); ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.strokeText(name, x, y);
  ctx.fillStyle = '#13243a'; ctx.fillText(name, x, y);
}

// ---------- input ----------
let cur = null, erasing = false, erasedAny = false;
function snapshotHist() { S.hist.push(JSON.stringify({ s: S.strokes, o: S.overrides })); if (S.hist.length > 80) S.hist.shift(); }
function eraseAt(p) {
  const r = px(14), before = S.strokes.length;
  S.strokes = S.strokes.filter(s => !s.pts.some((a, i) => {
    const b = s.pts[i + 1] || a;
    return segDist(p, a, b) < r + s.w / 2;
  }));
  const ob = S.overrides.length;
  S.overrides = S.overrides.filter(o => Math.hypot(o.x - p.x, o.y - p.y) > r);
  return S.strokes.length !== before || S.overrides.length !== ob;
}
function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  let t = L ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
// Pointer handling: one finger/mouse = current tool, two fingers = pinch zoom + pan,
// drag to pan in the world view, result view, with the 移動 tool, right/middle button or Space.
const ptrs = new Map();
let gest = null, drag = null, block = false, spaceDown = false;
const cpt = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr }; };
function zoomAt(fx, fy, nz) {
  nz = Math.min(ZMAX, Math.max(1, nz));
  const r = nz / z;
  panx = fx - (fx - panx) * r; // keep the point under the finger/cursor fixed
  pany = fy - (fy - pany) * r;
  z = nz; clampPan(); afterZoom();
}
let baseT = 0;
function afterZoom() {
  zoomUI(); draw();
  clearTimeout(baseT);
  baseT = setTimeout(() => { if (S.screen === 'setup') renderWorld(); else if (R) renderRoundBase(); draw(); }, 140);
}
function zoomUI() {
  $('zlabel').textContent = '×' + (z < 9.95 ? z.toFixed(1) : Math.round(z));
  $('zout').disabled = z <= 1.0001; $('zin').disabled = z >= ZMAX - .001; $('zfit').disabled = z <= 1.0001;
}
function cancelTool() {
  cur = null;
  if (erasing) { erasing = false; if (erasedAny) update(); }
}
function wantsPan(e) {
  return S.screen !== 'play' || S.tool === 'move' || e.button === 1 || e.button === 2 || spaceDown;
}
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('pointerdown', e => {
  e.preventDefault();
  try { cv.setPointerCapture(e.pointerId); } catch { }
  ptrs.set(e.pointerId, cpt(e));
  if (ptrs.size === 2) {
    cancelTool(); drag = null;
    const [p1, p2] = [...ptrs.values()];
    gest = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1, mx: (p1.x + p2.x) / 2, my: (p1.y + p2.y) / 2, z };
    return;
  }
  if (ptrs.size > 2 || block) return;
  if (wantsPan(e)) { drag = { ...cpt(e), sx: e.clientX, sy: e.clientY, moved: false }; return; }
  if (S.screen !== 'play') return;
  const p = toLogical(e);
  if (S.tool === 'pen') { cur = { w: +Math.min(7, px(3.2)).toFixed(2), pts: [{ x: +p.x.toFixed(1), y: +p.y.toFixed(1) }] }; }
  else if (S.tool === 'erase') { const snap = JSON.stringify({ s: S.strokes, o: S.overrides }); erasing = true; erasedAny = false; if (eraseAt(p)) { erasedAny = true; S.hist.push(snap); } }
  else if (S.tool === 'fill') {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (x < 0 || y < 0 || x >= R.W || y >= R.H || !R.mask[y * R.W + x]) { hint('塗るときは陸地の中をタップしてね'); return; }
    snapshotHist(); S.overrides.push({ x, y, k: S.active });
    if (R.hard) { const used = new Set(S.overrides.map(o => o.k)); const nx = R.ids.findIndex((_, kk) => !used.has(kk)); if (nx >= 0) { S.active = nx; setTool('fill'); } }
    update();
  }
  draw();
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, cpt(e));
  if (gest && ptrs.size >= 2) {
    const [p1, p2] = [...ptrs.values()];
    const d = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1, mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    panx += mx - gest.mx; pany += my - gest.my; gest.mx = mx; gest.my = my;
    zoomAt(mx, my, gest.z * d / gest.d);
    return;
  }
  if (drag) {
    const c = cpt(e);
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
    drag.moved = true;
    panx += c.x - drag.x; pany += c.y - drag.y; drag.x = c.x; drag.y = c.y;
    clampPan(); afterZoom();
    return;
  }
  if (S.screen !== 'play' || block) return;
  if (cur) {
    const p = toLogical(e), l = cur.pts[cur.pts.length - 1];
    if (Math.hypot(p.x - l.x, p.y - l.y) >= Math.max(.4, px(1.5))) { cur.pts.push({ x: +p.x.toFixed(1), y: +p.y.toFixed(1) }); draw(); }
  } else if (erasing) {
    const snap = JSON.stringify({ s: S.strokes, o: S.overrides });
    if (eraseAt(toLogical(e))) { if (!erasedAny) S.hist.push(snap); erasedAny = true; P && update(); }
  }
});
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (gest) { if (ptrs.size < 2) { gest = null; block = ptrs.size > 0; } return; }
  if (block) { if (!ptrs.size) block = false; return; }
  if (drag) {
    const tap = !drag.moved; drag = null;
    if (tap && S.screen === 'setup' && e.type === 'pointerup') pickOnWorld(e);
    return;
  }
  if (cur) { const c = cur; cur = null; if (c.pts.length >= 2) { snapshotHist(); S.strokes.push(c); } update(); }
  if (erasing) { erasing = false; if (erasedAny) update(); }
};
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const c = cpt(e), dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  zoomAt(c.x, c.y, z * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)));
}, { passive: false });
const zoomBtn = f => zoomAt(cv.width / 2, cv.height / 2, z * f);
$('zin').addEventListener('click', () => zoomBtn(1.6));
$('zout').addEventListener('click', () => zoomBtn(1 / 1.6));
$('zfit').addEventListener('click', () => { resetZoom(); afterZoom(); });
addEventListener('keydown', e => { if (e.code === 'Space' && !e.target.matches('input,button')) { spaceDown = true; stage.classList.add('panning'); e.preventDefault(); } });
addEventListener('keyup', e => { if (e.code === 'Space') { spaceDown = false; stage.classList.remove('panning'); } });

function pickOnWorld(e) {
  const p = toLogical(e), ll = world.proj.invert([p.x, p.y]);
  if (!ll) return;
  const hit = playable.find(c => geoContains(c.f, ll));
  if (!hit) return;
  setMode('manual');
  togglePick(hit.i);
}

// ---------- UI ----------
let hintT = 0;
function hint(t, ms = 2600) { $('hint').textContent = t; clearTimeout(hintT); if (ms) hintT = setTimeout(() => { $('hint').textContent = ''; }, ms); }
function seg(id, val) { for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === String(val))); }
function saveSettings() { store.set('settings', { mode: S.mode, count: S.count, region: S.region, picked: S.picked, hard: S.hard }); }
function renderStats() {
  $('stats').innerHTML = stats.plays ? `<span>プレイ <b>${stats.plays}</b></span><span>ベスト <b>${stats.best.toFixed(1)}%</b></span><span>平均 <b>${(stats.sum / stats.plays).toFixed(1)}%</b></span>` : '';
  $('mute').textContent = S.muted ? '音 OFF' : '音 ON';
  $('mute').setAttribute('aria-pressed', String(S.muted));
}

$('countSeg').innerHTML = COUNTS.map(n => `<button data-v="${n}">${n ? n + 'か国' : 'ランダム'}</button>`).join('');
$('regionSeg').innerHTML = REGIONS.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('');
const HARD_NOTES = ['地図に国名と点が出ます。線で分けるだけ！', '国名も点も出ません。国境を描いたうえで、どこがどの国かも自分で決めよう'];
$('hardSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.hard = b.dataset.v === '1'; seg('hardSeg', +S.hard); $('hardNote').textContent = HARD_NOTES[+S.hard]; saveSettings(); });
$('countSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.count = +b.dataset.v; seg('countSeg', S.count); saveSettings(); });
$('regionSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.region = b.dataset.v; seg('regionSeg', S.region); saveSettings(); renderWorld(); draw(); });
$('modeSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); });
function setMode(m) {
  S.mode = m; seg('modeSeg', m);
  $('randomBox').hidden = m !== 'random'; $('manualBox').hidden = m !== 'manual';
  saveSettings(); renderPicker(); renderWorld(); draw();
}
function togglePick(i) {
  const at = S.picked.indexOf(i);
  if (at >= 0) S.picked.splice(at, 1);
  else {
    if (S.picked.length >= MAXN) { hint(`選べるのは${MAXN}か国までだよ`); return; }
    if (S.picked.length && !S.picked.some(j => C[j].n.includes(i))) { hint(`${C[i].ja} は選んだ国ととなり合っていないよ`); return; }
    S.picked.push(i);
  }
  // keep the picked set connected
  if (at >= 0 && S.picked.length > 1) {
    const seen = new Set([S.picked[0]]), st = [S.picked[0]];
    while (st.length) { const x = st.pop(); for (const j of C[x].n) if (S.picked.includes(j) && !seen.has(j)) { seen.add(j); st.push(j); } }
    if (seen.size !== S.picked.length) { S.picked = S.picked.filter(j => seen.has(j)); hint('つながらなくなった国も外したよ'); }
  }
  saveSettings(); renderPicker(); renderWorld(); draw();
}
function renderPicker() {
  $('pickN').textContent = `${S.picked.length} / ${MAXN}`;
  $('chips').innerHTML = S.picked.length ? S.picked.map((i, kk) => `<button class="chip" data-i="${i}" style="background:${COLORS[kk]}">${esc(C[i].ja)}<i>×</i></button>`).join('') : '<p class="note">まだ選んでいません。下のリストか地図からえらんでね</p>';
  const q = $('search').value.trim();
  const picked = new Set(S.picked);
  const adj = new Set(); S.picked.forEach(i => C[i].n.forEach(j => { if (!picked.has(j) && isPlayable(j)) adj.add(j); }));
  let items = S.picked.length ? byJa.filter(c => adj.has(c.i)) : byJa.filter(c => !picked.has(c.i));
  if (q) items = items.filter(c => c.ja.includes(q) || (c.g.properties.en || '').toLowerCase().includes(q.toLowerCase()));
  $('listNote').textContent = S.picked.length >= MAXN ? 'これ以上は選べません' : S.picked.length ? 'となり合う国から追加できます' : '最初の国をえらんでね';
  $('list').innerHTML = S.picked.length >= MAXN ? '' : items.map(c => `<button data-i="${c.i}" class="${S.picked.length ? 'adj' : ''}">${esc(c.ja)}</button>`).join('') || '<p class="note">見つかりません</p>';
  $('start').disabled = S.mode === 'manual' && S.picked.length < 2;
  $('start').textContent = S.mode === 'manual' && S.picked.length < 2 ? '2か国以上えらんでね' : 'スタート！';
}
$('chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) togglePick(+b.dataset.i); });
$('list').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $('search').value = ''; togglePick(+b.dataset.i); });
$('search').addEventListener('input', renderPicker);

let lastKey = '';
function randomCluster(n, region) {
  const inR = c => region === 'all' || c.r === region;
  const pool = playable.filter(inR);
  for (let t = 0; t < 600; t++) {
    const ratioMin = t < 250 ? 1 / 40 : t < 450 ? 1 / 150 : 0;
    const start = pool[(Math.random() * pool.length) | 0];
    const sel = [start.i], set = new Set(sel);
    while (sel.length < n) {
      const cand = new Map();
      for (const i of sel) for (const j of C[i].n) { if (set.has(j) || !isPlayable(j) || !inR(C[j])) continue; cand.set(j, (cand.get(j) || 0) + 1); }
      if (!cand.size) break;
      let tot = 0; for (const v of cand.values()) tot += v * v;
      let r = Math.random() * tot, pick = null;
      for (const [j, v] of cand) { r -= v * v; if (r <= 0) { pick = j; break; } }
      if (pick == null) pick = [...cand.keys()][0];
      sel.push(pick); set.add(pick);
    }
    if (sel.length < n) continue;
    const as = sel.map(i => C[i].a);
    if (Math.min(...as) / Math.max(...as) < ratioMin) continue;
    if (sel.slice().sort((a, b) => a - b).join(',') === lastKey && t < 590) continue;
    return sel;
  }
  return null;
}

function startRound(ids, dims, restore) {
  R = buildRound(ids, dims);
  R.hard = restore ? !!restore.hard : S.hard;
  if (restore?.zoom) { [z, panx, pany] = restore.zoom; clampPan(); }
  R.truthImg = labelImage(R.truth, false);
  lastKey = R.key;
  S.strokes = restore?.strokes || []; S.overrides = restore?.overrides || []; S.hist = [];
  S.active = 0; S.screen = 'play';
  stage.classList.remove('pick');
  renderRoundBase();
  $('setup').hidden = true; $('result').hidden = true; $('play').hidden = false;
  $('playTitle').innerHTML = R.hard ? `${ids.length}か国の国境と場所をあてよう<span class="badge hard">ハード</span>` : `${ids.length}か国の国境を描こう`;
  renderLegend(); setTool(S.tool === 'fill' ? 'pen' : S.tool);
  $('pop').innerHTML = '';
  update(); zoomUI();
  hint(R.hard ? 'ハード：国名の位置はヒミツ！線で分けたら、国名をえらんで陸地をタップしよう' : 'ペンで線を引いて国を分けよう。ピンチやホイールで拡大できるよ', 4500);
}
function newRound() {
  let ids;
  if (S.mode === 'manual') { if (S.picked.length < 2) return; ids = S.picked.slice(); }
  else {
    const n = S.count || (2 + ((Math.random() * 5) | 0));
    ids = randomCluster(n, S.region);
    if (!ids) { hint('その条件の組み合わせが見つからなかったよ。国の数か地域を変えてみてね', 4000); return; }
  }
  startRound(ids);
}
function renderLegend() {
  $('legend').innerHTML = R.ids.map((i, kk) => `<button data-k="${kk}" aria-pressed="${S.tool === 'fill' && S.active === kk}"><span class="dot" style="background:${COLORS[kk]}"></span>${esc(C[i].ja)}</button>`).join('');
}
$('legend').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.active = +b.dataset.k; setTool('fill'); });
const TOOL_NOTES = {
  pen: '海から海へ、または線から線へ引くと国が分かれます。線の端が少し足りなくても自動でつなぎます。',
  erase: 'なぞった線を消します。',
  fill: '下の国名をえらんでから、色を変えたい場所をタップ。島や飛び地に便利です。',
  move: 'ドラッグで地図を動かします。ほかの道具でも、2本指・右ドラッグ・スペース＋ドラッグで動かせます。',
};
function setTool(t) {
  S.tool = t; seg('toolSeg', t);
  stage.classList.remove('pen', 'erase', 'fill', 'move'); stage.classList.add(t);
  $('toolNote').textContent = t === 'fill' && R?.hard ? '国名をえらんで、その国だと思う陸地をタップ。置くと次の国に切りかわります。' : TOOL_NOTES[t];
  for (const b of $('legend').querySelectorAll('button')) b.setAttribute('aria-pressed', String(t === 'fill' && +b.dataset.k === S.active));
}
$('toolSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTool(b.dataset.v); });
function update() {
  if (!R) return;
  partition();
  const st = $('status');
  const unused = R.hard ? R.ids.filter((_, kk) => !S.overrides.some(o => o.k === kk)).map(i => C[i].ja) : [];
  if (!S.strokes.length && !S.overrides.length) { st.className = 'status'; st.textContent = R.hard ? '線を引いて国を分けたら、下の国名をえらんで、その国だと思う陸地をタップしよう！' : 'まだ線がありません。国と国のあいだに線を引こう！'; }
  else if (R.hard && (P.undecided || unused.length)) {
    st.className = 'status warn';
    const msg = [];
    if (P.undecided) msg.push(`どの国か決まっていない場所が${P.undecided}か所（「？」の場所）`);
    if (unused.length) msg.push(`まだ置いていない国：${unused.join('、')}`);
    st.textContent = msg.join('。') + '。国名をえらんで陸地をタップしてね';
  }
  else if (P.shared.length || P.undecided) {
    st.className = 'status warn';
    const msg = [];
    if (P.shared.length) msg.push(P.shared.map(g => g.map(kk => C[R.ids[kk]].ja).join('と')).join('、') + ' がまだ分かれていません（灰色のしましま）');
    if (P.undecided) msg.push(`どの国か決まっていない場所が${P.undecided}か所あります（「？」の場所）。「塗る」で国をえらんでタップしてね`);
    st.textContent = msg.join('。');
  } else { st.className = 'status ok'; st.textContent = R.hard ? 'ぜんぶの国を置いたよ！よければ「決定！」' : 'ぜんぶの国が分かれたよ！よければ「決定！」'; }
  draw();
}
$('undo').addEventListener('click', undo);
function undo() { const h = S.hist.pop(); if (!h) return; const v = JSON.parse(h); S.strokes = v.s; S.overrides = v.o; update(); }
$('clear').addEventListener('click', () => { if (!S.strokes.length && !S.overrides.length) return; snapshotHist(); S.strokes = []; S.overrides = []; update(); });
$('quit').addEventListener('click', toSetup);
$('back').addEventListener('click', toSetup);
$('retry').addEventListener('click', () => startRound(R.ids, [R.W, R.H]));
$('next').addEventListener('click', () => { if (S.mode === 'manual') toSetup(); else newRound(); });
$('start').addEventListener('click', newRound);
$('mute').addEventListener('click', () => { S.muted = !S.muted; store.set('muted', S.muted); renderStats(); });
$('viewSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.view = b.dataset.v; seg('viewSeg', S.view); viewNote(); draw(); });
function viewNote() {
  $('viewNote').textContent = { compare: '赤い線が本当の国境。赤いしましまはズレていた場所です。', answer: '本当の国の形です。', mine: 'あなたが描いた分け方です。' }[S.view];
}
document.addEventListener('keydown', e => {
  if (e.target.matches('input')) return;
  { if (e.key === '+' || e.key === ';' || e.key === '=') { zoomBtn(1.4); return; } if (e.key === '-') { zoomBtn(1 / 1.4); return; } if (e.key === '0') { resetZoom(); afterZoom(); return; } }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (S.screen === 'play') { e.preventDefault(); undo(); } return; }
  if (S.screen !== 'play') return;
  if (e.key === 'p') setTool('pen'); else if (e.key === 'e') setTool('erase'); else if (e.key === 'f') setTool('fill'); else if (e.key === 'm') setTool('move');
  else if (e.key === 'Enter') submit();
});

function toSetup() {
  S.screen = 'setup'; R = null; P = null; anim = null;
  stage.classList.remove('pen', 'erase', 'fill', 'move'); stage.classList.add('pick');
  $('setup').hidden = false; $('play').hidden = true; $('result').hidden = true; $('pop').innerHTML = '';
  z = 1; panx = 0; pany = 0;
  buildWorld(); renderWorld(); renderPicker(); zoomUI(); draw();
  hint(S.mode === 'manual' ? '地図の国をタップしても選べるよ（ピンチやホイールで拡大）' : '', 3000);
}

// ---------- scoring ----------
$('submit').addEventListener('click', submit);
function submit() {
  if (S.screen !== 'play') return;
  audio(); // unlock audio within the click
  update();
  const { truth, mask, W, H, ids } = R, n = W * H, K = ids.length;
  const inter = new Array(K).fill(0), uni = new Array(K).fill(0);
  for (let p = 0; p < n; p++) {
    if (!mask[p]) continue;
    const t = truth[p], l = P.lab[p];
    if (l === t) { inter[t]++; uni[t]++; } else { uni[t]++; if (l >= 0) uni[l]++; }
  }
  const per = inter.map((v, kk) => uni[kk] ? v / uni[kk] * 100 : 0);
  const score = per.reduce((a, b) => a + b, 0) / K;
  R.wrongImg = labelImage(P.lab, true);
  const bkey = R.key + (R.hard ? ':hard' : '');
  const prevBest = bests[bkey] || 0;
  bests[bkey] = Math.max(prevBest, score); store.set('bests', bests);
  const newRecord = score > stats.best && stats.plays > 0;
  stats = { plays: stats.plays + 1, best: Math.max(stats.best, score), sum: stats.sum + score }; store.set('stats', stats);
  S.screen = 'result'; S.view = 'compare'; seg('viewSeg', 'compare'); viewNote();
  anim = { t0: performance.now() };
  $('play').hidden = true; $('result').hidden = false;
  const tier = TIERS.find(t => score >= t.min);
  $('tier').innerHTML = `${esc(tier.t)}${R.hard ? '<span class="badge hard">ハード</span>' : ''}${newRecord ? '<span class="badge">自己ベスト更新！</span>' : ''}<small>${esc(tier.s)}</small>`;
  $('best').textContent = prevBest ? `この組み合わせ${R.hard ? '（ハード）' : ''}の前回までのベスト：${prevBest.toFixed(1)}%` : 'この組み合わせは初挑戦！';
  const order = per.map((v, kk) => kk).sort((a, b) => per[b] - per[a]);
  $('bars').innerHTML = order.map(kk => `<div class="bar"><span>${esc(C[ids[kk]].ja)}${per[kk] >= 95 ? ' ◎' : ''}</span><div class="t"><i style="background:${COLORS[kk]}" data-w="${per[kk].toFixed(1)}"></i></div><em>${per[kk].toFixed(0)}%</em></div>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => { for (const i of $('bars').querySelectorAll('i')) i.style.width = i.dataset.w + '%'; }));
  renderStats();
  countUp(score, () => celebrate(tier, score));
  $('result').closest('.panel').scrollTop = 0;
  draw();
}
function countUp(v, done) {
  const el = $('scoreNum'), t0 = performance.now(), dur = reduced() ? 0 : 1300;
  const step = now => {
    const p = dur ? Math.min(1, (now - t0) / dur) : 1, e = 1 - (1 - p) ** 3;
    el.textContent = (v * e).toFixed(1);
    if (p < 1) { requestAnimationFrame(step); if (((now / 70) | 0) !== (((now - 16) / 70) | 0)) blip(300 + 500 * e); } else done();
  };
  requestAnimationFrame(step);
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- celebration ----------
const fxc = $('fx'), fx = fxc.getContext('2d');
let parts = [], fxRaf = 0;
function sizeFx() { fxc.width = innerWidth * dpr; fxc.height = innerHeight * dpr; }
function celebrate(tier, score) {
  const pop = $('pop');
  pop.classList.remove('out');
  pop.innerHTML = `<div class="${tier.c}">${esc(tier.t)}<small>${score.toFixed(1)}%</small></div>`;
  setTimeout(() => pop.classList.add('out'), tier.fx === 'god' ? 3200 : 2200);
  setTimeout(() => { if (pop.classList.contains('out')) pop.innerHTML = ''; }, tier.fx === 'god' ? 3800 : 2800);
  jingle(tier.fx);
  if (reduced()) return;
  const r = stage.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (tier.fx === 'god') {
    const fl = document.createElement('div'); fl.className = 'flash'; stage.appendChild(fl); setTimeout(() => fl.remove(), 700);
    confetti(cx, cy, 260, 1.4);
    for (let i = 0; i < 7; i++) setTimeout(() => firework(r.left + r.width * (.15 + Math.random() * .7), r.top + r.height * (.15 + Math.random() * .5)), 250 + i * 380);
    setTimeout(() => rainConfetti(160), 600);
  } else if (tier.fx === 'great') {
    confetti(r.left + r.width * .2, r.bottom, 120, 1.2, -1);
    confetti(r.left + r.width * .8, r.bottom, 120, 1.2, 1);
    setTimeout(() => firework(cx, r.top + r.height * .3), 400);
  } else if (tier.fx === 'good') {
    confetti(cx, cy, 140, 1);
  } else if (tier.fx === 'nice') {
    for (let i = 0; i < 26; i++) setTimeout(() => star(r.left + Math.random() * r.width, r.top + Math.random() * r.height), i * 50);
  } else if (tier.fx === 'close') {
    for (let i = 0; i < 12; i++) setTimeout(() => star(r.left + Math.random() * r.width, r.top + Math.random() * r.height * .6), i * 80);
  } else {
    for (let i = 0; i < 140; i++) parts.push({ t: 'rain', x: r.left + Math.random() * r.width, y: r.top - Math.random() * r.height, vx: -1, vy: 9 + Math.random() * 5, life: 200 });
    stage.classList.add('shake'); setTimeout(() => stage.classList.remove('shake'), 450);
  }
  runFx();
}
const CONF = ['#ff3d7f', '#ffcf33', '#36c978', '#2fb6ff', '#8a6cff', '#ff8a3d', '#ffffff'];
function confetti(x, y, n, pow, dir = 0) {
  for (let i = 0; i < n; i++) {
    const a = dir ? (-Math.PI / 2 + dir * (0.25 + Math.random() * .45)) : Math.random() * Math.PI * 2;
    const v = (6 + Math.random() * 12) * pow;
    parts.push({ t: 'c', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (dir ? 6 : 4), r: Math.random() * 6, vr: (Math.random() - .5) * .4, w: 7 + Math.random() * 7, h: 4 + Math.random() * 5, col: CONF[i % CONF.length], life: 220 });
  }
}
function rainConfetti(n) {
  for (let i = 0; i < n; i++) parts.push({ t: 'c', x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .8, vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 3, r: Math.random() * 6, vr: (Math.random() - .5) * .3, w: 8 + Math.random() * 6, h: 5 + Math.random() * 4, col: CONF[i % CONF.length], life: 400 });
}
function firework(x, y) {
  const col = CONF[(Math.random() * 6) | 0];
  for (let i = 0; i < 70; i++) { const a = i / 70 * Math.PI * 2, v = 3 + Math.random() * 4.5; parts.push({ t: 's', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, col, life: 60 + Math.random() * 30, m: 90 }); }
  blip(900 + Math.random() * 400, .08);
}
function star(x, y) { parts.push({ t: 'star', x, y, vx: 0, vy: -.4, life: 50, m: 50, sz: 10 + Math.random() * 14, col: Math.random() < .5 ? '#ffcf33' : '#ffffff' }); }
function runFx() { if (!fxRaf) fxRaf = requestAnimationFrame(fxFrame); }
function fxFrame() {
  fxRaf = 0;
  fx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fx.clearRect(0, 0, innerWidth, innerHeight);
  const H2 = innerHeight + 40;
  parts = parts.filter(p => p.life > 0 && p.y < H2);
  for (const p of parts) {
    p.life--;
    if (p.t === 'c') {
      p.vx *= .985; p.vy = p.vy * .985 + .32; p.x += p.vx + Math.sin(p.life / 9) * .6; p.y += p.vy; p.r += p.vr;
      fx.save(); fx.translate(p.x, p.y); fx.rotate(p.r); fx.scale(1, Math.cos(p.life / 5)); fx.fillStyle = p.col; fx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); fx.restore();
    } else if (p.t === 's') {
      p.vx *= .96; p.vy = p.vy * .96 + .06; p.x += p.vx; p.y += p.vy;
      fx.globalAlpha = Math.max(0, p.life / p.m); fx.fillStyle = p.col; fx.beginPath(); fx.arc(p.x, p.y, 2.6, 0, 7); fx.fill(); fx.globalAlpha = 1;
    } else if (p.t === 'star') {
      p.y += p.vy; const a = p.life / p.m, s = p.sz * Math.sin(a * Math.PI);
      fx.globalAlpha = a; fx.fillStyle = p.col; fx.beginPath();
      for (let i = 0; i < 8; i++) { const rr = i % 2 ? s * .32 : s, an = i * Math.PI / 4; fx.lineTo(p.x + Math.cos(an) * rr, p.y + Math.sin(an) * rr); }
      fx.fill(); fx.globalAlpha = 1;
    } else if (p.t === 'rain') {
      p.x += p.vx; p.y += p.vy;
      fx.strokeStyle = '#9fc4e8aa'; fx.lineWidth = 2; fx.beginPath(); fx.moveTo(p.x, p.y); fx.lineTo(p.x - 2, p.y + 14); fx.stroke();
    }
  }
  if (parts.length) runFx(); else fx.clearRect(0, 0, innerWidth, innerHeight);
}

// ---------- sound ----------
let ac = null;
function audio() { if (S.muted) return null; try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { ac = null; } return ac; }
function note(f, st, dur, type = 'triangle', vol = .16) {
  const a = audio(); if (!a) return;
  const t0 = a.currentTime + st, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + .015); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + .05);
}
function blip(f, v = .04) { if (ac && !S.muted) note(f, 0, .06, 'square', v); }
function jingle(kind) {
  const seq = {
    god: [[523, 0], [659, .1], [784, .2], [1047, .3], [784, .45], [1047, .55], [1319, .7], [1568, .85]],
    great: [[523, 0], [659, .1], [784, .2], [1047, .35], [1319, .5]],
    good: [[523, 0], [659, .12], [784, .24], [1047, .4]],
    nice: [[587, 0], [740, .12], [880, .26]],
    close: [[523, 0], [659, .14], [587, .3]],
    rain: [[392, 0], [370, .22], [349, .44], [330, .7]],
  }[kind];
  for (const [f, st] of seq) note(f, st, kind === 'rain' ? .4 : .35);
  if (kind === 'god') for (const [f, st] of [[523, 1.05], [659, 1.05], [784, 1.05], [1047, 1.05]]) note(f, st, 1.2, 'sine', .08);
}

// ---------- boot ----------
function refreshView() {
  sizeCanvas(); sizeFx();
  if (S.screen === 'setup') { buildWorld(); renderWorld(); }
  else { fit(); renderRoundBase(); }
  draw();
}
let rzT = 0;
new ResizeObserver(() => { clearTimeout(rzT); rzT = setTimeout(refreshView, 60); }).observe(stage);
const retheme = () => { readPalette(); refreshView(); };
new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', retheme);

window.claude?.hot?.snapshot?.(() => ({
  ids: R ? R.ids : null, dims: R ? [R.W, R.H] : null, zoom: [z, panx, pany], hard: R ? R.hard : false,
  strokes: S.screen === 'play' ? S.strokes : [], overrides: S.screen === 'play' ? S.overrides : [],
}));

function start(data) {
  $('loading').remove();
  readPalette(); sizeCanvas(); sizeFx();
  seg('countSeg', S.count); seg('regionSeg', S.region); seg('hardSeg', +S.hard); $('hardNote').textContent = HARD_NOTES[+S.hard]; setMode(S.mode);
  renderStats();
  if (data && Array.isArray(data.ids) && data.ids.every(i => C[i])) startRound(data.ids, data.dims, data);
  else toSetup();
  if (document.fonts) document.fonts.ready.then(() => draw());
}
const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});

// test hook (only with ?debug in the URL)
if (location.search.includes('debug')) window.__dbg = { get R() { return R; }, get P() { return P; }, get z() { return z; }, S, geoPath, toClient: (x, y) => { const r = cv.getBoundingClientRect(); return [r.left + (x * k + ox) / dpr, r.top + (y * k + oy) / dpr]; } };
