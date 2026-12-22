'use strict';
// Prova dell'involucro desktop con Electron + Playwright (su Linux: xvfb-run -a npm test).
// Il Bluetooth vero non si può provare qui: l'evento select-bluetooth-device viene simulato dal main process.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { _electron: electron } = require('playwright-core');

const DESKTOP = path.join(__dirname, '..');
const electronPath = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rullo-test-'));
const userData = path.join(tmp, 'userdata');
const extra = process.platform === 'linux' ? ['--no-sandbox', '--enable-experimental-web-platform-features'] : [];
const results = [];
const step = (name, extraInfo) => { results.push(name); console.log('  ok  ' + name + (extraInfo ? '  → ' + extraInfo : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch() {
  return electron.launch({ executablePath: electronPath, args: [...extra, DESKTOP], env: { ...process.env, RULLO_USER_DATA: userData, RULLO_NO_UPDATE: '1' } });
}
const mainPage = async app => {
  const w = await app.firstWindow();
  await w.waitForLoadState('domcontentloaded');
  await w.waitForFunction(() => document.readyState === 'complete');
  return w;
};

(async () => {
  assert(fs.existsSync(path.join(DESKTOP, 'app', 'index.html')), 'manca app/index.html: esegui prima "node scripts/prepare.js"');
  const first = await launch();
  const page = await mainPage(first);
  const consoleMsgs = []; page.on('console', m => consoleMsgs.push(m.text())); page.on('pageerror', e => consoleMsgs.push('PAGEERROR ' + e.message));
  await page.reload(); await page.waitForFunction(() => document.readyState === 'complete');

  // 1. Caricamento da app://, contesto sicuro, flag desktop, niente service worker
  assert(page.url().startsWith('app://rullo/'), page.url());
  step('carica da app://rullo', page.url());
  const env = await page.evaluate(async () => ({
    secure: isSecureContext, origin: location.origin, flag: typeof window.rulloDesktop, keep: typeof (window.rulloDesktop || {}).keepAwake,
    sw: await navigator.serviceWorker.getRegistrations().then(r => r.length, () => 0) + (navigator.serviceWorker.controller ? 1 : 0), idb: !!window.indexedDB, ver: APP_VERSION, share: typeof navigator.share, platform: (window.rulloDesktop || {}).platform
  }));
  assert.strictEqual(env.secure, true); assert.strictEqual(env.origin, 'app://rullo');
  assert.strictEqual(env.flag, 'object'); assert.strictEqual(env.keep, 'function');
  assert.strictEqual(env.sw, 0, 'service worker registrato');
  step('contesto sicuro, window.rulloDesktop presente, nessun service worker', JSON.stringify(env));
  const installHidden = await page.evaluate(() => getComputedStyle(document.getElementById('pInstall')).display === 'none');
  assert(installHidden); step('pulsante "Installa come app" nascosto');
  const win = await first.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(x => !x.getParentWindow()); const p = w.webContents.getLastWebPreferences(); return { menu: w.isMenuBarVisible(), ci: p.contextIsolation, ni: p.nodeIntegration, sb: p.sandbox, min: w.getMinimumSize() }; });
  assert(win.ci === true && win.ni === false && win.sb === true, JSON.stringify(win)); assert(win.min[0] >= 400 && win.min[1] >= 500);
  step('contextIsolation/sandbox attivi, nodeIntegration spento, dimensione minima', JSON.stringify(win));

  // 2. File fuori dalla cartella e CSP
  const probes = await page.evaluate(async () => {
    const st = async u => { try { return (await fetch(u)).status; } catch (e) { return 'errore'; } };
    return { trav1: await st('app://rullo/../main.js'), trav2: await st('app://rullo/%2e%2e/main.js'), trav3: await st('app://rullo/..%2fpackage.json'), ok: await st('app://rullo/icon-192.png'), none: await st('app://rullo/non-esiste.js') };
  });
  assert.strictEqual(probes.ok, 200); assert.strictEqual(probes.none, 404);
  for (const k of ['trav1', 'trav2', 'trav3']) assert.strictEqual(probes[k], 404, k);
  step('path traversal respinto (404), file validi serviti', JSON.stringify(probes));
  const csp = consoleMsgs.filter(m => /Content Security Policy|PAGEERROR/.test(m));
  assert.deepStrictEqual(csp, [], csp.join('\n')); step('nessuna violazione CSP né errore di pagina all\'avvio');

  // 3. Primo avvio: suggerimento sul backup, una volta sola; storage persistente
  assert.strictEqual(await page.evaluate(() => store.get('desktopHint', false)), false);
  await page.click('#wGo');
  await page.evaluate(() => document.querySelectorAll('.guide').forEach(e => e.remove()));
  await page.waitForSelector('.sheet h2:has-text("Hai già dei dati?")', { timeout: 4000 });
  const hint = await page.innerText('.sheet'); assert(/Hai già allenamenti nell’app del browser\? Aprila, fai il backup dal Profilo, poi importalo qui\./.test(hint), hint);
  step('suggerimento "backup dal browser" mostrato al primo avvio');
  await page.click('#dhOk');
  const persisted = await page.evaluate(() => navigator.storage.persisted()); assert.strictEqual(persisted, true); step('storage persistente concesso');

  // 4. Selettore Bluetooth (evento simulato dal main process)
  await page.evaluate(() => { document.querySelectorAll('.sheet-wrap,.welcome').forEach(e => e.remove()); });
  const emit = devs => first.evaluate(({ BrowserWindow }, devs) => {
    global.__cbs = global.__cbs || [];
    const w = BrowserWindow.getAllWindows().find(x => !x.getParentWindow());
    let prevented = false;
    w.webContents.emit('select-bluetooth-device', { preventDefault() { prevented = true; } }, devs, id => global.__cbs.push(id));
    return prevented;
  }, devs);
  const cbs = () => first.evaluate(() => global.__cbs);
  const D = [{ deviceId: 'AA:01', deviceName: 'VR D100 1234' }];
  const pickerP = first.waitForEvent('window');
  assert.strictEqual(await emit(D), true);
  const pk = await pickerP; await pk.waitForLoadState('domcontentloaded');
  await pk.waitForSelector('#list button');
  assert((await pk.innerText('body')).includes('In ricerca…')); assert((await pk.innerText('body')).includes('Pedala qualche giro per svegliare il rullo e chiudi le altre app che lo usano.'));
  step('il selettore si apre (modale) con testo italiano e "In ricerca…"');
  const modal = await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getParentWindow()).map(w => w.isModal()));
  assert.deepStrictEqual(modal, [true]);
  await emit([...D, { deviceId: 'BB:02', deviceName: 'COROS PACE 3' }, { deviceId: 'CC:03', deviceName: '' }]);   // la ricerca prosegue: stessa finestra, lista aggiornata
  await pk.waitForFunction(() => document.querySelectorAll('#list button').length === 3);
  const names = await pk.$$eval('#list button', b => b.map(x => x.firstChild.textContent));
  assert.deepStrictEqual(names, ['COROS PACE 3', 'VR D100 1234', 'Dispositivo senza nome']);
  assert.strictEqual(await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getParentWindow()).length), 1);
  step('la lista si aggiorna senza aprire altre finestre', names.join(' | '));
  await pk.click('button[data-id="BB:02"]');
  await sleep(300);
  assert.deepStrictEqual(await cbs(), ['BB:02']); step('la scelta chiama la callback con il deviceId', 'BB:02');
  assert.strictEqual(await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  await sleep(500);
  const p2 = first.waitForEvent('window'); await emit(D); const pk2 = await p2; await pk2.waitForSelector('#cancel'); await pk2.click('#cancel'); await sleep(300);
  assert.deepStrictEqual(await cbs(), ['BB:02', '']); step('Annulla chiama la callback con stringa vuota');
  await sleep(500);
  const p3 = first.waitForEvent('window'); await emit(D); const pk3 = await p3; await pk3.waitForSelector('#cancel');
  await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.getParentWindow()).close()); await sleep(300);
  assert.deepStrictEqual(await cbs(), ['BB:02', '', '']); step('chiudere la finestra con la X equivale ad Annulla');

  // Tre dispositivi nella stessa sessione: il selettore si riapre per ciascuno
  for (const [i, id] of ['AA:01', 'BB:02', 'DD:04'].entries()) {
    await sleep(500);
    const w = first.waitForEvent('window'); await emit([{ deviceId: id, deviceName: 'Dispositivo ' + i }]); const p = await w; await p.waitForSelector('#list button'); await p.click('#list button'); await sleep(250);
  }
  assert.deepStrictEqual((await cbs()).slice(3), ['AA:01', 'BB:02', 'DD:04']); step('tre scelte consecutive (rullo, cardio, cadenza) nella stessa sessione');

  // Bluetooth assente/spento: requestDevice vero (qui non c'è adattatore) e messaggio dell'app
  const bt = await page.evaluate(async () => {
    if (!navigator.bluetooth) return 'navigator.bluetooth assente';
    try { await Promise.race([navigator.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] }), new Promise((_, r) => setTimeout(() => r(new Error('TIMEOUT')), 8000))]); return 'risolto'; } catch (e) { return e.name + ': ' + e.message; }
  });
  console.log('      requestDevice senza adattatore →', bt);
  for (const w of first.windows()) if (w !== page) await w.close().catch(() => { });
  await first.evaluate(() => { global.__cbs = []; });
  await page.evaluate(() => { document.querySelectorAll('.sheet-wrap').forEach(e => e.remove()); store.set('connectedOnce', true); showView('ride'); });
  const w4 = first.waitForEvent('window', { timeout: 4000 }).catch(() => null);
  await page.click('#devTrainer'); await sleep(2500);
  const closeP = await w4; if (closeP) { await sleep(300); await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.getParentWindow()).forEach(w => w.close())); await sleep(800); }
  const sheetTxt = await page.evaluate(() => (document.querySelector('.sheet-body') || {}).innerText || '');
  assert(/Il rullo non compare|Collegamento non riuscito|Bluetooth/i.test(sheetTxt), 'nessun messaggio comprensibile: ' + JSON.stringify(sheetTxt.slice(0, 100)));
  step('senza Bluetooth/adattatore l\'app mostra un messaggio (nessun blocco)', sheetTxt.split('\n')[0]);
  await page.evaluate(() => document.querySelectorAll('.sheet-wrap').forEach(e => e.remove()));

  // 5. Salvataggio file: finestra "Salva con nome" + "Mostra nella cartella"
  await first.evaluate(({ dialog, shell }, dir) => {
    global.__save = { opts: [], shown: [], msgs: [] };
    dialog.showSaveDialogSync = (_w, o) => { global.__save.opts.push(o); return dir + o.defaultPath.split(/[\\/]/).pop(); };
    dialog.showMessageBox = async (_w, o) => { global.__save.msgs.push(o); return { response: 0 }; };
    shell.showItemInFolder = p => global.__save.shown.push(p);
  }, tmp + path.sep);
  await page.evaluate(() => { shareFile(new Blob([new Uint8Array([14, 16, 0, 0, 1, 2, 3, 4])], { type: 'application/octet-stream' }), '2026-11-30_Prova.fit'); });
  await sleep(1500);
  let sv = await first.evaluate(() => global.__save);
  assert.strictEqual(sv.opts.length, 1); assert(sv.opts[0].defaultPath.endsWith('2026-11-30_Prova.fit'));
  assert.strictEqual(path.dirname(sv.opts[0].defaultPath), (await first.evaluate(({ app }) => app.getPath('downloads'))));
  assert(sv.opts[0].filters.some(f => f.extensions.includes('fit')));
  const fitFile = path.join(tmp, '2026-11-30_Prova.fit'); assert.deepStrictEqual([...fs.readFileSync(fitFile)], [14, 16, 0, 0, 1, 2, 3, 4]);
  assert.deepStrictEqual(sv.shown, [fitFile]); assert.strictEqual(sv.msgs[0].buttons[0], 'Mostra nella cartella');
  step('.FIT: finestra Salva con nome (cartella Download), file scritto, "Mostra nella cartella" chiamato');
  await page.evaluate(() => showView('profile'));
  await page.click('#pExport'); await sleep(1500);
  sv = await first.evaluate(() => global.__save); assert.strictEqual(sv.opts.length, 2);
  const bk = path.join(tmp, path.basename(sv.opts[1].defaultPath)); assert(/^backup_rullo_.*\.json$/.test(path.basename(bk)));
  assert.strictEqual(JSON.parse(fs.readFileSync(bk, 'utf8')).app, 'rullo'); step('backup .json passa dalla stessa finestra', path.basename(bk));
  // report per il coach: in desktop il PDF si salva dalla finestra "Salva con nome"
  await page.evaluate(async () => {
    const st = Core.expand([{ t: 'steady', d: 120, p: 0.5 }, { t: 'steady', d: 60, p: 1.0 }]); const D = { t: [], p: [], c: [], h: [], v: [], d: [], g: [], st: [] }; let t = 0;
    st.forEach((s, i) => { for (let k = 0; k < s.d; k++) { const g = Math.round(Core.stepTarget(s, 0, 150)); D.t.push(t++); D.p.push(g); D.c.push(90); D.h.push(null); D.v.push(30); D.d.push(t * 8); D.g.push(g); D.st.push(i); } });
    await persistSession({ id: 's-pdf', start: Date.now(), name: 'Prova PDF', ftp: 150, cadEst: false, data: D, events: [], steps: st.map(s => ({ label: s.label, d: s.d, a: s.a, b: s.b, abs: false, free: false })) });
    await openSession('s-pdf');
  });
  await page.waitForSelector('#shRep'); await page.click('#shRep'); await page.waitForSelector('.rp');
  assert.strictEqual((await page.innerText('#rpPrint')).trim(), 'Salva PDF');
  await page.click('#rpPrint'); await sleep(2500);
  sv = await first.evaluate(() => global.__save); const pdfOpt = sv.opts[sv.opts.length - 1];
  assert(/_report\.pdf$/.test(pdfOpt.defaultPath) && pdfOpt.filters[0].extensions[0] === 'pdf', JSON.stringify(pdfOpt));
  const pdfFile = path.join(tmp, path.basename(pdfOpt.defaultPath)); const pdfBytes = fs.readFileSync(pdfFile);
  assert(pdfBytes.slice(0, 5).toString() === '%PDF-' && pdfBytes.length > 5000, 'PDF non valido');
  step('report: «Salva PDF» scrive un PDF dalla finestra Salva con nome', `${path.basename(pdfFile)} ${pdfBytes.length} byte`);
  await page.evaluate(() => document.querySelectorAll('.sheet-wrap').forEach(e => e.remove()));
  // "Manda al coach": salvataggio dalla finestra Salva con nome e link nel browser predefinito
  await first.evaluate(({ shell }) => { global.__ext2 = []; shell.openExternal = async u => { global.__ext2.push(u); }; });
  await page.evaluate(() => openSession('s-pdf')); await page.waitForSelector('#shCoach'); await page.click('#shCoach'); await page.waitForSelector('#cbSave');
  const nSave = (await first.evaluate(() => global.__save)).opts.length;
  await page.click('#cbSave'); await sleep(1500);
  sv = await first.evaluate(() => global.__save);
  assert.strictEqual(sv.opts.length, nSave + 1); assert(/\.fit$/.test(sv.opts[nSave].defaultPath));
  await page.click('#cbCoros'); await page.click('#cbCp'); await sleep(600);
  assert.deepStrictEqual(await first.evaluate(() => global.__ext2), ['https://t.coros.com/', 'https://www.coachpeaking.com/']);
  assert.strictEqual(first.windows().length, 1);
  step('Manda al coach: .FIT dalla finestra Salva con nome, link COROS e CoachPeaking nel browser esterno');
  await page.evaluate(() => document.querySelectorAll('.sheet-wrap').forEach(e => e.remove()));
  // annullo il salvataggio: nessun file, nessun avviso
  await first.evaluate(({ dialog }) => { dialog.showSaveDialogSync = () => undefined; });
  await page.evaluate(() => { shareFile(new Blob(['x']), 'annullato.fit'); }); await sleep(800);
  assert(!fs.existsSync(path.join(tmp, 'annullato.fit'))); assert.strictEqual((await first.evaluate(() => global.__save)).msgs.length, 4); step('salvataggio annullato: nessun file');

  // 6. Schermo acceso (powerSaveBlocker)
  const active = () => first.evaluate(({ powerSaveBlocker }) => { const a = []; for (let id = 0; id < 40; id++) if (powerSaveBlocker.isStarted(id)) a.push(id); return a; });
  assert.deepStrictEqual(await active(), []);
  await page.evaluate(() => keepAwake(true)); await sleep(500);
  const on1 = await active(); assert.strictEqual(on1.length, 1, 'blocco non avviato');
  await page.evaluate(() => keepAwake(true)); await sleep(300); assert.deepStrictEqual(await active(), on1);
  await page.evaluate(() => keepAwake(false)); await sleep(500);
  assert.deepStrictEqual(await active(), []);
  step('keepAwake → powerSaveBlocker (schermo acceso) avviato una volta e rilasciato a fine allenamento');

  // 6b. Finestra mini: piccola, in primo piano, poi torna com'era
  const winInfo = () => first.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { b: w.getBounds(), top: w.isAlwaysOnTop(), min: w.getMinimumSize() }; });
  const before = await winInfo();
  assert.strictEqual(await page.evaluate(() => !document.getElementById('bMini').hidden), true, 'pulsante Mini nascosto');
  await page.evaluate(() => { document.getElementById('sheets').innerHTML = ''; document.querySelectorAll('.overlay,.report-ov').forEach(e => e.remove()); showView('ride'); });
  await page.click('#bMini'); await sleep(800);
  const small = await winInfo();
  assert(small.top && small.b.width <= 360 && small.b.height <= 250, JSON.stringify(small));
  assert.strictEqual(await page.evaluate(() => [...document.body.children].filter(e => getComputedStyle(e).display !== 'none').map(e => e.id).join()), 'mini');
  await page.click('[data-m=close]'); await sleep(800);
  const after = await winInfo();
  assert(!after.top && after.b.width === before.b.width && after.b.height === before.b.height && after.min[0] === before.min[0], JSON.stringify({ before, after }));
  assert(await page.isVisible('#pw'));
  step('finestra mini: si rimpicciolisce in primo piano e torna alla dimensione di prima', `${small.b.width}x${small.b.height} → ${after.b.width}x${after.b.height}`);

  // 7. Link esterni e navigazione
  await first.evaluate(({ shell }) => { global.__ext = []; shell.openExternal = async u => { global.__ext.push(u); }; });
  await page.evaluate(() => { window.open('https://example.com/a'); });
  await page.evaluate(() => { location.href = 'https://example.org/b'; }).catch(() => { }); await sleep(800);
  await page.evaluate(() => { window.open('file:///etc/passwd'); window.open('javascript:alert(1)'); }); await sleep(300);
  assert.deepStrictEqual(await first.evaluate(() => global.__ext), ['https://example.com/a', 'https://example.org/b']);
  assert(page.url().startsWith('app://rullo/')); assert.strictEqual(first.windows().length, 1);
  step('link esterni nel browser predefinito, nessuna navigazione fuori da app://, file:// e javascript: ignorati');

  // 8. Chiusura con allenamento in corso
  await page.mouse.click(400, 300);
  await page.evaluate(() => { R.state = 'running'; });
  await first.evaluate(({ dialog }) => { global.__asked = 0; dialog.showMessageBoxSync = () => { global.__asked++; return 0; }; });
  await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await sleep(1200);
  assert.strictEqual(await first.evaluate(() => global.__asked), 1); assert.strictEqual(first.windows().length, 1);
  step('allenamento in corso: la chiusura chiede conferma e "Resta" mantiene la finestra');

  // 9. Dimensione ricordata + riapertura: dati ancora presenti, suggerimento non ripetuto
  await first.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  await page.evaluate(() => { R.state = 'idle'; });
  await first.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setBounds({ x: 40, y: 40, width: 900, height: 700 }); });
  await sleep(700);
  const closed = new Promise(r => first.process().once('exit', r));
  await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await Promise.race([closed, sleep(5000)]);
  assert(fs.existsSync(path.join(userData, 'window-state.json')), 'stato finestra non salvato');

  const second = await launch();
  const p = await mainPage(second);
  const b = await second.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  assert(Math.abs(b.width - 900) <= 40 && Math.abs(b.height - 700) <= 40, JSON.stringify(b)); step('dimensione finestra ricordata', `${b.width}x${b.height}`);
  assert.strictEqual(await p.evaluate(() => store.get('welcomed', false)), true); assert.strictEqual(await p.evaluate(() => store.get('connectedOnce', false)), true);
  await sleep(1500); assert.strictEqual(await p.locator('.sheet h2:has-text("Hai già dei dati?")').count(), 0);
  step('riaprendo: i dati restano e il suggerimento non ricompare');

  // 10. Una sola istanza
  const code = await new Promise(res => {
    const c = spawn(electronPath, [...extra, DESKTOP], { env: { ...process.env, RULLO_USER_DATA: userData, RULLO_NO_UPDATE: '1' }, stdio: 'ignore' });
    const t = setTimeout(() => { c.kill(); res('ancora attiva'); }, 12000); c.on('exit', cd => { clearTimeout(t); res(cd); });
  });
  assert.notStrictEqual(code, 'ancora attiva'); assert.strictEqual(second.windows().length, 1);
  step('una seconda copia non si apre (istanza unica)');
  await second.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\ndesktop.test.js: ${results.length} controlli superati`);
})().catch(e => { console.error('\nFALLITA:', e && e.stack || e); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (x) { } process.exit(1); });
