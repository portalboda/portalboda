'use strict';
const { app, BrowserWindow, ipcMain, dialog, protocol, shell } = require('electron');
const fs = require('fs'), path = require('path'), { Readable } = require('stream');

protocol.registerSchemesAsPrivileged([{ scheme: 'reel', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);

const ROOT = app.isPackaged ? path.join(__dirname, 'app') : path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' };
const media = new Map(); let nextId = 0, win, lastOutput = null;

/* Sirve las pantallas y los videos elegidos desde el mismo origen (con saltos para adelantar). */
function serve(req) {
  const url = decodeURIComponent(new URL(req.url).pathname);
  let file;
  if (url.startsWith('/media/')) file = media.get(+url.slice(7));
  else { file = path.join(ROOT, url); if (!file.startsWith(path.join(ROOT, 'clips') + path.sep)) file = null; }
  if (!file || !fs.existsSync(file)) return new Response('', { status: 404 });
  const size = fs.statSync(file).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  let start = 0, end = size - 1;
  if (m) { if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else start = Math.max(0, size - +m[2]); }
  if (start > end) return new Response('', { status: 416 });
  const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': String(end - start + 1), 'accept-ranges': 'bytes' };
  if (m) headers['content-range'] = `bytes ${start}-${end}/${size}`;
  return new Response(size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null, { status: m ? 206 : 200, headers });
}

app.whenReady().then(() => {
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'reel-auto-'));
  app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  const ff = require('./ffmpeg')([path.join(process.resourcesPath, 'bin'), path.join(__dirname, 'bin')]);
  protocol.handle('reel', serve);

  const add = file => { media.set(++nextId, file); return nextId; };
  const file = id => { if (!media.has(id)) throw new Error('archivo desconocido'); return media.get(id); };
  const handle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
    try { return { value: await fn(...a) }; } catch (err) { return { error: err.message }; }
  });
  const progress = p => win.webContents.send('progress', p);

  handle('add', async p => ({ id: add(p), ...(await ff.probe(p)) }));
  handle('frames', (id, dur, w, h) => ff.frames(file(id), dur, w, h, progress));
  handle('pcm', id => ff.pcm(file(id)));
  handle('proxy', async id => add(await ff.proxy(file(id), path.join(tmp, `proxy-${id}.mp4`))));
  handle('render', async job => {
    const pick = process.env.REEL_OUTPUT ? { filePath: process.env.REEL_OUTPUT } :
      await dialog.showSaveDialog(win, { title: 'Guardar reel', defaultPath: path.join(app.getPath('videos'), 'reel-auto.mp4'), filters: [{ name: 'Video MP4', extensions: ['mp4'] }] });
    if (!pick.filePath) return null;
    const source = [...job.cuts.map(c => c.id), ...job.cuts.map(c => c.audio && c.audio.id)].filter(Boolean).map(file);
    if (job.music) source.push(file(job.music));
    if (source.some(s => path.resolve(s) === path.resolve(pick.filePath))) throw new Error('no puedes guardar encima del material original');
    const r = await ff.render({
      cuts: job.cuts.map(c => ({ ...c, file: file(c.id), audio: c.audio && { file: file(c.audio.id), at: c.audio.at } })),
      music: job.music ? file(job.music) : null, brand: Buffer.from(job.brand), out: pick.filePath
    }, tmp, progress);
    lastOutput = pick.filePath;
    return { ...r, path: pick.filePath };
  });
  handle('reveal', () => { if (lastOutput) shell.showItemInFolder(lastOutput); });
  ipcMain.handle('cancel', () => ff.cancel());

  const brain = path.join(app.getPath('userData'), 'cerebro.json');
  ipcMain.on('brain-read', e => { try { e.returnValue = fs.readFileSync(brain, 'utf8'); } catch (err) { e.returnValue = null; } });
  ipcMain.on('brain-write', (e, text) => { fs.writeFileSync(brain + '.tmp', text); fs.renameSync(brain + '.tmp', brain); });

  win = new BrowserWindow({ width: 1280, height: 900, backgroundColor: '#0F1613', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  win.webContents.on('will-navigate', (e, u) => { if (!u.startsWith('reel://app/')) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('close', () => ff.cancel());
  win.loadURL('reel://app/clips/auto.html');
});
app.on('window-all-closed', () => app.quit());
