'use strict';
/* Montaje automático: sincroniza cámaras por audio, puntúa tomas, encuadra, monta y renderiza. */
(() => {
const $ = s => document.querySelector(s);
const D = window.reelDesktop; // programa de escritorio: FFmpeg hace el trabajo pesado
const cvs = $('#preview'), pctx = cvs.getContext('2d'), msg = $('#msg');
const HZ = 100, STEP = 1, FPS_GAP = 0.2;
const S = { src: [], music: null, edit: [], mode: '', ac: null, run: null, busy: false, group: [], removed: [] };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const say = t => { msg.textContent = t; };

/* ---------- Sincronización ---------- */
function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}
/* Cambios de volumen 100 veces por segundo: huella común a todas las cámaras. */
function envelope(buf) {
  const d = buf.getChannelData(0), per = Math.round(buf.sampleRate / HZ), n = Math.floor(d.length / per), out = new Float64Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let k = i * per; k < (i + 1) * per; k++) s += d[k] * d[k]; const v = Math.log(1e-6 + s / per); out[i] = i ? v - prev : 0; prev = v; }
  return out;
}
/* Segundos en que "b" empieza respecto de "a", y qué tan seguro es (0-1). */
function offsetOf(a, b) {
  let n = 1; while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b); fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] + ai[i] * bi[i], m = ai[i] * br[i] - ar[i] * bi[i]; ar[i] = r; ai[i] = m; }
  fft(ar, ai, true);
  const minOv = Math.min(5 * HZ, a.length, b.length), top = [];
  for (let lag = -b.length + minOv; lag <= a.length - minOv; lag++) {
    const v = ar[(lag + n) % n];
    if (top.length < 30 || v > top[top.length - 1].v) { top.push({ lag, v }); top.sort((x, y) => y.v - x.v); if (top.length > 30) top.pop(); }
  }
  let best = { lag: 0, c: 0 };
  for (const { lag } of top) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = Math.max(0, -lag); i < b.length && i + lag < a.length; i++) { const x = a[i + lag], y = b[i]; ab += x * y; aa += x * x; bb += y * y; }
    const c = ab / (Math.sqrt(aa * bb) || 1); if (c > best.c) best = { lag, c };
  }
  return { sec: best.lag / HZ, conf: best.c };
}

/* ---------- Análisis de tomas ---------- */
const seek = (v, t) => new Promise(res => {
  if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return res();
  const done = () => { v.removeEventListener('seeked', done); clearTimeout(to); res(); };
  const to = setTimeout(done, 3000); v.addEventListener('seeked', done); v.currentTime = t;
});
function openVideo(v, url) {
  return new Promise((ok, ko) => { v.onloadeddata = () => ok(v); v.onerror = () => ko(new Error('formato no compatible')); v.src = url; v.load(); });
}
const W = 96, H = 54, probe = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
const grab = v => { probe.drawImage(v, 0, 0, W, H); return gray(probe.getImageData(0, 0, W, H).data); };
function gray(d) {
  const g = new Float32Array(W * H);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11;
  return { d, g };
}
/* Nitidez, exposición, estabilidad y zona de interés (detalle + tonos de piel). */
function measure(a, b) {
  let sharp = 0, light = 0, clip = 0, move = 0, wx = 0, wsum = 0, skin = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, g = a.g[i];
    const lap = Math.abs(4 * g - a.g[i - 1] - a.g[i + 1] - a.g[i - W] - a.g[i + W]);
    const r = a.d[i * 4], gr = a.d[i * 4 + 1], bl = a.d[i * 4 + 2];
    const isSkin = r > 95 && gr > 40 && bl > 20 && r > gr && r > bl && r - gr > 15;
    sharp += lap; light += g; if (g < 8 || g > 247) clip++; move += Math.abs(g - b.g[i]); if (isSkin) skin++;
    const w = lap + (isSkin ? 60 : 0); wx += w * x; wsum += w;
  }
  const n = (W - 2) * (H - 2);
  return { sharp: sharp / n, expo: Math.max(0, 1 - Math.abs(light / n - 118) / 118 - clip / n), stable: Math.max(0, 1 - move / n / 25), skin: Math.min(1, skin / n * 6), cx: wsum ? wx / wsum / W : .5 };
}

