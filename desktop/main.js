'use strict';
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, net, powerSaveBlocker, protocol, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { resolveAppFile, mimeFor, ORIGIN_HOST } = require('./appfiles');

const APP_ORIGIN = `app://${ORIGIN_HOST}`;
const APP_DIR = path.join(__dirname, 'app');
const REPO = 'pier-car/rullo';
const RELEASES_URL = `https://github.com/${REPO}/releases`;
const BG = '#0A1120';
const DEVTOOLS = process.env.RULLO_DEVTOOLS === '1' || !app.isPackaged;   // in produzione: Ctrl+Maiusc+I solo con RULLO_DEVTOOLS=1

// Contenuto della pagina limitato a: file del pacchetto, caratteri di Google Fonts, connessioni https (servizio facoltativo di Strava).
const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:", "img-src 'self' data: blob:", "connect-src 'self' https:",
  "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'"
].join('; ');

if (process.env.RULLO_USER_DATA) app.setPath('userData', process.env.RULLO_USER_DATA);
app.setAppUserModelId('com.rullo.app');
app.setAboutPanelOptions({ applicationName: 'Rullo', applicationVersion: app.getVersion(), copyright: 'Rullo' });

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let mainWin = null;

/* ---------- Indirizzi ---------- */
// (con lo schema personalizzato URL.origin vale "null": si confrontano schema e host)
function isAppUrl(u) { try { const x = new URL(u); return x.protocol === 'app:' && x.hostname === ORIGIN_HOST; } catch (e) { return false; } }
function openExternalSafe(u) {
  try { if (['http:', 'https:', 'mailto:'].includes(new URL(u).protocol)) shell.openExternal(u); } catch (e) { }
}
function registerAppProtocol() {
  protocol.handle('app', async req => {
    const file = resolveAppFile(APP_DIR, req.url);
    if (!file) return new Response('Non trovato', { status: 404 });
    try {
      const headers = { 'Content-Type': mimeFor(file), 'Cache-Control': 'no-store' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      return new Response(await fs.promises.readFile(file), { headers });
    } catch (e) { return new Response('Non trovato', { status: 404 }); }
  });
}

/* ---------- Posizione e dimensione della finestra ---------- */
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    if (![s.width, s.height].every(Number.isFinite)) return null;
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      const onScreen = screen.getAllDisplays().some(d => {
        const a = d.workArea, w = Math.min(s.x + s.width, a.x + a.width) - Math.max(s.x, a.x), h = Math.min(s.y + s.height, a.y + a.height) - Math.max(s.y, a.y);
        return w >= 120 && h >= 120;
      });
      if (!onScreen) { delete s.x; delete s.y; }
    }
    return s;
  } catch (e) { return null; }
}
function saveWindowState(win) {
  try {
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    if (miniPrev) { fs.writeFileSync(stateFile(), JSON.stringify({ ...miniPrev.bounds, maximized: miniPrev.max })); return; }
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch (e) { }
}

/* ---------- Finestra principale ---------- */
function createWindow() {
  const st = loadWindowState() || {};
  const icon = path.join(__dirname, 'build', 'icon.png');
  const win = new BrowserWindow({
    width: st.width || 1100, height: st.height || 760, x: st.x, y: st.y,
    minWidth: 480, minHeight: 640, show: false, backgroundColor: BG, title: 'Rullo', autoHideMenuBar: true,
    ...(fs.existsSync(icon) ? { icon } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: DEVTOOLS, spellcheck: false, backgroundThrottling: false }
  });
  mainWin = win;
  win.once('ready-to-show', () => { if (st.maximized) win.maximize(); win.show(); });
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(() => saveWindowState(win), 400); };
  win.on('resize', later); win.on('move', later);
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => { mainWin = null; miniPrev = null; releaseAwake(); });

  const wc = win.webContents;
  wc.setVisualZoomLevelLimits(1, 1).catch(() => { });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (DEVTOOLS && input.control && input.shift && input.key.toLowerCase() === 'i') { wc.toggleDevTools(); e.preventDefault(); }
  });
  // Se c'è un allenamento in corso l'app chiede conferma prima di chiudere (e ha già salvato una bozza).
  wc.on('will-prevent-unload', e => {
    const r = dialog.showMessageBoxSync(win, {
      type: 'question', title: 'Rullo', message: 'C’è un allenamento in corso.', buttons: ['Resta', 'Esci'], defaultId: 0, cancelId: 0, noLink: true,
      detail: 'Se esci ora, l’allenamento resta come bozza e lo ritrovi in Storico.'
    });
    if (r === 1) e.preventDefault();      // ignora il blocco e chiude
  });
  wc.on('select-bluetooth-device', onSelectBluetoothDevice(win));
  win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}

