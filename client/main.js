const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

let win = null;
let scanProcess = null;

function trouverPython() {
  const candidats = [
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python313', 'python.exe'),
    'python',
  ];
  for (const c of candidats) {
    if (c === 'python' || fs.existsSync(c)) return c;
  }
  return 'python';
}

// Backend compilé (PyInstaller) : présent dans l'app empaquetée et, en dev,
// dans client\backend\. S'il existe, aucune installation de Python n'est requise.
function trouverBackend() {
  const candidats = [
    path.join(process.resourcesPath || '', 'backend', 'scan_json.exe'),
    path.join(__dirname, 'backend', 'scan_json', 'scan_json.exe'),
  ];
  for (const c of candidats) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'Détection de personne dans des photos',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile('index.html');
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (scanProcess) scanProcess.kill();
  app.quit();
});

ipcMain.handle('pick-reference', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisir la photo de référence (visage de la personne)',
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }],
    properties: ['openFile'],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('pick-folders', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisir le ou les dossiers de photos à analyser',
    properties: ['openDirectory', 'multiSelections'],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('pick-output', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisir le dossier où enregistrer les résultats',
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('start-scan', async (e, { reference, folders, detSize }) => {
  if (scanProcess) return { ok: false, message: 'Une analyse est déjà en cours.' };
  const backend = trouverBackend();
  const args = ['--reference', reference, '--det-size', String(detSize || 1280)];
  for (const f of folders) args.push('--photos', f);

  if (backend) {
    scanProcess = spawn(backend, args, { windowsHide: true });
  } else {
    const script = path.join(__dirname, 'python', 'scan_json.py');
    scanProcess = spawn(trouverPython(), [script, ...args], { windowsHide: true });
  }
  let buffer = '';

  scanProcess.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf-8');
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        win.webContents.send('scan-event', JSON.parse(line));
      } catch { /* ligne non-JSON (logs du modèle) : ignorée */ }
    }
  });

  let stderrTail = '';
  scanProcess.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf-8')).slice(-2000);
  });

  scanProcess.on('error', (err) => {
    win.webContents.send('scan-event', {
      type: 'error',
      message: `Impossible de lancer Python (${err.message}). Vérifiez l'installation (voir README).`,
    });
    scanProcess = null;
  });

  scanProcess.on('close', (code) => {
    if (code !== 0 && code !== null) {
      win.webContents.send('scan-event', {
        type: 'error',
        message: `L'analyse s'est arrêtée (code ${code}). ${stderrTail ? 'Détail : ' + stderrTail.split('\n').slice(-3).join(' ') : ''}`,
      });
    }
    win.webContents.send('scan-event', { type: 'closed' });
    scanProcess = null;
  });

  return { ok: true };
});

ipcMain.handle('cancel-scan', async () => {
  if (scanProcess) scanProcess.kill();
  scanProcess = null;
  return true;
});

ipcMain.handle('export-results', async (e, { outputDir, matches, csvRows }) => {
  try {
    const matchDir = path.join(outputDir, 'matches');
    fs.mkdirSync(matchDir, { recursive: true });

    const nomsUtilises = new Set();
    let copied = 0;
    for (const src of matches) {
      let nom = path.basename(src);
      if (nomsUtilises.has(nom.toLowerCase())) {
        nom = `${path.basename(path.dirname(src))} - ${nom}`;
      }
      nomsUtilises.add(nom.toLowerCase());
      const dest = path.join(matchDir, nom);
      if (!fs.existsSync(dest)) {
        fs.copyFileSync(src, dest);
        copied++;
      }
    }

    // CSV compatible Excel FR (BOM UTF-8, séparateur ;, virgule décimale)
    const lignes = ['photo;verdict;score;nb_visages_detectes'];
    for (const r of csvRows) {
      const score = r.score === null ? '' : r.score.toFixed(3).replace('.', ',');
      lignes.push(`${r.path};${r.verdict};${score};${r.n_faces}`);
    }
    const csvPath = path.join(outputDir, 'resultats.csv');
    fs.writeFileSync(csvPath, '\uFEFF' + lignes.join('\r\n'), 'utf-8');

    return { ok: true, copied, matchDir, csvPath };
  } catch (err) {
    return { ok: false, message: err.message };
  }
});

ipcMain.handle('open-folder', async (e, dir) => {
  shell.openPath(dir);
});

// Ouvre l'Explorateur Windows avec le fichier sélectionné.
ipcMain.handle('show-in-folder', async (e, filePath) => {
  shell.showItemInFolder(filePath);
});

// Ouvre la photo dans la visionneuse par défaut.
ipcMain.handle('open-file', async (e, filePath) => {
  shell.openPath(filePath);
});

// Vignettes : décodage + redimensionnement dans le processus principal, avec
// cache — la galerie n'a plus à charger les photos en pleine résolution.
const thumbCache = new Map();
const THUMB_CACHE_MAX = 600;

ipcMain.handle('get-thumbnail', async (e, { filePath, width }) => {
  const w = width || 320;
  const cle = `${filePath}|${w}`;
  if (thumbCache.has(cle)) return thumbCache.get(cle);
  try {
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) return null;
    const dataUrl = img.resize({ width: w, quality: 'good' }).toDataURL();
    if (thumbCache.size >= THUMB_CACHE_MAX) {
      thumbCache.delete(thumbCache.keys().next().value);
    }
    thumbCache.set(cle, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
});
