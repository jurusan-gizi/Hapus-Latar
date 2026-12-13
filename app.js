/* Hapus Latar — Jurusan Gizi Poltekkes Kemenkes Makassar
   Semua proses berjalan di perangkat (tanpa server). Lisensi: MIT. */
const VERSION = '1.1.0';
const MAX_SIDE = 2400;        // sisi terpanjang gambar kerja (px)
const MODEL_ID = 'Xenova/modnet'; // MODNet, Apache-2.0
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ------------------------------------------------------------------ */
/* Pengaturan (disimpan di perangkat)                                  */
/* ------------------------------------------------------------------ */
const DEFAULTS = {
  mode: 'ttd',
  ttd: { sens: 50, soft: 4, speck: 60, flatten: true, ink: 'asli' },
  foto: { hard: 0, shift: 0, feather: 1 },
  warna: { color: null, tol: 25, soft: 3, connected: true },
  adj: { bright: 0, contrast: 0, sat: 0, temp: 0, sharp: 0, lo: 0, hi: 255 },
  bg: 'transparent',
  out: { fmt: 'png', size: 'asli', customW: 1000, trim: true, margin: 4 },
};
let SET = loadSettings();
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('hl_set') || 'null');
    if (s) return deepMerge(structuredClone(DEFAULTS), s);
  } catch (e) {}
  return structuredClone(DEFAULTS);
}
function deepMerge(a, b) {
  for (const k in b) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deepMerge(a[k], b[k]);
    else a[k] = b[k];
  }
  return a;
}
let saveT;
function saveSettings() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { const s = structuredClone(SET); s.warna.color = null; localStorage.setItem('hl_set', JSON.stringify(s)); } catch (e) {} }, 300);
}

/* ------------------------------------------------------------------ */
/* Utilitas gambar                                                      */
/* ------------------------------------------------------------------ */
function boxBlurU8(src, W, H, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(W * H), out = new Uint8Array(W * H);
  const d = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    const o = y * W; let s = 0;
    for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[o + x] = s / d;
      s += src[o + Math.min(x + r + 1, W - 1)] - src[o + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / d + 0.5;
      s += tmp[Math.min(y + r + 1, H - 1) * W + x] - tmp[Math.max(y - r, 0) * W + x];
    }
  }
  return out;
}
function morph(src, W, H, r, isMax) { // dilasi (max) / erosi (min) kotak
  if (r < 1) return src;
  const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) {
      let v = isMax ? 0 : 255;
      const a = Math.max(0, x - r), b = Math.min(W - 1, x + r);
      for (let i = a; i <= b; i++) { const s = src[o + i]; if (isMax ? s > v : s < v) v = s; }
      tmp[o + x] = v;
    }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      let v = isMax ? 0 : 255;
      const a = Math.max(0, y - r), b = Math.min(H - 1, y + r);
      for (let i = a; i <= b; i++) { const s = tmp[i * W + x]; if (isMax ? s > v : s < v) v = s; }
      out[y * W + x] = v;
    }
  }
  return out;
}
function luminance(rgba, n) {
  const L = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return L;
}
function percentile(hist, total, p) {
  const target = total * p; let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
  return 255;
}
function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}
function hexToRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
function rgbToHex([r, g, b]) { return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''); }

/* ------------------------------------------------------------------ */
/* 1. Perbaikan warna                                                   */
/* ------------------------------------------------------------------ */
function adjustColors(src, W, H, a) {
  const n = W * H, out = new Uint8ClampedArray(src.length);
  const neutral = !a.bright && !a.contrast && !a.sat && !a.temp && !a.sharp && a.lo === 0 && a.hi === 255;
  if (neutral) { out.set(src); return out; }
  const c = a.contrast * 2.55, cf = (259 * (c + 255)) / (255 * (259 - c));
  const lut = [new Uint8ClampedArray(256), new Uint8ClampedArray(256), new Uint8ClampedArray(256)];
  const span = Math.max(1, a.hi - a.lo);
  for (let ch = 0; ch < 3; ch++) {
    const tshift = ch === 0 ? a.temp * 0.35 : ch === 2 ? -a.temp * 0.35 : a.temp * 0.05;
    for (let v = 0; v < 256; v++) {
      let x = (v - a.lo) * 255 / span;
      x += a.bright * 1.1;
      x = cf * (x - 128) + 128;
      x += tshift;
      lut[ch][v] = x;
    }
  }
  const s = 1 + a.sat / 100;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    let r = lut[0][src[j]], g = lut[1][src[j + 1]], b = lut[2][src[j + 2]];
    if (s !== 1) {
      const gr = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gr + (r - gr) * s; g = gr + (g - gr) * s; b = gr + (b - gr) * s;
    }
    out[j] = r; out[j + 1] = g; out[j + 2] = b; out[j + 3] = src[j + 3];
  }
  if (a.sharp > 0) {
    const amt = a.sharp / 40;
    for (let ch = 0; ch < 3; ch++) {
      const plane = new Uint8Array(n);
      for (let i = 0; i < n; i++) plane[i] = out[i * 4 + ch];
      const bl = boxBlurU8(plane, W, H, 1);
      for (let i = 0; i < n; i++) out[i * 4 + ch] = plane[i] + (plane[i] - bl[i]) * amt;
    }
  }
  return out;
}
function autoLevels(src, W, H) {
  const n = W * H, L = luminance(src, n), hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(n / 400000));
  let cnt = 0;
  for (let i = 0; i < n; i += step) { hist[L[i]]++; cnt++; }
  let lo = percentile(hist, cnt, 0.005), hi = percentile(hist, cnt, 0.995);
  if (hi - lo < 40) { lo = 0; hi = 255; }
  return { lo: Math.min(lo, 60), hi: Math.max(hi, 190) };
}