const pcmBuffer = async id => {
  const u8 = await D.pcm(id), data = new Float32Array(u8.buffer, u8.byteOffset, u8.byteLength >> 2);
  const buf = S.ac.createBuffer(1, Math.max(1, data.length), 8000); buf.copyToChannel(data, 0); return buf;
};

async function analyzeNative(file, idx, total) {
  const info = await D.add(file), label = `Analizando ${idx + 1}/${total}: ${file.name}`;
  if (!info.video || !info.dur) throw new Error('sin duración o sin imagen');
  const src = { name: file.name, date: file.lastModified, dur: info.dur, id: info.id, hasAudio: info.audio, shots: [], audio: null, env: null, off: null };
  say(label);
  D.onProgress(p => say(`${label} · ${Math.round(p * 100)} %`));
  src.shots = (await D.frames(info.id, info.dur, W, H)).map(s => ({ t: s.t, ...measure(gray(s.a), gray(s.b)) }));
  if (!src.shots.length) throw new Error('es demasiado corto');
  if (info.audio) { src.audio = await pcmBuffer(info.id); src.env = envelope(src.audio); }
  src.url = 'reel://app/media/' + info.id;
  const v = document.createElement('video');
  try { await openVideo(v, src.url); if (!v.videoWidth) throw new Error(); }
  catch (e) { say(`${label} · creando copia de vista previa…`); src.url = 'reel://app/media/' + await D.proxy(info.id); }
  v.removeAttribute('src'); v.load();
  return src;
}

async function analyze(file, idx, total) {
  if (D) return analyzeNative(file, idx, total);
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
  const url = URL.createObjectURL(file);
  await openVideo(v, url);
  if (!isFinite(v.duration) || !v.videoWidth) { URL.revokeObjectURL(url); throw new Error('sin duración o sin imagen'); }
  const src = { name: file.name, date: file.lastModified, url, dur: v.duration, shots: [], audio: null, env: null, off: null };
  if (file.size < 600e6) {
    try { src.audio = await S.ac.decodeAudioData(await file.arrayBuffer()); } catch (e) {}
    if (src.audio) src.env = envelope(src.audio);
  }
  const step = Math.max(STEP, src.dur / 600);
  for (let t = 0; t < src.dur - FPS_GAP; t += step) {
    await seek(v, t); const a = grab(v); await seek(v, t + FPS_GAP);
    src.shots.push({ t, ...measure(a, grab(v)) });
    say(`Analizando ${idx + 1}/${total}: ${file.name} · ${Math.round(t / src.dur * 100)} %`);
  }
  v.removeAttribute('src'); v.load();
  return src;
}

/* Puntaje de una cámara en un tramo, comparado con todo el material. */
function score(src, t, len) {
  const list = src.shots.filter(s => s.t >= t - 0.5 && s.t < t + len);
  const l = list.length ? list : [src.shots.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)];
  const avg = k => l.reduce((a, s) => a + s[k], 0) / l.length;
  const f = { sharp: Math.min(1, avg('sharp') / S.sharpRef), expo: avg('expo'), stable: avg('stable'), skin: avg('skin') };
  return { v: CEREBRO.score(f), f, cx: clamp(avg('cx') + CEREBRO.get().dx, 0, 1), shift: 0 };
}

/* ---------- Montaje ---------- */
function durations(total, pace) {
  const onsets = S.music ? PB.beats(S.music) : [], out = [];
  let t = 0;
  while (t < total - 0.3) {
    let best = null;
    for (const o of onsets) if (o.t > t + pace * .6 && o.t < t + pace * 1.4 && o.f > .02 && (!best || o.f > best.f)) best = o;
    const end = Math.min(total, best ? best.t : t + pace);
    out.push({ at: t, len: end - t }); t = end;
  }
  return out;
}