// Link esterni nel browser predefinito; nessuna navigazione fuori da app://rullo
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { openExternalSafe(url); return { action: 'deny' }; });
  const guard = (e, url) => { if (!isAppUrl(url)) { e.preventDefault(); openExternalSafe(url); } };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.on('will-attach-webview', e => e.preventDefault());
});

/* ---------- Schermo acceso durante l'allenamento ---------- */
let blockerId = null;
function releaseAwake() { if (blockerId != null) { try { powerSaveBlocker.stop(blockerId); } catch (e) { } blockerId = null; } }
const fromApp = e => { try { return isAppUrl(e.senderFrame.url); } catch (err) { return false; } };
ipcMain.on('rullo:keep-awake', (e, on) => {
  if (!fromApp(e)) return;
  if (on && blockerId == null) blockerId = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on) releaseAwake();
});

/* ---------- Finestra mini ---------- */
// L'allenamento in una finestrella nell'angolo in basso a destra, sopra le altre app (anche sopra un film).
let miniPrev = null;
const MINI_W = 340, MINI_H = 230;
ipcMain.handle('rullo:mini', async (e, on) => {
  const win = mainWin;
  if (!fromApp(e) || !win || win.isDestroyed()) return false;
  const mac = process.platform === 'darwin';
  if (on && !miniPrev) {
    if (win.isFullScreen()) await new Promise(r => { win.once('leave-full-screen', r); win.setFullScreen(false); setTimeout(r, 1500); });
    miniPrev = { bounds: win.getNormalBounds(), max: win.isMaximized() };
    if (win.isMaximized()) win.unmaximize();
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    win.setMinimumSize(240, 150);
    win.setBounds({ x: wa.x + wa.width - MINI_W - 16, y: wa.y + wa.height - MINI_H - 16, width: MINI_W, height: MINI_H });
    win.setAlwaysOnTop(true, 'floating');
    if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } else if (!on && miniPrev) {
    const p = miniPrev; miniPrev = null;
    win.setAlwaysOnTop(false);
    if (mac) win.setVisibleOnAllWorkspaces(false);
    win.setMinimumSize(480, 640);
    win.setBounds(p.bounds);
    if (p.max) win.maximize();
    win.focus();
  }
  return true;
});

