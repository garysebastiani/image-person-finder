const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pickReference: () => ipcRenderer.invoke('pick-reference'),
  pickFolders: () => ipcRenderer.invoke('pick-folders'),
  pickOutput: () => ipcRenderer.invoke('pick-output'),
  startScan: (params) => ipcRenderer.invoke('start-scan', params),
  cancelScan: () => ipcRenderer.invoke('cancel-scan'),
  exportResults: (params) => ipcRenderer.invoke('export-results', params),
  openFolder: (dir) => ipcRenderer.invoke('open-folder', dir),
  getThumbnail: (filePath, width) => ipcRenderer.invoke('get-thumbnail', { filePath, width }),
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  onScanEvent: (cb) => ipcRenderer.on('scan-event', (e, data) => cb(data)),
});