/* Sin música y con cámaras sincronizadas: un tramo continuo, cambiando de cámara. */
function multicam(total, pace) {
  const ref = S.group[0], cams = S.group;
  const from = Math.min(...cams.map(c => c.off)), to = Math.max(...cams.map(c => c.off + c.dur));
  const end = Math.min(to, ref.off + ref.dur), start0 = Math.max(from, ref.off);
  total = Math.min(total, end - start0);
  const at = (g, len) => cams.filter(c => g >= c.off - .001 && g + len <= c.off + c.dur + .001)
    .map(c => ({ src: c, in: g - c.off, ...score(c, g - c.off, len) })).sort((a, b) => b.v - a.v);
  let bestStart = start0, bestV = -1;
  for (let s = start0; s <= end - total + .001; s += 2) {
    let v = 0; for (let g = s; g < s + total - .5; g += 2) v += (at(g, 1)[0] || { v: 0 }).v;
    if (v > bestV) { bestV = v; bestStart = s; }
  }
  let last = null;
  return durations(total, pace).map(d => {
    const g = bestStart + d.at, options = at(g, d.len);
    let k = options.findIndex(o => o.src !== last); if (k < 0) k = 0;
    const o = options[k]; if (!o) return null; last = o.src;
    return { ...d, options, k, audio: { buf: ref.audio, at: g - ref.off } };
  }).filter(Boolean);
}

/* Destacados: las mejores tomas sin repetir momentos, en orden de grabación. */
function highlights(total, pace) {
  const slots = durations(total, pace), longest = Math.max(...slots.map(s => s.len));
  const cands = [];
  for (const src of S.src) for (let t = 0; t + Math.min(longest, src.dur) <= src.dur + .001; t += 1) {
    cands.push({ src, in: t, ...score(src, t, longest), when: src.off != null ? src.off + t : null });
  }
  cands.sort((a, b) => b.v - a.v);
  const clash = (a, b) => (a.src === b.src && Math.abs(a.in - b.in) < longest) || (a.when != null && b.when != null && Math.abs(a.when - b.when) < longest);
  const picked = [];
  for (const c of cands) { if (picked.length >= slots.length) break; if (!picked.some(p => clash(p, c))) picked.push(c); }
  const base = S.group.length ? Math.min(...S.group.map(s => s.date)) : 0;
  const order = c => c.when != null ? base + c.when * 1000 : c.src.date + c.in * 1000;
  picked.sort((a, b) => order(a) - order(b));
  let at = 0;
  return picked.map((p, i) => {
    const len = Math.min(slots[i].len, p.src.dur - p.in);
    const options = [p, ...cands.filter(c => !picked.some(q => clash(q, c))).slice(i * 3, i * 3 + 3)];
    const d = { at, len, options, k: 0, audio: null }; at += len; return d;
  });
}

const total = () => S.edit.length ? S.edit[S.edit.length - 1].at + S.edit[S.edit.length - 1].len : 0;

async function make() {
  const files = [...$('#videos').files], music = $('#music').files[0];
  if (!files.length || S.busy) return;
  S.ac ||= new AudioContext();
  lock(true); S.edit = []; renderCuts(); const problems = [];
  try {
    S.src.forEach(s => URL.revokeObjectURL(s.url)); S.src = []; S.group = []; S.music = null;
    for (let i = 0; i < files.length; i++) {
      try { S.src.push(await analyze(files[i], i, files.length)); } catch (e) { problems.push(`${files[i].name}: ${e.message}`); }
    }
    if (!S.src.length) throw new Error('ningún video se pudo abrir');
    if (music) {
      try {
        if (D) { S.musicId = (await D.add(music)).id; S.music = await pcmBuffer(S.musicId); }
        else S.music = await S.ac.decodeAudioData(await music.arrayBuffer());
      } catch (e) { problems.push('no se pudo leer la música'); }
    }
    const sharps = S.src.flatMap(s => s.shots.map(x => x.sharp)).sort((a, b) => a - b);
    S.sharpRef = sharps[Math.floor((sharps.length - 1) * .9)] || 1;

    say('Sincronizando cámaras…'); await new Promise(r => setTimeout(r, 30));
    const withAudio = S.src.filter(s => s.env).sort((a, b) => b.dur - a.dur), ref = withAudio[0];
    if (ref) {
      const synced = [ref];
      for (const s of withAudio.slice(1)) { const o = offsetOf(ref.env, s.env); if (o.conf > .35) { s.off = o.sec; synced.push(s); } }
      if (synced.length > 1) { ref.off = 0; S.group = synced; }
    }
    S.mode = !S.music && S.group.length ? 'multicam' : 'highlights';
    const len = +$('#len').value, pace = +$('#pace').value;
    S.edit = S.mode === 'multicam' ? multicam(len, pace) : highlights(len, pace);
    S.edit.forEach(c => c.k0 = c.k); S.removed = [];
    if (!S.edit.length) throw new Error('el material es demasiado corto');
    await thumbs();
    say(`${S.edit.length} cortes · ${Math.round(total())} s · ${S.group.length ? S.group.length + ' cámaras sincronizadas' : 'sin cámaras sincronizadas'}` +
      (total() < len - 1 ? ' · no hay material suficiente para la duración pedida' : '') + (problems.length ? ' · ' + problems.join(' · ') : ''));
  } catch (e) { S.edit = []; say('No se pudo montar: ' + e.message + (problems.length ? ' · ' + problems.join(' · ') : '')); }
  lock(false); renderCuts(); showFirst();
}