/* ---------- Selettore Bluetooth ---------- */
// Il browser mostra da solo l'elenco dei dispositivi; in Electron lo costruiamo noi (picker.html).
// L'evento arriva più volte mentre la ricerca prosegue: aggiorniamo la lista della stessa finestra.
const picker = { win: null, callback: null, devices: [], last: 0 };
function pickerList() {
  return picker.devices.map(d => ({ id: d.deviceId, name: d.deviceName || 'Dispositivo senza nome', detail: d.deviceName ? '' : '…' + String(d.deviceId).slice(-5), unnamed: !d.deviceName }))
    .sort((a, b) => (a.unnamed - b.unnamed) || a.name.localeCompare(b.name, 'it'));
}
function sendPickerDevices() { if (picker.win && !picker.win.isDestroyed()) picker.win.webContents.send('picker:devices', pickerList()); }
function finishPicker(deviceId) {
  const cb = picker.callback, w = picker.win;
  picker.callback = null; picker.win = null; picker.devices = []; picker.last = Date.now();
  if (cb) { try { cb(deviceId); } catch (e) { } }
  if (w && !w.isDestroyed()) w.destroy();
}
function openPicker(parent) {
  const w = new BrowserWindow({
    parent, modal: true, width: 440, height: 580, resizable: false, minimizable: false, maximizable: false, show: false, autoHideMenuBar: true,
    title: 'Scegli il dispositivo', backgroundColor: BG,
    webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false }
  });
  picker.win = w;
  w.removeMenu();
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => { if (picker.win === w) finishPicker(''); });   // chiusa con la X: come Annulla
  w.loadFile(path.join(__dirname, 'picker.html'));
}
function onSelectBluetoothDevice(parent) {
  return (event, devices, callback) => {
    event.preventDefault();
    if (!picker.win && Date.now() - picker.last < 400) return;         // coda dell'evento di una scelta appena fatta
    picker.callback = callback; picker.devices = devices || [];
    if (!picker.win) openPicker(parent); else sendPickerDevices();
  };
}
ipcMain.on('picker:ready', e => { if (picker.win && e.sender === picker.win.webContents) sendPickerDevices(); });
ipcMain.on('picker:cancel', e => { if (picker.win && e.sender === picker.win.webContents) finishPicker(''); });
ipcMain.on('picker:select', (e, id) => {
  if (!picker.win || e.sender !== picker.win.webContents) return;
  if (picker.devices.some(d => d.deviceId === id)) finishPicker(id);
});