/* ------------------------------------------------------------------ */
/* 2. Masker (alpha) per mode                                           */
/* ------------------------------------------------------------------ */
// Perkiraan warna kertas per piksel (untuk meratakan bayangan)
function paperLevel(L, W, H, flatten) {
  const n = W * H;
  if (!flatten) {
    const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[L[i]]++;
    const p = percentile(hist, n, 0.9);
    return { at: () => p, plane: null, global: p };
  }
  const B = Math.max(8, Math.ceil(Math.min(W, H) / 40));
  const gw = Math.ceil(W / B), gh = Math.ceil(H / B);
  const grid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const hist = new Uint16Array(256); let c = 0;
    const y1 = Math.min(H, (gy + 1) * B), x1 = Math.min(W, (gx + 1) * B);
    for (let y = gy * B; y < y1; y += 2) for (let x = gx * B; x < x1; x += 2) { hist[L[y * W + x]]++; c++; }
    grid[gy * gw + gx] = percentile(hist, c, 0.9);
  }
  // perluas nilai terang (tinta tebal) lalu haluskan
  let g = grid;
  for (let it = 0; it < 2; it++) {
    const ng = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = clamp(y + dy, 0, gh - 1), xx = clamp(x + dx, 0, gw - 1);
        m = Math.max(m, g[yy * gw + xx]);
      }
      ng[y * gw + x] = m;
    }
    g = ng;
  }
  for (let it = 0; it < 2; it++) {
    const ng = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) { s += g[yy * gw + xx]; c++; }
      }
      ng[y * gw + x] = s / c;
    }
    g = ng;
  }
  const plane = new Uint8Array(n);
  for (let y = 0; y < H; y++) {
    const fy = clamp((y + 0.5) / B - 0.5, 0, gh - 1), y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = clamp((x + 0.5) / B - 0.5, 0, gw - 1), x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
      const a = g[y0 * gw + x0] * (1 - tx) + g[y0 * gw + x1] * tx;
      const b = g[y1 * gw + x0] * (1 - tx) + g[y1 * gw + x1] * tx;
      plane[y * W + x] = a * (1 - ty) + b * ty;
    }
  }
  return { plane, global: null };
}

function maskSignature(src, W, H, p) {
  const n = W * H, L = luminance(src, n);
  const paper = paperLevel(L, W, H, p.flatten);
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const bg = paper.plane ? paper.plane[i] : paper.global;
    d[i] = Math.max(0, bg - L[i]);
  }
  const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[d[i]]++;
  let t0 = otsu(hist, n);
  t0 = clamp(t0, 14, 120);
  const t = clamp(t0 * Math.pow(2, (50 - p.sens) / 40), 4, 200);
  const w = 1 + p.soft * t * 0.05;
  const lo = t - w, hi = t + w;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = d[i];
    if (v <= lo) m[i] = 0; else if (v >= hi) m[i] = 255;
    else { const x = (v - lo) / (hi - lo); m[i] = 255 * x * x * (3 - 2 * x); }
  }
  if (p.speck > 0) removeSpecks(m, W, H, p.speck);
  return { mask: m, paper };
}
function removeSpecks(m, W, H, minArea) {
  const n = W * H, lab = new Int32Array(n), stack = new Int32Array(n);
  let id = 0;
  const comp = [];
  for (let s = 0; s < n; s++) {
    if (m[s] < 60 || lab[s]) continue;
    id++; let sp = 0, area = 0; stack[sp++] = s; lab[s] = id; const start = s;
    const pix = [];
    while (sp) {
      const i = stack[--sp]; area++; if (area <= minArea) pix.push(i);
      const x = i % W, y = (i / W) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= W) continue;
          const j = yy * W + xx;
          if (!lab[j] && m[j] >= 60) { lab[j] = id; stack[sp++] = j; }
        }
      }
    }
    if (area < minArea) comp.push(pix);
  }
  for (const pix of comp) for (const i of pix) m[i] = 0;
}

