'use strict';
/* Piezas compartidas por el editor de video y el reel de fotos. */
const PB = (() => {
  const KEY = 'chispa-sello';
  /* El logo viene sobre fondo negro: se vuelve transparente al cargarlo. */
  let logo = null;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 320;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0, 320, 320);
    const d = x.getImageData(0, 0, 320, 320), p = d.data;
    for (let i = 0; i < p.length; i += 4) p[i + 3] = Math.max(0, Math.min(255, (Math.max(p[i], p[i + 1], p[i + 2]) - 24) * 5));
    x.putImageData(d, 0, 0); logo = c; if (ready) ready();
  };
  let own = null;
  try { own = localStorage.getItem(KEY + '-logo'); } catch (e) {}
  if (own) { const i = new Image(); i.onload = () => { logo = i; if (ready) ready(); }; i.src = own; }
  else if (!window.reelDesktop) img.src = '../img/logo.png'; // el programa de escritorio no trae marca ajena
  let ready = null;

  /* Logo propio de cada empresa (PNG con transparencia). */
  async function setLogo(file) {
    const bmp = await createImageBitmap(file), k = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    try { localStorage.setItem(KEY + '-logo', c.toDataURL('image/png')); } catch (e) {}
    logo = c; if (ready) ready();
  }
  let brand = { names: '', date: '', logo: true };
  try { brand = Object.assign(brand, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}

  /* Conecta los campos del sello y los recuerda en este equipo. */
  function bindBrand(onChange) {
    ready = onChange;
    const n = document.querySelector('#brandNames'), d = document.querySelector('#brandDate'), l = document.querySelector('#brandLogo');
    n.value = brand.names; d.value = brand.date; l.checked = brand.logo;
    const upd = () => {
      brand = { names: n.value, date: d.value, logo: l.checked };
      try { localStorage.setItem(KEY, JSON.stringify(brand)); } catch (e) {}
      if (onChange) onChange();
    };
    n.oninput = d.oninput = l.onchange = upd;
  }

  function drawBrand(x, W, H) {
    const names = brand.names.trim(), date = brand.date.trim();
    x.save(); x.textAlign = 'center'; x.textBaseline = 'middle'; x.shadowColor = 'rgba(0,0,0,.75)'; x.shadowBlur = W * .02;
    if (names) { x.font = `600 ${Math.round(W * .05)}px "Bricolage Grotesque",Georgia,serif`; x.fillStyle = '#EDE6D3'; x.fillText(names, W / 2, H * .845, W * .86); }
    if (date) { x.font = `400 ${Math.round(W * .03)}px "Bricolage Grotesque",Georgia,serif`; x.fillStyle = '#E3A83B'; x.fillText(date, W / 2, H * .878, W * .86); }
    if (brand.logo && logo) {
      const k = Math.min(W * .26 / logo.width, W * .14 / logo.height), w = logo.width * k, h = logo.height * k;
      x.drawImage(logo, (W - w) / 2, H * .97 - h, w, h);
    }
    x.restore();
  }

  function pickMime() {
    const opts = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return opts.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }

  /* Vista previa + enlace de descarga dentro de "box". */
  function addResult(box, blob, base) {
    const ext = blob.type.startsWith('video/mp4') ? 'mp4' : 'webm', name = `${base}.${ext}`, url = URL.createObjectURL(blob);
    const v = document.createElement('video'); v.src = url; v.controls = true; v.playsInline = true;
    const a = document.createElement('a'); a.className = 'btn primary'; a.href = url; a.download = name; a.textContent = `Descargar ${name} (${(blob.size / 1048576).toFixed(1)} MB)`;
    box.append(v, a); box.hidden = false; a.click();
    return ext;
  }

  /* Golpes de la música: subidas bruscas de energía. */
  function beats(buf) {
    const d = buf.getChannelData(0), n = Math.round(buf.sampleRate * 0.05), e = [];
    for (let i = 0; i + n <= d.length; i += n) { let s = 0; for (let k = i; k < i + n; k += 4) s += d[k] * d[k]; e.push(Math.sqrt(s / (n / 4))); }
    return e.map((v, i) => ({ t: i * 0.05, f: Math.max(0, v - (e[i - 1] || 0)) }));
  }

  return { setLogo, bindBrand, drawBrand, pickMime, addResult, beats };
})();
