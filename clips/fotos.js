'use strict';
/* Reel de fotos: zoom suave, cortes al ritmo de la música y sello de la boda. */
(() => {
const $ = s => document.querySelector(s);
const cvs = $('#preview'), pctx = cvs.getContext('2d'), msg = $('#msg'), MAX = 90;
const S = { imgs: [], music: null, cuts: [0], ac: null, run: null, busy: false, loading: 0 };

function draw(x, W, H, t) {
  x.fillStyle = '#0F1613'; x.fillRect(0, 0, W, H);
  if (!S.imgs.length) return;
  let i = 0; while (i < S.imgs.length - 1 && t >= S.cuts[i + 1]) i++;
  const put = (k, alpha) => {
    const im = S.imgs[k], p = Math.min(1, Math.max(0, (t - S.cuts[k]) / (S.cuts[k + 1] - S.cuts[k])));
    const s = Math.max(W / im.width, H / im.height) * (1 + 0.08 * (k % 2 ? 1 - p : p)), w = im.width * s, h = im.height * s;
    x.globalAlpha = alpha; x.drawImage(im, (W - w) / 2, (H - h) * 0.35, w, h); x.globalAlpha = 1;
  };
  const fade = i ? (t - S.cuts[i]) / 0.15 : 1;
  if (fade < 1) { put(i - 1, 1); put(i, Math.max(0, fade)); } else put(i, 1);
  PB.drawBrand(x, W, H);
}
const show = () => { if (!S.run) draw(pctx, cvs.width, cvs.height, 0); };

/* Golpes de la música: subidas bruscas de energía. */
function beats(buf) {
  const d = buf.getChannelData(0), n = Math.round(buf.sampleRate * 0.05), e = [];
  for (let i = 0; i + n <= d.length; i += n) { let s = 0; for (let k = i; k < i + n; k += 4) s += d[k] * d[k]; e.push(Math.sqrt(s / (n / 4))); }
  return e.map((v, i) => ({ t: i * 0.05, f: Math.max(0, v - (e[i - 1] || 0)) }));
}

function plan() {
  const pace = +$('#pace').value, onsets = S.music ? beats(S.music) : [];
  S.cuts = [0];
  for (let i = 0; i < S.imgs.length; i++) {
    const prev = S.cuts[i], target = prev + pace;
    let best = null;
    for (const o of onsets) if (o.t > prev + pace * 0.6 && o.t < prev + pace * 1.4 && o.f > 0.02 && (!best || o.f > best.f)) best = o;
    S.cuts.push(best ? best.t : target);
  }
  const total = S.cuts[S.imgs.length];
  $('#timeLbl').textContent = `${Math.round(total)} s`;
  $('#btnPlay').disabled = $('#btnExport').disabled = !S.imgs.length || S.loading > 0;
  if (S.imgs.length) msg.textContent = `${S.imgs.length} fotos · ${Math.round(total)} s` + (total > MAX ? ' · es largo para un reel: usa menos fotos o un ritmo más rápido.' : '');
  show();
}

$('#photos').onchange = async e => {
  stop(); S.loading++; plan(); msg.textContent = 'Cargando fotos…';
  const files = [...e.target.files].slice(0, 60), imgs = [];
  let bad = 0;
  for (const f of files) {
    try {
      const full = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const k = Math.min(1, 2200 / Math.max(full.width, full.height));
      imgs.push(k < 1 ? await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' }) : full);
    } catch (err) { bad++; }
  }
  S.imgs = imgs; S.loading--; plan();
  if (bad) msg.textContent += ` · ${bad} no se pudieron abrir (HEIC no es compatible: usa JPG).`;
};

$('#music').onchange = async e => {
  stop(); S.music = null; const f = e.target.files[0];
  if (f) {
    S.loading++; plan(); msg.textContent = 'Leyendo música…';
    let failed = false;
    try { S.ac ||= new AudioContext(); S.music = await S.ac.decodeAudioData(await f.arrayBuffer()); } catch (err) { failed = true; }
    S.loading--; plan();
    if (failed) msg.textContent = 'No se pudo leer esa música. Prueba con MP3.';
  } else plan();
};
$('#pace').onchange = () => { stop(); plan(); };

function stop() { if (S.run) S.run.cancel(); }

/* Reproduce el reel en un lienzo; si "record", además lo graba. */
async function play(W, record) {
  S.ac ||= new AudioContext(); await S.ac.resume();
  const x = record ? Object.assign(document.createElement('canvas'), { width: W, height: Math.round(W * 16 / 9) }).getContext('2d') : pctx;
  const total = S.cuts[S.imgs.length], H = x.canvas.height;
  let src, rec, chunks = [], cancelled = false, raf;
  const dest = record ? S.ac.createMediaStreamDestination() : null;
  if (S.music) {
    src = S.ac.createBufferSource(); src.buffer = S.music; src.loop = true;
    const g = S.ac.createGain(), end = S.ac.currentTime + total;
    g.gain.setValueAtTime(1, Math.max(S.ac.currentTime, end - 1.5)); g.gain.linearRampToValueAtTime(0, end);
    src.connect(g); g.connect(record ? dest : S.ac.destination);
  }
  draw(x, W, H, 0);
  if (record) {
    const stream = x.canvas.captureStream(30); if (src) dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    const mime = PB.pickMime();
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8e6 });
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.start(250);
  }
  if (src) src.start();
  const t0 = performance.now();
  await new Promise(done => {
    S.run = { cancel: () => { cancelled = true; cancelAnimationFrame(raf); done(); } };
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      draw(x, W, H, Math.min(t, total - 0.001));
      if (record) $('#expBar').style.width = Math.min(100, t / total * 100) + '%';
      else pctx.canvas.dataset.t = t.toFixed(1);
      if (t >= total) return done();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  if (src) src.stop();
  let blob = null;
  if (rec) {
    await new Promise(r => { rec.onstop = r; rec.stop(); });
    if (!cancelled && chunks.length) blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
  }
  S.run = null;
  return blob;
}

$('#btnPlay').onclick = async () => {
  if (S.run) return stop();
  $('#btnPlay').textContent = '■ Detener'; $('#btnExport').disabled = true;
  try { await play(cvs.width, false); } catch (err) { msg.textContent = 'Error: ' + err.message; }
  $('#btnPlay').textContent = '▶ Reproducir'; $('#btnExport').disabled = false; show();
};

$('#btnCancel').onclick = stop;
$('#btnExport').onclick = async () => {
  if (S.run || S.busy) return;
  if (!window.MediaRecorder) { msg.textContent = 'Tu navegador no soporta exportación. Usa Chrome, Edge o Firefox.'; return; }
  S.busy = true;
  const lock = on => { document.querySelectorAll('#photos,#music,#pace,#btnPlay,#btnExport').forEach(el => el.disabled = on); $('#btnExport').hidden = on; $('#btnCancel').hidden = $('#expProg').hidden = !on; };
  lock(true); $('#result').hidden = true; $('#result').innerHTML = ''; msg.textContent = 'Grabando… mantén esta pestaña visible.';
  try {
    const blob = await play(1080, true);
    if (blob) { const ext = PB.addResult($('#result'), blob, 'chispa-reel-fotos'); msg.textContent = ext === 'webm' ? 'Listo. Formato WebM (para Instagram conviértelo a MP4).' : 'Listo.'; }
    else msg.textContent = 'Exportación cancelada.';
  } catch (err) { msg.textContent = 'Error: ' + err.message; }
  lock(false); S.busy = false; S.run = null; show();
};

window.addEventListener('beforeunload', e => { if (S.busy) e.preventDefault(); });
PB.bindBrand(show);
document.fonts.ready.then(show);
show();
})();