function autoKeyColor(src, W, H) {
  // rata-rata piksel tepi yang paling umum (median per kanal)
  const rs = [], gs = [], bs = [];
  const push = (x, y) => { const j = (y * W + x) * 4; rs.push(src[j]); gs.push(src[j + 1]); bs.push(src[j + 2]); };
  const stepX = Math.max(1, Math.floor(W / 200)), stepY = Math.max(1, Math.floor(H / 200));
  for (let x = 0; x < W; x += stepX) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y += stepY) { push(0, y); push(W - 1, y); }
  const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  return [med(rs), med(gs), med(bs)];
}
function maskColorKey(src, W, H, p) {
  const n = W * H, key = p.color || autoKeyColor(src, W, H);
  const T = p.tol * 2.2, S = p.soft * 6 + 1;
  const dist = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const dr = src[j] - key[0], dg = src[j + 1] - key[1], db = src[j + 2] - key[2];
    dist[i] = Math.sqrt(dr * dr * 0.9 + dg * dg * 1.2 + db * db * 0.9);
  }
  const alphaOf = (v) => v <= T ? 0 : v >= T + S ? 255 : 255 * ((v - T) / S);
  const m = new Uint8Array(n);
  if (!p.connected) { for (let i = 0; i < n; i++) m[i] = alphaOf(dist[i]); return { mask: m, key }; }
  m.fill(255);
  const seen = new Uint8Array(n), stack = new Int32Array(n); let sp = 0;
  const lim = T + S;
  const seed = (i) => { if (!seen[i] && dist[i] < lim) { seen[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (sp) {
    const i = stack[--sp]; m[i] = alphaOf(dist[i]);
    const x = i % W;
    if (x > 0) seed(i - 1); if (x < W - 1) seed(i + 1);
    if (i >= W) seed(i - W); if (i < n - W) seed(i + W);
  }
  return { mask: m, key };
}
function refineAI(raw, W, H, p) {
  const n = W * H; let m = new Uint8Array(n);
  const k = 1 + p.hard / 20;
  for (let i = 0; i < n; i++) m[i] = clamp((raw[i] - 128) * k + 128, 0, 255);
  if (p.shift > 0) m = morph(m, W, H, p.shift, true);
  else if (p.shift < 0) m = morph(m, W, H, -p.shift, false);
  if (p.feather > 0) m = boxBlurU8(m, W, H, p.feather);
  return m;
}

/* ------------------------------------------------------------------ */
/* 3. Gabungkan hasil                                                   */
/* ------------------------------------------------------------------ */
function compose(adj, mask, W, H, set, extra) {
  const n = W * H, out = new Uint8ClampedArray(n * 4);
  const bg = set.bg === 'transparent' ? null : hexToRgb(set.bg);
  const ink = set.mode === 'ttd' && set.ttd.ink !== 'asli' ? hexToRgb(set.ttd.ink) : null;
  const decon = set.mode === 'ttd' && !ink ? 'paper' : set.mode === 'warna' ? 'key' : null;
  const paper = extra && extra.paper, key = extra && extra.key;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = mask[i];
    let r, g, b;
    if (ink) { r = ink[0]; g = ink[1]; b = ink[2]; }
    else {
      r = adj[j]; g = adj[j + 1]; b = adj[j + 2];
      if (decon && a > 8 && a < 250) { // buang sisa warna latar di tepi
        const af = a / 255;
        let br, bgc, bb;
        if (decon === 'paper') { const pv = paper.plane ? paper.plane[i] : paper.global; br = bgc = bb = pv; }
        else { br = key[0]; bgc = key[1]; bb = key[2]; }
        r = clamp((r - (1 - af) * br) / af, 0, 255);
        g = clamp((g - (1 - af) * bgc) / af, 0, 255);
        b = clamp((b - (1 - af) * bb) / af, 0, 255);
      }
    }
    if (bg) {
      const af = a / 255;
      out[j] = r * af + bg[0] * (1 - af); out[j + 1] = g * af + bg[1] * (1 - af); out[j + 2] = b * af + bg[2] * (1 - af); out[j + 3] = 255;
    } else { out[j] = r; out[j + 1] = g; out[j + 2] = b; out[j + 3] = a; }
  }
  return out;
}
function contentBox(mask, W, H, marginPct) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) { const o = y * W; for (let x = 0; x < W; x++) if (mask[o + x] > 70) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  if (x1 < 0) return null;
  const mg = Math.round(Math.max(x1 - x0, y1 - y0) * marginPct / 100);
  x0 = Math.max(0, x0 - mg); y0 = Math.max(0, y0 - mg); x1 = Math.min(W - 1, x1 + mg); y1 = Math.min(H - 1, y1 + mg);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/* ------------------------------------------------------------------ */
/* AI (MODNet lewat Transformers.js, semua file lokal kecuali model)    */
/* ------------------------------------------------------------------ */
let segmenter = null, aiLoading = null, RawImageCls = null;
async function loadAI(onProgress) {
  if (segmenter) return segmenter;
  if (!aiLoading) {
    aiLoading = (async () => {
      const T = await import('./lib/transformers.min.js');
      T.env.localModelPath = new URL('./model/', location.href).href;
      const base = new URL('./lib/', location.href).href;
      T.env.backends.onnx.wasm.wasmPaths = { mjs: base + 'ort-wasm-simd-threaded.mjs', wasm: base + 'ort-wasm-simd-threaded.wasm' };
      T.env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      const files = {};
      const make = () => T.pipeline('image-segmentation', MODEL_ID, {
        dtype: 'fp32', device: 'wasm',
        progress_callback: (e) => {
          if (e.status === 'progress' && e.total) {
            files[e.file] = [e.loaded, e.total];
            let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
            onProgress && onProgress(l / t, t);
          }
        },
      });
      // Saat offline, ambil model hanya dari simpanan perangkat
      const offlineOnly = (on) => { T.env.allowRemoteModels = !on; T.env.allowLocalModels = on; };
      offlineOnly(!navigator.onLine);
      let seg;
      try { seg = await make(); }
      catch (e) {
        if (!T.env.allowRemoteModels) throw e;
        offlineOnly(true); // jaringan bermasalah → coba dari simpanan
        try { seg = await make(); } finally { offlineOnly(false); }
      }
      RawImageCls = T.RawImage;
      segmenter = seg;
      try { localStorage.setItem('hl_ai_ready', '1'); } catch (e) {}
      updateAIChip();
      return seg;
    })();
  }
  try { return await aiLoading; } catch (e) { aiLoading = null; throw e; }
}
// Jalankan model sekali pada ukuran tertentu; hasil: masker W×H (Uint8Array)
async function segmentOnce(seg, rgba, W, H, short) {
  const ip = seg.processor.image_processor || seg.processor;
  const old = ip.size;
  ip.size = { shortest_edge: short };
  try {
    const out = await seg(new RawImageCls(new Uint8ClampedArray(rgba), W, H, 4));
    const m = out[0].mask;
    let mm = m;
    if (m.width !== W || m.height !== H) mm = await m.resize(W, H);
    const ch = mm.channels || (mm.data.length / (W * H));
    const res = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) res[i] = mm.data[i * ch];
    return res;
  } finally { ip.size = old; }
}
function scaleRGBA(rgba, W, H, w, h) {
  const a = document.createElement('canvas'); a.width = W; a.height = H;
  a.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), W, H), 0, 0);
  const b = document.createElement('canvas'); b.width = w; b.height = h;
  const bx = b.getContext('2d', { willReadFrequently: true }); bx.imageSmoothingQuality = 'high';
  bx.drawImage(a, 0, 0, w, h);
  return bx.getImageData(0, 0, w, h).data;
}
function scalePlane(p, w, h, W, H) { // perbesar bidang abu-abu secara bilinear
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = p[i]; rgba[i * 4 + 3] = 255; }
  const big = scaleRGBA(rgba, w, h, W, H), out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) out[i] = big[i * 4];
  return out;
}
/* AI dua tahap:
   - tahap halus (512 px) untuk detail tepi (rambut, topi, jari)
   - tahap kasar (320 px) untuk bentuk badan utuh: mengisi bagian badan yang bolong
     dan membuang gumpalan latar yang jauh dari badan (berguna untuk foto seluruh badan,
     baju gelap di latar gelap, mis. toga) */
async function runAI(rgba, W, H, onProgress) {
  const seg = await loadAI(onProgress);
  const fine = await segmentOnce(seg, rgba, W, H, 512);
  const short = 320, sc = Math.min(1, short / Math.min(W, H));
  const w = Math.max(32, Math.round(W * sc)), h = Math.max(32, Math.round(H * sc));
  const coarse = await segmentOnce(seg, scaleRGBA(rgba, W, H, w, h), w, h, short);
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.012));
  const bin = new Uint8Array(w * h), near0 = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { bin[i] = coarse[i] > 160 ? 255 : 0; near0[i] = coarse[i] > 60 ? 255 : 0; }
  const inner = scalePlane(boxBlurU8(morph(bin, w, h, r, false), w, h, Math.ceil(r / 2)), w, h, W, H);
  const near = scalePlane(boxBlurU8(morph(near0, w, h, r, true), w, h, Math.ceil(r / 2)), w, h, W, H);
  const res = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) res[i] = Math.max(fine[i], inner[i]) * near[i] / 255;
  return res;
}
function updateAIChip() {
  const c = $('aiChip');
  if (segmenter || localStorage.getItem('hl_ai_ready') === '1') { c.textContent = 'AI: siap offline'; c.className = 'chip ok'; }
  else { c.textContent = 'AI: belum diunduh'; c.className = 'chip muted'; }
}

