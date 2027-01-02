'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = async (name, ...a) => {
  const r = await ipcRenderer.invoke(name, ...a);
  if (r.error) throw new Error(r.error);
  return r.value;
};
let progress = null;
ipcRenderer.on('progress', (_, p) => progress && progress(p));
contextBridge.exposeInMainWorld('reelDesktop', {
  add: file => call('add', webUtils.getPathForFile(file)),
  frames: (id, dur, w, h) => call('frames', id, dur, w, h),
  pcm: id => call('pcm', id),
  proxy: id => call('proxy', id),
  render: job => call('render', job),
  cancel: () => ipcRenderer.invoke('cancel'),
  reveal: () => call('reveal'),
  onProgress: fn => { progress = fn; },
  brainRead: () => ipcRenderer.sendSync('brain-read'),
  brainWrite: text => ipcRenderer.send('brain-write', text)
});