/* ---------- Permessi e abbinamento ---------- */
const PERMISSIONS = new Set(['persistent-storage', 'screen-wake-lock', 'fullscreen', 'clipboard-sanitized-write', 'bluetooth']);
function setupSession(ses) {
  ses.setPermissionCheckHandler((_wc, permission, origin) => isAppUrl(origin) && PERMISSIONS.has(permission));
  ses.setPermissionRequestHandler((wc, permission, callback, details) => callback(isAppUrl(details && details.requestingUrl ? details.requestingUrl : wc.getURL()) && PERMISSIONS.has(permission)));
  if (process.platform !== 'darwin') {
    ses.setBluetoothPairingHandler((details, callback) => {
      if (details.pairingKind === 'providePin') return callback({ confirmed: false });   // PIN da digitare: non previsto per rulli e fasce
      const detail = details.pairingKind === 'confirmPin' ? `Controlla che il codice sia ${details.pin}.` : 'Il dispositivo chiede di abbinarsi a questo computer.';
      dialog.showMessageBox(mainWin, { type: 'question', title: 'Rullo', message: 'Abbinare il dispositivo Bluetooth?', detail, buttons: ['Abbina', 'Annulla'], defaultId: 0, cancelId: 1, noLink: true })
        .then(r => callback({ confirmed: r.response === 0 }), () => callback({ confirmed: false }));
    });
  }
  // File scaricati dall'app (.FIT, backup .json, .zwo, riepiloghi): finestra "Salva con nome" e poi "Mostra nella cartella"
  ses.on('will-download', (_e, item, wc) => {
    const parent = BrowserWindow.fromWebContents(wc) || mainWin;
    const name = path.basename(item.getFilename() || 'file').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'file';
    const ext = path.extname(name).slice(1).toLowerCase();
    const kinds = { fit: 'File FIT', json: 'Backup di Rullo', zwo: 'Allenamento (.zwo)', txt: 'File di testo' };
    const target = dialog.showSaveDialogSync(parent, {
      title: 'Salva con nome', defaultPath: path.join(app.getPath('downloads'), name),
      filters: [...(kinds[ext] ? [{ name: kinds[ext], extensions: [ext] }] : []), { name: 'Tutti i file', extensions: ['*'] }]
    });
    if (!target) { item.cancel(); return; }
    item.setSavePath(target);
    item.once('done', (_ev, state) => { if (state === 'completed') afterSave(parent, target); });
  });
}
function afterSave(parent, target) {
  dialog.showMessageBox(parent, { type: 'info', title: 'Rullo', message: 'File salvato', detail: target, buttons: ['Mostra nella cartella', 'Chiudi'], defaultId: 0, cancelId: 1, noLink: true })
    .then(r => { if (r.response === 0) shell.showItemInFolder(target); }, () => { });
}
// Report per il coach: la pagina è già in "modalità stampa" (foglio A4); qui la si trasforma in PDF e si salva con la stessa finestra.
ipcMain.handle('rullo:print-pdf', async (e, name) => {
  if (!fromApp(e)) throw new Error('richiesta non consentita');
  const parent = BrowserWindow.fromWebContents(e.sender) || mainWin;
  const base = path.basename(String(name || 'report')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'report';
  const data = await e.sender.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
  const target = dialog.showSaveDialogSync(parent, { title: 'Salva con nome', defaultPath: path.join(app.getPath('downloads'), base + '.pdf'), filters: [{ name: 'Documento PDF', extensions: ['pdf'] }] });
  if (!target) return false;
  await fs.promises.writeFile(target, data);
  afterSave(parent, target);
  return true;
});

/* ---------- Aggiornamenti ---------- */
// Windows (installata): electron-updater, in silenzio; ogni errore (rete aziendale che blocca GitHub) viene ignorato.
// Mac e versione portatile: solo un avviso discreto con il link alle Release.
const newer = (a, b) => { const x = String(a).replace(/^v/i, '').split('.').map(Number), y = String(b).replace(/^v/i, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkReleaseNotice() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'Rullo', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return;
    const tag = (await res.json()).tag_name;
    if (!tag || !newer(tag, app.getVersion())) return;
    const f = path.join(app.getPath('userData'), 'update-notice.json');
    let seen = null; try { seen = JSON.parse(fs.readFileSync(f, 'utf8')).tag; } catch (e) { }
    if (seen === tag) return;
    fs.writeFileSync(f, JSON.stringify({ tag }));
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: 'Rullo', body: `È disponibile la versione ${tag.replace(/^v/i, '')}. Clicca per aprire la pagina di download.` });
    n.on('click', () => shell.openExternal(RELEASES_URL));
    n.show();
  } catch (e) { /* rete bloccata o offline: nessun messaggio */ }
}
function setupUpdates() {
  if (!app.isPackaged || process.env.RULLO_NO_UPDATE === '1') return;
  if (process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE) {
    try {
      const { autoUpdater } = require('electron-updater');
      autoUpdater.logger = null; autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.on('error', () => { });
      setTimeout(() => { autoUpdater.checkForUpdates().catch(() => { }); }, 8000);
    } catch (e) { }
  } else setTimeout(checkReleaseNotice, 8000);
}

/* ---------- Menu ---------- */
function setupMenu() {
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }     // Windows: nessun menu, Alt non mostra nulla
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Rullo', submenu: [{ role: 'about', label: 'Informazioni su Rullo' }, { type: 'separator' }, { role: 'hide', label: 'Nascondi Rullo' }, { role: 'hideOthers' }, { type: 'separator' }, { role: 'quit', label: 'Esci da Rullo' }] },
    { label: 'Modifica', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Vista', submenu: [{ role: 'togglefullscreen', label: 'Schermo intero' }] },
    { label: 'Finestra', submenu: [{ role: 'minimize' }, { role: 'close' }] }
  ]));
}

/* ---------- Avvio ---------- */
app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (!mainWin && app.isReady()) createWindow(); });

app.whenReady().then(() => {
  if (!gotLock) return;
  registerAppProtocol();
  setupSession(session.defaultSession);
  setupMenu();
  createWindow();
  setupUpdates();
});