/* ------------------------------------------------------------------ */
/* Memuat gambar                                                        */
/* ------------------------------------------------------------------ */
async function fileToRGBA(file, maxSide = MAX_SIDE) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Format gambar tidak dikenali')); im.src = URL.createObjectURL(file); });
  }
  let W = bmp.width, H = bmp.height;
  const sc = Math.min(1, maxSide / Math.max(W, H));
  W = Math.max(1, Math.round(W * sc)); H = Math.max(1, Math.round(H * sc));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, 0, 0, W, H);
  if (bmp.close) bmp.close();
  return { rgba: cx.getImageData(0, 0, W, H).data, W, H };
}

/* ------------------------------------------------------------------ */
/* Status tab "Satu Gambar"                                             */
/* ------------------------------------------------------------------ */
const S = {
  src: null, W: 0, H: 0, ai: null, brush: null, ver: 0, brushVer: 0,
  name: 'gambar', undo: [], zoom: 0, // 0 = pas layar
  cache: { adjKey: '', adj: null, maskKey: '', mask: null, extra: null, finalKey: '', final: null },
  rgbaOut: null, tool: 'none', brushMode: 'off', crop: null, cropping: false, picking: false,
};
const view = $('view'), vctx = view.getContext('2d', { willReadFrequently: true });
const frame = document.createElement('canvas'), fctx = frame.getContext('2d');

async function openFile(file) {
  if (!file || !file.type.startsWith('image/')) { toast('Berkas bukan gambar.'); return; }
  busy(true, 'Membuka gambar…');
  try {
    const { rgba, W, H } = await fileToRGBA(file);
    S.src = rgba; S.W = W; S.H = H; S.ai = null; S.brush = new Uint8Array(W * H);
    S.ver++; S.brushVer++; S.undo = []; S.zoom = 0; SET.warna.color = null;
    S.name = (file.name || 'gambar').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'gambar';
    $('drop').hidden = true; $('viewer').hidden = false;
    updateUndo(); applyZoom(); syncUI();
    busy(false);
    if (SET.mode === 'foto') await ensureAI();
    render();
  } catch (e) { busy(false); toast('Gagal membuka gambar: ' + e.message); }
}

async function ensureAI() {
  if (!S.src || S.ai) return;
  if (!segmenter && !navigator.onLine && localStorage.getItem('hl_ai_ready') !== '1') {
    showNote('Mode Foto butuh model AI. Sambungkan internet sekali untuk mengunduhnya, lalu tekan "Proses dengan AI".');
    return;
  }
  busy(true, segmenter ? 'AI sedang memisahkan objek…' : 'Menyiapkan AI (pertama kali bisa agak lama)…');
  try {
    S.ai = await runAI(S.src, S.W, S.H, (f, t) => busy(true, `Mengunduh model AI… ${Math.round(f * 100)}% dari ${(t / 1048576).toFixed(0)} MB`, f));
    S.ver++;
    hideNote();
  } catch (e) {
    console.error(e);
    showNote('AI belum bisa dijalankan: ' + (e.message || e) + '. Coba lagi saat ada internet.');
  }
  busy(false);
}

function getMask(set, src, W, H, ai, brush) {
  let r;
  if (set.mode === 'ttd') r = maskSignature(src, W, H, set.ttd);
  else if (set.mode === 'warna') r = maskColorKey(src, W, H, set.warna);
  else r = { mask: ai ? refineAI(ai, W, H, set.foto) : new Uint8Array(W * H).fill(255) };
  return r;
}
function applyBrush(mask, brush) {
  const out = new Uint8Array(mask);
  for (let i = 0; i < out.length; i++) { const b = brush[i]; if (b === 1) out[i] = 0; else if (b === 2) out[i] = 255; }
  return out;
}

let rq = 0;
function render() { if (!rq) rq = requestAnimationFrame(() => { rq = 0; doRender(); }); }
function doRender() {
  if (!S.src) return;
  const c = S.cache, W = S.W, H = S.H;
  const adjKey = S.ver + JSON.stringify(SET.adj);
  if (adjKey !== c.adjKey) { c.adj = adjustColors(S.src, W, H, SET.adj); c.adjKey = adjKey; }
  const mKey = S.ver + SET.mode + JSON.stringify(SET[SET.mode]) + (S.ai ? 'a' : '');
  if (mKey !== c.maskKey) { const r = getMask(SET, S.src, W, H, S.ai); c.mask = r.mask; c.extra = r; c.maskKey = mKey; }
  const finalMask = applyBrush(c.mask, S.brush);
  S.finalMask = finalMask;
  S.rgbaOut = compose(c.adj, finalMask, W, H, SET, c.extra);
  frame.width = W; frame.height = H;
  fctx.putImageData(new ImageData(S.rgbaOut, W, H), 0, 0);
  if (view.width !== W || view.height !== H) { view.width = W; view.height = H; }
  view.classList.toggle('checker', SET.bg === 'transparent');
  paintView();
  updateOutInfo();
  if (SET.mode === 'foto' && !S.ai) showNote('Tekan "Proses dengan AI" untuk menghapus latar foto.');
  else if (SET.mode !== 'foto') hideNote();
}
let cursor = null;
function paintView(showOrig) {
  vctx.clearRect(0, 0, view.width, view.height);
  if (showOrig) vctx.putImageData(new ImageData(new Uint8ClampedArray(S.src), S.W, S.H), 0, 0);
  else vctx.drawImage(frame, 0, 0);
  if (S.cropping && S.crop) {
    const { x, y, w, h } = normRect(S.crop);
    vctx.save(); vctx.fillStyle = 'rgba(0,0,0,.45)';
    vctx.fillRect(0, 0, S.W, y); vctx.fillRect(0, y + h, S.W, S.H - y - h);
    vctx.fillRect(0, y, x, h); vctx.fillRect(x + w, y, S.W - x - w, h);
    vctx.strokeStyle = '#fff'; vctx.lineWidth = Math.max(2, S.W / 500); vctx.setLineDash([10, 6]);
    vctx.strokeRect(x, y, w, h); vctx.restore();
  }
  if (cursor && S.brushMode !== 'off') {
    vctx.save(); vctx.beginPath(); vctx.arc(cursor.x, cursor.y, bsizePx() / 2, 0, Math.PI * 2);
    vctx.lineWidth = Math.max(1.5, S.W / 800); vctx.strokeStyle = S.brushMode === 'erase' ? '#e11d48' : '#16a34a'; vctx.stroke(); vctx.restore();
  }
}
const normRect = (r) => ({ x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0), h: Math.abs(r.y1 - r.y0) });
function bsizePx() { return SET._bsize * Math.max(S.W, S.H) / 1000; }

