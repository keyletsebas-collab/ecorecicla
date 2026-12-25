const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_META = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  } catch (_) {
    return {};
  }
})();

const IS_OPS = APP_META.name === 'reciminsa-ops' || process.env.RECIMINSA_APP_MODE === 'ops';
const WEB_ROOT = IS_OPS ? 'ops-www' : 'www';
const APP_TITLE = IS_OPS ? 'Reciminsa Ops' : 'ReciminsaApp';

function createWindow() {
  const iconCandidate = path.join(__dirname, WEB_ROOT, 'icon-512.png');
  const fallbackIcon = path.join(__dirname, WEB_ROOT, 'logo-no-white-lines.png');
  const iconPath = fs.existsSync(iconCandidate) ? iconCandidate : fallbackIcon;

  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: APP_TITLE,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#07130d',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Abrir enlaces externos (WhatsApp, correo, telefono, web externa) en el navegador del sistema
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:|tel:)/i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (/^(https?:|mailto:|tel:)/i.test(url) && !url.startsWith('file://')) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });

  // Manejar descargas de forma nativa (PDFs, Excel, TXT DGII, etc.)
  win.webContents.session.on('will-download', (event, item) => {
    const fileName = item.getFilename();
    const savePath = dialog.showSaveDialogSync(win, {
      title: 'Guardar Archivo',
      defaultPath: path.join(app.getPath('downloads'), fileName),
      filters: [
        { name: 'Archivos PDF', extensions: ['pdf'] },
        { name: 'Archivos Excel', extensions: ['xlsx', 'xls'] },
        { name: 'Reportes DGII TXT', extensions: ['txt'] },
        { name: 'Todos los archivos', extensions: ['*'] }
      ]
    });

    if (savePath) {
      item.setSavePath(savePath);
    } else {
      event.preventDefault();
    }
  });

  win.loadFile(path.join(WEB_ROOT, 'index.html'));
  win.setMenu(null);
}

app.whenReady().then(createWindow);

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
