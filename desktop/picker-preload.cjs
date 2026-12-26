// The chooser sheet's line to pickers.mjs (CommonJS: a sandboxed preload cannot be a module).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('picker', {
  onShow: (fn) => ipcRenderer.on('picker:show', (_e, view) => fn(view)),
  pick: (id) => ipcRenderer.send('picker:pick', id),
});