/* --- Undo & geometri --- */
function snapshot() {
  S.undo.push({ src: S.src, W: S.W, H: S.H, ai: S.ai, brush: new Uint8Array(S.brush) });
  if (S.undo.length > 12) S.undo.shift();
  updateUndo();
}
function updateUndo() { $('undoBtn').disabled = !S.undo.length; }
function undo() {
  const u = S.undo.pop(); if (!u) return;
  S.src = u.src; S.W = u.W; S.H = u.H; S.ai = u.ai; S.brush = u.brush; S.ver++; S.brushVer++;
  updateUndo(); render();
}
function transformAll(fn) { // fn(getIndex) -> membuat array baru dengan dimensi baru
  snapshot();
  const { W, H } = S;
  const r = fn(W, H);
  const n = r.W * r.H, src = new Uint8ClampedArray(n * 4), ai = S.ai ? new Uint8Array(n) : null, br = new Uint8Array(n);
  for (let y = 0; y < r.H; y++) for (let x = 0; x < r.W; x++) {
    const i = y * r.W + x, s = r.map(x, y);
    src[i * 4] = S.src[s * 4]; src[i * 4 + 1] = S.src[s * 4 + 1]; src[i * 4 + 2] = S.src[s * 4 + 2]; src[i * 4 + 3] = S.src[s * 4 + 3];
    if (ai) ai[i] = S.ai[s]; br[i] = S.brush[s];
  }
  S.src = src; S.ai = ai; S.brush = br; S.W = r.W; S.H = r.H; S.ver++; S.brushVer++;
  render();
}
const rotR = () => transformAll((W, H) => ({ W: H, H: W, map: (x, y) => (H - 1 - x) * W + y }));
const rotL = () => transformAll((W, H) => ({ W: H, H: W, map: (x, y) => x * W + (W - 1 - y) }));
const flipH = () => transformAll((W, H) => ({ W, H, map: (x, y) => y * W + (W - 1 - x) }));
function cropTo(b) {
  if (!b || b.w < 4 || b.h < 4) { toast('Area potong terlalu kecil.'); return; }
  transformAll((W) => ({ W: b.w, H: b.h, map: (x, y) => (y + b.y) * W + (x + b.x) }));
}

/* --- Interaksi kanvas (kuas, potong, ambil warna) --- */
function toImg(e) {
  const r = view.getBoundingClientRect();
  return { x: (e.clientX - r.left) * S.W / r.width, y: (e.clientY - r.top) * S.H / r.height };
}
let drawing = false, last = null;
view.addEventListener('pointerdown', (e) => {
  if (!S.src) return;
  const p = toImg(e);
  if (S.picking) {
    const x = clamp(Math.round(p.x), 0, S.W - 1), y = clamp(Math.round(p.y), 0, S.H - 1), j = (y * S.W + x) * 4;
    SET.warna.color = [S.src[j], S.src[j + 1], S.src[j + 2]];
    S.picking = false; setTool(); syncUI(); render(); return;
  }
  if (S.cropping) { S.crop = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; drawing = true; view.setPointerCapture(e.pointerId); return; }
  if (S.brushMode !== 'off') {
    snapshot(); drawing = true; last = p; stamp(p, p); view.setPointerCapture(e.pointerId); e.preventDefault();
  }
});
view.addEventListener('pointermove', (e) => {
  if (!S.src) return;
  const p = toImg(e);
  if (S.brushMode !== 'off') { cursor = p; }
  if (drawing && S.cropping) { S.crop.x1 = clamp(p.x, 0, S.W); S.crop.y1 = clamp(p.y, 0, S.H); paintView(); return; }
  if (drawing && S.brushMode !== 'off') { stamp(last, p); last = p; render(); return; }
  if (S.brushMode !== 'off') paintView();
});
const endDraw = () => { drawing = false; last = null; };
view.addEventListener('pointerup', endDraw); view.addEventListener('pointercancel', endDraw);
view.addEventListener('pointerleave', () => { cursor = null; if (!drawing) paintView(); });
function stamp(a, b) {
  const r = bsizePx() / 2, v = S.brushMode === 'erase' ? 1 : 2, W = S.W, H = S.H;
  const dist = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(dist / (r / 3)));
  for (let s = 0; s <= steps; s++) {
    const cx = a.x + (b.x - a.x) * s / steps, cy = a.y + (b.y - a.y) * s / steps;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) S.brush[y * W + x] = v;
  }
  S.brushVer++;
}
function setTool() {
  const on = S.brushMode !== 'off' || S.cropping || S.picking;
  view.classList.toggle('tool', on);
  $('pickBtn').classList.toggle('on', S.picking);
}

/* --- Zoom --- */
function applyZoom() {
  const wrap = $('canvasWrap');
  if (!S.zoom) { wrap.classList.remove('zoomed'); view.style.width = ''; }
  else { wrap.classList.add('zoomed'); view.style.width = Math.round(S.W * S.zoom) + 'px'; }
}
function zoomBy(f) {
  if (!S.src) return;
  const cur = S.zoom || view.getBoundingClientRect().width / S.W;
  S.zoom = clamp(cur * f, 0.05, 8); applyZoom();
}

