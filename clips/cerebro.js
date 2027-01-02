'use strict';
/* Cerebro: aprende de las correcciones aprobadas (al renderizar) y ajusta los próximos montajes. */
const CEREBRO = (() => {
  const KEY = 'reelauto-cerebro', KEYS = ['sharp', 'expo', 'stable', 'skin'];
  const fresh = () => ({ v: 1, w: { sharp: .4, expo: .25, stable: .2, skin: .15 }, dx: 0, pace: null, len: null, reels: 0, fixes: 0 });
  const num = (v, a, b, d) => Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d;
  function clean(o) {
    const f = fresh();
    if (!o || o.v !== 1 || !o.w) throw new Error('no es un archivo de cerebro');
    KEYS.forEach(k => f.w[k] = num(o.w[k], .05, .8, f.w[k]));
    f.dx = num(o.dx, -.3, .3, 0); f.pace = num(o.pace, 1, 6, null); f.len = num(o.len, 5, 120, null);
    f.reels = num(o.reels, 0, 1e6, 0); f.fixes = num(o.fixes, 0, 1e7, 0);
    return f;
  }
  let data = fresh();
  const D = window.reelDesktop; // en el programa, se guarda como archivo en el PC
  try { data = clean(JSON.parse(D ? D.brainRead() : localStorage.getItem(KEY))); } catch (e) {}
  const save = () => { try { D ? D.brainWrite(JSON.stringify(data)) : localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {} };

  const score = f => KEYS.reduce((a, k) => a + data.w[k] * f[k], 0) / KEYS.reduce((a, k) => a + data.w[k], 0);

  /* edit: cortes aprobados; removed: tomas descartadas con × */
  function learn(edit, removed, pace, len) {
    const nudge = (good, bad) => KEYS.forEach(k => data.w[k] = num(data.w[k] + .08 * (good[k] - bad[k]), .05, .8, data.w[k]));
    let fixes = 0; const shifts = [];
    for (const c of edit) {
      const chosen = c.options[c.k];
      if (c.k !== c.k0) { nudge(chosen.f, c.options[c.k0].f); fixes++; }
      if (chosen.shift) { shifts.push(chosen.shift); fixes++; }
    }
    if (edit.length) for (const bad of removed) {
      const mean = Object.fromEntries(KEYS.map(k => [k, edit.reduce((a, c) => a + c.options[c.k].f[k], 0) / edit.length]));
      nudge(mean, bad.f); fixes++;
    }
    if (shifts.length) data.dx = num(data.dx + .5 * shifts.reduce((a, b) => a + b, 0) / Math.max(shifts.length, edit.length / 2), -.3, .3, 0);
    data.pace = pace; data.len = len; data.reels++; data.fixes += fixes; save();
  }

  return {
    score, learn, get: () => data,
    reset() { data = fresh(); save(); },
    load(o) { data = clean(o); save(); },
    dump: () => new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  };
})();