const current = c => c.options[c.k];
const tv = document.createElement('video'); tv.muted = true; tv.preload = 'auto';
async function thumb(o) {
  if (o.thumb) return;
  if (tv.getAttribute('src') !== o.src.url) await openVideo(tv, o.src.url);
  await seek(tv, Math.min(o.src.dur - .05, o.in + .3));
  const c = Object.assign(document.createElement('canvas'), { width: 108, height: 192 }); frame(c.getContext('2d'), 108, 192, tv, o.cx);
  o.thumb = c.toDataURL('image/jpeg', .7);
}
async function thumbs() { for (const c of S.edit) await thumb(current(c)); }

/* Recorte 9:16 centrado en la zona de interés. */
function frame(x, w, h, v, cx) {
  const s = Math.max(w / v.videoWidth, h / v.videoHeight), dw = v.videoWidth * s, dh = v.videoHeight * s;
  x.drawImage(v, clamp(w / 2 - cx * dw, w - dw, 0), (h - dh) / 2, dw, dh);
}

function renderCuts() {
  const box = $('#cuts'); box.innerHTML = S.edit.length ? '' : '<p class="muted small-t">Aún no hay montaje.</p>';
  S.edit.forEach((c, i) => {
    const o = current(c), el = document.createElement('div'); el.className = 'cut';
    el.innerHTML = `<img alt="" src="${o.thumb || ''}"><span></span><input class="crop" type="range" min="0" max="100" aria-label="Encuadre"><button class="btn small alt-b" type="button">Otra toma</button><button class="btn small del" type="button" aria-label="Quitar corte">×</button>`;
    el.querySelector('span').textContent = `${i + 1}. ${o.src.name} · desde ${o.in.toFixed(1)} s · ${c.len.toFixed(1)} s · nota ${Math.round(o.v * 100)}`;
    const crop = el.querySelector('.crop'); crop.value = Math.round(o.cx * 100);
    crop.onchange = async () => {
      if (S.busy || S.run) return;
      const cx = crop.value / 100; o.shift += cx - o.cx; o.cx = cx; o.thumb = '';
      lock(true); await thumb(o); lock(false); renderCuts(); showFirst(i);
    };
    const alt = el.querySelector('.alt-b'); alt.disabled = c.options.length < 2;
    alt.onclick = async () => { if (S.busy || S.run) return; c.k = (c.k + 1) % c.options.length; lock(true); await thumb(current(c)); lock(false); renderCuts(); showFirst(i); };
    el.querySelector('.del').onclick = () => {
      if (S.busy || S.run) return;
      S.removed.push(current(c)); S.edit.splice(i, 1); let at = 0; S.edit.forEach(k => { k.at = at; at += k.len; }); lock(false); renderCuts(); showFirst();
    };
    box.appendChild(el);
  });
  $('#timeLbl').textContent = `${Math.round(total())} s`;
}

async function showFirst(i = 0) {
  pctx.fillStyle = '#000'; pctx.fillRect(0, 0, cvs.width, cvs.height);
  const c = S.edit[i]; if (!c || S.run) return;
  const o = current(c);
  if (tv.getAttribute('src') !== o.src.url) await openVideo(tv, o.src.url);
  await seek(tv, o.in); frame(pctx, cvs.width, cvs.height, tv, o.cx); PB.drawBrand(pctx, cvs.width, cvs.height);
}

