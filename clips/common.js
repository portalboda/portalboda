'use strict';
/* Piezas compartidas por el editor de video y el reel de fotos. */
const PB = (() => {
  const KEY = 'chispa-sello';
  const logo = new Image(); logo.src = '../img/logo.png';
  let brand = { names: '', date: '', logo: true };
  try { brand = Object.assign(brand, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}

  /* Conecta los campos del sello y los recuerda en este equipo. */
  function bindBrand(onChange) {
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
    if (names) { x.font = `600 ${Math.round(W * .05)}px "Bricolage Grotesque",Georgia,serif`; x.fillStyle = '#EDE6D3'; x.fillText(names, W / 2, H * .875, W * .86); }
    if (date) { x.font = `400 ${Math.round(W * .03)}px "Bricolage Grotesque",Georgia,serif`; x.fillStyle = '#E3A83B'; x.fillText(date, W / 2, H * .908, W * .86); }
    if (brand.logo && logo.complete && logo.naturalWidth) {
      const w = W * .2, h = w * logo.naturalHeight / logo.naturalWidth;
      x.drawImage(logo, (W - w) / 2, H * .965 - h, w, h);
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

  return { bindBrand, drawBrand, pickMime, addResult };
})();