/* ------------------------------------------------------------------ */
/* Ekspor                                                               */
/* ------------------------------------------------------------------ */
function buildOutputCanvas(rgba, mask, W, H, set) {
  let box = { x: 0, y: 0, w: W, h: H };
  if (set.out.trim) { const b = contentBox(mask, W, H, set.out.margin); if (b) box = b; }
  const full = document.createElement('canvas'); full.width = W; full.height = H;
  full.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
  let tw = box.w;
  if (set.out.size !== 'asli') tw = set.out.size === 'custom' ? clamp(+set.out.customW || box.w, 16, 8000) : +set.out.size;
  const th = Math.max(1, Math.round(box.h * tw / box.w));
  const out = document.createElement('canvas'); out.width = tw; out.height = th;
  const ox = out.getContext('2d');
  ox.imageSmoothingQuality = 'high';
  if (set.out.fmt === 'jpg' && set.bg === 'transparent') { ox.fillStyle = '#ffffff'; ox.fillRect(0, 0, tw, th); }
  // perkecil bertahap agar tetap tajam
  let srcCv = full, sx = box.x, sy = box.y, sw = box.w, sh = box.h;
  while (sw / 2 > tw) {
    const t = document.createElement('canvas'); t.width = Math.round(sw / 2); t.height = Math.round(sh / 2);
    const tc = t.getContext('2d'); tc.imageSmoothingQuality = 'high'; tc.drawImage(srcCv, sx, sy, sw, sh, 0, 0, t.width, t.height);
    srcCv = t; sx = 0; sy = 0; sw = t.width; sh = t.height;
  }
  ox.drawImage(srcCv, sx, sy, sw, sh, 0, 0, tw, th);
  return out;
}
const toBlob = (cv, fmt) => new Promise((res) => cv.toBlob(res, fmt === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
function outName(base, set) {
  const custom = ($('fname').value || '').trim().replace(/[^\w\- ]+/g, '');
  return (custom || base + '-hapus-latar') + (set.out.fmt === 'jpg' ? '.jpg' : '.png');
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function currentBlob() {
  if (!S.rgbaOut) return null;
  const cv = buildOutputCanvas(S.rgbaOut, S.finalMask, S.W, S.H, SET);
  return { blob: await toBlob(cv, SET.out.fmt), name: outName(S.name, SET), w: cv.width, h: cv.height };
}
function updateOutInfo() {
  if (!S.rgbaOut) return;
  let w = S.W, h = S.H;
  if (SET.out.trim) { const b = contentBox(S.finalMask, S.W, S.H, SET.out.margin); if (b) { w = b.w; h = b.h; } }
  if (SET.out.size !== 'asli') { const tw = SET.out.size === 'custom' ? +SET.out.customW : +SET.out.size; h = Math.round(h * tw / w); w = tw; }
  $('outInfo').textContent = `Hasil: ${w} × ${h} px, ${SET.out.fmt.toUpperCase()}${SET.out.fmt === 'jpg' && SET.bg === 'transparent' ? ' (JPG tidak bisa transparan → latar putih)' : ''}`;
}

/* ZIP sederhana (tanpa kompresi) */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(d) { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
  const now = new Date();
  const dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  const dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()), name = enc.encode(f.name), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  let csize = 0; for (const c of central) csize += c.byteLength;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/* ------------------------------------------------------------------ */
/* Beberapa gambar                                                      */
/* ------------------------------------------------------------------ */
const B = { items: [], running: false };
function addBatchFiles(list) {
  for (const f of list) if (f.type.startsWith('image/')) B.items.push({ file: f, status: 'antri', blob: null, name: '' });
  renderBatch();
}
function renderBatch() {
  const box = $('batchList'); box.innerHTML = '';
  B.items.forEach((it, i) => {
    const d = document.createElement('div'); d.className = 'bItem';
    const th = document.createElement('div'); th.className = 'bThumb' + (it.blob && SET.bg === 'transparent' ? ' checker' : '');
    const img = document.createElement('img'); img.alt = '';
    if (!it.thumb) it.thumb = URL.createObjectURL(it.file);
    img.src = it.outUrl || it.thumb; th.appendChild(img);
    const nm = document.createElement('div'); nm.className = 'bName'; nm.textContent = it.file.name;
    const st = document.createElement('div'); st.className = 'bStat' + (it.status === 'selesai' ? ' ok' : it.status.startsWith('gagal') ? ' err' : ''); st.textContent = it.status;
    d.append(th, nm, st);
    if (it.blob) { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = '⬇️ Unduh'; b.onclick = () => download(it.blob, it.name); d.appendChild(b); }
    box.appendChild(d);
  });
  const done = B.items.filter(i => i.blob).length;
  $('batchInfo').textContent = B.items.length ? `${B.items.length} gambar · ${done} selesai` : 'Belum ada gambar.';
  $('batchRun').disabled = !B.items.length || B.running;
  $('batchZip').disabled = !done || B.running;
  $('batchClear').disabled = !B.items.length || B.running;
}
async function runBatch() {
  if (B.running) return;
  B.running = true; renderBatch();
  const set = structuredClone(SET); set.warna.color = null;
  const used = new Set();
  for (const it of B.items) {
    if (it.blob) { used.add(it.name); continue; }
    it.status = 'memproses…'; renderBatch();
    try {
      const { rgba, W, H } = await fileToRGBA(it.file);
      let ai = null;
      if (set.mode === 'foto') { it.status = 'AI memproses…'; renderBatch(); ai = await runAI(rgba, W, H, (f) => { it.status = `mengunduh AI ${Math.round(f * 100)}%`; renderBatch(); }); }
      const adj = adjustColors(rgba, W, H, set.adj);
      const r = getMask(set, rgba, W, H, ai);
      const out = compose(adj, r.mask, W, H, set, r);
      const cv = buildOutputCanvas(out, r.mask, W, H, set);
      it.blob = await toBlob(cv, set.out.fmt);
      let base = it.file.name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'gambar';
      let name = base + '-hapus-latar.' + (set.out.fmt === 'jpg' ? 'jpg' : 'png'), k = 2;
      while (used.has(name)) name = `${base}-hapus-latar-${k++}.` + (set.out.fmt === 'jpg' ? 'jpg' : 'png');
      used.add(name); it.name = name;
      it.outUrl = URL.createObjectURL(it.blob);
      it.status = 'selesai';
    } catch (e) { console.error(e); it.status = 'gagal: ' + (e.message || e); }
    renderBatch();
    await new Promise(r => setTimeout(r, 10));
  }
  B.running = false; renderBatch();
  toast('Selesai memproses semua gambar.');
}

/* ------------------------------------------------------------------ */
/* UI                                                                   */
/* ------------------------------------------------------------------ */
function busy(on, text, frac) {
  $('busy').hidden = !on;
  if (text) $('busyText').textContent = text;
  $('busyBar').parentElement.hidden = frac == null;
  if (frac != null) $('busyBar').style.width = Math.round(frac * 100) + '%';
}
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3200); }
function showNote(m) { const n = $('modeNote'); n.textContent = m; n.hidden = false; }
function hideNote() { $('modeNote').hidden = true; }

const sliders = [
  ['sens', 'ttd', 'sens'], ['tsoft', 'ttd', 'soft'], ['speck', 'ttd', 'speck'],
  ['hard', 'foto', 'hard'], ['shift', 'foto', 'shift'], ['feather', 'foto', 'feather'],
  ['tol', 'warna', 'tol'], ['csoft', 'warna', 'soft'],
  ['bright', 'adj', 'bright'], ['contrast', 'adj', 'contrast'], ['sat', 'adj', 'sat'], ['temp', 'adj', 'temp'], ['sharp', 'adj', 'sharp'],
  ['margin', 'out', 'margin'],
];
SET._bsize = 30;
function syncUI() {
  document.querySelectorAll('.mode').forEach(b => b.classList.toggle('active', b.dataset.mode === SET.mode));
  document.querySelectorAll('[data-for]').forEach(d => d.hidden = d.dataset.for !== SET.mode);
  for (const [id, g, k] of sliders) { $(id).value = SET[g][k]; $('v_' + id).textContent = SET[g][k]; }
  $('v_bsize').textContent = SET._bsize;
  $('flatten').checked = SET.ttd.flatten; $('connected').checked = SET.warna.connected;
  document.querySelectorAll('#inkSw .sw').forEach(b => b.classList.toggle('active', (b.dataset.ink || 'custom') === SET.ttd.ink || (!b.dataset.ink && !['asli', '#111111', '#1638a8', '#0b2a6f'].includes(SET.ttd.ink))));
  document.querySelectorAll('#bgSw .sw').forEach(b => b.classList.toggle('active', (b.dataset.bg || '') === SET.bg || (!b.dataset.bg && !['transparent', '#ffffff', '#d32f2f', '#1565c0', '#9e9e9e'].includes(SET.bg))));
  $('fmt').value = SET.out.fmt; $('size').value = SET.out.size; $('customW').value = SET.out.customW;
  $('customWrap').hidden = SET.out.size !== 'custom'; $('trimOut').checked = SET.out.trim;
  $('autoTag').hidden = SET.adj.lo === 0 && SET.adj.hi === 255;
  const kc = SET.warna.color || (S.src ? autoKeyColor(S.src, S.W, S.H) : null);
  $('keyColor').style.background = kc ? rgbToHex(kc) : '#fff';
  $('batchWarnaTip').hidden = SET.mode !== 'warna';
  $('aiRun').textContent = S.ai ? '🔁 Proses ulang dengan AI' : '🤖 Proses dengan AI';
}
function setMode(m) {
  if (SET.mode === m) return;
  SET.mode = m;
  // bawaan potong rapat: tanda tangan ya, foto tidak
  SET.out.trim = m !== 'foto';
  saveSettings(); syncUI();
  if (m === 'foto' && S.src && !S.ai) ensureAI().then(render); else render();
}

function bind() {
  $('ver').textContent = VERSION;
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
    document.querySelectorAll('.tabpane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
  });
  document.querySelectorAll('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  for (const [id, g, k] of sliders) $(id).addEventListener('input', () => { SET[g][k] = +$(id).value; $('v_' + id).textContent = SET[g][k]; saveSettings(); render(); });
  $('bsize').addEventListener('input', () => { SET._bsize = +$('bsize').value; $('v_bsize').textContent = SET._bsize; });
  $('flatten').onchange = () => { SET.ttd.flatten = $('flatten').checked; saveSettings(); render(); };
  $('connected').onchange = () => { SET.warna.connected = $('connected').checked; saveSettings(); render(); };
  document.querySelectorAll('#inkSw button').forEach(b => b.onclick = () => { SET.ttd.ink = b.dataset.ink; saveSettings(); syncUI(); render(); });
  $('inkCustom').addEventListener('input', () => { SET.ttd.ink = $('inkCustom').value; saveSettings(); syncUI(); render(); });
  document.querySelectorAll('#bgSw button').forEach(b => b.onclick = () => { SET.bg = b.dataset.bg; saveSettings(); syncUI(); render(); });
  $('bgCustom').addEventListener('input', () => { SET.bg = $('bgCustom').value; saveSettings(); syncUI(); render(); });
  $('fmt').onchange = () => { SET.out.fmt = $('fmt').value; saveSettings(); updateOutInfo(); };
  $('size').onchange = () => { SET.out.size = $('size').value; $('customWrap').hidden = SET.out.size !== 'custom'; saveSettings(); updateOutInfo(); };
  $('customW').oninput = () => { SET.out.customW = +$('customW').value; saveSettings(); updateOutInfo(); };
  $('trimOut').onchange = () => { SET.out.trim = $('trimOut').checked; saveSettings(); updateOutInfo(); };

  // berkas
  const onPick = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
  $('fileInput').onchange = onPick; $('camInput').onchange = onPick;
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) openFile(f); });
  $('canvasWrap').addEventListener('dragover', e => e.preventDefault());
  $('canvasWrap').addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });
  window.addEventListener('paste', e => {
    const it = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (it) { const f = it.getAsFile(); if ($('tab-batch').classList.contains('active')) addBatchFiles([f]); else openFile(f); }
  });
  $('newImg').onclick = () => $('fileInput').click();

  // tampilan
  $('zoomIn').onclick = () => zoomBy(1.4); $('zoomOut').onclick = () => zoomBy(1 / 1.4);
  $('zoomFit').onclick = () => { S.zoom = 0; applyZoom(); };
  $('undoBtn').onclick = undo;
  const ho = $('holdOrig');
  const showO = (e) => { e.preventDefault(); if (S.src) paintView(true); };
  const hideO = () => { if (S.src) paintView(); };
  ho.addEventListener('pointerdown', showO); ho.addEventListener('pointerup', hideO); ho.addEventListener('pointerleave', hideO); ho.addEventListener('pointercancel', hideO);

  // AI
  $('aiRun').onclick = async () => { if (!S.src) { toast('Pilih gambar dulu.'); return; } S.ai = null; await ensureAI(); syncUI(); render(); };
  $('prepAI').onclick = async () => {
    $('prepInfo').textContent = 'Mengunduh…';
    try { await loadAI((f, t) => $('prepInfo').textContent = `Mengunduh model AI… ${Math.round(f * 100)}% dari ${(t / 1048576).toFixed(0)} MB`); $('prepInfo').textContent = '✅ Mode Foto siap dipakai tanpa internet.'; }
    catch (e) { $('prepInfo').textContent = 'Gagal: ' + (e.message || e) + '. Pastikan ada internet lalu coba lagi.'; }
  };

  // warna latar polos
  $('pickBtn').onclick = () => { if (!S.src) return; S.picking = !S.picking; S.cropping = false; setTool(); if (S.picking) toast('Ketuk bagian latar pada gambar.'); };
  $('autoKey').onclick = () => { SET.warna.color = null; syncUI(); render(); };

  // perbaikan
  $('autoFix').onclick = () => {
    if (!S.src) return;
    const lv = autoLevels(S.src, S.W, S.H);
    Object.assign(SET.adj, lv, { sat: Math.max(SET.adj.sat, 10), sharp: Math.max(SET.adj.sharp, 20) });
    saveSettings(); syncUI(); render(); toast('Perbaikan otomatis diterapkan.');
  };
  $('resetAdj').onclick = () => { SET.adj = structuredClone(DEFAULTS.adj); saveSettings(); syncUI(); render(); };

  // kuas
  document.querySelectorAll('#brushSeg button').forEach(b => b.onclick = () => {
    S.brushMode = b.dataset.b; S.cropping = false; S.picking = false;
    document.querySelectorAll('#brushSeg button').forEach(x => x.classList.toggle('active', x === b));
    endCropUI(); setTool();
  });
  $('clearBrush').onclick = () => { if (!S.src) return; snapshot(); S.brush = new Uint8Array(S.W * S.H); S.brushVer++; render(); };

  // potong & putar
  $('rotL').onclick = () => S.src && rotL(); $('rotR').onclick = () => S.src && rotR(); $('flipH').onclick = () => S.src && flipH();
  $('cropBtn').onclick = () => {
    if (!S.src) return;
    S.cropping = true; S.picking = false; S.brushMode = 'off'; S.crop = null;
    document.querySelectorAll('#brushSeg button').forEach(x => x.classList.toggle('active', x.dataset.b === 'off'));
    $('cropApply').hidden = $('cropCancel').hidden = $('cropTip').hidden = false; $('cropBtn').hidden = true; setTool();
  };
  $('cropApply').onclick = () => {
    if (S.crop) { const r = normRect(S.crop); cropTo({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }); }
    endCropUI(); setTool();
  };
  $('cropCancel').onclick = () => { endCropUI(); setTool(); paintView(); };
  $('trimBtn').onclick = () => { if (!S.src) return; const b = contentBox(S.finalMask, S.W, S.H, SET.out.margin); if (b) cropTo(b); else toast('Objek tidak ditemukan.'); };

  // simpan
  const save = async () => { const r = await currentBlob(); if (!r) { toast('Pilih gambar dulu.'); return; } download(r.blob, r.name); toast(`Tersimpan: ${r.name}`); };
  $('saveBtn').onclick = save;
  $('saveBtn2').onclick = () => { $('saveSec').open = true; $('saveSec').scrollIntoView({ behavior: 'smooth' }); };
  if (navigator.canShare) $('shareBtn').hidden = false;
  $('shareBtn').onclick = async () => {
    const r = await currentBlob(); if (!r) return;
    const file = new File([r.blob], r.name, { type: r.blob.type });
    if (navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: r.name }); } catch (e) {} }
    else toast('Perangkat ini belum mendukung berbagi berkas.');
  };
  $('copyBtn').onclick = async () => {
    if (!S.rgbaOut) { toast('Pilih gambar dulu.'); return; }
    try {
      const cv = buildOutputCanvas(S.rgbaOut, S.finalMask, S.W, S.H, { ...SET, out: { ...SET.out, fmt: 'png' } });
      const blob = await toBlob(cv, 'png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Gambar disalin. Tempel (Ctrl+V) di Word/WA Web.');
    } catch (e) { toast('Browser ini tidak mengizinkan salin gambar. Pakai tombol Unduh.'); }
  };

  // beberapa gambar
  $('batchInput').onchange = (e) => { addBatchFiles([...e.target.files]); e.target.value = ''; };
  $('batchRun').onclick = runBatch;
  $('batchZip').onclick = async () => {
    const files = B.items.filter(i => i.blob).map(i => ({ name: i.name, blob: i.blob }));
    if (!files.length) return;
    download(await makeZip(files), 'hapus-latar-' + new Date().toISOString().slice(0, 10) + '.zip');
  };
  $('batchClear').onclick = () => { B.items.forEach(i => { i.thumb && URL.revokeObjectURL(i.thumb); i.outUrl && URL.revokeObjectURL(i.outUrl); }); B.items = []; renderBatch(); };

  // status jaringan & instal
  const net = () => { const c = $('netChip'); c.textContent = navigator.onLine ? 'Online' : 'Offline'; c.className = 'chip ' + (navigator.onLine ? '' : 'warn'); };
  window.addEventListener('online', net); window.addEventListener('offline', net); net();
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('installBtn').hidden = false; });
  $('installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('installBtn').hidden = true; };
}
function endCropUI() {
  S.cropping = false; S.crop = null;
  $('cropApply').hidden = $('cropCancel').hidden = $('cropTip').hidden = true; $('cropBtn').hidden = false;
}

bind(); syncUI(); updateAIChip(); renderBatch();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
}
// untuk pengujian
window.__HL = { S, SET, B, makeZip };