/* ---------- Reproducción y render ---------- */
async function play(x, record) {
  await S.ac.resume();
  const { width: w, height: h } = x.canvas, len = total(), decks = [0, 1].map(() => Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }));
  const prep = async (deck, i) => { const o = current(S.edit[i]); if (deck.getAttribute('src') !== o.src.url) await openVideo(deck, o.src.url); await seek(deck, o.in); };
  await prep(decks[0], 0);
  const dest = record ? S.ac.createMediaStreamDestination() : S.ac.destination, nodes = [];
  const out = S.ac.createGain(); out.connect(dest);
  let rec, cancelled = false, raf, chunks = [], cur = -1;
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  if (record) {
    const stream = x.canvas.captureStream(30); dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    const mime = PB.pickMime();
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 10e6, audioBitsPerSecond: 192e3 });
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); }; rec.start(250);
  }
  const t0 = S.ac.currentTime + .1;
  out.gain.setValueAtTime(1, t0 + Math.max(0, len - 1)); out.gain.linearRampToValueAtTime(0, t0 + len);
  const sound = (buf, when, at, dur) => { if (!buf) return; const n = S.ac.createBufferSource(); n.buffer = buf; n.loop = buf === S.music; n.connect(out); n.start(when, Math.max(0, at), dur); nodes.push(n); };
  if (S.music) sound(S.music, t0, 0, len);
  else S.edit.forEach(c => { const o = current(c); sound(c.audio ? c.audio.buf : o.src.audio, t0 + c.at, c.audio ? c.audio.at : o.in, c.len); });
  await new Promise(done => {
    S.run = { cancel: () => { cancelled = true; cancelAnimationFrame(raf); done(); } };
    const tick = () => {
      const t = S.ac.currentTime - t0;
      if (t >= len) return done();
      let i = Math.max(0, cur); while (i < S.edit.length - 1 && t >= S.edit[i + 1].at) i++;
      if (i !== cur && t >= 0) {
        if (cur >= 0) decks[cur % 2].pause();
        cur = i; decks[i % 2].play().catch(() => {});
        if (i + 1 < S.edit.length) prep(decks[(i + 1) % 2], i + 1).catch(() => {});
      }
      const v = decks[Math.max(0, cur) % 2];
      if (v.readyState >= 2 && !v.seeking) { frame(x, w, h, v, current(S.edit[Math.max(0, cur)]).cx); PB.drawBrand(x, w, h); }
      if (record) $('#expBar').style.width = clamp(t / len * 100, 0, 100) + '%';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  nodes.forEach(n => n.stop()); decks.forEach(v => v.pause());
  let blob = null;
  if (rec) { await new Promise(r => { rec.onstop = r; rec.stop(); }); if (!cancelled && chunks.length) blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' }); }
  S.run = null;
  return blob;
}

/* Render nativo: MP4 desde los archivos originales. */
async function renderNative() {
  const x = Object.assign(document.createElement('canvas'), { width: 1080, height: 1920 }).getContext('2d');
  await document.fonts.ready; PB.drawBrand(x, 1080, 1920);
  const brand = await new Promise(r => x.canvas.toBlob(async b => r(new Uint8Array(await b.arrayBuffer())), 'image/png'));
  D.onProgress(p => { $('#expBar').style.width = p * 100 + '%'; });
  $('#expBar').style.width = '0%';
  return D.render({
    brand, music: S.music ? S.musicId : null,
    cuts: S.edit.map(c => {
      const o = current(c);
      return { id: o.src.id, in: o.in, len: c.len, cx: o.cx, hasAudio: o.src.hasAudio, audio: c.audio ? { id: S.group[0].id, at: c.audio.at } : null };
    })
  });
}

/* El cerebro aprende solo de reels que se renderizaron. */
function approve() {
  CEREBRO.learn(S.edit, S.removed, +$('#pace').value, +$('#len').value);
  S.removed = []; S.edit.forEach(c => { c.k0 = c.k; c.options.forEach(o => o.shift = 0); }); brainInfo();
}

/* ---------- Botones ---------- */
function lock(on) {
  S.busy = on;
  document.querySelectorAll('#videos,#music,#len,#pace,.cut button,.cut input,#btnBrainLoad,#btnBrainReset').forEach(e => e.disabled = on);
  $('#btnMake').disabled = on || !$('#videos').files.length;
  $('#btnPlay').disabled = $('#btnExport').disabled = on || !S.edit.length;
}
$('#videos').onchange = () => lock(false);
$('#btnMake').onclick = make;
$('#btnPlay').onclick = async () => {
  if (S.run) return S.run.cancel();
  if (S.busy) return;
  lock(true); $('#btnPlay').disabled = false; $('#btnPlay').textContent = '■ Detener';
  try { await play(pctx, false); } catch (e) { say('Error: ' + e.message); S.run = null; }
  $('#btnPlay').textContent = '▶ Reproducir'; lock(false); renderCuts(); showFirst();
};
$('#btnCancel').onclick = () => D ? D.cancel() : S.run && S.run.cancel();
$('#logoFile').onchange = async () => { const f = $('#logoFile').files[0]; if (f) { try { await PB.setLogo(f); } catch (e) { say('No se pudo leer ese logo.'); } } };
$('#btnExport').onclick = async () => {
  if (S.busy || !S.edit.length) return;
  if (!D && !window.MediaRecorder) return say('Tu navegador no soporta exportación. Usa Chrome o Edge.');
  lock(true); $('#btnExport').hidden = true; $('#btnCancel').hidden = $('#expProg').hidden = false; $('#result').hidden = true; $('#result').innerHTML = '';
  say('Renderizando… mantén esta pestaña visible.');
  try {
    if (D) {
      const r = await renderNative();
      if (r) {
        approve(); say(`Listo: ${r.path}`);
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn primary wide'; b.textContent = 'Abrir carpeta'; b.onclick = () => D.reveal();
        $('#result').append(b); $('#result').hidden = false;
      } else say('Render cancelado.');
    } else {
      const x = Object.assign(document.createElement('canvas'), { width: 1080, height: 1920 }).getContext('2d');
      const blob = await play(x, true);
      if (blob) { approve(); const ext = PB.addResult($('#result'), blob, 'reel-auto'); say(ext === 'webm' ? 'Listo (WebM; para Instagram conviértelo a MP4).' : 'Listo (MP4).'); }
      else say('Render cancelado.');
    }
  } catch (e) { say(e.message === 'cancelado' ? 'Render cancelado.' : 'Error: ' + e.message); S.run = null; }
  $('#btnExport').hidden = false; $('#btnCancel').hidden = $('#expProg').hidden = true; lock(false); renderCuts();
};
function brainInfo() {
  const b = CEREBRO.get(), w = b.w;
  $('#brainInfo').textContent = b.reels
    ? `Aprendió de ${b.reels} reel(es) y ${b.fixes} corrección(es). Prioridades: nitidez ${Math.round(w.sharp * 100)}, luz ${Math.round(w.expo * 100)}, estabilidad ${Math.round(w.stable * 100)}, personas ${Math.round(w.skin * 100)}.`
    : 'Todavía no aprende. Corrige tomas o encuadre y renderiza: lo recordará.';
}
function applyPrefs() {
  const b = CEREBRO.get();
  for (const [id, v] of [['#pace', b.pace], ['#len', b.len]]) if ([...$(id).options].some(o => +o.value === v)) $(id).value = String(v);
  brainInfo();
}
$('#btnBrainSave').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(CEREBRO.dump()); a.download = 'cerebro-reel-auto.json'; a.click(); };
$('#btnBrainLoad').onclick = () => $('#brainFile').click();
$('#brainFile').onchange = async () => {
  const f = $('#brainFile').files[0]; $('#brainFile').value = ''; if (!f) return;
  try { CEREBRO.load(JSON.parse(await f.text())); applyPrefs(); say('Cerebro cargado.'); } catch (e) { say('No se pudo cargar: ' + e.message); }
};
$('#btnBrainReset').onclick = () => { if (confirm('¿Borrar todo lo aprendido en este equipo?')) { CEREBRO.reset(); applyPrefs(); } };
applyPrefs();
window.addEventListener('beforeunload', e => { if (S.busy) e.preventDefault(); });
PB.bindBrand(() => { if (!S.busy && !S.run) showFirst(); });
})();
