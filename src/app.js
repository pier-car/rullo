/* ===================== APP ===================== */
'use strict';
/* ================= PERSONALIZZA QUI =================
   Puoi modificare questi testi anche da GitHub (icona matita sul file).
   name: il suo nome. message: il tuo messaggio (puoi andare a capo).
   birthday: giorno del compleanno in formato MM-GG; quel giorno compare birthdayMessage. */
const WELCOME = {
  name: '',
  message: `Questa l’ho fatta per te.
Niente abbonamenti: solo i tuoi allenamenti, i tuoi dati e quelli del tuo coach.
Collega il rullo, scegli cosa fare e pedala. Al resto pensa lei.`,
  signature: 'Pier',
  birthday: '12-18',
  birthdayMessage: `Buon compleanno!
Oggi l’allenamento migliore è quello che hai voglia di fare.`
};
/* ==================================================== */
/* ============ COLLEGAMENTO A STRAVA (per CoachPeaking) ============
   Serve per mandare in automatico l'allenamento al coach. Lascia vuoto per disattivarlo.
   workerUrl: indirizzo del servizio su Cloudflare (vedi STRAVA_SETUP.md)
   clientId:  l'ID dell'app Strava creata dall'atleta */
const STRAVA = { workerUrl: '', clientId: '' };
/* ================================================================ */
/* ============ INDIRIZZI PER "MANDA AL COACH" ============
   corosHub: accesso al Training Hub di COROS (di lì si importa il file .fit)
   coachPeaking: sito di CoachPeaking, dove il coach vede le attività */
/* Sorpresa di compleanno (18 dicembre, solo con l'allenamento del coach da 2 ore e 22 con 4 salite).
   BDAY_MSG: dedica facoltativa che compare a fine allenamento, per esempio 'Tanti auguri! Ti voglio bene.' */
const BDAY_MSG = 'Brava amore, che bell’allenamento! Tanti auguri ❤️';
const COACH_LINKS = { corosHub: 'https://t.coros.com/', coachPeaking: 'https://www.coachpeaking.com/', stravaUpload: 'https://www.strava.com/upload/select' };
/* ======================================================== */
const APP_VERSION = '2.20';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NF = d => new Intl.NumberFormat('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const nf = [NF(0), NF(1), NF(2)];
const fmt = (v, d = 0) => (v == null || !isFinite(v)) ? '–' : nf[d].format(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function fmtDur(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
function fmtMin(s) {
  const m = Math.round((s || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}′` : `${m}′`;
}
const fmtDate = ms => new Date(ms).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
const uid = p => p + Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(p === 'n' ? 16 : 3))].map(b => b.toString(36).padStart(2, '0')).join('');

const store = {
  get(k, d) { try { const v = localStorage.getItem('rl.' + k); return v == null ? d : JSON.parse(v) ?? d; } catch (e) { return d; } },
  set(k, v) {
    try { localStorage.setItem('rl.' + k, JSON.stringify(v)); return true; }
    catch (e) {
      const now = Date.now();   // l'avviso non si ripete a ogni salvataggio automatico
      if (now - (store._warned || 0) > 300000) { store._warned = now; toast('Spazio pieno sul telefono: esporta un backup dal Profilo e cancella gli allenamenti più vecchi.'); }
      return false;
    }
  },
  del(k) { try { localStorage.removeItem('rl.' + k); } catch (e) { } }
};

/* ---------- Registro diagnostico ---------- */
const LOG = store.get('log', []);
function logEvent(tag, msg) {
  LOG.push(`${new Date().toISOString().slice(5, 19).replace('T', ' ')} [${tag}] ${msg}`);
  if (LOG.length > 300) LOG.splice(0, LOG.length - 300);
  clearTimeout(logEvent._t);
  logEvent._t = setTimeout(() => { try { localStorage.setItem('rl.log', JSON.stringify(LOG)); } catch (e) { } }, 1500);
}
const flushLog = () => { try { localStorage.setItem('rl.log', JSON.stringify(LOG)); } catch (e) { } };
window.addEventListener('pagehide', flushLog);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushLog(); });
window.addEventListener('error', e => logEvent('errore', `${e.message} @${e.lineno || '?'}`));
window.addEventListener('unhandledrejection', e => logEvent('errore', 'promise: ' + ((e.reason && e.reason.message) || e.reason)));

/* ---------- Archivio allenamenti: IndexedDB (capiente), con ripiego su localStorage ---------- */
const db = (() => {
  let opening = null;
  const open = () => opening || (opening = new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('IndexedDB assente'));
    const rq = indexedDB.open('rullo', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
    rq.onsuccess = () => { const d = rq.result; d.onclose = () => { opening = null; }; d.onversionchange = () => { d.close(); opening = null; }; res(d); };
    rq.onerror = () => rej(rq.error || new Error('apertura fallita'));
    rq.onblocked = () => rej(new Error('archivio bloccato'));
  }).catch(e => { opening = null; throw e; }));
  const once = async (mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction('kv', mode);
      const r = fn(t.objectStore('kv'));
      t.oncomplete = () => res(r ? r.result : undefined);
      t.onerror = t.onabort = () => rej(t.error || new Error('transazione fallita'));
    });
  };
  // su iPhone il collegamento all'archivio può cadere mentre l'app è in secondo piano: si riapre e si riprova una volta
  const tx = async (mode, fn) => {
    try { return await once(mode, fn); }
    catch (e) { if (e && e.name === 'QuotaExceededError') throw e; opening = null; return once(mode, fn); }
  };
  return {
    usingIdb: true,
    async get(k) {
      try { const v = await tx('readonly', s => s.get(k)); if (v !== undefined) return v; }
      catch (e) { logEvent('archivio', 'lettura: ' + e.message); }
      return store.get(k, null);
    },
    async set(k, v) {
      try { await tx('readwrite', s => s.put(v, k)); this.usingIdb = true; return true; }
      catch (e) { this.usingIdb = false; logEvent('archivio', 'scrittura: ' + e.message); return store.set(k, v); }
    },
    async del(k) {
      try { await tx('readwrite', s => s.delete(k)); } catch (e) { logEvent('archivio', 'cancellazione: ' + e.message); }
      store.del(k);
    },
    async keys() { try { return await tx('readonly', s => s.getAllKeys()) || []; } catch (e) { return []; } }
  };
})();
// sposta in IndexedDB gli allenamenti salvati dalle versioni precedenti
async function migrateSessions() {
  for (const s of store.get('sessions', [])) {
    const old = store.get('s.' + s.id, null);
    if (!old) continue;
    let ok = false;
    try { ok = (await db.set('s.' + s.id, old)) && !!(await db.get('s.' + s.id)) && db.usingIdb; } catch (e) { }
    if (ok) { try { localStorage.removeItem('rl.s.' + s.id); } catch (e) { } }
  }
}
// Un allenamento può essere nell'archivio ma non nell'elenco (spazio finito, app chiusa a metà del salvataggio): si rimette.
async function reconcileSessions() {
  const have = new Set(store.get('sessions', []).map(s => 's.' + s.id));
  for (const k of await db.keys()) {
    if (typeof k !== 'string' || !k.startsWith('s.') || have.has(k)) continue;
    const sess = Core.cleanSession(await db.get(k));
    if (!sess || 's.' + sess.id !== k) continue;
    addToIndex(sess);
    logEvent('archivio', 'rimesso nello Storico: ' + sess.id);
  }
  if (!$('v-history').hidden) renderHistory();
}

/* ---------- Stato ---------- */
// cadRing: denti della corona usata sul rullo; cadK: fattore tarato (rpm per km/h), null = calcolato dalla corona
const DEFAULT_PROFILE = { name: '', ftp: 150, weight: 60, hrMax: 190, sound: true, voice: true, cheer: true, voiceName: '', voiceRate: 1, watchBridge: false, coachPhone: '', coachEmail: '', hrWarnOff: false, endMsg: '', cadEst: true, cadRing: 34, cadK: null, festa: true };
const S = {
  profile: Core.cleanProfile(store.get('profile', {}), DEFAULT_PROFILE),
  custom: [].concat(store.get('workouts', [])).filter(w => w && w.id && Array.isArray(w.blocks)),
  trainer: null, trainerState: 'off', hr: null, hrState: 'off', cadDev: null, cadState: 'off',
  live: { power: null, cad: null, speed: null, hr: null, trainerHr: null, lastData: 0, lastHr: 0, lastCad: 0, lastTHr: 0, buf: [], sensorCad: null, lastSensor: 0 }
};
const R = {
  state: 'idle', wk: null, mode: 'erg', ergW: 120, intensity: 100, offset: 0, grade: 0, gear: 6,
  ms: 0, sec: 0, lastTick: performance.now(), data: null, start: 0, dist: 0, stepIdx: -1,
  sent: null, retryAt: 0, saving: false, rescue: false, rescueWhy: null, resume: null, lowCad: 0, highCad: 0, wkDone: false, rampFtp: null, rampLow: 0, banner: null, events: null, pauseT: 0, hrAsked: false, cue: null, track: null
};

/* ---------- Allenamenti pronti ---------- */
const W = (t, d, a, b, x = {}) => Object.assign({ t, d }, t === 'ramp' ? { p0: a, p1: b } : t === 'steady' ? { p: a } : {}, x);
const WARM = W('ramp', 600, 0.45, 0.75, { label: 'Riscaldamento' });
const COOL = W('ramp', 300, 0.6, 0.4, { label: 'Defaticamento' });
// Test FTP a rampa (protocollo classico): 5' di riscaldamento fino a 100 W, poi +20 W ogni minuto fino allo sfinimento.
// FTP stimata = 75% del miglior minuto. Fine automatica: cadenza sotto 55 rpm (o potenza sotto il 60% se la cadenza
// non è misurata) per 8 secondi di fila.
const RAMP = { warm: 300, start: 100, inc: 20, n: 27, k: 0.75, cadMin: 55, failSec: 8 };
const PRESETS = [
  { id: 'p-z2', name: 'Fondo aerobico', desc: 'La base del triathlon: ritmo a cui riesci a parlare. Tieni la cadenza tra 85 e 95.',
    blocks: [W('ramp', 600, 0.45, 0.65, { label: 'Riscaldamento' }), W('steady', 1800, 0.68, null, { cad: 90 }), W('ramp', 300, 0.6, 0.45, { label: 'Defaticamento' })] },
  { id: 'p-cad', name: 'Agilità di pedalata', desc: 'Fondo con allunghi ad alta cadenza: pedalata più rotonda ed economica.',
    blocks: [W('ramp', 480, 0.45, 0.65, { label: 'Riscaldamento' }), { t: 'int', n: 6, d1: 60, p1: 0.7, cad1: 105, d2: 120, p2: 0.62, cad2: 90 }, W('steady', 360, 0.65), W('ramp', 300, 0.6, 0.45, { label: 'Defaticamento' })] },
  { id: 'p-ss', name: 'Sweet spot 3×10′', desc: 'Intensità alta ma sostenibile: il miglior rapporto fatica/beneficio per la bici.',
    blocks: [WARM, { t: 'int', n: 3, d1: 600, p1: 0.9, d2: 300, p2: 0.55 }, COOL] },
  { id: 'p-thr', name: 'Soglia 4×6′', desc: 'Ripetute alla FTP: alzano la potenza che riesci a tenere a lungo.',
    blocks: [WARM, W('steady', 120, 0.55), { t: 'int', n: 4, d1: 360, p1: 1.0, d2: 180, p2: 0.5 }, COOL] },
  { id: 'p-vo2', name: 'VO2max 5×3′', desc: 'Ripetute dure e brevi. Recupero pieno, cadenza alta.',
    blocks: [WARM, W('steady', 180, 0.55), { t: 'int', n: 5, d1: 180, p1: 1.15, d2: 180, p2: 0.5, cad1: 95 }, COOL] },
  { id: 'p-brick', name: 'Brick: bici prima della corsa', desc: 'Ultimi 10 minuti a ritmo gara, poi scendi e corri subito per abituare le gambe al cambio.',
    blocks: [W('ramp', 600, 0.45, 0.7, { label: 'Riscaldamento' }), W('steady', 1200, 0.7), W('steady', 600, 0.85, null, { label: 'Ritmo gara', cad: 90 }), W('steady', 120, 0.5, null, { label: 'Sciolta, poi corsa' })] },
  { id: 'p-rec', name: 'Recupero attivo', desc: 'Gambe che girano senza fatica, il giorno dopo un allenamento duro.',
    blocks: [W('steady', 1800, 0.5, null, { cad: 90, label: 'Recupero' })] },
  { id: 'p-ramp', name: 'Test FTP a rampa', rampTest: true,
    desc: '5′ di riscaldamento, poi da 100 W +20 W ogni minuto finché non riesci più a tenere la pedalata. La FTP stimata è il 75% del miglior minuto.',
    blocks: [W('ramp', RAMP.warm, 60, RAMP.start, { abs: true, label: 'Riscaldamento' })]
      .concat(Array.from({ length: RAMP.n }, (_, i) => W('steady', 60, RAMP.start + i * RAMP.inc, null, { abs: true, label: `Gradino ${RAMP.start + i * RAMP.inc} W` }))) }
];
const allWorkouts = () => S.custom.concat(PRESETS);
const findWorkout = id => allWorkouts().find(w => w.id === id);

/* ---------- Audio e schermo ---------- */
let actx = null, wakeLock = null;
function wakeAudio() { if (actx.state !== 'running') { const p = actx.resume(); if (p && p.catch) p.catch(() => { }); } }
function unlockAudio() {
  try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); wakeAudio(); } catch (e) { }
}
function beep(freq = 880, dur = 0.12) {
  if (!S.profile.sound || !actx) return;
  try {
    wakeAudio();   // dopo una telefonata l'audio resta in sospeso
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = freq; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.4, actx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + dur + 0.02);
  } catch (e) { }
}
// Voce italiana (se il telefono ce l'ha): guida l'allenamento a parole. Non blocca nulla se manca.
let lastUtter = null, busyUntil = 0;   // la frase resta in memoria: su Chrome per Android altrimenti può restare muta
function itVoices() { try { return (window.speechSynthesis.getVoices() || []).filter(x => /^it([-_]|$)/i.test(x.lang || '')); } catch (e) { return []; } }
function itVoice() { try { return Core.pickVoice(window.speechSynthesis.getVoices(), S.profile.voiceName); } catch (e) { return null; } }
// pri: 'high' interrompe quel che sta dicendo (cambio blocco); 'low' (default) viene saltata se sta ancora parlando, così le frasi non si accavallano né si tagliano.
// Restituisce true se la frase è partita.
let sayT = null;
// Le voci via internet (quelle naturali di Edge) partono in ritardo: lo si misura a ogni frase, per anticipare «Tra dieci secondi».
let voiceLag = null;
function voiceLead() {   // secondi di anticipo: ritardo della voce più il tempo di dire «tra dieci secondi»
  const v = itVoice(), online = !!v && v.localService === false;
  const lag = Math.max(online ? 800 : 0, voiceLag ?? (online ? 1500 : 300));
  return Math.round((lag + 1200 / clamp(+S.profile.voiceRate || 1, 0.7, 1.3)) / 1000);
}
function say(text, pri, force) {
  if ((!S.profile.voice && !force) || !text) return false;
  try {
    const ss = window.speechSynthesis; if (!ss) return false;
    const now = performance.now();
    // a volte il browser resta fermo su «sto parlando» anche a frase finita: dopo 6 secondi di troppo si sblocca
    const stuck = ss.speaking && busyUntil && now > busyUntil + 6000;
    if (pri !== 'high' && !stuck && (now < busyUntil || ss.speaking)) return false;
    const u = new SpeechSynthesisUtterance(Core.sayText(text)); u.lang = 'it-IT'; u.volume = 1; u.pitch = 1;
    u.rate = Math.max(0.7, Math.min(1.3, +S.profile.voiceRate || 1));
    const v = itVoice(); if (v) { u.voice = v; u.lang = v.lang; }
    lastUtter = u; busyUntil = now + Math.max(1500, text.length * 75 / u.rate);
    u.onstart = () => {
      const lag = clamp(performance.now() - now, 0, 4000), first = voiceLag == null;
      voiceLag = first ? lag : voiceLag * 0.6 + lag * 0.4;
      if (first) logEvent('voce', `${v ? v.name : 'predefinita'}: parte dopo ${Math.round(lag)} ms`);
    };
    u.onend = () => { if (lastUtter === u) busyUntil = Math.min(busyUntil, performance.now() + 300); };
    clearTimeout(sayT);
    if (ss.paused) ss.resume();
    if (ss.speaking || ss.pending) {
      ss.cancel();   // subito dopo cancel() Chrome e Safari possono perdere la frase nuova: un attimo di respiro
      sayT = setTimeout(() => { try { ss.speak(u); } catch (e) { } }, 80);
    } else ss.speak(u);
    return true;
  } catch (e) { return false; }
}
function hush() { clearTimeout(sayT); busyUntil = 0; try { window.speechSynthesis.cancel(); } catch (e) { } }
function setVoice(on) {
  S.profile.voice = on; store.set('profile', S.profile);
  if (!on) hush(); else { unlockVoice(); say('Voce accesa.', 'high'); }
  toast(on ? 'Voce accesa' : 'Voce spenta'); renderVoiceBtn();
}
function renderVoiceBtn() { const b = $('bVoice'), on = S.profile.voice !== false; b.setAttribute('aria-pressed', on); b.title = on ? 'Voce accesa: tocca per spegnerla' : 'Voce spenta: tocca per accenderla'; }
// Sblocca la voce con il tocco su Avvia (iPhone e Android la permettono solo dopo un tocco)
function unlockVoice() {
  try { const ss = window.speechSynthesis; if (!ss) return; ss.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; lastUtter = u; ss.speak(u); } catch (e) { }
}
async function keepAwake(on) {
  if (window.rulloDesktop) { try { window.rulloDesktop.keepAwake(on); } catch (e) { } }   // app per computer: lo schermo lo tiene acceso il programma
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { }
}
document.addEventListener('visibilitychange', () => { if (R.state === 'idle') return; if (document.visibilityState === 'visible') { keepAwake(true); unlockAudio(); } else autosave(); });
window.addEventListener('pagehide', () => { if (R.state !== 'idle') autosave(); });

/* ---------- Dispositivi ---------- */
const U = Core.UUID;
// Parte comune a rullo, cardio e sensore di cadenza: scelta, collegamento, ricollegamento.
// Regole: un solo giro di tentativi alla volta; un oggetto chiuso non parla più (il browser riusa lo stesso
// dispositivo, quindi un vecchio collegamento rimasto in ascolto manderebbe dati doppi o spegnerebbe quello nuovo).
class BleDevice {
  constructor(cb) { this.cb = cb; this.userClose = false; this.retrying = false; this.ready = false; this.subs = []; }
  async connect() {
    this.dev = await navigator.bluetooth.requestDevice(this.request);
    this.name = this.dev.name || this.defName;
    if (this.tag) logEvent(this.tag, 'scelto ' + this.name);
    this._disc = () => this.onDisc();
    this.dev.addEventListener('gattserverdisconnected', this._disc);
    this.cb.state('connecting');
    try { await this.open(); this.ready = true; }
    catch (e) { this.dispose(); throw e; }      // niente ricollegamenti «fantasma» dopo un primo tentativo fallito
    if (!this.dev.gatt || this.dev.gatt.connected === false) this.onDisc();
  }
  async open() {
    this.unlisten();
    const srv = await this.dev.gatt.connect();
    if (this.userClose) { try { this.dev.gatt.disconnect(); } catch (e) { } throw new Error('collegamento chiuso'); }
    await this.setup(srv);
    if (this.userClose) throw new Error('collegamento chiuso');
    this.cb.state('on');
  }
  listen(ch, fn) {
    const h = e => { if (!this.userClose) fn(e); };
    ch.addEventListener('characteristicvaluechanged', h); this.subs.push([ch, h]);
  }
  unlisten() { this.subs.forEach(([ch, h]) => { try { ch.removeEventListener('characteristicvaluechanged', h); } catch (e) { } }); this.subs = []; }
  lost() { }
  async onDisc() {
    if (this.userClose || !this.ready || this.retrying) return;
    this.retrying = true; this.lost();
    this.cb.state('reconnecting');
    const waits = this.waits.slice();
    // durante un allenamento si insiste più a lungo (fino a una decina di minuti): magari è saltata la spina
    for (let k = 0; k < waits.length || (R.state !== 'idle' && k < waits.length + 30); k++) {
      await sleep((k < waits.length ? waits[k] : 20) * 1000);
      if (this.userClose) return;
      try { await this.open(); this.retrying = false; if (this.cb.reconnected) this.cb.reconnected(); return; }
      catch (e) { if (this.userClose) return; }
    }
    this.gone(); this.dispose(); this.cb.state('off');
  }
  gone() { }
  dispose() {
    this.userClose = true; this.unlisten();
    try { this.dev.removeEventListener('gattserverdisconnected', this._disc); } catch (e) { }
    try { this.dev.gatt.disconnect(); } catch (e) { }
  }
  disconnect() { this.dispose(); this.cb.state('off'); }
}

class BleTrainer extends BleDevice {
  constructor(cb) {
    super(cb); this.q = Promise.resolve(); this.canControl = false; this.next = null; this.pumping = false; this.range = null; this.features = null;
    this.name = this.defName = 'Rullo'; this.tag = 'rullo'; this.waits = [1, 2, 3, 5, 5, 8, 8, 10, 15, 15];
    this.request = { filters: [{ services: [U.ftms] }, { services: [U.cps] }], optionalServices: [U.ftms, U.cps, U.hrs] };
  }
  async setup(srv) {
    let svc = null;
    try { svc = await srv.getPrimaryService(U.ftms); } catch (e) { }
    if (svc) {
      const bd = await svc.getCharacteristic(U.bikeData);
      this.st = { n: 0, cadFlag: 0, cadNz: 0, t0: 0, rep: 0 };
      this.listen(bd, e => {
        const dv = e.target.value, r = Core.parseIndoorBikeData(dv);
        this.noteFrame(dv, r);
        this.cb.data(r);
      });
      await bd.startNotifications();
      try { this.features = Core.parseFeatures(await (await svc.getCharacteristic(U.feature)).readValue()); } catch (e) { }
      try { this.range = Core.parsePowerRange(await (await svc.getCharacteristic(U.powerRange)).readValue()); } catch (e) { }
      try {
        this.cp = await svc.getCharacteristic(U.control);
        this.listen(this.cp, e => this.onResp(e.target.value));
        await this.cp.startNotifications();
        await this.write(Core.cmd.requestControl());
        await this.write(Core.cmd.start()).catch(() => { });
        this.canControl = true;
      } catch (e) { this.canControl = false; logEvent('rullo', 'controllo negato: ' + e.message + (e.code ? ' cod.' + e.code : '')); toast('Il rullo invia i dati ma non accetta comandi: ' + e.message); }
      // alcuni rulli mandano la cadenza solo nel servizio di potenza: lo ascolto in più, solo per la cadenza
      try {
        const cs = await srv.getPrimaryService(U.cps);
        const ch = await cs.getCharacteristic(U.cpsMeas);
        const parse = Core.makeCpsParser();
        let first = true;
        this.listen(ch, e => {
          const r = parse(e.target.value, performance.now());
          if (first) { first = false; logEvent('rullo', `servizio potenza (CPS) presente: flag 0x${e.target.value.getUint16(0, true).toString(16)}, cadenza ${r.cadence != null ? 'sì' : 'no'}`); }
          if (r.cadence != null) this.cb.cad2(r.cadence);
        });
        await ch.startNotifications();
        this.hasCps = true;
      } catch (e) { this.hasCps = false; }
    } else {
      const cs = await srv.getPrimaryService(U.cps);
      const ch = await cs.getCharacteristic(U.cpsMeas);
      const parse = Core.makeCpsParser();
      this.listen(ch, e => this.cb.data(parse(e.target.value, performance.now())));
      await ch.startNotifications();
      this.canControl = false;
    }
    try { const all = await srv.getPrimaryServices(); logEvent('rullo', 'servizi: ' + all.map(x => x.uuid.slice(4, 8)).join(', ')); } catch (e) { logEvent('rullo', 'servizi non leggibili: ' + e.message); }
    logEvent('rullo', `collegato (${svc ? 'FTMS' : 'solo potenza'}), controllo ${this.canControl ? 'sì' : 'no'}, funzioni ${JSON.stringify(this.features)}, potenza ${JSON.stringify(this.range)}`);
  }
  // statistiche dei pacchetti FTMS: servono a capire se il rullo manda la cadenza
  noteFrame(dv, r) {
    const st = this.st; if (!st) return;
    const now = performance.now(); st.n++;
    if (st.n === 1) {
      st.t0 = now;
      logEvent('rullo', `primo pacchetto dati: ${[...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)].map(b => b.toString(16).padStart(2, '0')).join(' ')}`);
    }
    if (dv.byteLength >= 2 && (dv.getUint16(0, true) & 4)) st.cadFlag++;
    if (r.cadence > 0) st.cadNz++;
    const mins = (now - st.t0) / 60000;
    if (st.rep === 0 && mins >= 1 || st.rep === 1 && mins >= 10) {
      st.rep++;
      logEvent('rullo', `dopo ${Math.round(mins)} min: ${st.n} pacchetti, con campo cadenza ${st.cadFlag}, cadenza > 0 ${st.cadNz}`);
    }
  }
  // un comando alla volta; se la scrittura resta appesa (succede quando il segnale va e viene) dopo 4 s si passa oltre
  write(bytes) {
    const run = async () => {
      const cp = this.cp;
      if (!cp) throw new Error('nessun canale di controllo');
      let done, t1, t2;
      const answer = new Promise(res => { done = res; });
      const mine = this.pending = { op: bytes[0], done };
      try {
        await Promise.race([
          cp.writeValueWithResponse ? cp.writeValueWithResponse(bytes) : cp.writeValue(bytes),
          new Promise((_, rej) => { t2 = setTimeout(() => rej(new Error('nessuna risposta dal rullo')), 4000); })
        ]);
        t1 = setTimeout(() => done(null), 1500);
        const r = await answer;
        if (r && r.result !== 1) { const err = new Error('comando rifiutato'); err.code = r.result; throw err; }
        return r;
      } finally { clearTimeout(t1); clearTimeout(t2); if (this.pending === mine) this.pending = null; }
    };
    const p = this.q.then(run, run);
    this.q = p.catch(() => { });
    return p;
  }
  onResp(dv) {
    if (dv.byteLength < 3 || dv.getUint8(0) !== 0x80 || !this.pending) return;
    if (dv.getUint8(1) === this.pending.op) this.pending.done({ op: dv.getUint8(1), result: dv.getUint8(2) });
  }
  send(bytes) {
    this.next = bytes;
    if (this.pumping) return;
    this.pumping = true;
    (async () => {
      while (this.next) {
        const b = this.next; this.next = null;
        try { await this.write(b); this.fails = 0; }
        catch (e) {
          this.fails = (this.fails || 0) + 1;
          if (this.fails <= 3 || this.fails % 20 === 0) logEvent('rullo', `comando 0x${b[0].toString(16)} fallito: ${e.message}${e.code ? ' cod.' + e.code : ''}${this.fails > 1 ? ` (${this.fails} di fila)` : ''}`);
          let ok = false;
          if (e.code === 5) { try { await this.write(Core.cmd.requestControl()); await this.write(b); ok = true; this.fails = 0; } catch (_) { } }
          // 2 = non supportato, 3 = valore non valido: ripetere non serve. Negli altri casi si riprova tra poco,
          // altrimenti il rullo resterebbe sui watt vecchi fino al blocco successivo.
          if (!ok && !this.next && e.code !== 2 && e.code !== 3 && this.cb.retry) this.cb.retry();
        }
      }
      this.pumping = false;
    })();
  }
  setPower(w) {
    if (!this.canControl) return;
    const g = this.range;
    if (g && g.max > 0) w = Math.max(g.min || 0, Math.min(g.max, w));   // fuori dai limiti il rullo rifiuta il comando e resta su quello vecchio
    this.send(Core.cmd.targetPower(w));
  }
  setSim(g) { if (this.canControl) this.send(Core.cmd.sim(g)); }
  lost() { this.canControl = false; this.cp = null; this.next = null; logEvent('rullo', 'connessione caduta'); }
  gone() {
    logEvent('rullo', 'riconnessione non riuscita');
    toast('Connessione al rullo persa. Tocca “Rullo” per ricollegarlo: l’allenamento continua a registrare.');
    if (R.state !== 'idle') say('Rullo non trovato. Ricollegalo dallo schermo.', 'high');
  }
}

class BleHr extends BleDevice {
  constructor(cb) { super(cb); this.defName = 'Cardio'; this.waits = [1, 2, 4, 8, 10, 15]; this.request = { filters: [{ services: [U.hrs] }] }; }
  async setup(srv) {
    const ch = await (await srv.getPrimaryService(U.hrs)).getCharacteristic(U.hrMeas);
    this.listen(ch, e => { const v = Core.parseHeartRate(e.target.value); if (v) this.cb.hr(v); });
    await ch.startNotifications();
  }
  lost() { logEvent('cardio', 'connessione caduta'); }
}

class BleCad extends BleDevice {
  constructor(cb) { super(cb); this.defName = 'Sensore cadenza'; this.waits = [1, 2, 4, 8, 10, 15]; this.request = { filters: [{ services: [U.csc] }] }; }
  async setup(srv) {
    const ch = await (await srv.getPrimaryService(U.csc)).getCharacteristic(U.cscMeas);
    const parse = Core.makeCscParser();
    let first = true;
    this.listen(ch, e => {
      const r = parse(e.target.value, performance.now());
      if (first) { first = false; logEvent('cadenza', `sensore: flag 0x${e.target.value.getUint8(0).toString(16)}, giri pedivella ${r.cadence != null ? 'sì' : 'no'}`); }
      if (r.cadence != null) this.cb.cad(r.cadence);
    });
    await ch.startNotifications();
  }
  lost() { logEvent('cadenza', 'sensore: connessione caduta'); }
}

class DemoTrainer {
  constructor(cb) { this.cb = cb; this.canControl = true; this.name = 'Demo'; this.mode = 'sim'; this.tw = 0; this.g = 0; this.p = 0; this.hr = 92; this.range = { min: 0, max: 600, inc: 1 }; this.features = { power: true, sim: true }; this.isDemo = true; }
  async connect() { this.cb.state('on'); this.iv = setInterval(() => this.tick(), 500); }
  setPower(w) { this.mode = 'erg'; this.tw = w; }
  setSim(g) { this.mode = 'sim'; this.g = g; }
  powerAt(v, grade) { const m = (S.profile.weight || 60) + 9, vs = v / 3.6; return Math.max(0, (0.004 * m * 9.81 + m * 9.81 * grade / 100 + 0.5 * 1.2 * 0.32 * vs * vs) * vs / 0.97); }
  speedFor(p) { let lo = 0, hi = 80; for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (this.powerAt(mid, 0) < p) lo = mid; else hi = mid; } return lo; }
  tick() {
    const pedal = R.state !== 'paused';
    let cad = pedal ? 88 + Math.sin(Date.now() / 7000) * 4 + (Math.random() - 0.5) * 3 : 0;
    const step = R.wk && Core.locate(R.wk.steps, R.sec);
    if (pedal && step && R.wk.steps[step.i].cad) cad = R.wk.steps[step.i].cad + (Math.random() - 0.5) * 3;
    let target;
    if (!pedal) target = 0;
    else if (this.mode === 'erg') target = this.tw;
    else target = this.powerAt(cad * 0.3, this.g);
    this.p += (target - this.p) * 0.35 + (pedal ? (Math.random() - 0.5) * 8 : 0);
    this.p = Math.max(0, this.p);
    this.hr += ((pedal ? 62 + 0.42 * this.p : 80) - this.hr) * 0.02;
    this.cb.data({ power: Math.round(this.p), cadence: Math.round(cad), speed: pedal ? this.speedFor(this.p) : 0, hr: Math.round(this.hr) });
  }
  disconnect() { clearInterval(this.iv); this.cb.state('off'); }
}

const trainerCb = {
  state: s => {
    const was = S.trainerState; S.trainerState = s; renderDevices();
    if (s === 'reconnecting' && was === 'on' && R.state === 'running') say('Rullo scollegato. Provo a ricollegarlo.', 'high');
  },
  data: r => {
    const L = S.live, now = performance.now();
    if (r.power != null && r.power < 3000) { const w = Math.max(0, r.power); L.power = w; L.buf.push([now, w]); }   // oltre 3000 W è un pacchetto rovinato
    if (r.cadence != null) { L.cad = r.cadence; L.lastCad = now; if (r.cadence > 0) { L.cadSeen = true; L.ftmsCad = now; } }
    if (r.speed != null) L.speed = r.speed;
    if (r.hr) { L.trainerHr = r.hr; L.lastTHr = now; }
    L.lastData = now;
  },
  // cadenza dal servizio di potenza: vale solo se il flusso principale non la dà
  cad2: c => {
    const L = S.live, now = performance.now();
    if (L.ftmsCad && now - L.ftmsCad < 5000) return;
    L.cad = c; L.lastCad = now; if (c > 0) L.cadSeen = true;
  },
  reconnected: () => { R.sent = null; R.retryAt = 0; logEvent('rullo', 'ricollegato'); toast('Rullo ricollegato'); if (R.state === 'running') say('Rullo ricollegato.', 'high'); },
  // comando non riuscito: si rimanda tra 2 secondi con il valore giusto in quel momento
  retry: () => { R.sent = null; R.retryAt = performance.now() + 2000; }
};
// Cambiando rullo (o passando dalla demo a quello vero) i valori del precedente non devono restare in giro
function resetTrainerLive() { Object.assign(S.live, { power: null, cad: null, speed: null, trainerHr: null, lastData: 0, lastCad: 0, lastTHr: 0, ftmsCad: 0, cadSeen: false, buf: [] }); }
const hrCb = {
  state: s => {
    const was = S.hrState; S.hrState = s; renderDevices();
    if (s === 'reconnecting' && was === 'on' && R.state === 'running') toast('Cardio perso: provo a ricollegarlo');
  },
  hr: v => { S.live.hr = v; S.live.lastHr = performance.now(); }
};
const cadCb = {
  state: s => { S.cadState = s; if (S.cadPanel) S.cadPanel(); },
  cad: v => { S.live.sensorCad = v; S.live.lastSensor = performance.now(); }
};

/* ---------- Cadenza: sensore, rullo o stima dalla velocità ---------- */
// Il Van Rysel D100 non misura la cadenza. Con la Zwift Cog (un solo pignone) la velocità del volano
// segue le pedalate con un rapporto fisso: la cadenza si stima da lì, e si può tarare contando le pedalate.
const cadK = () => S.profile.cadK > 0 ? S.profile.cadK : Core.cadFactor(S.profile.cadRing || 34);
function cadNow() {
  const L = S.live, now = performance.now();
  if (L.sensorCad != null && now - L.lastSensor < 3000) return { v: L.sensorCad, src: 'sensor' };
  if (!fresh()) return { v: null, src: null };
  if (L.cadSeen && L.cad != null && now - L.lastCad < 5000) return { v: L.cad, src: 'trainer' };
  if (S.profile.cadEst && L.speed != null) return { v: Core.cadFromSpeed(L.speed, cadK()), src: 'est' };
  return { v: null, src: null };
}
const CAD_SRC = { sensor: 'dal sensore', trainer: 'dal rullo', est: 'stimata dalla velocità del rullo' };

/* ---------- iPhone e iPad: serve Bluefy ---------- */
// Su iOS né Safari né Chrome permettono alle pagine web di usare il Bluetooth: serve il browser gratuito Bluefy.
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const BLUEFY_URL = 'https://apps.apple.com/app/id1492822055';
const appUrl = () => location.origin + location.pathname.replace(/index\.html$/, '');
const bluefyHtml = () => `<ol class="steps">
    <li><b>Scarica Bluefy</b>, gratuita, dall’App Store. <span class="muted">Se ce l’hai già, salta al passo 2.</span><div class="row"><a class="btn primary" href="${BLUEFY_URL}" target="_blank" rel="noopener">Apri l’App Store</a></div></li>
    <li><b>Copia l’indirizzo</b> dell’app: <b>${esc(appUrl().replace(/^https:\/\//, ''))}</b><div class="row"><button class="btn" data-copy-url>Copia indirizzo</button></div></li>
    <li><b>Apri Bluefy</b>, incolla l’indirizzo nella barra in alto e aggiungilo ai preferiti, così la prossima volta lo apri con un tocco. D’ora in poi apri l’app sempre da Bluefy, non da Safari.</li>
    <li>La prima volta Bluefy chiede di usare il Bluetooth: tocca <b>Consenti</b>. Poi qui dentro funziona tutto come sul computer.</li>
  </ol>
  <p class="muted">Gli allenamenti salvati in Safari non passano da soli in Bluefy: se ne hai già, esporta un backup dal Profilo e importalo in Bluefy. In alternativa puoi usare il Mac con Chrome.</p>`;
function bindBluefy(el) {
  el.querySelectorAll('[data-copy-url]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(appUrl()); b.textContent = 'Copiato ✓'; }
    catch (e) { prompt('Copia questo indirizzo:', appUrl()); }
  });
}
function bluefySheet() {
  sheet(`<h2>Su iPhone usa Bluefy</h2><p>Su iPhone e iPad Safari e Chrome non possono usare il Bluetooth, quindi da qui il rullo e il cardio non si collegano. Serve l’app <b>Bluefy</b>: è un browser come Safari, fatto apposta per il Bluetooth.</p>${bluefyHtml()}
    <div class="row"><button class="btn subtle" id="bfDemo">Intanto prova in modalità demo</button></div>`,
    { onMount: (el, close) => { bindBluefy(el); el.querySelector('#bfDemo').onclick = () => { close(); connectDemo(); }; } });
}

function bluetoothMissing() {
  if (IS_IOS) return bluefySheet();
  sheet(`<h2>Bluetooth non disponibile qui</h2>
    <p>Questo browser non permette alle pagine web di usare il Bluetooth.</p>
    <p><b>Su Mac, PC e Android:</b> apri questo indirizzo con <b>Chrome</b> (o Edge). Su Mac non funziona con Safari.</p>
    <p><b>Su iPhone e iPad:</b> installa l’app gratuita <b>Bluefy</b> dall’App Store e apri questo indirizzo da lì.</p>
    <div class="row"><button class="btn primary" id="tryDemo">Prova in modalità demo</button></div>`,
    { onMount: (el, close) => { el.querySelector('#tryDemo').onclick = () => { close(); connectDemo(); }; } });
}
async function connectTrainer() {
  if (linking.trainer) return toast('Sto già collegando il rullo…');
  if (S.trainer && S.trainerState !== 'off') {
    const name = S.trainer.name;
    sheet(`<h2>${esc(name)}</h2><p>${S.trainer.isDemo ? 'Modalità demo: i dati sono simulati.' : S.trainerState === 'reconnecting' ? 'Collegamento perso: sto provando a riprenderlo. Controlla la spina del rullo e dai due pedalate.' : S.trainer.canControl ? 'Collegato: dati e controllo della resistenza attivi.' : 'Collegato in sola lettura (senza controllo della resistenza).'}</p>
      ${S.trainer.range ? `<p class="muted">Potenza gestibile dal rullo: ${S.trainer.range.min}–${S.trainer.range.max} W.</p>` : ''}
      <div class="row"><button class="btn danger" id="disc">Scollega</button></div>`,
      { onMount: (el, close) => { el.querySelector('#disc').onclick = () => { if (S.trainer) S.trainer.disconnect(); S.trainer = null; resetTrainerLive(); close(); renderRide(true); }; } });
    return;
  }
  if (!navigator.bluetooth) return bluetoothMissing();
  if (store.get('connectedOnce', false)) return doConnectTrainer();
  sheet(`<h2>Prima chiudi Zwift</h2>${ZWIFT_STEPS}
    <div class="row"><button class="btn primary" id="goConn">Fatto, collega il rullo</button></div>`,
    { onMount: (el, close) => { el.querySelector('#goConn').onclick = () => { close(); doConnectTrainer(); }; } });
}
const ZWIFT_STEPS = `<p>Il rullo parla con una sola app alla volta. Finché è collegato a Zwift, qui non compare.</p>
  <ol class="steps">
    <li><b>Chiudi Zwift sul computer</b>: esci del tutto dal programma, non basta ridurlo a icona.</li>
    <li><b>Chiudi Zwift Companion sul telefono</b>, se la usi, e anche OneLap Fit.</li>
    <li>Controlla che il rullo sia <b>acceso</b> (spina inserita) e dai due pedalate per svegliarlo.</li>
  </ol>`;
// collega davvero il rullo; restituisce true se riuscito
const linking = {};   // collegamenti in corso: un secondo tocco non apre un'altra ricerca
async function doConnectTrainer() {
  if (linking.trainer) return false;
  linking.trainer = true;
  if (S.trainer) { S.trainer.disconnect(); S.trainer = null; }
  resetTrainerLive();
  const t = new BleTrainer(trainerCb);
  try {
    await t.connect(); S.trainer = t; R.sent = null; R.retryAt = 0;
    store.set('connectedOnce', true);
    toast(`${t.name} collegato`);
    return true;
  } catch (e) {
    S.trainerState = 'off'; renderDevices();
    logEvent('rullo', 'collegamento fallito: ' + e.name + ' ' + (e.message || ''));
    connectHelp(e);
    return false;
  } finally { linking.trainer = false; }
}
function connectHelp(e) {
  if (document.querySelector('.guide')) return;          // la guida iniziale mostra già l'aiuto
  const cancelled = e && e.name === 'NotFoundError';
  sheet(`<h2>${cancelled ? 'Il rullo non compare?' : 'Collegamento non riuscito'}</h2>
    ${cancelled ? '' : `<p class="muted">${esc((e && e.message) || e)}</p>`}
    ${ZWIFT_STEPS}
    <p class="muted">Se ancora non va: spegni e riaccendi il Bluetooth del computer, oppure stacca e riattacca la spina del rullo.</p>
    <div class="row"><button class="btn primary" id="retry">Riprova</button><button class="btn" id="hDemo">Prova in demo</button></div>`,
    { onMount: (el, close) => {
      el.querySelector('#retry').onclick = () => { close(); doConnectTrainer(); };
      el.querySelector('#hDemo').onclick = () => { close(); connectDemo(); };
    } });
}
function connectDemo() {
  if (linking.trainer) return toast('Aspetta: sto collegando il rullo');
  if (S.trainer) S.trainer.disconnect();
  resetTrainerLive();
  S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); R.sent = null; R.retryAt = 0;
  toast('Modalità demo attiva: dati simulati');
}
async function connectHr() {
  if (S.hr && S.hrState !== 'off') {
    sheet(`<h2>${esc(S.hr.name)}</h2><p>Fascia o orologio collegato.</p><div class="row"><button class="btn danger" id="disc">Scollega</button></div>`,
      { onMount: (el, close) => { el.querySelector('#disc').onclick = () => { if (S.hr) S.hr.disconnect(); S.hr = null; S.live.hr = null; close(); }; } });
    return;
  }
  if (!navigator.bluetooth) return bluetoothMissing();
  if (store.get('hrOnce', false)) return doConnectHr();
  sheet(`<h2>Collega il COROS</h2>${COROS_STEPS}
    <div class="row"><button class="btn primary" id="goHr">Fatto, collega il cardio</button></div>`,
    { onMount: (el, close) => { el.querySelector('#goHr').onclick = () => { close(); doConnectHr(); }; } });
}
const COROS_STEPS = `<p>L’orologio può inviare i battiti all’app come una fascia cardio. Va bene anche una normale fascia Bluetooth.</p>
  <ol class="steps">
    <li><b>Spegni il Bluetooth del telefono</b> (o chiudi l’app COROS): l’orologio accetta un solo collegamento Bluetooth alla volta, e di solito è occupato dal telefono.</li>
    <li>Sull’orologio, dal quadrante <b>tieni premuto il tasto Indietro</b>: si apre il menu degli strumenti.</li>
    <li>Scegli <b>Trasmetti FC</b> (in inglese “Broadcast HR”) e lascia l’orologio su quella schermata.</li>
    <li>Qui tocca il pulsante e scegli il COROS dall’elenco.</li>
  </ol>`;
async function doConnectHr() {
  if (linking.hr) return false;
  linking.hr = true;
  if (S.hr) { S.hr.disconnect(); S.hr = null; }
  const h = new BleHr(hrCb);
  try {
    await h.connect(); S.hr = h;
    store.set('hrOnce', true);
    logEvent('cardio', 'collegato ' + h.name); toast(`${h.name} collegato`);
    return true;
  } catch (e) {
    logEvent('cardio', 'collegamento fallito: ' + e.name + ' ' + (e.message || ''));
    S.hrState = 'off'; renderDevices();
    const cancelled = e.name === 'NotFoundError';
    sheet(`<h2>${cancelled ? 'L’orologio non compare?' : 'Cardio non collegato'}</h2>
      ${cancelled ? '' : `<p class="muted">${esc(e.message || e)}</p>`}
      ${COROS_STEPS}
      <p class="muted">L’allenamento funziona anche senza cardio: i battiti servono solo per le statistiche.</p>
      <div class="row"><button class="btn primary" id="retryHr">Riprova</button></div>`,
      { onMount: (el, close) => { el.querySelector('#retryHr').onclick = () => { close(); doConnectHr(); }; } });
    return false;
  } finally { linking.hr = false; }
}

/* ---------- Cadenza: pannello (dal riquadro rpm e dal Profilo) ---------- */
async function connectCad() {
  if (!navigator.bluetooth) return bluetoothMissing();
  if (linking.cad) return;
  linking.cad = true;
  if (S.cadDev) { S.cadDev.disconnect(); S.cadDev = null; }
  const c = new BleCad(cadCb);
  try {
    await c.connect(); S.cadDev = c;
    logEvent('cadenza', 'sensore collegato ' + c.name); toast(`${c.name} collegato`);
  } catch (e) {
    S.cadState = 'off'; if (S.cadPanel) S.cadPanel();
    logEvent('cadenza', 'sensore: collegamento fallito: ' + e.name + ' ' + (e.message || ''));
    if (e.name !== 'NotFoundError') toast('Sensore non collegato: ' + (e.message || e));
    else toast('Nessun sensore scelto. Gira la pedivella per svegliarlo e riprova.');
  } finally { linking.cad = false; }
}
function cadSheet() { sheet('<h2>Cadenza</h2><div id="cadP"></div>', { onMount: el => cadPanel(el.querySelector('#cadP')) }); }
function cadPanel(el) {
  if (!el) return;
  if (el.dataset.cal) return;                       // taratura in corso: non ridisegnare
  const P = S.profile, sensorOn = S.cadDev && S.cadState !== 'off';
  const nowText = () => { const cn = cadNow(); return cn.v != null ? `${Math.round(cn.v)} rpm, ${CAD_SRC[cn.src]}` : 'nessun dato (collega il rullo e pedala)'; };
  el.innerHTML = `<div class="pz"><span>Adesso</span><em id="cNow">${esc(nowText())}</em></div>
    <p class="muted">Il rullo D100 non misura la cadenza. Con la Zwift Cog però c’è un solo pignone, quindi la velocità del rullo segue le pedalate: l’app la ricava da lì. Per un valore esatto collega un sensore di cadenza.</p>
    <label class="switch"><input type="checkbox" id="cEst" ${P.cadEst ? 'checked' : ''}> Stima la cadenza dalla velocità del rullo</label>
    <div class="form"><label class="fld wide"><span>Denti della corona usata sul rullo</span><input id="cRing" type="number" inputmode="numeric" value="${esc(P.cadRing)}"><span class="hint muted">Piccola 34, grande 50. Se cambi corona, cambia anche questo numero e rifai la taratura.</span></label></div>
    <p class="muted">${P.cadK ? `Tarata: ${fmt(P.cadK, 2)} rpm ogni km/h.` : 'Non ancora tarata: il valore viene dalla corona. Con la taratura diventa più preciso.'}</p>
    <div class="row"><button class="btn" id="cCal">Tara in 30 secondi</button>${P.cadK ? '<button class="btn subtle" id="cCalOff">Togli la taratura</button>' : ''}</div>
    <div id="cCalBox"></div>
    <h3>Sensore di cadenza</h3>
    <p class="muted">Un sensore Bluetooth da pedivella (20–35 €, profilo “cadence” o “CSC”). Quando è collegato ha la precedenza sulla stima.</p>
    <div class="row"><button class="btn ${sensorOn ? 'danger subtle' : 'primary'}" id="cSens">${sensorOn ? (S.cadState === 'on' ? 'Scollega ' + esc(S.cadDev.name) : 'Riconnessione…') : 'Collega sensore'}</button></div>`;
  S.cadPanel = () => { if (el.isConnected) cadPanel(el); };
  clearInterval(el._iv);
  el._iv = setInterval(() => { if (!el.isConnected) return clearInterval(el._iv); const n = el.querySelector('#cNow'); if (n) n.textContent = nowText(); }, 1000);
  const save = () => { store.set('profile', P); };
  el.querySelector('#cEst').onchange = e => { P.cadEst = e.target.checked; save(); logEvent('cadenza', 'stima ' + (P.cadEst ? 'attiva' : 'spenta')); };
  el.querySelector('#cRing').onchange = e => {
    const v = Math.round(parseFloat(e.target.value));
    if (!(v >= 20 && v <= 60)) { toast('Scrivi i denti della corona, tra 20 e 60'); e.target.value = P.cadRing; return; }
    if (v !== P.cadRing) { P.cadRing = v; P.cadK = null; save(); logEvent('cadenza', 'corona ' + v); cadPanel(el); }
  };
  const off = el.querySelector('#cCalOff'); if (off) off.onclick = () => { P.cadK = null; save(); logEvent('cadenza', 'taratura tolta'); cadPanel(el); };
  el.querySelector('#cSens').onclick = () => {
    if (sensorOn) { S.cadDev.disconnect(); S.cadDev = null; S.live.sensorCad = null; cadPanel(el); return; }
    connectCad();
  };
  el.querySelector('#cCal').onclick = () => calibrate(el);
}
// taratura: 30 s di pedalata regolare, lei conta i giri, l'app li confronta con la velocità media del rullo
function calibrate(el) {
  const box = el.querySelector('#cCalBox');
  if (!S.trainer || S.trainerState !== 'on' || !fresh() || !(S.live.speed > 3)) { toast('Collega il rullo e pedala, poi tocca di nuovo Tara'); return; }
  unlockAudio();
  el.dataset.cal = '1';
  const stop = () => { delete el.dataset.cal; clearInterval(box._iv); };
  box.innerHTML = `<div class="card"><p>Pedala <b>regolare</b>. Quando tocchi Via, conta quante volte il <b>piede destro</b> passa in basso, per 30 secondi.</p>
    <div class="row"><button class="btn primary" id="cGo">Via</button><button class="btn subtle" id="cNo">Annulla</button></div></div>`;
  box.querySelector('#cNo').onclick = () => { stop(); box.innerHTML = ''; };
  box.querySelector('#cGo').onclick = () => {
    const samples = []; let left = 30;
    beep(880, 0.2);
    box.innerHTML = `<div class="card"><p>Conta… <b id="cLeft">30</b> s</p></div>`;
    box._iv = setInterval(() => {
      if (!el.isConnected) return stop();
      if (fresh() && S.live.speed != null) samples.push(S.live.speed);
      left -= 0.5;
      const l = box.querySelector('#cLeft'); if (l) l.textContent = Math.ceil(left);
      if (left > 0) return;
      clearInterval(box._iv); beep(1175, 0.4);
      const v = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
      if (samples.length < 40 || v < 5) { stop(); box.innerHTML = '<p class="g-warn">Durante la prova il rullo non ha mandato abbastanza dati. Riprova pedalando regolare.</p>'; return; }
      box.innerHTML = `<div class="card"><div class="form"><label class="fld"><span>Giri contati in 30 secondi</span><input id="cCnt" type="number" inputmode="numeric"></label></div>
        <div class="row"><button class="btn primary" id="cOk">Salva taratura</button><button class="btn subtle" id="cNo2">Annulla</button></div></div>`;
      box.querySelector('#cNo2').onclick = () => { stop(); box.innerHTML = ''; };
      box.querySelector('#cOk').onclick = () => {
        const n = parseFloat(box.querySelector('#cCnt').value);
        const k = n * 2 / v;
        if (!(n >= 15 && n <= 75) || !(k > 1.2 && k < 6)) { toast('Valore strano: ricontrolla il numero o rifai la prova'); return; }
        S.profile.cadK = Math.round(k * 1000) / 1000; store.set('profile', S.profile);
        logEvent('cadenza', `taratura: ${n} giri in 30 s a ${fmt(v, 1)} km/h, fattore ${fmt(k, 2)} (dalla corona sarebbe ${fmt(Core.cadFactor(S.profile.cadRing), 2)})`);
        toast(`Taratura salvata: ${Math.round(n * 2)} rpm`);
        stop(); cadPanel(el);
      };
    }, 500);
  };
}

/* ---------- Motore allenamento ---------- */
const fresh = () => performance.now() - S.live.lastData < 3000;
function livePower() {
  const now = performance.now(), L = S.live;
  L.buf = L.buf.filter(x => now - x[0] < 3000);
  if (!fresh() || !L.buf.length) return null;
  // di solito la media di 3 secondi; negli sforzi brevi e appena cambia il blocco 1 secondo, se no il numero arriva tardi
  const l = R.state === 'running' ? curLoc() : null, quick = l && (l.tIn < 4 || R.wk.steps[l.i].d <= 30);
  const b = quick ? L.buf.filter(x => now - x[0] < 1000) : L.buf, use = b.length ? b : L.buf.slice(-1);
  return use.reduce((a, x) => a + x[1], 0) / use.length;
}
function liveHr() {
  if (S.live.hr && performance.now() - S.live.lastHr < 5000) return S.live.hr;
  if (S.live.trainerHr && fresh() && performance.now() - S.live.lastTHr < 5000) return S.live.trainerHr;
  return null;
}
// quanto ci mette il rullo nei salti grandi: va nel registro, per regolare l'anticipo sui dati veri
function watchResponse(end) {
  const q = R.resp; if (!q) return;
  if (!fresh() || R.state !== 'running') { R.resp = null; return; }
  const ms = performance.now() - q.t, k = (S.live.power - q.a) / (q.b - q.a);
  if (q.half == null && k >= 0.5) q.half = ms;
  if (!end && k < 0.9 && ms < 12000) return;
  R.resp = null;
  if ((R.respN = (R.respN || 0) + 1) <= 40) logEvent('rullo', `risposta ${q.a}→${q.b} W: ${q.half == null ? 'metà mai raggiunta' : 'metà in ' + fmt(q.half / 1000, 1) + ' s'}, ${k >= 0.9 ? '90% in ' + fmt(ms / 1000, 1) + ' s' : 'dopo ' + fmt(ms / 1000, 1) + ' s a ' + Math.round(S.live.power) + ' W'}`);
}
const maxW = () => (S.trainer && S.trainer.range && S.trainer.range.max > 0) ? S.trainer.range.max : 2000;
function curLoc() { return R.wk && R.rampFtp == null ? Core.locate(R.wk.steps, R.sec) : null; }
function curStep() { const l = curLoc(); return l ? R.wk.steps[l.i] : null; }
function inFree() { if (!R.wk) return false; const s = curStep(); return !s || s.free; }
function targetW() {
  if (R.wk) {
    const l = curLoc();
    if (!l) return null;
    const s = R.wk.steps[l.i];
    if (s.free) return null;
    return clamp(Core.stepTarget(s, l.tIn, S.profile.ftp) * R.intensity / 100 + R.offset, 0, maxW());
  }
  return clamp(R.ergW, 0, maxW());
}
// pendenza massima che il rullo riesce a simulare: il Van Rysel D100 arriva al 6% (etichetta sul rullo)
const trainerMaxGrade = () => /vanrysel|van rysel|d100/i.test((S.trainer && S.trainer.name) || '') ? 6 : 20;
const simGrade = () => Math.round(clamp(R.grade + (R.gear - 6) * 0.8, -10, 20) * 10) / 10;
const ergActive = () => R.mode === 'erg' && !inFree() && !(R.wk && R.state === 'idle') && !(R.rampFtp != null);
// test a rampa in corso (non ancora finito): niente correzioni manuali, niente salti
const rampLive = () => !!(R.wk && R.wk.rampTest && R.state !== 'idle' && R.rampFtp == null);

// Watt mandati al rullo in ERG. Il D100 frena in base alla velocità del volano: se la pedalata si ferma
// con l'obiettivo pieno, alla ripartenza dà un colpo (nel test del 21/12: 287 W con obiettivo 200).
// Quindi: in pausa e con la protezione attiva i watt scendono, poi risalgono in RESUME_S secondi.
const RESUME_S = 8, PAUSE_W = 50;
// Il D100 impiega 1-2 secondi a cambiare resistenza (misurato sui dati veri): il comando del blocco nuovo parte un attimo
// prima, così la resistenza si sente insieme al bip e uno sprint da 10 secondi dura 10 secondi.
const ERG_LEAD = 1;
function leadW() {
  const now = targetW();
  if (!R.wk || R.state !== 'running' || R.rampFtp != null || now == null) return now;
  const a = Core.locate(R.wk.steps, R.sec), b = Core.locate(R.wk.steps, R.ms / 1000 + ERG_LEAD);
  if (!a || !b || R.wk.steps[b.i].free) return now;
  const same = b.i === a.i, s = R.wk.steps[b.i];   // nelle rampe si anticipa allo stesso modo
  return clamp(Core.stepTarget(s, same ? b.tIn : 0, S.profile.ftp) * R.intensity / 100 + (same ? R.offset : 0), 0, maxW());
}
function ergCmd(lead) {
  const tw = lead ? leadW() : targetW();
  if (tw == null) return null;
  if (R.state === 'paused') return Math.min(tw, PAUSE_W);
  if (R.rescue) return Math.max(50, tw * 0.5);
  if (R.resume) {
    const k = (R.sec - R.resume.at) / RESUME_S;
    if (k >= 1 || R.resume.from >= tw) { R.resume = null; return tw; }
    return R.resume.from + (tw - R.resume.from) * Math.max(0, k);
  }
  return tw;
}
function applyControl() {
  const t = S.trainer;
  if (!t || !t.canControl || S.trainerState !== 'on' || performance.now() < R.retryAt) return;
  let want;
  if (ergActive()) want = { k: 'p', v: Math.round(ergCmd(true) || 0) };
  else want = { k: 's', v: simGrade() };
  const s = R.sent;
  if (s && s.k === want.k && Math.abs(s.v - want.v) < (want.k === 'p' ? 1 : 0.05)) return;
  R.sent = want;
  if (want.k === 'p' && s && s.k === 'p' && Math.abs(want.v - s.v) >= 40 && R.state === 'running') { watchResponse(true); R.resp = { t: performance.now(), a: s.v, b: want.v, half: null }; }
  want.k === 'p' ? t.setPower(want.v) : t.setSim(want.v);
}

// Avviso (una volta per allenamento) se di solito usa il cardio ma ora non c'è: non blocca, si può partire lo stesso.
function hrMissing() { return !S.profile.hrWarnOff && store.get('hrOnce', false) && !R.hrAsked && (!S.hr || S.hrState === 'off') && liveHr() == null; }
// Bozza di un allenamento interrotto (app chiusa, telefono spento): si può continuare o salvare, mai perdere per sbaglio.
function liveDraft() { const d = store.get('live', null); return d && d.data && Array.isArray(d.data.t) && d.data.t.length ? d : null; }
function draftSession(d) {
  return Core.cleanSession({ id: uid('s'), start: d.start, name: d.name, ftp: d.ftp, steps: d.steps, events: d.events || [], rampFtp: d.rampFtp, cadEst: d.cadEst, demo: d.demo, data: d.data });
}
// avviando un nuovo allenamento con una bozza in sospeso: quella finisce da sola nello Storico
function rescueDraft() {
  const d = liveDraft(); if (!d) return;
  const sess = d.data.t.length >= 10 ? draftSession(d) : null;
  if (!sess) return;
  persistSession(sess).then(ok => { if (ok) { logEvent('allenamento', 'bozza salvata nello Storico'); toast('L’allenamento interrotto è salvo nello Storico'); } });
}
// riprende da dove si era fermato, in pausa. Non per il test FTP: interrotto non vale.
const canContinue = d => !!(d && d.live && !(d.live.wk && d.live.wk.rampTest) && Date.now() - (d.live.at || 0) < 6 * 3600e3);
function continueRide() {
  const d = liveDraft(); if (!canContinue(d) || R.state !== 'idle') return;
  const L = d.live, clean = draftSession(d); if (!clean) return;
  const n = clean.data.t.length, num = (v, def, lo, hi) => typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : def;
  let wk = null;
  if (L.wk && Array.isArray(L.wk.steps) && L.wk.steps.length) wk = { id: String(L.wk.id || ''), name: clean.name, steps: L.wk.steps };
  const sec = Math.round(num(L.sec, n, 0, 1e6)), trace = [];
  clean.data.p.forEach((p, i) => { trace[Math.max(0, sec - n + i)] = p; });
  Object.assign(R, { state: 'paused', wk, mode: L.mode === 'sim' ? 'sim' : 'erg', ergW: num(L.ergW, 120, 0, 2000), intensity: num(L.intensity, 100, 50, 150), grade: num(L.grade, 0, -10, 15), gear: num(L.gear, 6, 1, 11),
    ms: sec * 1000, sec, start: d.start, dist: clean.data.d[n - 1] || 0, stepIdx: -1, offset: 0, rescue: false, rescueWhy: null, resume: null, lowCad: 0, highCad: 0, wkDone: !!(wk && sec >= Core.totalDur(wk.steps)), rampFtp: null, rampLow: 0,
    banner: null, sent: null, cadSrc: L.cadSrc || {}, events: clean.events || [], pauseT: L.at || 0, cue: newCue(), track: null, trace, demo: !!d.demo, bday: null, gapWarned: false, data: clean.data });
  if (R.wkDone) R.stepIdx = -1;
  R.lastTick = performance.now();
  logEvent('allenamento', `ripreso dopo un’interruzione a ${fmtDur(sec)}`);
  unlockAudio(); unlockVoice(); keepAwake(true);
  document.body.classList.add('riding');
  showView('ride'); renderRide(true);
  toast(S.trainer && S.trainerState === 'on' ? 'Tocca Riprendi quando sei in sella' : 'Collega il rullo, poi tocca Riprendi');
}
const newCue = () => ({ out: 0, inz: 0, reached: false, wasOut: false, lastTrack: -99, lastCheer: -99, n: 0 });
// protezione ERG azzerata (cambio modalità, blocco libero): via anche il suo avviso
function clearRescue() {
  if (!R.rescue && !R.resume) return;
  if (R.rescue) { addEvent('rescue', { on: false }); if (R.banner && R.banner.rescue) R.banner = null; }
  Object.assign(R, { rescue: false, rescueWhy: null, resume: null, lowCad: 0, highCad: 0 });
}
function startRide() {
  if (R.state !== 'idle') return;
  unlockAudio(); unlockVoice();
  // test FTP: sempre prima la guida con i controlli (rullo, cardio, cadenza) e le impostazioni giuste
  if (R.state === 'idle' && R.wk && R.wk.rampTest && !R.rampOk) { rampGuide(); return; }
  if (R.state === 'idle' && S.trainer && S.trainerState !== 'off' && hrMissing()) {
    R.hrAsked = true;
    sheet(`<h2>Il cardio non è collegato</h2><p>Il cardio non è collegato: nel file e nel report del coach non ci sarà la frequenza.</p>
      <p class="muted">Sulla COROS attiva Trasmetti FC.</p>
      <div class="row"><button class="btn primary" id="hwConn">Collega il cardio</button><button class="btn" id="hwGo">Parti lo stesso</button></div>
      <div class="row"><button class="btn subtle" id="hwOff">Non ricordarmelo</button></div>`,
      { onMount: (el, close) => {
        el.querySelector('#hwConn').onclick = () => { close(); connectHr(); };
        el.querySelector('#hwGo').onclick = () => { close(); startRide(); };
        el.querySelector('#hwOff').onclick = () => { S.profile.hrWarnOff = true; store.set('profile', S.profile); close(); startRide(); };
      } });
    return;
  }
  if (!S.trainer || S.trainerState === 'off') {
    sheet(`<h2>Rullo non collegato</h2><p>Puoi collegarlo ora oppure registrare comunque (senza dati del rullo non vedrai potenza e cadenza).</p>
      <div class="row"><button class="btn primary" id="c1">Collega il rullo</button><button class="btn" id="c2">Prova in demo</button></div>`,
      { onMount: (el, close) => { el.querySelector('#c1').onclick = () => { close(); connectTrainer(); }; el.querySelector('#c2').onclick = () => { close(); connectDemo(); }; } });
    return;
  }
  rescueDraft();
  Object.assign(R, { state: 'running', resp: null, respN: 0, trace: [], demo: false, ms: 0, sec: 0, start: Date.now(), dist: 0, stepIdx: -1, offset: 0, rescue: false, rescueWhy: null, resume: null, lowCad: 0, highCad: 0, wkDone: false, rampFtp: null, rampLow: 0, banner: null, sent: null, cadSrc: {}, events: [], pauseT: 0, cue: newCue(), track: null,
    data: { t: [], p: [], c: [], h: [], v: [], d: [], g: [], st: [] } });
  R.lastTick = performance.now();
  R.gapWarned = false;
  if (R.wk && R.mode !== 'erg') { R.mode = 'erg'; R.sent = null; logEvent('modalità', 'passata a ERG all’avvio (allenamento caricato)'); toast('Modalità ERG attivata per seguire i watt dell’allenamento'); }
  logEvent('allenamento', `avvio: ${R.wk ? R.wk.name : 'libero'}, FTP ${S.profile.ftp}, ${R.mode}`);
  bdayStart();
  keepAwake(true);
  beep(660, 0.15);
  if (!R.wk) say((S.profile.name ? S.profile.name + ', buona' : 'Buona') + ' pedalata.', 'high');
  document.body.classList.add('riding');
  renderRide(true);
}
// Modifiche e interruzioni dell'allenamento: finiscono in sess.events e il report le elenca.
function addEvent(k, extra) { if (R.events && R.state !== 'idle') R.events.push({ at: R.sec, k, ...extra }); }
// correzioni manuali: una voce per blocco (watt) o ravvicinate (intensità), aggiornata finché si tocca
function noteAdjust(kind) {
  if (!R.events || R.state === 'idle') return;
  if (kind === 'offset') {
    const l = curLoc(); if (!l) return;
    const e = R.events.find(x => x.k === 'offset' && x.step === l.i);
    if (e) e.v = R.offset; else R.events.push({ at: R.sec, k: 'offset', step: l.i, label: R.wk.steps[l.i].label, v: R.offset });
  } else {
    const last = R.events[R.events.length - 1];
    if (last && last.k === 'intensity' && R.sec - last.at < 15) last.v = R.intensity; else R.events.push({ at: R.sec, k: 'intensity', v: R.intensity });
  }
}
function pauseRide(quiet) { if (R.state === 'running') { if (quiet !== true) { addEvent('pause'); R.pauseT = Date.now(); } R.state = 'paused'; if (quiet !== true) say('In pausa.', 'high'); autosave(); renderRide(true); } }
function resumeRide() {
  if (R.state === 'paused') {
    if (R.pauseT) { R.events && R.events.push({ at: R.sec, k: 'resume', dur: Math.round((Date.now() - R.pauseT) / 1000) }); R.pauseT = 0; }
    R.state = 'running'; R.lastTick = performance.now(); unlockAudio(); say('Si riparte.', 'high');
    if (ergActive() && !R.rescue) { const tw = targetW(); if (tw != null && tw > PAUSE_W) R.resume = { from: PAUSE_W, at: R.sec }; }
    renderRide(true);
  }
}
function skipStep() {
  const l = curLoc();
  if (!l) return;
  const from = { sec: R.sec, offset: R.offset, i: l.i };
  addEvent('skip', { step: l.i, label: R.wk.steps[l.i].label });
  const ev = R.events && R.events[R.events.length - 1];
  jumpTo(R.sec + l.left); R.offset = 0;
  renderRide(true);
  if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { } }
  // un tocco con le mani sudate capita: per 6 secondi si torna indietro
  toast('Blocco saltato', { label: 'Annulla', fn: () => {
    if (R.state === 'idle' || !R.wk) return;
    const ran = Math.max(0, R.sec - (from.sec + l.left));
    jumpTo(Math.min(from.sec + ran, from.sec + l.left - 1)); R.offset = from.offset; R.stepIdx = from.i;
    if (R.wkDone) { R.wkDone = false; R.banner = null; }
    if (R.trace) R.trace.length = Math.min(R.trace.length, R.sec);
    if (R.events && ev) R.events = R.events.filter(e => e !== ev);
    toast('Sei di nuovo nel blocco di prima'); renderRide(true);
  } });
}
// sposta il punto del programma: gli intervalli misurati in secondi di programma ripartono da qui
function jumpTo(sec) {
  R.ms = sec * 1000 + R.ms % 1000; R.sec = Math.floor(R.ms / 1000); R.sent = null; R.resume = null; R.lowCad = 0;
  if (R.cue) { const n = R.cue.n; R.cue = newCue(); R.cue.n = n; }
}

/* ---------- Compleanno ---------- */
// Si accende solo il 18 dicembre (o il 19, il giorno in cui il coach l'ha messo in calendario) e solo con
// l'allenamento del coach: 50' in Z2, 4 salite da 4' in Z4 con recuperi e discese, 50' in Z2 (2 ore e 22).
// Ogni salita vale un gelato (le piacciono tantissimo). È nata nel 1999.
const BDAY = {
  cheers: ['Pedalata da festeggiata.', 'Oggi le gambe girano che è un regalo.', 'Compleanno in sella: niente male davvero.', 'Sei in controllo, festeggiata.', 'Che classe, anche oggi.'],
  born: 1999,
  cheersEnd: ['Ultimi secondi: il gelato è lì!', 'Ancora poco, poi si festeggia.', 'Resisti, la coppetta ti aspetta.', 'Dai che il gelato è tuo!'],
  // battute nei due blocchi lunghi in Z2 (minuto del blocco → frase); mai durante le salite
  jokes: [
    'Comunicazione di servizio: il rullo ha chiesto un giorno di ferie per il tuo compleanno. Richiesta respinta.',
    'Ultim’ora: Pogačar ha chiesto il tuo numero. Vuole sapere come si fa a pedalare così il giorno del compleanno.',
    'Messaggio dal frigo: la torta è al sicuro. Per ora.',
    'Statistica inutilissima: con le pedalate di oggi avresti già gonfiato ventisette palloncini, uno per ogni anno.',
    'Il rullo è commosso, ma non lo dà a vedere: è un tipo riservato.',
    'Secondo uno studio di zero scienziati, i gelati conquistati pedalando non hanno calorie. Nessuna. Fidati.'
  ],
  jokeAt: [[10, 25, 40], [6, 20, 38]]
};
const NUM_M = ['nessuno', 'uno', 'due', 'tre', 'quattro', 'cinque'];
const bdayAge = () => { const a = new Date().getFullYear() - BDAY.born; return a > 0 && a < 120 ? a : 0; };
function bdayDay(d = new Date()) { return d.getMonth() === 11 && (d.getDate() === 18 || d.getDate() === 19) ? d.getDate() : 0; }
function bdayClimbs(wk) {
  if (!wk || !wk.steps || wk.rampTest) return null;
  const f = st => st.free ? 0 : Math.max(st.a, st.b) / (st.abs ? (S.profile.ftp || 150) : 1);
  const tot = Core.totalDur(wk.steps);
  const climbs = wk.steps.map((st, i) => (st.d >= 200 && st.d <= 300 && f(st) >= 0.85 ? i : -1)).filter(i => i >= 0);
  const longs = wk.steps.filter(st => st.d >= 2400 && f(st) >= 0.56 && f(st) < 0.85).length;
  return Math.abs(tot - 8520) <= 180 && climbs.length === 4 && longs === 2 ? climbs : null;
}
const bdayName = () => S.profile.name ? ', ' + S.profile.name : '';
// frase speciale: la voce (se accesa) e sempre un messaggio sullo schermo
function bdayLine(text, spoken) { say(spoken || text, 'high'); toast(text); }
function confetti(n = 90) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  const col = ['#E9B32A', '#E2464C', '#3B82F6', '#22A86B', '#9A5BE0', '#F07F2E', '#FF7EB6'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.style.cssText = `left:${Math.random() * 100}%;background:${col[i % col.length]};animation-delay:${Math.random() * 0.8}s;animation-duration:${2.2 + Math.random() * 1.6}s;transform:rotate(${Math.random() * 360}deg)`;
    if (i % 3 === 0) c.style.borderRadius = '50%';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 5200);
}
function bdayWelcome() {
  const day = bdayDay(), climbs = bdayClimbs(R.wk);
  if (!day || !climbs) return;
  const key = new Date().toISOString().slice(0, 10);
  if (store.get('bday.shown', '') === key) return;
  store.set('bday.shown', key);
  logEvent('compleanno', 'sorpresa mostrata');
  confetti();
  sheet(`<div class="bday-card"><div class="bday-cake" aria-hidden="true">🎂</div>
    <h2>${day === 18 ? 'Buon compleanno' : 'Auguri ancora'}${esc(bdayName())}!</h2>
    <p>${day === 18 ? `Oggi ${bdayAge() ? `compi <b>${bdayAge()} anni</b> e ` : ''}il rullo è tutto per te.` : `${bdayAge() ? `Ieri hai compiuto <b>${bdayAge()} anni</b>, ma` : 'Il compleanno era ieri, ma'} i festeggiamenti continuano in sella.`} Due ore e ventidue di pedalata con <b>quattro salite</b>: ogni salita vale un gelato.</p>
    <p class="bday-candles" aria-label="Quattro gelati">🍦🍦🍦🍦</p>
    <div class="row"><button class="btn primary" id="bdGo">Si parte!</button></div></div>`,
    { onMount: (el, close) => { el.querySelector('#bdGo').onclick = close; } });
}
function bdayStart() {
  const day = bdayDay(), climbs = bdayClimbs(R.wk);
  const longs = day && climbs ? R.wk.steps.map((st, i) => (st.d >= 2400 ? i : -1)).filter(i => i >= 0) : [];
  R.bday = day && climbs ? { day, climbs, done: [], half: false, last: false, longs, joke: 0, jokesDone: {} } : null;
  if (!R.bday) return;
  logEvent('compleanno', 'allenamento di compleanno avviato');
  confetti(60);
  R.banner = { text: `🎂 ${day === 18 ? 'Buon compleanno' : 'Auguri ancora'}${bdayName()}! Quattro gelati da conquistare: uno per ogni salita.`, kind: 'ok', bday: R.sec + 40 };
}
// al cambio di blocco: gelato conquistato, salita, discesa. Restituisce l'inizio della frase da dire.
function bdayOnStep(loc) {
  const B = R.bday; if (!B) return '';
  const steps = R.wk.steps, cur = steps[loc.i];
  let pre = '';
  const prevI = loc.i - 1;
  if (B.climbs.includes(prevI) && !B.done.includes(prevI)) {
    B.done.push(prevI);
    const left = B.climbs.length - B.done.length;
    if (left) { pre += `Gelato conquistato! ${left === 1 ? 'Ne manca uno.' : 'Ne mancano ' + NUM_M[left] + '.'} `; toast(`🍦 Gelato conquistato! ${left === 1 ? 'Ne manca uno' : 'Ne mancano ' + NUM_M[left]}`); }
    else { pre += 'Quattro gelati conquistati! Stasera si va in gelateria. '; toast('🍦 Quattro gelati conquistati! Stasera si va in gelateria'); confetti(); }
  }
  const k = B.climbs.indexOf(loc.i);
  if (k >= 0) pre += k === B.climbs.length - 1 ? 'Ultimo gelato: salita! ' : `Gelato numero ${NUM_M[k + 1]}: salita! `;
  else if (!cur.free && cur.d >= 360 && cur.d <= 480 && Math.max(cur.a, cur.b) < (cur.abs ? S.profile.ftp * 0.56 : 0.56)) pre += 'Discesa: goditi il panorama, oggi è la tua festa. ';
  return pre;
}
// a metà allenamento e negli ultimi 25 minuti
function bdayTick() {
  const B = R.bday; if (!B || R.state !== 'running') return;
  if (R.banner && R.banner.bday && R.sec >= R.banner.bday) R.banner = null;
  const tot = Core.totalDur(R.wk.steps), loc = curLoc();
  if (!loc || loc.tIn < 10) return;   // non sovrapporsi all'annuncio di un nuovo blocco
  if (!B.half && R.sec >= Math.floor(tot / 2) && R.sec < tot / 2 + 60) { B.half = true; bdayLine('🍰 Metà allenamento: metà torta è già andata!', 'Metà allenamento: metà torta è già andata!'); }
  if (!B.last && R.sec >= tot - 1500 && R.sec < tot - 1440) { B.last = true; bdayLine('🎁 Ultimi 25 minuti: la festa ti aspetta.', 'Ultimi venticinque minuti. La festa ti aspetta.'); return; }
  // battute: nei blocchi lunghi, ai minuti previsti (finestra di 1 minuto), una alla volta
  const li = B.longs.indexOf(loc.i);
  if (li >= 0 && B.joke < BDAY.jokes.length) {
    (BDAY.jokeAt[li] || []).forEach((m, k) => {
      const key = li + '.' + k;
      if (!B.jokesDone[key] && loc.tIn >= m * 60 && loc.tIn < m * 60 + 60 && performance.now() >= busyUntil) {
        B.jokesDone[key] = true;
        const j = BDAY.jokes[B.joke++];
        bdayLine('😄 ' + j, j);
      }
    });
  }
}
function bdayCandles() {
  const el = $('bday'); if (!el) return;
  const B = R.state !== 'idle' ? R.bday : null;
  el.hidden = !B;
  if (!B) { el._h = ''; return; }
  const h = `<span>🎂</span>${B.climbs.map(i => `<span class="${B.done.includes(i) ? 'out' : ''}" title="${B.done.includes(i) ? 'conquistato' : 'da conquistare'}">🍦</span>`).join('')}`;
  if (el._h !== h) { el._h = h; el.innerHTML = h; }   // solo quando cambia: se no l'animazione ricomincia di continuo
}

const wOf = (st, t) => Math.round(Core.stepTarget(st, t, S.profile.ftp) * R.intensity / 100);
// blocco identico a quello prima (stesso nome, stessi watt): per chi pedala non cambia nulla
function sameStep(a, b) { return !!(a && b) && a.label === b.label && !!a.free === !!b.free && a.cad === b.cad && (a.free || (wOf(a, a.d) === wOf(b, 0) && wOf(b, 0) === wOf(b, b.d))); }
function announceStep(step, loc, extra = '') {
  const first = loc.i === 0, who = first && S.profile.name ? S.profile.name + ', ' : '';
  let lead = first ? who + (who ? 'si parte' : 'Si parte') + '. ' : '';
  if (first && R.bday) lead = `${R.bday.day === 18 ? 'Buon compleanno' : 'Auguri ancora'}${bdayName()}! Si parte. `;
  lead += extra;
  const lab = Core.sayLabel(step);
  if (!extra && !step.free && loc.tIn <= 5 && R.wk && sameStep(R.wk.steps[loc.i - 1], step)) { say(`Si continua a ${wOf(step, 0)} watt, ancora ${Core.sayDur(step.d)}.`, 'high'); return; }
  if (step.free) { say(`${lead}${lab}. Pedala libera, ${loc.tIn > 5 ? 'ancora ' + Core.sayDur(loc.left) : Core.sayDur(step.d)}.`, 'high'); return; }
  const late = loc.tIn > 5, dur = late ? 'ancora ' + Core.sayDur(loc.left) : Core.sayDur(step.d);   // ripresa a blocco già iniziato
  const a = wOf(step, 0), z = wOf(step, step.d);
  const body = Math.abs(z - a) >= 5 ? `${lab}. ${z > a ? 'A salire' : 'A scendere'} da ${a} a ${z} watt, ${dur}.` : step.d < 30 ? `${lab}${lab === 'Sprint' ? '!' : '.'} ${a} watt.` : `${lab}. ${a} watt, ${late ? '' : 'per '}${dur}.${step.cad ? ` Cadenza ${step.cad}.` : ''}`;
  say(lead + body, 'high');
}
// Segnali mentre pedali: sei in zona o no, avviso 10 secondi prima del cambio, incoraggiamenti.
function coachCues(step, loc, p, c, hasCad) {
  const q = R.cue, tg = targetW();
  const erg = ergActive();
  if (step.d >= 25 && q.ten !== loc.i && loc.left <= 10 + (S.profile.voice ? voiceLead() : 0) && loc.left >= 8) {
    q.ten = loc.i;
    const nx = R.wk.steps[loc.i + 1];
    if (sameStep(step, nx)) { /* nessun cambio da annunciare */ }
    else if (nx) say(`Tra dieci secondi. ${Core.sayLabel(nx)}${nx.free ? ', libero' : ', ' + wOf(nx, 0) + ' watt'}.`, 'high');
    else if (!R.bday) say('Ultimi dieci secondi.', 'high');
  }
  // riferimenti nei blocchi lunghi: metà e ultimo minuto (se sta parlando, si riprova nei secondi dopo)
  if (!R.bday) {
    const half = Math.floor(step.d / 2), hardStep = !step.free && tg >= S.profile.ftp * 0.75;
    if (step.d >= 600 && q.half !== loc.i && loc.tIn >= half && loc.tIn < half + 8 && say(`Metà blocco. Ancora ${Core.sayDur(Math.round(loc.left / 30) * 30)}.`)) { q.half = loc.i; q.lastCheer = R.sec; }
    if (step.d >= 240 && hardStep && q.lastMin !== loc.i && loc.left <= 60 && loc.left > 52 && say('Ultimo minuto.')) q.lastMin = loc.i;
  }
  R.track = null;
  // con la protezione attiva o durante la risalita i watt sono abbassati apposta: niente «spingi»
  if (erg && (R.rescue || R.resume)) return;
  if (!step.free && tg > 0 && step.d >= 30 && loc.tIn >= (erg ? 12 : 8)) {
    const D = R.data, recent = D.p.slice(-6);
    const st = Core.powerStatus(recent, tg);
    R.track = st;
    if (st) {
      if (st.state === 'ok') {
        q.inz++; q.out = 0;
        if (q.inz >= 3 && (!q.reached || q.wasOut) && q.ten !== loc.i && say(q.reached ? 'Di nuovo in zona.' : 'In zona.', 'high')) {
          beep(1320, 0.12); q.reached = true; q.wasOut = false; q.lastTrack = R.sec;
        }
      } else if (st.state !== 'near') {
        q.inz = 0; q.out++;
        const lim = erg ? 14 : 8;
        if (q.out >= lim) q.wasOut = true;
        if (q.out >= lim && R.sec - q.lastTrack >= 25) {
          const n = Core.roundW5(st.diff);
          const msg = st.state === 'low'
            ? (erg ? 'Alza un po’ la cadenza: ai watt ci pensa il rullo.' : `Un po' più forte: mancano circa ${n} watt.`)
            : (erg ? 'Cadenza regolare: ai watt ci pensa il rullo.' : `Un po' più leggero: sei sopra di circa ${n} watt.`);
          if (say(msg)) q.lastTrack = R.sec;
        }
      } else { q.inz = 0; }
    }
  }
  if (step.cad && hasCad && c != null && Math.abs(c - step.cad) > 10 && R.sec - (q.lastCad || -99) >= 30 && loc.tIn >= 10) { if (say(`Cadenza ${step.cad}.`)) q.lastCad = R.sec; }
  if (S.profile.cheer && !step.free && tg > 0 && R.sec - q.lastCheer >= 150 && R.sec - q.lastTrack >= 8) {
    const hard = tg >= S.profile.ftp * 0.75, mid = step.d >= 120 && loc.tIn >= step.d / 2 && loc.left > 40;
    const ch = (end, n) => R.bday ? (end ? BDAY.cheersEnd : BDAY.cheers)[n % (end ? BDAY.cheersEnd : BDAY.cheers).length] : Core.cheer(end, n);
    if (loc.left <= 30 && loc.left > 17 && step.d >= 90 && hard) { if (say(ch(true, q.n))) { q.lastCheer = R.sec; q.n++; } }
    else if (hard && mid) { const ph = ch(false, q.n); const nm = S.profile.name && q.n % 3 === 1; if (say(nm ? S.profile.name + ', ' + ph.charAt(0).toLowerCase() + ph.slice(1) : ph)) { q.lastCheer = R.sec; q.n++; } }
  }
}

// watt dell'ultimo secondo: media dei pacchetti ricevuti (il D100 ne manda 4), non solo l'ultimo
function secPower() {
  const now = performance.now(), a = S.live.buf.filter(x => now - x[0] < 1000);
  return a.length ? a.reduce((x, y) => x + y[1], 0) / a.length : S.live.power ?? 0;
}
function onSecond() {
  const L = S.live, ok = fresh();
  if (S.trainer && S.trainer.isDemo) R.demo = true;
  const p = ok ? secPower() : 0, v = ok ? (L.speed ?? 0) : 0, h = liveHr();
  // cadenza misurata (sensore o rullo): serve alla protezione ERG e al test a rampa
  const cn = cadNow();
  const hasCad = !!L.cadSeen || cn.src === 'sensor';
  const c = (cn.src === 'sensor' || cn.src === 'trainer') ? cn.v : (hasCad ? 0 : null);
  // cadenza registrata: anche quella stimata
  const cRec = cn.v != null ? cn.v : (hasCad ? 0 : null);
  if (cn.src && R.cadSrc) { R.cadSrc[cn.src] = (R.cadSrc[cn.src] || 0) + 1; if (R.cadSrc[cn.src] === 1) logEvent('cadenza', `in uso ${CAD_SRC[cn.src]}${cn.src === 'est' ? ` (corona ${S.profile.cadRing}, fattore ${fmt(cadK(), 2)}${S.profile.cadK ? ' tarato' : ''})` : ''}`); }
  R.dist += v / 3.6;
  const loc = curLoc();
  const D = R.data;
  const t = Math.max(D.t.length ? D.t[D.t.length - 1] + 1 : 0, Math.round((Date.now() - R.start) / 1000));
  const tg = (R.mode === 'erg' || R.wk) ? targetW() : null;
  D.t.push(t); D.p.push(Math.round(p)); D.c.push(cRec == null ? null : Math.round(cRec)); D.h.push(h ? Math.round(h) : null);
  D.v.push(Math.round(v * 10) / 10); D.d.push(Math.round(R.dist * 10) / 10);
  D.g.push(tg != null ? Math.round(tg) : null); D.st.push(R.wk ? (loc ? loc.i : -1) : null);
  if (R.trace) R.trace[R.sec] = Math.round(p);

  // questa funzione chiude il secondo appena passato: voce e bip riguardano quello che comincia, lo stesso che si legge sullo schermo
  const next = R.wk && R.rampFtp == null ? Core.locate(R.wk.steps, R.sec + 1) : null;
  try { rideCues(next, cn, p, c, hasCad); } catch (e) { cueError(e); }   // un intoppo in voce o messaggi non deve toccare la registrazione
  if (R.rescue && !ergActive()) clearRescue();
  rideGuard(loc, cn, p, c, hasCad, ok);
  if (R.sec % 15 === 0) autosave();
}
function cueError(e) { if (!R._err || R._err !== e.message) { R._err = e.message; logEvent('errore', 'segnali: ' + e.message); } }
function rideCues(loc, cn, p, c, hasCad) {
  // cambio step e segnali acustici
  if (R.wk) {
    if (loc && loc.i !== R.stepIdx) {
      if (R.stepIdx !== -1 && !sameStep(R.wk.steps[loc.i - 1], R.wk.steps[loc.i])) beep(1175, 0.35);
      R.stepIdx = loc.i; R.offset = 0; R.sent = null;
      if (R.cue) { R.cue.reached = false; R.cue.out = 0; R.cue.inz = 0; R.cue.wasOut = false; }
      if (R.wk.rampTest) rampAnnounce(loc); else announceStep(R.wk.steps[loc.i], loc, bdayOnStep(loc));
    }
    if (R.cue && loc && R.state === 'running') { if (R.wk.rampTest) rampCues(loc, cn.v); else coachCues(R.wk.steps[loc.i], loc, p, c, hasCad); }
    bdayTick();
    if (loc && loc.left <= 3 && loc.left >= 1 && !sameStep(R.wk.steps[loc.i], R.wk.steps[loc.i + 1])) beep(880, 0.09);
    if (!loc && !R.wkDone && R.wk.rampTest && R.rampFtp == null) endRampTest();
    if (!loc && !R.wkDone) {
      R.wkDone = true; R.stepIdx = -1; beep(1175, 0.6);
      if (R.bday) {
        say(`Allenamento completato! ${R.bday.day === 18 ? 'Buon compleanno' : 'Auguri ancora'}${bdayName()}. ${bdayAge() ? bdayAge() + ' anni e ' : ''}quattro gelati conquistati: regalo meritato.`, 'high');
        confetti(140);
        R.banner = { text: `🎉 Allenamento completato! ${R.bday.day === 18 ? 'Buon compleanno' : 'Auguri ancora'}${bdayName()}: quattro gelati conquistati 🍦. Tocca Termina per salvare.`, kind: 'ok' };
      } else {
        say('Allenamento completato. Ottimo lavoro.', 'high');
        R.banner = { text: 'Allenamento completato. Puoi continuare a pedalare libera o toccare Termina per salvare.', kind: 'ok' };
      }
    }
  }
}
function rideGuard(loc, cn, p, c, hasCad, ok) {
  // test a rampa: fine automatica quando la cadenza crolla
  if (R.wk && R.wk.rampTest && loc && loc.i > 0 && R.rampFtp == null) {
    const rt = ergCmd() || 0;   // con la protezione attiva conta il comando ridotto, non il gradino
    const failing = hasCad ? c < RAMP.cadMin : (rt > 0 && p < rt * 0.6);
    R.rampLow = failing ? R.rampLow + 1 : 0;
    if (R.rampLow >= RAMP.failSec) endRampTest();
  }
  // protezione ERG: watt dimezzati se la pedalata si ferma o la cadenza crolla, poi risalita graduale.
  // «Ferma»: cadenza (anche stimata) sotto 40 e watt sotto il 75% del comando per 2 s. Con i watt al comando
  // non scatta: le ripetute di forza a 40-50 rpm restano possibili. Nel test a rampa vale solo «ferma».
  if (ergActive() && R.state === 'running' && R.rampFtp == null) {
    const tw = targetW() || 0, ramp = !!(R.wk && R.wk.rampTest), cmd = ergCmd() || 0, ce = cn.v;
    if (!R.rescue) {
      const stop = ce != null && ce < 40 && p < cmd * 0.75;
      const slow = !ramp && (hasCad ? c < 45 : (ce == null && p < tw * 0.4));
      const why = stop ? 'stop' : slow ? 'slow' : null;
      R.lowCad = (why && tw >= 90 && ok) ? R.lowCad + 1 : 0;
      if (R.lowCad >= (why === 'stop' ? 2 : 4)) {
        logEvent('allenamento', `protezione ERG attivata (${why === 'stop' ? 'pedalata ferma' : 'cadenza bassa'})`); addEvent('rescue', { on: true });
        Object.assign(R, { rescue: true, rescueWhy: why, resume: null, highCad: 0 });
        R.banner = { text: why === 'stop' ? 'Pedalata ferma: resistenza abbassata. Riparti con calma: i watt tornano all’obiettivo in pochi secondi.' : hasCad ? 'Cadenza troppo bassa: resistenza dimezzata. Torna sopra 70 rpm e i watt tornano all’obiettivo.' : 'Pedalata in calo: resistenza dimezzata. Riprendi ritmo e i watt tornano all’obiettivo.', kind: 'warn', rescue: true };
        say(why === 'stop' ? 'Resistenza abbassata. Riparti con calma.' : 'Resistenza dimezzata. Riprendi ritmo.', 'high');
      }
    } else {
      const back = R.rescueWhy === 'stop' ? (ce != null && ce >= 50) : (hasCad ? c >= 70 : p >= Math.max(50, tw * 0.5) * 0.85);
      R.highCad = back ? R.highCad + 1 : 0;
      if (R.highCad >= (R.rescueWhy === 'stop' ? 2 : 3)) {
        addEvent('rescue', { on: false });
        Object.assign(R, { rescue: false, rescueWhy: null, lowCad: 0, banner: R.banner && R.banner.rescue ? null : R.banner, resume: { from: Math.max(50, tw * 0.5), at: R.sec } });
        toast('Si torna all’obiettivo in pochi secondi'); say('Bene. Si torna all’obiettivo.', 'high');
      }
    }
  }
}
function endRampTest() {
  const best = Core.bestAvg(R.data.p, 60);
  const ftp = best ? Math.round(best * RAMP.k) : null;
  // da qui il programma è finito (curLoc → null): il rullo passa a pendenza leggera per sciogliere le gambe
  R.rampFtp = ftp || 0; R.rampBest = best ? Math.round(best) : null;
  R.wkDone = true; R.stepIdx = -1;
  R.mode = 'sim'; R.grade = 0; R.gear = 4; R.sent = null;
  logEvent('allenamento', `test FTP finito a ${fmtDur(R.sec)}: miglior minuto ${R.rampBest ?? '–'} W, FTP stimata ${ftp ?? '–'} W`);
  logEvent('modalità', 'test FTP finito: passata a pendenza'); addEvent('mode', { v: 'sim' });
  beep(1175, 0.6);
  if (ftp) {
    say(`Test finito, bravissima! FTP stimata: ${ftp} watt. Ora pedala piano per qualche minuto, poi tocca Termina e salva.`, 'high');
    R.banner = { text: `Test finito! FTP stimata: ${ftp} W (miglior minuto ${R.rampBest} W). Pedala piano 5–10 minuti, poi tocca Termina e Salva: potrai usarla come nuova FTP.`, kind: 'ok' };
  } else {
    say('Test finito, ma i dati non bastano per stimare la FTP.', 'high');
    R.banner = { text: 'Test finito: dati insufficienti per stimare la FTP (serve almeno un minuto di potenza registrata).', kind: 'warn' };
  }
}
// Voce del test: annunci brevi a ogni gradino, niente preavvisi ripetuti né incoraggiamenti generici.
const RAMP_CHEERS = ['Brava, tieni la cadenza.', 'Gambe che girano: vai!', 'Ancora un gradino, ce la fai.', 'Respira e spingi.', 'Ogni minuto in più conta.', 'Stringi i denti, sei fortissima.'];
function rampAnnounce(loc) {
  const st = R.wk.steps[loc.i], w = Math.round(st.a);
  if (loc.i === 0) {
    const who = S.profile.name ? S.profile.name + ', s' : 'S';
    say(`${who}i parte. Cinque minuti di riscaldamento, da 60 a ${RAMP.start} watt. Cadenza tra 85 e 95, il rullo regola i watt da solo.`, 'high');
  } else if (loc.i === 1) {
    say(`Inizia il test: ${w} watt. Ogni minuto si sale di ${RAMP.inc} watt. Vai finché ce la fai.`, 'high');
  } else {
    const hard = w >= (S.profile.ftp || 150) * 0.9;
    say(hard ? `${w} watt. ${RAMP_CHEERS[(loc.i - 2) % RAMP_CHEERS.length]}` : `${w} watt.`, 'high');
  }
}
function rampCues(loc, c) {
  const q = R.cue; R.track = null;
  // cadenza che cala sotto 80 nei gradini: in ERG pedalare più agile aiuta a non piantarsi.
  // Vale anche la cadenza stimata dalla velocità del rullo: a rapporto fisso segue fedelmente la pedalata.
  if (loc.i > 0 && c != null && c > 0 && c < 80 && loc.tIn >= 8 && R.sec - (q.lastCad || -99) >= 20) {
    if (say('Gira le gambe: cadenza sopra 80.')) q.lastCad = R.sec;
  }
}
// Guida prima del test: in cosa consiste, controlli dei dispositivi e impostazioni fissate.
function rampExpect() {
  const ftp = S.profile.ftp || 150, best = ftp / RAMP.k;
  const n = Math.max(0, Math.ceil((best - RAMP.start) / RAMP.inc));
  return { w: RAMP.start + n * RAMP.inc, min: Math.round(RAMP.warm / 60 + n + 1) };
}
function rampChecks() {
  const t = S.trainer, on = !!t && S.trainerState === 'on', demo = !!(t && t.isDemo);
  const ctrl = on && !!t.canControl;
  const hrOn = (S.hr && S.hrState === 'on') || liveHr() != null;
  const cn = cadNow(), cadReal = !!S.live.cadSeen || cn.src === 'sensor';
  const items = [
    { ok: on && ctrl && !demo, warn: !on || demo || !ctrl, txt: !t || !on ? 'Rullo non collegato' : demo ? 'Sei in modalità demo: per il test vero collega il rullo' : ctrl ? `Rullo collegato: regola i watt da solo (ERG)` : 'Il rullo è collegato in sola lettura: non può impostare i watt, ricollegalo', btn: !on || demo || !ctrl ? '<button class="btn" data-rt="tr">Collega il rullo</button>' : '' },
    { ok: hrOn, warn: !hrOn, txt: hrOn ? 'Cardio collegato' : 'Cardio non collegato (consigliato: sulla COROS attiva Trasmetti FC)', btn: hrOn ? '' : '<button class="btn" data-rt="hr">Collega il cardio</button>' },
    { ok: cadReal, warn: !cadReal, txt: cadReal ? 'Cadenza misurata: il test si ferma da solo quando scende sotto 55 rpm' : on ? 'Cadenza stimata dalla velocità del rullo: non cambiare rapporto, così resta affidabile. Il test si ferma da solo quando la potenza crolla' : 'Cadenza: si vede appena colleghi il rullo e pedali' },
    { ok: true, txt: `FTP attuale ${S.profile.ftp} W, peso ${S.profile.weight} kg <a href="#" data-rt="prof">modifica</a>` }
  ];
  return { ready: on && (ctrl || demo), html: items.map(x => `<li class="${x.ok ? 'ok' : x.warn ? 'warn' : ''}"><span>${x.ok ? '✓' : x.warn ? '!' : '·'}</span><div>${x.txt}${x.btn ? `<div class="row">${x.btn}</div>` : ''}</div></li>`).join('') };
}
function rampGuide() {
  const ex = rampExpect();
  sheet(`<h2>Test FTP a rampa</h2>
    <p><b>In cosa consiste.</b> Serve a stimare la FTP, la potenza che riesci a tenere per circa un’ora: tutte le zone degli allenamenti si calcolano da lì.</p>
    <ol class="rt-how">
      <li><b>5 minuti di riscaldamento</b>, da 60 a ${RAMP.start} W.</li>
      <li><b>Poi la rampa:</b> si parte da ${RAMP.start} W e <b>ogni minuto +${RAMP.inc} W</b>. Il rullo imposta i watt da solo (ERG): tu pensa solo a tenere la <b>cadenza tra 85 e 95</b>, seduta, senza cambiare rapporto.</li>
      <li><b>Vai fino allo sfinimento.</b> È normale che diventi durissimo: ogni minuto in più alza la stima. Il test finisce da solo quando la pedalata crolla, oppure tocca Termina.</li>
      <li><b>Risultato:</b> FTP = 75% del miglior minuto. Con la FTP attuale (${S.profile.ftp} W) il gradino da raggiungere è intorno a <b>${ex.w} W</b>, verso il minuto ${ex.min}: prova a superarlo!</li>
    </ol>
    <h3>Controlli</h3>
    <ul class="rt-check" id="rtCheck"></ul>
    <h3>Prima di partire</h3>
    <ul class="rt-tips">
      <li>Riposata: niente allenamenti duri ieri. Mangiato 2–3 ore prima.</li>
      <li>Ventilatore acceso, borraccia e asciugamano a portata di mano.</li>
      <li>Corona piccola e un pignone centrale; non cambiarlo durante il test.</li>
      <li>Alla fine pedala piano 5–10 minuti, poi Termina → Salva → <b>Usa come FTP</b>.</li>
    </ul>
    <p class="muted">Impostati in automatico: modalità ERG, intensità 100%, nessuna correzione dei watt. Durante il test i controlli per cambiare i watt sono nascosti.</p>
    <div class="row"><button class="btn primary big" id="rtGo">Inizia il test</button></div>
    <p class="muted" id="rtWhy"></p>`,
    { onMount: (el, close) => {
      let last = '';
      const draw = () => {
        if (!el.isConnected) { clearInterval(h); return; }
        const c = rampChecks();
        if (c.html !== last) { el.querySelector('#rtCheck').innerHTML = c.html; last = c.html; }
        el.querySelector('#rtGo').disabled = !c.ready;
        el.querySelector('#rtWhy').textContent = c.ready ? '' : 'Collega il rullo per iniziare.';
      };
      const h = setInterval(draw, 1000); draw();
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-rt]'); if (!b) return;
        e.preventDefault();
        if (b.dataset.rt === 'tr') connectTrainer();
        else if (b.dataset.rt === 'hr') connectHr();
        else if (b.dataset.rt === 'prof') { close(); showView('profile'); }
      });
      el.querySelector('#rtGo').onclick = () => {
        if (!rampChecks().ready) return;
        Object.assign(R, { rampOk: true, hrAsked: true, mode: 'erg', intensity: 100, offset: 0, sent: null });
        logEvent('allenamento', `test FTP: guida confermata (FTP ${S.profile.ftp} W)`);
        close(); startRide();
      };
    } });
}

function tick() {
  const now = performance.now();
  const dt = Math.min(5000, now - R.lastTick);
  R.lastTick = now;
  if (R.state === 'running') {
    R.ms += dt;
    let guard = 0;
    while (R.sec < Math.floor(R.ms / 1000) && guard++ < 10) { try { onSecond(); } catch (e) { cueError(e); } R.sec++; }
    if (R.sec < Math.floor(R.ms / 1000)) R.ms = R.sec * 1000;
  }
  // sorveglianza: rullo collegato ma senza dati
  if (R.state === 'running' && S.trainer && S.trainerState === 'on') {
    const gap = now - S.live.lastData;
    if (gap > 6000 && !R.gapWarned) {
      R.gapWarned = true; logEvent('rullo', 'nessun dato da 6 s'); say('Il rullo non manda dati.', 'high');
      if (!R.banner) R.banner = { text: 'Il rullo non sta inviando dati. Se non riparte da solo, tocca “Rullo” in alto e ricollegalo: la registrazione continua.', kind: 'warn', gap: true };
    } else if (gap < 3000 && R.gapWarned) {
      R.gapWarned = false; logEvent('rullo', 'dati ripresi');
      if (R.banner && R.banner.gap) R.banner = null;
    }
  }
  applyControl(); watchResponse();
  const full = R.sec !== R._fullSec;
  R._fullSec = R.sec;
  try { renderRide(full); Mini.update(); } catch (e) { cueError(e); }
}

function finishRide() {
  if (R.state === 'running') R.pauseT = Date.now();
  pauseRide(true);
  const dur = R.data ? R.data.t.length : 0;
  sheet(`<h2>Terminare l’allenamento?</h2><p>${fmtDur(dur)} registrati.</p>
    <div class="row"><button class="btn primary" id="f1">Salva</button><button class="btn" id="f2">Continua</button></div>
    <div class="row"><button class="btn danger subtle" id="f3">Elimina senza salvare</button></div>`,
    { onMount: (el, close) => {
      el.querySelector('#f1').onclick = () => { close(); saveRide(); };
      el.querySelector('#f2').onclick = () => { close(); resumeRide(); };
      el.querySelector('#f3').onclick = () => { if (confirm('Eliminare definitivamente questo allenamento?')) { close(); resetRide(); } };
    } });
}
function resetRide() {
  if (R.rampFtp != null) { R.mode = 'erg'; R.gear = 6; }   // il test finito aveva messo la pendenza
  Object.assign(R, { state: 'idle', intensity: 100, saving: false, trace: null, demo: false, ms: 0, sec: 0, data: null, dist: 0, stepIdx: -1, offset: 0, rescue: false, rescueWhy: null, resume: null, banner: null, wkDone: false, rampFtp: null, rampBest: null, rampOk: false, sent: null, events: null, pauseT: 0, hrAsked: false, cue: null, track: null, bday: null });
  store.del('live');
  keepAwake(false);
  document.body.classList.remove('riding');
  renderRide(true);
}
async function saveRide() {
  if (R.saving) return;
  if (!R.data || !R.data.t.length) { resetRide(); return; }
  // FTP dal test: solo se è partita la rampa vera (chi si ferma nel riscaldamento non ha fatto il test)
  const rampStarted = !!(R.wk && R.wk.rampTest && R.data.st.some(x => x >= 1));
  const sess = {
    id: uid('s'), start: R.start, name: R.wk ? R.wk.name : 'Pedalata libera', ftp: S.profile.ftp,
    steps: savedSteps(),
    events: R.events || [],
    rampFtp: R.rampFtp ?? (rampStarted ? Math.round((Core.bestAvg(R.data.p, 60) || 0) * 0.75) || null : null),
    cadEst: cadMostlyEst(),
    ...(R.bday ? { bday: R.bday.day } : {}),
    ...(R.demo ? { demo: true } : {}),
    data: R.data
  };
  R.saving = true;
  autosave();
  let ok = false;
  try { ok = await persistSession(sess); } catch (e) { logEvent('archivio', 'salvataggio: ' + e.message); }
  R.saving = false;
  if (ok) {
    logEvent('allenamento', `salvato ${fmtDur(sess.data.t.length)}`);
    const toStrava = !sess.demo && Strava.enqueue(sess.id);
    resetRide(); renderHistory(); await openSession(sess.id, true);
    if (toStrava) Strava.sync();
  } else toast('Salvataggio non riuscito: l’allenamento resta recuperabile dallo Storico.');
}
async function persistSession(sess) {
  if (!(await db.set('s.' + sess.id, sess))) return false;
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  // se l'elenco non ci sta, si libera la bozza (l'allenamento intero è già in archivio) e si riprova
  if (!addToIndex(sess)) { store.del('live'); addToIndex(sess); }
  return true;
}
function addToIndex(sess) {
  const sum = Core.summarize(sess, S.profile);
  const idx = store.get('sessions', []).filter(s => s.id !== sess.id);
  idx.push({ id: sess.id, start: sess.start, name: sess.name, dur: sum.dur, dist: sum.dist, avgP: sum.avgP, np: sum.np, tss: sum.tss, avgH: sum.avgH, ...(sess.coachSent ? { sent: 1 } : {}), ...(sess.demo ? { demo: 1 } : {}) });
  return store.set('sessions', idx.sort((a, b) => b.start - a.start));
}
// programma salvato con l'allenamento: etichetta e durata come sempre, più i watt (a, b) per il confronto nel report
// Risultato del test a rampa nella scheda della sessione
function rampInfo(sess) {
  const d = sess.data || {}, best = Math.round(Core.bestAvg(d.p || [], 60) || 0);
  let top = 0; (d.g || []).forEach((x, i) => { if (x != null && (d.st || [])[i] > 0) top = Math.max(top, x); });
  const kg = S.profile.weight || 0;
  return { best, top: top || null, wkg: kg ? sess.rampFtp / kg : null, prev: sess.ftp || S.profile.ftp };
}
// Cadenza media del primo e dell'ultimo gradino completo (almeno 30 s): un calo forte fa sottostimare la FTP
function rampCad(sess) {
  const d = sess.data || {}, m = {};
  (d.st || []).forEach((s, i) => { const c = (d.c || [])[i]; if (s > 0 && c != null && c > 0) (m[s] = m[s] || []).push(c); });
  const ks = Object.keys(m).map(Number).filter(k => m[k].length >= 30).sort((a, b) => a - b);
  if (ks.length < 3) return null;
  const avg = k => Math.round(m[k].reduce((a, b) => a + b, 0) / m[k].length);
  const from = avg(ks[0]), to = avg(ks[ks.length - 1]);
  return { from, to, drop: from - to };
}
function rampCadNote(sess) {
  const c = rampCad(sess);
  if (!c || c.drop < 15) return '';
  return `La cadenza è scesa da circa ${c.from} a circa ${c.to} rpm${sess.cadEst ? ' (stimata)' : ''}. Con il rullo in ERG, a cadenza bassa ogni pedalata richiede più forza e le gambe cedono prima: la FTP stimata è probabilmente più bassa di quella vera. Al prossimo test tieni 85–95 rpm fino alla fine.`;
}
function rampCard(sess) {
  const r = rampInfo(sess), ratio = r.prev ? sess.rampFtp / r.prev : 1;
  const note = ratio < 0.9 ? '<p class="g-warn">È molto più bassa della FTP di prima: se ti sei fermata prima dello sfinimento o non eri riposata, la stima esce bassa. Parlane con il coach prima di cambiarla.</p>'
    : ratio > 1.1 ? '<p class="g-warn">È molto più alta della FTP di prima: ottimo! Confrontala con il coach prima di cambiarla.</p>' : '';
  return `<div class="card ok" id="rampRes"><b>FTP stimata: ${esc(sess.rampFtp)} W${r.wkg ? ` · ${fmt(r.wkg, 2)} W/kg` : ''}</b>
    <p>Miglior minuto ${r.best} W${r.top ? `, ultimo gradino ${r.top} W` : ''}. FTP usata finora: ${r.prev} W.</p>${note}${rampCadNote(sess) ? `<p class="g-warn">${rampCadNote(sess)}</p>` : ''}
    <p class="muted">Con la nuova FTP tutti gli allenamenti dell’app si ricalibrano. Aggiornala anche su CoachPeaking (o comunicala al coach): gli allenamenti che importi da lì usano le percentuali della FTP.</p>
    <div class="row"><button class="btn primary" id="setFtp" ${S.profile.ftp === sess.rampFtp ? 'disabled' : ''}>${S.profile.ftp === sess.rampFtp ? `FTP già impostata a ${sess.rampFtp} W` : `Usa ${sess.rampFtp} W come FTP`}</button></div></div>`;
}
function savedSteps() { return R.wk ? R.wk.steps.map(s => ({ label: s.label, d: s.d, a: s.a, b: s.b, abs: !!s.abs, free: !!s.free })) : null; }
function autosave() {
  if (!R.data || R.state === 'idle') return;
  store.set('live', { start: R.start, name: R.wk ? R.wk.name : 'Pedalata libera', ftp: S.profile.ftp, steps: savedSteps(), events: R.events || [], data: R.data, rampFtp: R.rampFtp, cadEst: cadMostlyEst(), ...(R.demo ? { demo: true } : {}),
    // quel che serve per continuare dopo una chiusura improvvisa
    live: { at: Date.now(), wk: R.wk, sec: R.sec, mode: R.mode, ergW: R.ergW, intensity: R.intensity, grade: R.grade, gear: R.gear, cadSrc: R.cadSrc } });
}
function cadMostlyEst() { const c = R.cadSrc || {}; return (c.est || 0) > (c.sensor || 0) + (c.trainer || 0); }

/* ---------- UI: struttura ---------- */
function toast(msg, act) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show'); t.classList.toggle('act', !!act);
  if (act) {
    const b = document.createElement('button'); b.textContent = act.label; t.append(' ', b);
    b.onclick = () => { t.classList.remove('show', 'act'); act.fn(); };
  }
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show', 'act'), act ? 6000 : 3800);
}
function sheet(html, { onMount, wide } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-bg"></div><div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><button class="sheet-x" aria-label="Chiudi">✕</button><div class="sheet-body">${html}</div></div>`;
  $('sheets').appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector('.sheet-bg').onclick = close;
  wrap.querySelector('.sheet-x').onclick = close;
  if (onMount) requestAnimationFrame(() => onMount(wrap.querySelector('.sheet-body'), close));
  return close;
}
function showView(v) {
  document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== 'v-' + v; });
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.v === v ? 'page' : 'false'));
  if (v === 'workouts') renderWorkouts();
  if (v === 'history') renderHistory();
  if (v === 'profile') renderProfile();
  if (v === 'ride') renderRide(true);
}

/* ---------- Disegno ---------- */
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function canvasCtx(c) {
  const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  const w = Math.max(10, r.width), h = Math.max(10, r.height);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
const zoneColor = frac => Core.ZONES[Core.zoneIndex(frac)].color;

function drawWorkout(c, steps, ftp, opt = {}) {
  const { ctx, w, h } = canvasCtx(c);
  const total = Core.totalDur(steps) || 1;
  const span = Math.max(total, opt.span || 0);
  let top = ftp * 1.25;
  steps.forEach(s => { if (!s.free) top = Math.max(top, Core.stepTarget(s, 0, ftp), Core.stepTarget(s, s.d, ftp)); });
  if (opt.trace) opt.trace.forEach(v => { if (v) top = Math.max(top, v); });
  top *= 1.08;
  const X = t => t / span * w, Y = v => h - v / top * h;
  // linea FTP
  ctx.strokeStyle = css('--line'); ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(0, Y(ftp)); ctx.lineTo(w, Y(ftp)); ctx.stroke(); ctx.setLineDash([]);
  let acc = 0;
  steps.forEach(s => {
    const x0 = X(acc), x1 = X(acc + s.d);
    if (s.free) {
      ctx.fillStyle = css('--surface2'); ctx.fillRect(x0, Y(ftp * 0.5), x1 - x0, h - Y(ftp * 0.5));
    } else {
      const a = Core.stepTarget(s, 0, ftp), b = Core.stepTarget(s, s.d, ftp);
      ctx.fillStyle = zoneColor((a + b) / 2 / ftp);
      const r = Math.min(4, (x1 - x0) / 4, (h - Math.max(Y(a), Y(b))) / 2);      // angoli in alto appena smussati
      ctx.beginPath(); ctx.moveTo(x0, h);
      if (r > 0.5) { ctx.arcTo(x0, Y(a), x1, Y(b), r); ctx.arcTo(x1, Y(b), x1, h, r); } else { ctx.lineTo(x0, Y(a)); ctx.lineTo(x1, Y(b)); }
      ctx.lineTo(x1, h); ctx.closePath(); ctx.fill();
    }
    if (x1 - x0 > 1.5) { ctx.fillStyle = css('--surface'); ctx.fillRect(x1 - 0.5, 0, 1, h); }
    acc += s.d;
  });
  if (opt.cursor != null) {
    ctx.fillStyle = css('--veil'); ctx.fillRect(0, 0, X(opt.cursor), h);
  }
  if (opt.trace && opt.trace.length) {
    ctx.strokeStyle = css('--ink'); ctx.lineWidth = 1.6; ctx.beginPath();
    opt.trace.forEach((v, i) => { const x = X(i), y = Y(v || 0); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
  if (opt.cursor != null) {
    ctx.fillStyle = css('--ink'); ctx.fillRect(X(opt.cursor) - 1, 0, 2, h);
  }
}
function drawFreeTrace(c, data, ftp) {
  const { ctx, w, h } = canvasCtx(c);
  const win = 600, p = data ? data.p.slice(-win) : [];
  const top = Math.max(ftp * 1.4, ...p) * 1.05;
  ctx.strokeStyle = css('--line'); ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(0, h - ftp / top * h); ctx.lineTo(w, h - ftp / top * h); ctx.stroke(); ctx.setLineDash([]);
  const bw = w / win;
  p.forEach((v, i) => { ctx.fillStyle = zoneColor(v / ftp); const bh = v / top * h; ctx.fillRect(i * bw, h - bh, Math.max(1, bw + 0.3), bh); });
  if (!p.length) { ctx.fillStyle = css('--ink2'); ctx.font = `500 13px ${css('--font')}`; ctx.fillText('Gli ultimi 10 minuti di potenza compariranno qui', 8, h / 2 + 4); }
}
function drawSessionChart(c, sess, sum) {
  const { ctx, w, h } = canvasCtx(c);
  const D = sess.data, n = D.t.length, ftp = sess.ftp;
  if (!n) return;
  const padB = 18, H = h - padB;
  const top = Math.max(ftp * 1.3, sum.maxP || 0) * 1.05;
  const cols = Math.min(n, Math.floor(w));
  const bin = n / cols, cw = w / cols;
  for (let k = 0; k < cols; k++) {
    const a = Math.floor(k * bin), b = Math.max(a + 1, Math.floor((k + 1) * bin));
    let s = 0; for (let i = a; i < b; i++) s += D.p[i] || 0;
    const v = s / (b - a), bh = v / top * H;
    ctx.fillStyle = zoneColor(v / ftp); ctx.fillRect(k * cw, H - bh, cw + 0.4, bh);
  }
  // obiettivo
  ctx.strokeStyle = css('--ink'); ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]); ctx.beginPath();
  let pen = false;
  for (let k = 0; k < cols; k++) { const i = Math.floor(k * bin), g = D.g[i]; if (g == null) { pen = false; continue; } const y = H - g / top * H; pen ? ctx.lineTo(k * cw, y) : ctx.moveTo(k * cw, y); pen = true; }
  ctx.stroke(); ctx.setLineDash([]);
  // cardio
  if (sum.hasHr) {
    const hmin = 60, hmax = Math.max(180, sum.maxH || 0);
    ctx.strokeStyle = css('--hr'); ctx.lineWidth = 1.8; ctx.beginPath(); pen = false;
    for (let k = 0; k < cols; k++) { const v = D.h[Math.floor(k * bin)]; if (!v) { pen = false; continue; } const y = H - (v - hmin) / (hmax - hmin) * H; pen ? ctx.lineTo(k * cw, y) : ctx.moveTo(k * cw, y); pen = true; }
    ctx.stroke();
  }
  ctx.fillStyle = css('--ink2'); ctx.font = `500 11px ${css('--font')}`;
  const ticks = n > 3600 ? 1800 : n > 1200 ? 600 : 300;
  for (let t = ticks; t < n; t += ticks) { const x = t / n * w; ctx.fillRect(x, H, 1, 4); ctx.fillText(fmtMin(t), x + 3, h - 4); }
}

/* ---------- UI: Allenati ---------- */
let lastProfDraw = -1;
function renderDevices() {
  const set = (el, st, label, sub) => { el.dataset.state = st; el.querySelector('span').textContent = label; el.title = sub || ''; };
  const ts = S.trainerState;
  set($('devTrainer'), ts, ts === 'on' ? (S.trainer?.isDemo ? 'Demo' : 'Rullo') : ts === 'reconnecting' ? 'Riconnessione…' : ts === 'connecting' ? 'Collego…' : 'Collega rullo');
  const hs = S.hrState;
  set($('devHr'), hs === 'off' && S.trainer?.isDemo ? 'on' : hs, hs === 'on' ? 'Cardio' : hs === 'reconnecting' ? 'Riconnessione…' : hs === 'connecting' ? 'Collego…' : (S.trainer?.isDemo ? 'Cardio demo' : 'Collega cardio'));
}
const trackLabel = tr => tr.state === 'ok' ? 'In zona' : tr.state === 'near' ? (tr.diff < 0 ? 'Quasi, un po\' di più' : 'Quasi, un po\' meno') : tr.diff < 0 ? `Spingi +${-tr.diff} W` : `Alleggerisci −${tr.diff} W`;
function renderRide(full) {
  if ($('v-ride').hidden) return;
  const ftp = S.profile.ftp;
  const pw = livePower(), hr = liveHr(), L = S.live, ok = fresh();
  const loc = curLoc(), step = loc ? R.wk.steps[loc.i] : null;
  const tg = targetW();
  bdayCandles();
  $('pw').innerHTML = pw == null ? '<span class="ph">0</span>' : Math.round(pw);
  $('hero').style.setProperty('--zc', pw == null ? css('--ink') : zoneColor(pw / ftp));
  // riga obiettivo
  const erg = ergActive();
  if (R.wk && R.state === 'idle') $('tgtLine').innerHTML = `Primo blocco <b>${R.wk.steps[0].free ? 'libero' : Math.round(Core.stepTarget(R.wk.steps[0], 0, ftp)) + ' W'}</b>`;
  else if (R.rampFtp != null) $('tgtLine').innerHTML = R.rampFtp ? `FTP stimata <b>${R.rampFtp} W</b>` : 'Test finito';
  else if (erg) $('tgtLine').innerHTML = `Obiettivo <b>${Math.round(ergCmd() ?? tg)} W</b>${R.wk && R.intensity !== 100 ? ` <span class="pill">${R.intensity}%</span>` : ''}${R.offset ? ` <span class="pill">${R.offset > 0 ? '+' : ''}${R.offset} W</span>` : ''}`;
  else if (R.wk && tg != null) $('tgtLine').innerHTML = `Obiettivo <b>${Math.round(tg)} W</b> <span class="pill">ERG spento</span>`;
  else $('tgtLine').innerHTML = `Pendenza <b>${fmt(simGrade(), 1)}%</b> <span class="pill">marcia ${R.gear}</span>${simGrade() > trainerMaxGrade() ? ` <span class="pill warn">il rullo arriva al ${trainerMaxGrade()}%</span>` : ''}`;
  // segnale «in zona»
  const tr = R.state === 'running' ? R.track : null;
  if (tr && (erg || (R.wk && tg != null))) {
    $('tgtLine').innerHTML += ` <span class="pill trk" data-s="${tr.state}">${trackLabel(tr)}</span>`;
  }
  // in ERG i watt li tiene il rullo: lo diciamo, e la cadenza (l'unica cosa che conta per chi pedala) va in risalto
  const live = R.state === 'running' || R.state === 'paused';
  const ergNote = !erg || !live || R.rampFtp != null || R.rescue ? '' : R.state === 'paused' ? 'In pausa: resistenza al minimo. Alla ripresa i watt risalgono piano.'
    : R.resume ? 'Si torna all’obiettivo in pochi secondi.' : 'ERG: i watt li tiene il rullo, tu tieni la cadenza.';
  $('ergNote').textContent = ergNote; $('ergNote').hidden = !ergNote;
  $('mCadBox').classList.toggle('key', erg && live);
  // nastro zone
  const top = 1.6;
  $('marker').style.display = pw == null ? 'none' : '';
  $('marker').style.left = pw == null ? '-20px' : `calc(${clamp(pw / ftp / top, 0, 1) * 100}% - 1px)`;
  $('tmark').style.left = (erg || (R.wk && tg != null)) && tg != null ? `calc(${clamp(tg / ftp / top, 0, 1) * 100}% - 1px)` : '-20px';
  // step
  if (R.wk) {
    if (step) {
      const next = R.wk.steps[loc.i + 1];
      $('stepName').innerHTML = `<i style="background:${step.free ? 'var(--ink2)' : zoneColor(Core.stepTarget(step, loc.tIn, ftp) / ftp)}"></i>${esc(Core.sayLabel(step))}${step.cad ? ` <span class="muted">a ${esc(step.cad)} rpm</span>` : ''}`;
      $('stepNext').textContent = next ? `Poi ${fmtDur(next.d)} ${next.free ? 'libero' : 'a ' + Math.round(Core.stepTarget(next, 0, ftp) * R.intensity / 100) + ' W'}` : 'Ultimo blocco';
      $('stepLeft').textContent = fmtDur(loc.left);
      $('stepLeft').classList.toggle('soon', loc.left <= 5 && R.state === 'running');
    } else {
      $('stepName').innerHTML = `<i style="background:var(--ink2)"></i>${esc(R.wk.name)}`;
      $('stepNext').textContent = R.rampFtp != null ? 'Defaticamento libero' : 'Completato: pedalata libera';
      $('stepLeft').textContent = ''; $('stepLeft').classList.remove('soon');
    }
    $('wkTotal').textContent = `${fmtDur(Math.min(R.sec, Core.totalDur(R.wk.steps)))} / ${fmtDur(Core.totalDur(R.wk.steps))}`;
  } else {
    const z = pw == null ? null : Core.ZONES[Core.zoneIndex(pw / ftp)];
    $('stepName').innerHTML = `<i style="background:${z ? z.color : 'var(--ink2)'}"></i>${z ? 'Zona ' + z.name.toLowerCase() : 'Pedalata libera'}`;
    $('stepNext').textContent = S.profile.name && R.state === 'idle' ? `Ciao ${S.profile.name}, quando vuoi tocca Avvia.` : 'Nessun allenamento caricato';
    $('stepLeft').textContent = ''; $('wkTotal').textContent = '';
  }
  // metriche
  const cn = cadNow();
  $('mCad').textContent = cn.v != null ? Math.round(cn.v) : '–';
  $('mCadL').textContent = cn.src === 'est' ? 'rpm stimati' : 'rpm';
  $('mHr').textContent = hr ? Math.round(hr) : '–';
  $('mSpd').textContent = ok && L.speed != null ? fmt(L.speed, 1) : '–';
  $('mDist').textContent = fmt(R.dist / 1000, 1);
  const D = R.data;
  $('mAvg').textContent = D && D.p.length ? Math.round(Core.mean(D.p)) : '–';
  $('mKj').textContent = D ? Math.round(D.p.reduce((a, b) => a + b, 0) / 1000) : 0;
  $('clock').textContent = fmtDur(R.sec);
  const cadBox = $('mCad').parentElement;
  cadBox.classList.toggle('off', !!(step && step.cad && cn.v != null && Math.abs(cn.v - step.cad) > 8));
  // banner
  const b = $('banner');
  if (R.banner) { b.hidden = false; b.dataset.kind = R.banner.kind; b.textContent = R.banner.text; b.classList.toggle('tap', !!(R.banner.ios || R.banner.draft)); } else b.hidden = true;
  // grafico (1 volta al secondo)
  if (full || lastProfDraw !== R.sec) {
    lastProfDraw = R.sec;
    if (R.wk) drawWorkout($('prof'), R.wk.steps, ftp, { cursor: R.state === 'idle' ? null : R.sec, trace: R.trace || (R.data ? R.data.p : null), span: R.sec });
    else drawFreeTrace($('prof'), R.data, ftp);
  }
  if (!full) return;
  // controlli
  $('pickWorkout').innerHTML = `<span>${esc(R.wk ? R.wk.name : 'Pedalata libera')}${R.wk ? ` <span class="muted">${fmtMin(Core.totalDur(R.wk.steps))}</span>` : ''}</span><small>${R.wk ? 'Cambia' : 'Scegli allenamento'}</small>`;
  $('pickWorkout').disabled = R.state !== 'idle';
  document.querySelectorAll('#modeSeg button').forEach(x => x.setAttribute('aria-pressed', x.dataset.mode === R.mode));
  const simShown = R.mode === 'sim' || inFree();
  const st0 = R.state;
  const wkIdle = !!R.wk && st0 === 'idle';
  const ramp = rampLive();
  $('modeSeg').hidden = ramp;
  $('adjErg').hidden = simShown || wkIdle || ramp;
  $('adjSim').hidden = !simShown;
  $('adjInt').hidden = !R.wk || simShown || wkIdle || ramp;
  $('ergLabel').textContent = R.wk ? 'Correggi questo blocco' : 'Watt obiettivo';
  $('ergVal').textContent = R.wk ? (R.offset > 0 ? '+' : '') + R.offset : R.ergW;
  $('intVal').textContent = R.intensity;
  $('gradeVal').textContent = fmt(R.grade, 1);
  $('gearVal').textContent = R.gear;
  const st = R.state;
  $('bStart').hidden = st !== 'idle';
  $('bPause').hidden = st !== 'running';
  $('bResume').hidden = st !== 'paused';
  $('bSkip').hidden = st === 'idle' || !R.wk || !curLoc() || ramp;
  $('bEnd').hidden = st === 'idle';
}

/* ---------- Finestra mini: allenamento in piccolo sopra un film ---------- */
// Chrome/Edge su computer: finestrella sempre in primo piano (Picture-in-Picture di una pagina).
// App per computer: la finestra stessa si rimpicciolisce in un angolo e resta sopra le altre.
const Mini = (() => {
  let on = false, pip = null, el = null;
  const f = {};
  const desk = () => !!(window.rulloDesktop && window.rulloDesktop.mini);
  const docPip = () => !window.rulloDesktop && !window.rulloAndroid && 'documentPictureInPicture' in window;
  const supported = () => desk() || docPip();
  function setup() {
    el = $('mini');
    el.querySelectorAll('[data-m]').forEach(x => { f[x.dataset.m] = x; });
    f.pause.onclick = () => { if (R.state === 'running') pauseRide(); else if (R.state === 'paused') resumeRide(); update(); };
    f.close.onclick = close;
    $('bMini').hidden = !supported();
    $('bMini').onclick = open;
  }
  async function open() {
    if (on || !supported()) return;
    if (desk()) {
      on = true; el.hidden = false; document.body.classList.add('mini-on'); update();
      try { await window.rulloDesktop.mini(true); } catch (e) { back(); return toast('Finestra mini non disponibile'); }
    } else {
      try { pip = await window.documentPictureInPicture.requestWindow({ width: 340, height: 220 }); }
      catch (e) { return toast('Finestra mini non disponibile in questo browser'); }
      const d = pip.document;
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach(x => d.head.append(x.cloneNode(true)));
      if (document.documentElement.dataset.theme) d.documentElement.dataset.theme = document.documentElement.dataset.theme;
      if (document.documentElement.dataset.festa) d.documentElement.dataset.festa = '1';
      d.title = 'Rullo'; d.body.className = 'mini-doc';
      d.body.append(el); on = true; el.hidden = false;
      pip.addEventListener('pagehide', back, { once: true });
      update();
    }
    logEvent('app', 'finestra mini aperta');
  }
  function back() {
    if (!on) return;
    on = false; pip = null; el.hidden = true;
    document.body.classList.remove('mini-on');
    if (el.ownerDocument !== document) document.body.append(el);
    renderRide(true);
  }
  function close() {
    if (!on) return;
    if (pip) { pip.close(); back(); return; }
    back();
    try { window.rulloDesktop.mini(false); } catch (e) { }
  }
  function update() {
    if (!on) return;
    const ftp = S.profile.ftp, pw = livePower(), loc = curLoc(), step = loc ? R.wk.steps[loc.i] : null;
    const tg = targetW(), erg = ergActive(), st = R.state;
    const tr = st === 'running' && R.track && R.track.state && (erg || (R.wk && tg != null)) ? R.track : null;
    f.pw.textContent = pw == null ? '–' : Math.round(pw);
    el.dataset.s = tr ? tr.state : '';
    let t;
    if (R.wk && st === 'idle') t = 'Pronto: avvia dalla schermata grande';
    else if (R.rampFtp != null) t = R.rampFtp ? `FTP stimata ${R.rampFtp} W` : 'Test finito';
    else if (erg) t = `Obiettivo ${Math.round(ergCmd() ?? tg)} W`;
    else if (R.wk && tg != null) t = `Obiettivo ${Math.round(tg)} W`;
    else t = `Pendenza ${fmt(simGrade(), 1)}%`;
    f.tgt.textContent = t;
    f.trk.hidden = !tr;
    if (tr) { f.trk.dataset.s = tr.state; f.trk.textContent = trackLabel(tr); }
    if (step) {
      const next = R.wk.steps[loc.i + 1];
      f.left.textContent = fmtDur(loc.left);
      f.left.classList.toggle('soon', loc.left <= 5 && st === 'running');
      f.step.textContent = Core.sayLabel(step) + (next ? ` · poi ${next.free ? 'libero' : Math.round(Core.stepTarget(next, 0, ftp) * R.intensity / 100) + ' W'}` : ' · ultimo blocco');
      f.bar.style.width = `${clamp(loc.tIn / step.d, 0, 1) * 100}%`;
      f.bar.style.background = step.free ? 'var(--ink2)' : zoneColor(Core.stepTarget(step, loc.tIn, ftp) / ftp);
    } else {
      f.left.textContent = fmtDur(R.sec); f.left.classList.remove('soon');
      f.step.textContent = R.wk ? 'Completato: pedalata libera' : 'Pedalata libera';
      f.bar.style.width = '0';
    }
    const cn = cadNow(), hr = liveHr();
    f.cad.textContent = cn.v != null ? Math.round(cn.v) : '–';
    f.hr.textContent = hr ? Math.round(hr) : '–';
    const warn = R.banner && R.banner.kind === 'warn' && st !== 'idle';
    f.msg.hidden = !warn; if (warn) f.msg.textContent = R.banner.text;
    f.pause.hidden = st === 'idle';
    f.pause.textContent = st === 'paused' ? 'Riprendi' : 'Pausa';
    f.pause.classList.toggle('primary', st === 'paused');
  }
  return { setup, open, close, update, supported, isOpen: () => on };
})();

/* Orologio dell'app: un piccolo worker dà il ritmo, perché i browser rallentano i timer delle
   pagine nascoste (per esempio dietro a un film a schermo intero). Se il worker non parte, timer normale. */
function startTicker(fn, ms) {
  let fallback = null, got = false;
  const plain = () => { if (!fallback) fallback = setInterval(fn, ms); };
  if (window.rulloDesktop) return plain();   // app per computer: timer mai rallentati (backgroundThrottling spento)
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = () => { got = true; if (!fallback) fn(); };
    w.onerror = () => { w.terminate(); plain(); };
    setTimeout(() => { if (!got) { w.terminate(); plain(); } }, 2500);
  } catch (e) { plain(); }
}

function pickWorkoutSheet() {
  const items = [{ id: '', name: 'Pedalata libera', desc: 'Scegli tu i watt o la pendenza' }].concat(allWorkouts());
  sheet(`<h2>Scegli allenamento</h2><div class="list">${items.map(w => {
    const steps = w.id ? Core.expand(w.blocks) : null;
    return `<button class="item" data-id="${esc(w.id)}"><div class="item-h"><b>${esc(w.name)}</b><span>${steps ? fmtMin(Core.totalDur(steps)) : ''}</span></div>${steps ? `<canvas class="mini" data-mini="${esc(w.id)}"></canvas>` : `<p class="muted">${esc(w.desc)}</p>`}</button>`;
  }).join('')}</div>`, {
    onMount: (el, close) => {
      el.querySelectorAll('canvas[data-mini]').forEach(cv => { const w = findWorkout(cv.dataset.mini); drawWorkout(cv, Core.expand(w.blocks), S.profile.ftp); });
      el.querySelectorAll('.item').forEach(b => b.onclick = () => { loadWorkout(b.dataset.id); close(); });
    }
  });
}
function loadWorkout(id) {
  if (!id) { R.wk = null; }
  else { const w = findWorkout(id); R.wk = { id: w.id, name: w.name, steps: Core.expand(w.blocks), rampTest: !!w.rampTest }; R.mode = 'erg'; }
  R.intensity = 100; R.offset = 0; R.sent = null; R.rampOk = false;
  showView('ride');
  if (R.wk && R.wk.rampTest) rampGuide();
  bdayWelcome();
}

function bindRide() {
  $('devTrainer').onclick = connectTrainer;
  $('devHr').onclick = connectHr;
  $('mCadBox').onclick = cadSheet;
  $('pickWorkout').onclick = pickWorkoutSheet;
  $('modeSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (R.mode !== b.dataset.mode) { clearRescue(); logEvent('modalità', `${R.mode} → ${b.dataset.mode}${R.state !== 'idle' ? ' durante l’allenamento (' + fmtDur(R.sec) + ')' : ''}`); addEvent('mode', { v: b.dataset.mode }); } R.mode = b.dataset.mode; R.sent = null; renderRide(true); };
  const adj = (fn) => () => { fn(); R.sent = null; renderRide(true); };
  document.querySelectorAll('[data-erg]').forEach(b => b.onclick = adj(() => { const d = +b.dataset.erg; if (R.wk) { R.offset = clamp(R.offset + d, -300, 300); noteAdjust('offset'); } else R.ergW = clamp(R.ergW + d, 0, maxW()); }));
  document.querySelectorAll('[data-int]').forEach(b => b.onclick = adj(() => { R.intensity = clamp(R.intensity + +b.dataset.int, 50, 150); noteAdjust('intensity'); }));
  document.querySelectorAll('[data-grade]').forEach(b => b.onclick = adj(() => { R.grade = Math.round(clamp(R.grade + +b.dataset.grade, -10, 15) * 10) / 10; }));
  document.querySelectorAll('[data-gear]').forEach(b => b.onclick = adj(() => { R.gear = clamp(R.gear + +b.dataset.gear, 1, 11); }));
  // tenendo premuto + o − il valore continua a cambiare, senza tanti tocchi
  document.querySelectorAll('[data-erg],[data-int],[data-grade],[data-gear]').forEach(b => {
    let t = null, held = false;
    const stop = () => { clearTimeout(t); t = null; };
    b.addEventListener('pointerdown', e => {
      if (e.button) return;
      held = false; stop();
      let n = 0;
      const step = () => { if (!b.offsetParent || ++n > 80) return stop(); held = true; b.onclick(); t = setTimeout(step, 170); };   // si ferma anche se il pulsante sparisce
      t = setTimeout(step, 450);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(n => b.addEventListener(n, stop));
    b.addEventListener('contextmenu', e => e.preventDefault());
    b.addEventListener('click', e => { if (held && e.detail) { e.stopImmediatePropagation(); e.preventDefault(); b.blur(); } held = false; }, true);
  });
  // dopo un clic con mouse o dito il pulsante non resta selezionato: così Spazio mette sempre in pausa
  $('v-ride').addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail) b.blur(); });
  $('bVoice').onclick = () => setVoice(S.profile.voice === false);
  renderVoiceBtn();
  $('bStart').onclick = startRide;
  $('bPause').onclick = () => pauseRide();
  $('bResume').onclick = resumeRide;
  $('bSkip').onclick = skipStep;
  $('bEnd').onclick = finishRide;
}

/* ---------- UI: Allenamenti ---------- */
function workoutCard(w) {
  const steps = Core.expand(w.blocks), est = Core.estimate(steps, S.profile.ftp);
  return `<button class="card wk" data-id="${esc(w.id)}"><div class="item-h"><b>${esc(w.name)}</b><span>${fmtMin(est.dur)}</span></div>
    <canvas class="mini" data-mini="${esc(w.id)}"></canvas>
    <div class="meta"><span>TSS ${fmt(w.rampTest ? null : est.tss)}</span><span>IF ${w.rampTest ? '–' : fmt(est.IF, 2)}</span>${w.source === 'coach' ? '<span class="tag">dal coach</span>' : ''}</div></button>`;
}
function renderWorkouts() {
  const mine = S.custom;
  $('wkMine').innerHTML = mine.length ? mine.map(workoutCard).join('') : `<p class="empty">Qui finiscono gli allenamenti che crei o che importi dal coach (file .zwo, .erg, .mrc).</p>`;
  $('wkPresets').innerHTML = PRESETS.map(workoutCard).join('');
  requestAnimationFrame(() => {
    document.querySelectorAll('#v-workouts canvas[data-mini]').forEach(cv => { const w = findWorkout(cv.dataset.mini); if (w) drawWorkout(cv, Core.expand(w.blocks), S.profile.ftp); });
  });
}
function stepRows(steps) {
  const ftp = S.profile.ftp;
  return `<table class="tbl"><thead><tr><th>Blocco</th><th>Durata</th><th>Watt</th></tr></thead><tbody>${steps.map(s => {
    const a = Core.stepTarget(s, 0, ftp), b = Core.stepTarget(s, s.d, ftp);
    const w = s.free ? 'libero' : Math.round(a) === Math.round(b) ? `${Math.round(a)}` : `${Math.round(a)} → ${Math.round(b)}`;
    return `<tr><td><i class="dot" style="background:${s.free ? 'var(--ink2)' : zoneColor((a + b) / 2 / ftp)}"></i>${esc(Core.sayLabel(s))}${s.cad ? ` <span class="muted">${esc(s.cad)} rpm</span>` : ''}</td><td>${fmtDur(s.d)}</td><td>${w}</td></tr>`;
  }).join('')}</tbody></table>`;
}
function openWorkout(id) {
  const w = findWorkout(id); if (!w) return;
  const steps = Core.expand(w.blocks), est = Core.estimate(steps, S.profile.ftp), mine = !!S.custom.find(x => x.id === id);
  sheet(`<h2>${esc(w.name)}</h2>${w.desc ? `<p>${esc(w.desc)}</p>` : ''}
    <canvas class="wkbig" id="wkBig"></canvas>
    <div class="stats3"><div><b>${fmtMin(est.dur)}</b><span>durata</span></div><div><b>${w.rampTest ? '–' : fmt(est.tss)}</b><span>TSS stimato</span></div><div><b>${w.rampTest ? '–' : fmt(est.IF, 2)}</b><span>IF</span></div></div>
    <div class="row"><button class="btn primary" id="useW">Usa ora</button>${mine ? '<button class="btn" id="editW">Modifica</button>' : '<button class="btn" id="dupW">Duplica e modifica</button>'}</div>
    ${stepRows(steps)}
    <p class="muted">Watt calcolati sulla FTP attuale di ${S.profile.ftp} W.</p>
    ${mine ? '<div class="row"><button class="btn" id="expW">Esporta .zwo</button><button class="btn danger subtle" id="delW">Elimina</button></div>' : ''}`,
    { onMount: (el, close) => {
      drawWorkout(el.querySelector('#wkBig'), steps, S.profile.ftp);
      el.querySelector('#useW').onclick = () => { if (R.state !== 'idle') return toast('Termina prima l’allenamento in corso'); close(); loadWorkout(id); };
      if (mine) {
        el.querySelector('#editW').onclick = () => { close(); builder(w); };
        el.querySelector('#delW').onclick = () => { if (!confirm('Eliminare questo allenamento?')) return; S.custom = S.custom.filter(x => x.id !== id); store.set('workouts', S.custom); close(); renderWorkouts(); };
        el.querySelector('#expW').onclick = () => shareFile(new Blob([toZwo(w)], { type: 'application/xml' }), safeName(w.name) + '.zwo');
      } else el.querySelector('#dupW').onclick = () => { close(); builder({ name: w.name + ' (mio)', blocks: JSON.parse(JSON.stringify(w.blocks)) }); };
    } });
}
function toZwo(w) {
  const a = v => w.blocks.some(b => b.abs) ? v : +(+v).toFixed(3);
  const els = w.blocks.map(b => {
    if (b.t === 'ramp') return `<Ramp Duration="${b.d}" PowerLow="${a(b.p0)}" PowerHigh="${a(b.p1)}"/>`;
    if (b.t === 'int') return `<IntervalsT Repeat="${b.n}" OnDuration="${b.d1}" OffDuration="${b.d2}" OnPower="${a(b.p1)}" OffPower="${a(b.p2)}"${b.cad1 ? ` Cadence="${b.cad1}"` : ''}/>`;
    if (b.t === 'free') return `<FreeRide Duration="${b.d}"/>`;
    return `<SteadyState Duration="${b.d}" Power="${a(b.p)}"${b.cad ? ` Cadence="${b.cad}"` : ''}/>`;
  });
  return `<workout_file>\n  <name>${esc(w.name)}</name>\n  <sportType>bike</sportType>\n  <workout>\n    ${els.join('\n    ')}\n  </workout>\n</workout_file>\n`;
}
const safeName = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'allenamento';

function importSheet() {
  sheet(`<h2>Importa allenamento</h2>
    <p><b>Da CoachPeaking:</b> dal computer apri l’allenamento nel calendario e premi “scarica file zwo”, poi sceglilo qui sotto.</p>
    <p class="muted">Vanno bene anche i file .zwo, .erg e .mrc di TrainingPeaks, intervals.icu e Zwift. I watt vengono calcolati sulla tua FTP: tienila uguale a quella impostata dal coach.</p>
    <label class="btn primary file">Scegli file<input type="file" id="impFile" accept=".zwo,.erg,.mrc,.json,.xml,.txt,text/xml,application/xml,text/plain"></label>
    <p class="muted">Oppure incolla qui il contenuto del file (utile se il coach lo manda su WhatsApp o per mail):</p>
    <textarea id="impText" rows="6" placeholder="<workout_file> … oppure [COURSE HEADER] …"></textarea>
    <div class="row"><button class="btn" id="impGo">Importa testo</button></div>`,
    { onMount: (el, close) => {
      const done = (text, name) => {
        try {
          const w = Core.parseWorkoutFile(text, name);
          const rec = { id: uid('w'), name: w.name, blocks: w.blocks, source: 'coach' };
          S.custom.unshift(rec); if (!store.set('workouts', S.custom)) { S.custom.shift(); return; }
          close(); showView('workouts'); toast('Allenamento importato'); openWorkout(rec.id);
        } catch (e) { toast('Non riesco a leggerlo: ' + e.message); }
      };
      el.querySelector('#impFile').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => done(t, f.name)); };
      el.querySelector('#impGo').onclick = () => done(el.querySelector('#impText').value, '');
    } });
}

function builder(src) {
  const model = { id: src && src.id, name: (src && src.name) || 'Nuovo allenamento', blocks: src ? JSON.parse(JSON.stringify(src.blocks)) : [W('ramp', 600, 0.45, 0.7, { label: 'Riscaldamento' }), W('steady', 1200, 0.7), W('ramp', 300, 0.6, 0.4, { label: 'Defaticamento' })], source: src && src.source };
  const unit = b => b.abs ? 'W' : '% FTP';
  const pv = (b, v) => b.abs ? Math.round(v) : Math.round(v * 100);
  const fromInput = (b, v) => b.abs ? v : v / 100;
  const mins = s => Math.round(s / 60 * 100) / 100;
  const typeName = { ramp: 'Rampa', steady: 'Costante', int: 'Ripetute', free: 'Libero' };
  const fld = (k, label, val, step = 1) => `<label class="fld"><span>${label}</span><input type="number" inputmode="decimal" step="${step}" data-k="${k}" value="${esc(val ?? '')}"></label>`;
  const blockHtml = (b, i) => `<div class="blk" data-i="${i}"><div class="blk-h"><b>${i + 1}. ${typeName[b.t]}${b.label ? ' <span class="muted">' + esc(b.label) + '</span>' : ''}</b>
      <span class="blk-ctl"><button data-act="up" aria-label="Sposta su">↑</button><button data-act="down" aria-label="Sposta giù">↓</button><button data-act="del" aria-label="Elimina">✕</button></span></div><div class="flds">${
    b.t === 'int' ? fld('n', 'Volte', b.n) + fld('d1', 'Lavoro (min)', mins(b.d1), 0.25) + fld('p1', unit(b), pv(b, b.p1)) + fld('d2', 'Recupero (min)', mins(b.d2), 0.25) + fld('p2', unit(b), pv(b, b.p2)) + fld('cad1', 'Cadenza (opz.)', b.cad1)
      : b.t === 'ramp' ? fld('d', 'Durata (min)', mins(b.d), 0.25) + fld('p0', 'Da ' + unit(b), pv(b, b.p0)) + fld('p1', 'A ' + unit(b), pv(b, b.p1))
        : b.t === 'free' ? fld('d', 'Durata (min)', mins(b.d), 0.25)
          : fld('d', 'Durata (min)', mins(b.d), 0.25) + fld('p', unit(b), pv(b, b.p)) + fld('cad', 'Cadenza (opz.)', b.cad)}</div></div>`;
  sheet(`<h2>${model.id ? 'Modifica allenamento' : 'Crea allenamento'}</h2>
    <label class="fld wide"><span>Nome</span><input type="text" id="bName" value="${esc(model.name)}"></label>
    <canvas class="wkbig" id="bPrev"></canvas><p class="muted" id="bSum"></p>
    <div id="bList"></div>
    <div class="addrow"><span>Aggiungi:</span><button data-add="ramp">Rampa</button><button data-add="steady">Costante</button><button data-add="int">Ripetute</button><button data-add="free">Libero</button></div>
    <div class="row"><button class="btn primary" id="bSave">Salva</button></div>`, {
    wide: true,
    onMount: (el, close) => {
      const list = el.querySelector('#bList');
      const preview = () => {
        const steps = Core.expand(model.blocks);
        if (!steps.length) { el.querySelector('#bSum').textContent = 'Aggiungi almeno un blocco.'; canvasCtx(el.querySelector('#bPrev')); return; }
        const est = Core.estimate(steps, S.profile.ftp);
        el.querySelector('#bSum').textContent = `${fmtMin(est.dur)}, TSS stimato ${fmt(est.tss)}, IF ${fmt(est.IF, 2)} (FTP ${S.profile.ftp} W)`;
        drawWorkout(el.querySelector('#bPrev'), steps, S.profile.ftp);
      };
      const draw = () => { list.innerHTML = model.blocks.map(blockHtml).join(''); preview(); };
      list.oninput = e => {
        const inp = e.target, i = +inp.closest('.blk').dataset.i, b = model.blocks[i], k = inp.dataset.k;
        const v = parseFloat(String(inp.value).replace(',', '.'));
        if (!isFinite(v)) { if (k.startsWith('cad')) b[k] = null; return; }
        if (k === 'd' || k === 'd1' || k === 'd2') b[k] = Math.max(k === 'd2' ? 0 : 5, Math.round(v * 60));
        else if (k === 'n') b.n = clamp(Math.round(v), 1, 50);
        else if (k.startsWith('cad')) b[k] = v > 0 ? clamp(Math.round(v), 40, 140) : null;
        else b[k] = fromInput(b, Math.max(0, v));
        preview();
      };
      list.onclick = e => {
        const btn = e.target.closest('button'); if (!btn) return;
        const i = +btn.closest('.blk').dataset.i, a = btn.dataset.act;
        if (a === 'del') model.blocks.splice(i, 1);
        if (a === 'up' && i > 0) model.blocks.splice(i - 1, 0, model.blocks.splice(i, 1)[0]);
        if (a === 'down' && i < model.blocks.length - 1) model.blocks.splice(i + 1, 0, model.blocks.splice(i, 1)[0]);
        draw();
      };
      el.querySelector('.addrow').onclick = e => {
        const t = e.target.dataset.add; if (!t) return;
        const abs = model.blocks.some(b => b.abs);
        const k = abs ? S.profile.ftp : 1;
        model.blocks.push(t === 'int' ? { t, n: 4, d1: 240, p1: 1.0 * k, d2: 120, p2: 0.5 * k, abs } : t === 'ramp' ? { t, d: 300, p0: 0.5 * k, p1: 0.75 * k, abs } : t === 'free' ? { t, d: 300 } : { t, d: 600, p: 0.7 * k, abs });
        draw(); list.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
      el.querySelector('#bSave').onclick = () => {
        if (!model.blocks.length) return toast('Aggiungi almeno un blocco');
        model.name = el.querySelector('#bName').value.trim() || 'Allenamento';
        let rec;
        try { rec = { ...Core.cleanWorkout({ name: model.name, blocks: model.blocks, source: model.source }), id: model.id || uid('w') }; }
        catch (e) { return toast('Non posso salvarlo: ' + e.message); }
        const i = S.custom.findIndex(x => x.id === rec.id);
        if (i >= 0) S.custom[i] = rec; else S.custom.unshift(rec);
        store.set('workouts', S.custom);
        close(); showView('workouts'); toast('Allenamento salvato');
      };
      draw();
    }
  });
}

/* ---------- UI: Storico ---------- */
function renderHistory() {
  const idx = store.get('sessions', []);
  const now = new Date(), wd = (now.getDay() + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wd).getTime();
  const wk = idx.filter(s => s.start >= monday);
  $('weekSum').innerHTML = `<div><b>${wk.length}</b><span>uscite</span></div><div><b>${fmtMin(wk.reduce((a, s) => a + s.dur, 0))}</b><span>tempo</span></div><div><b>${fmt(wk.reduce((a, s) => a + (s.tss || 0), 0))}</b><span>TSS</span></div><div><b>${fmt(wk.reduce((a, s) => a + (s.dist || 0), 0) / 1000, 0)}</b><span>km</span></div>`;
  const live = liveDraft(), more = canContinue(live);
  $('histList').innerHTML = (live && R.state === 'idle' ? `<div class="card warn"><b>Allenamento non salvato</b><p>${fmtDate(live.start)}: ${fmtDur(live.data.t.length)} registrati prima che l’app si chiudesse.</p><div class="row">${more ? '<button class="btn primary" id="recGo">Continua</button>' : ''}<button class="btn${more ? '' : ' primary'}" id="recSave">Salva</button><button class="btn" id="recDrop">Scarta</button></div></div>` : '')
    + (idx.length ? idx.map(s => `<button class="card sess" data-id="${esc(s.id)}"><div class="item-h"><b>${esc(s.name)}</b><span>${fmtDate(s.start)}</span></div>
      <div class="meta"><span>${fmtDur(s.dur)}</span><span>${fmt(s.avgP)} W medi</span><span>NP ${fmt(s.np)}</span><span>TSS ${fmt(s.tss)}</span>${s.avgH ? `<span>${fmt(s.avgH)} bpm</span>` : ''}${s.sent ? '<span class="tag">Al coach</span>' : ''}${s.demo ? '<span class="tag">Demo</span>' : ''}</div></button>`).join('')
      : `<p class="empty">Ancora nessun allenamento. Il primo che salvi comparirà qui, con tutte le statistiche e il file da mandare al coach.</p>`);
  if ($('recSave')) {
    if (more) $('recGo').onclick = continueRide;
    $('recSave').onclick = async () => {
      const sess = draftSession(live);
      if (!sess) { toast('La bozza è rovinata e non si può salvare'); return; }
      if (await persistSession(sess)) { store.del('live'); R.banner = null; renderHistory(); toast('Allenamento recuperato'); if (!sess.demo && Strava.enqueue(sess.id)) Strava.sync(); }
    };
    $('recDrop').onclick = () => { if (confirm('Scartare l’allenamento non salvato?')) { store.del('live'); renderHistory(); } };
  }
}
function coachText(sess, sum) {
  const lines = [
    `🚴 ${sess.name} (${fmtDate(sess.start)})`,
    `Durata ${fmtDur(sum.dur)}, ${fmt(sum.dist / 1000, 1)} km`,
    `Potenza media ${fmt(sum.avgP)} W, NP ${fmt(sum.np)} W, max ${fmt(sum.maxP)} W`,
    `IF ${fmt(sum.IF, 2)}, TSS ${fmt(sum.tss)}, ${fmt(sum.kj)} kJ (FTP ${sum.ftp} W)`,
    [sum.avgC != null ? `Cadenza media ${fmt(sum.avgC)} rpm${sess.cadEst ? ' (stimata)' : ''}` : '', sum.hasHr ? `FC media ${fmt(sum.avgH)} / max ${fmt(sum.maxH)} bpm` : ''].filter(Boolean).join(', ')
  ].filter(Boolean);
  if (sum.decoupling != null) lines.push(`Disaccoppiamento potenza/FC ${fmt(sum.decoupling, 1)}%`);
  const work = Core.workLines(Core.analyze(sess, S.profile, sum), sess.cadEst);
  if (work.length) lines.push('', 'Blocchi di lavoro:', ...work);
  if (sess.rpe || sess.note) lines.push('', [sess.rpe ? `Sforzo percepito ${sess.rpe}/10` : '', sess.note ? `Note: ${sess.note}` : ''].filter(Boolean).join('. '));
  if (sess.rampFtp) { const r = rampInfo(sess); lines.push('', `Test a rampa: FTP stimata ${sess.rampFtp} W${r.wkg ? ` (${fmt(r.wkg, 2)} W/kg)` : ''}, miglior minuto ${r.best} W, ultimo gradino ${r.top} W`); }
  return lines.join('\n');
}
/* ---------- Report per il coach: programma contro eseguito ---------- */
const localDate = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const reportFileName = sess => `${localDate(sess.start)}_${safeName(sess.name).toLowerCase().replace(/_/g, '-')}_report`;
const sgn = (v, d = 0) => v == null || !isFinite(v) ? '–' : (v > 0.0001 ? '+' : v < -0.0001 ? '−' : '') + fmt(Math.abs(v), d);
const r1 = v => Math.round(v * 10) / 10;

// Grafico SVG: programma a gradini (linea nera) e watt eseguiti (area grigia con bordo scuro): si legge anche in bianco e nero.
function reportChart(sess, an, sum) {
  const D = sess.data, n = D.p.length;
  if (n < 2) return '';
  const W = 720, H = 230, L = 44, Rg = 12, T = 12, B = 30, pw = W - L - Rg, ph = H - T - B;
  const g = an.hasProgram ? D.g : [];
  let yMax = Math.max(sum.maxP || 0, sess.ftp || 0, 100);
  for (const v of g) if (v != null && v > yMax) yMax = v;
  const ystep = yMax > 700 ? 200 : 100;
  yMax = Math.ceil(yMax * 1.04 / ystep) * ystep;
  const x = i => L + i / (n - 1) * pw, y = v => T + ph - Math.min(v, yMax) / yMax * ph;
  const bk = Math.max(1, Math.ceil(n / 700)), pts = [];
  for (let i = 0; i < n; i += bk) { const sl = D.p.slice(i, i + bk); pts.push([x(i + (sl.length - 1) / 2), y(Core.mean(sl.map(v => v || 0)))]); }
  const line = pts.map(([a, b], k) => `${k ? 'L' : 'M'}${r1(a)},${r1(b)}`).join('');
  const area = `${line}L${r1(pts[pts.length - 1][0])},${r1(y(0))}L${r1(pts[0][0])},${r1(y(0))}Z`;
  let plan = '', prev = null;
  for (let i = 0; i < n; i++) {
    const v = g[i];
    if (v == null) { if (prev != null) plan += `L${r1(x(i))},${r1(y(prev))}`; prev = null; continue; }
    if (prev == null) plan += `M${r1(x(i))},${r1(y(v))}`;
    else if (v !== prev) plan += `L${r1(x(i))},${r1(y(prev))}L${r1(x(i))},${r1(y(v))}`;
    prev = v;
  }
  if (prev != null) plan += `L${r1(x(n - 1))},${r1(y(prev))}`;
  let grid = '', xt = 60;
  for (const c of [60, 120, 300, 600, 900, 1200, 1800, 3600]) { xt = c; if (n / c <= 10) break; }
  for (let v = 0; v <= yMax; v += ystep) grid += `<line x1="${L}" x2="${W - Rg}" y1="${r1(y(v))}" y2="${r1(y(v))}" class="gr"/><text x="${L - 6}" y="${r1(y(v)) + 4}" text-anchor="end">${v}</text>`;
  for (let t = 0; t <= n - 1; t += xt) grid += `<line x1="${r1(x(t))}" x2="${r1(x(t))}" y1="${T + ph}" y2="${T + ph + 4}" class="ax"/><text x="${r1(x(t))}" y="${H - 10}" text-anchor="middle">${t / 60}′</text>`;
  const ftp = sess.ftp ? `<line x1="${L}" x2="${W - Rg}" y1="${r1(y(sess.ftp))}" y2="${r1(y(sess.ftp))}" class="ftp"/><text x="${W - Rg - 2}" y="${r1(y(sess.ftp)) - 4}" text-anchor="end" class="ftpt">FTP ${esc(sess.ftp)} W</text>` : '';
  return `<svg class="rp-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Watt eseguiti${an.hasProgram ? ' e profilo programmato' : ''} nel tempo"><title>Watt nel tempo</title>
    <line x1="${L}" x2="${L}" y1="${T}" y2="${T + ph}" class="ax"/><line x1="${L}" x2="${W - Rg}" y1="${T + ph}" y2="${T + ph}" class="ax"/>${grid}${ftp}
    <path d="${area}" class="act-a"/><path d="${line}" class="act-l"/>${plan ? `<path d="${plan}" class="plan"/>` : ''}</svg>
    <p class="rp-leg"><span class="lg-act"></span> Watt eseguiti${an.hasProgram ? ' <span class="lg-plan"></span> Programma' : ''}<span class="lg-ftp"></span> FTP · asse verticale in watt, orizzontale in minuti</p>`;
}

// Mini-barre per un gruppo di ripetute brevi: media di ogni ripetuta, trattino = picco, tratteggio = obiettivo.
function repBars(gr) {
  const n = gr.n, bw = Math.min(26, Math.max(6, Math.floor(600 / n) - 4)), gap = 4, W = n * (bw + gap) + gap, H = 64;
  let top = gr.target; for (const r of gr.reps) if (r.maxP > top) top = r.maxP;
  top *= 1.06;
  const y = v => H - 4 - v / top * (H - 10);
  const bars = gr.reps.map((r, i) => { const xx = gap + i * (bw + gap); return `<rect x="${xx}" y="${r1(y(r.avgP))}" width="${bw}" height="${r1(H - 4 - y(r.avgP))}" class="rb"><title>Ripetuta ${i + 1}: media ${Math.round(r.avgP)} W, picco ${Math.round(r.maxP)} W</title></rect><line x1="${xx}" x2="${xx + bw}" y1="${r1(y(r.maxP))}" y2="${r1(y(r.maxP))}" class="rk"/>`; }).join('');
  return `<svg class="rp-bars" viewBox="0 0 ${W} ${H}" style="max-width:${Math.min(W, 640)}px" role="img" aria-label="Media e picco di ogni ripetuta">${bars}<line x1="0" x2="${W}" y1="${r1(y(gr.target))}" y2="${r1(y(gr.target))}" class="rt"/></svg>`;
}

function reportHtml(sess, sum, an) {
  const gName = g => `${esc(g.label)} ${Core.durLabel(g.d)}${g.trunc ? ' (interrotto)' : ''}`;
  const dt = new Date(sess.start).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const dtc = dt.charAt(0).toUpperCase() + dt.slice(1);
  const head = `<header class="rp-h"><h1>${esc(sess.name)}</h1><p class="rp-sub">${dtc}</p>
    <p class="rp-meta"><span>Durata <b>${fmtDur(sum.dur)}</b></span><span>FTP usata <b>${esc(sum.ftp)} W</b></span><span>Potenza media <b>${fmt(sum.avgP)} W</b></span>${sum.hasHr ? `<span>FC media <b>${fmt(sum.avgH)} bpm</b></span>` : ''}${sum.avgC != null ? `<span>Cadenza media <b>${fmt(sum.avgC)} rpm${sess.cadEst ? ' (stimata)' : ''}</b></span>` : ''}</p>
    ${sess.cadEst && sum.avgC != null ? '<p class="rp-warn">La cadenza è stimata dalla velocità del rullo, non misurata da un sensore.</p>' : ''}</header>`;
  const sec = (title, body, cls = '') => `<section class="rp-s ${cls}"><h2>${title}</h2>${body}</section>`;
  const parts = [head];
  // test a rampa: prima il risultato; il programma finisce quando cedi, quindi niente «previsto» né rispetto del programma
  const ramp = !!sess.rampFtp;
  if (ramp) {
    const r = rampInfo(sess), cn = rampCadNote(sess);
    parts.push(sec('Risultato del test', `<p class="rp-big"><b>${esc(sess.rampFtp)} W</b> FTP stimata${r.wkg ? ` · ${fmt(r.wkg, 2)} W/kg` : ''}</p>
      <p>Miglior minuto <b>${r.best} W</b>${r.top ? ` · ultimo gradino raggiunto <b>${r.top} W</b>` : ''} · FTP usata finora ${r.prev} W.</p>
      <p class="rp-fn">FTP stimata = 75% del miglior minuto (test a rampa: +${RAMP.inc} W ogni minuto fino allo sfinimento).</p>
      ${cn ? `<p class="rp-warn">${cn}</p>` : ''}`, 'rp-keep'));
  }
  parts.push(sec(an.hasProgram ? 'Programma e watt eseguiti' : 'Watt eseguiti', reportChart(sess, an, sum), 'rp-keep'));

  if (an.hasProgram) {
    if (an.groups.length) {
      parts.push(sec('Programma contro eseguito', `<div class="rp-scroll"><table class="rp-t"><thead><tr><th>Blocco</th><th>Rip.</th><th>Durata</th><th>Obiett. W</th><th>Media W</th><th>Diff. W</th><th>Diff. %</th><th>Picco W</th><th>Nel ±5%</th><th title="Seconda metà meno prima metà del blocco">Stabilità W</th></tr></thead><tbody>${an.groups.map(g =>
        `<tr><td>${gName(g)}</td><td>${g.n}</td><td>${Core.durLabel(g.d)}</td><td>${fmt(g.target)}</td><td><b>${fmt(g.avgP)}</b></td><td>${sgn(g.diff)}</td><td>${sgn(g.diffPct, 1)}%</td><td>${fmt(g.maxP)}</td><td>${g.inRangePct != null ? fmt(g.inRangePct) + '%' : '–'}</td><td>${!g.short && g.stab != null ? sgn(g.stab) : '–'}</td></tr>`).join('')}</tbody></table></div>
        <p class="rp-fn">Obiettivo = watt chiesti al rullo. Stabilità = media della seconda metà del blocco meno la prima (nei blocchi da 30 s in su): un valore negativo indica un calo.</p>`, 'rp-keep'));
      const shorts = an.groups.filter(g => g.short);
      if (shorts.length) parts.push(sec('Sprint e ripetute brevi', shorts.map(g => {
        const cols = g.n <= 24;
        return `<div class="rp-grp rp-keep"><h3>${gName(g)} ×${g.n} <span>obiettivo ${fmt(g.target)} W</span></h3>${repBars(g)}
          ${cols ? `<table class="rp-m"><tbody><tr><th>Rip.</th>${g.reps.map((_, i) => `<td>${i + 1}</td>`).join('')}</tr>
            <tr><th>Media W</th>${g.reps.map(r => `<td>${fmt(r.avgP)}</td>`).join('')}</tr><tr><th>Picco W</th>${g.reps.map(r => `<td>${fmt(r.maxP)}</td>`).join('')}</tr>
            <tr><th>90% in s</th>${g.reps.map(r => `<td>${r.t90 == null ? 'no' : r.t90}</td>`).join('')}</tr></tbody></table>` : ''}
          <p class="rp-sum">Media ${fmt(g.avgP)} W (${sgn(g.diffPct, 1)}% sull’obiettivo), picco ${fmt(g.maxP)} W · 90% dell’obiettivo ${g.t90 != null ? `dopo ${fmt(g.t90, 1)} s in media` : 'non raggiunto'}${g.t90Miss && g.t90 != null ? ` (mancato ${g.t90Miss} volte su ${g.n})` : ''}${g.drop != null ? ` · ${g.drop >= 0 ? 'calo' : 'aumento'} della media dalla prima all’ultima: ${fmt(Math.abs(g.drop), 1)}%` : ''}</p></div>`;
      }).join('')));
    }
    const c = an.compliance;
    if (!ramp && c && c.pct != null) parts.push(sec('Rispetto del programma', `<p class="rp-big"><b>${fmt(c.pct)}%</b> del tempo entro ±5% dell’obiettivo <span class="rp-fn">(${fmtDur(c.inSecs)} su ${fmtDur(c.secs)} considerati)</span></p>`, 'rp-keep'));
    const L = an.load, row = (l, a, b, d = 0) => `<tr><th>${l}</th><td>${a == null ? '–' : fmt(a, d)}</td><td>${b == null ? '–' : fmt(b, d)}</td></tr>`;
    if (ramp) {
      const r1 = (l, b, d = 0) => `<tr><th>${l}</th><td>${b == null ? '–' : fmt(b, d)}</td></tr>`;
      parts.push(sec('Carico', `<table class="rp-t rp-load"><thead><tr><th></th><th>Eseguito</th></tr></thead><tbody><tr><th>Durata</th><td>${fmtDur(L.actual.dur)}</td></tr>${r1('TSS', L.actual.tss)}${r1('IF', L.actual.IF, 2)}${r1('NP (W)', L.actual.np)}</tbody></table>`, 'rp-keep'));
    } else parts.push(sec('Carico', `<table class="rp-t rp-load"><thead><tr><th></th><th>Previsto</th><th>Eseguito</th></tr></thead><tbody><tr><th>Durata</th><td>${fmtDur(L.planned.dur)}</td><td>${fmtDur(L.actual.dur)}</td></tr>${row('TSS', L.planned.tss, L.actual.tss)}${row('IF', L.planned.IF, L.actual.IF, 2)}${row('NP (W)', L.planned.np, L.actual.np)}</tbody></table>
      ${L.planned.source !== 'programma' ? '<p class="rp-fn">Previsto calcolato sugli obiettivi registrati durante l’allenamento.</p>' : ''}`, 'rp-keep'));
    const hc = an.groups.filter(g => g.avgH || g.avgC != null);
    if (hc.length) {
      const anyH = hc.some(g => g.avgH), anyC = hc.some(g => g.avgC != null);
      parts.push(sec('Cuore e cadenza', `<table class="rp-t"><thead><tr><th>Blocco</th>${anyH ? '<th>FC media</th>' : ''}${anyC ? `<th>Cadenza media${sess.cadEst ? ' (stimata)' : ''}</th>` : ''}</tr></thead><tbody>${hc.map(g => `<tr><td>${gName(g)}${g.n > 1 ? ` ×${g.n}` : ''}</td>${anyH ? `<td>${g.avgH ? fmt(g.avgH) + ' bpm' : '–'}</td>` : ''}${anyC ? `<td>${g.avgC != null ? fmt(g.avgC) + ' rpm' : '–'}</td>` : ''}</tr>`).join('')}</tbody></table>`, 'rp-keep'));
    }
  } else {
    const z = sum.zones, zt = z.reduce((a, b) => a + b, 0) || 1, st = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
    parts.push(sec('Riepilogo', `<div class="rp-stats">${st(fmtDur(sum.dur), 'tempo')}${st(fmt(sum.dist / 1000, 1), 'km')}${st(fmt(sum.avgP), 'W medi')}${st(fmt(sum.np), 'NP')}${st(fmt(sum.IF, 2), 'IF')}${st(fmt(sum.tss), 'TSS')}${st(fmt(sum.maxP), 'W max')}${sum.avgC != null ? st(fmt(sum.avgC), sess.cadEst ? 'rpm (stimati)' : 'rpm') : ''}${sum.hasHr ? st(fmt(sum.avgH), 'bpm medi') + st(fmt(sum.maxH), 'bpm max') : ''}</div>
      <p class="rp-fn">Allenamento senza programma: nessun confronto con i watt obiettivo.</p>`, 'rp-keep'));
    parts.push(sec('Tempo nelle zone di potenza', `<table class="rp-t rp-z"><tbody>${Core.ZONES.map((zz, i) => `<tr><th>${zz.name}</th><td class="bar"><i style="width:${(z[i] / zt * 100).toFixed(1)}%"></i></td><td>${fmtMin(z[i])}</td></tr>`).join('')}</tbody></table>`, 'rp-keep'));
  }
  if (an.eventsRecorded) parts.push(sec('Modifiche e interruzioni', an.events.length ? `<ul class="rp-ev">${an.events.map(e => `<li>${esc(e.text)}</li>`).join('')}</ul>` : '<p>Nessuna modifica o interruzione registrata durante l’allenamento.</p>', 'rp-keep'));
  parts.push(sec('Sforzo e note', `<div class="no-print rp-form"><label>Sforzo percepito (1–10) <input id="rpRpe" type="number" min="1" max="10" step="1" inputmode="numeric" value="${esc(sess.rpe || '')}"></label>
      <label>Note <textarea id="rpNote" rows="3" maxlength="600" placeholder="Come ti sei sentita, sensazioni, imprevisti…">${esc(sess.note || '')}</textarea></label></div><div id="rpFeel" class="print-only"></div>`, 'rp-keep rp-feel'));
  parts.push(an.hasProgram ? `<p class="rp-fn rp-foot">Nel calcolo del rispetto del programma non sono considerati i primi ${an.settle.long} secondi dei blocchi da ${an.settle.limit} secondi o più e i primi ${an.settle.short} secondi di quelli più brevi (tempo di salita del rullo).</p>` : '');
  return `<article class="rp">${parts.join('')}</article>`;
}

function openReport(sess, sum) {
  const an = Core.analyze(sess, S.profile, sum), file = reportFileName(sess), desk = window.rulloDesktop && window.rulloDesktop.printPdf;
  const prevTitle = document.title;
  const feel = el => {
    const out = el.querySelector('#rpFeel'); if (!out) return;
    out.innerHTML = (sess.rpe ? `<p><b>Sforzo percepito:</b> ${sess.rpe}/10</p>` : '') + (sess.note ? `<p><b>Note:</b> ${esc(sess.note).replace(/\n/g, '<br>')}</p>` : '');
    out.closest('.rp-s').classList.toggle('rp-empty', !sess.rpe && !sess.note);
  };
  const close = sheet(`<div class="no-print rp-bar"><h2>Report per il coach</h2>
    <div class="row"><button class="btn primary" id="rpPrint">${desk ? 'Salva PDF' : 'Stampa o salva PDF'}</button><button class="btn" id="rpCopy">Copia testo</button></div>
    <p class="muted">${desk ? 'Il PDF si salva dalla finestra «Salva con nome».' : 'Per il PDF: tocca il pulsante e scegli «Salva come PDF» come stampante.'} Il nome proposto è <b>${esc(file)}</b>. Sforzo e note in fondo si salvano insieme all’allenamento.</p></div>
    <div class="rp-scroll">${reportHtml(sess, sum, an)}</div>`, {
    wide: true,
    onMount: (el, closeSheet) => {
      const wrap = el.closest('.sheet-wrap'); wrap.classList.add('report-wrap');
      document.body.classList.add('printing-report'); document.title = file;
      // ripulisce quando il report viene chiuso (con X, sfondo o altro)
      const mo = new MutationObserver(() => { if (!document.querySelector('.report-wrap')) { mo.disconnect(); document.body.classList.remove('printing-report'); document.title = prevTitle; } });
      mo.observe($('sheets'), { childList: true });
      feel(el);
      const save = async () => {
        const v = parseInt(el.querySelector('#rpRpe').value, 10);
        sess.rpe = isFinite(v) ? clamp(v, 1, 10) : null; sess.note = el.querySelector('#rpNote').value.trim().slice(0, 600);
        if (!sess.rpe) delete sess.rpe; if (!sess.note) delete sess.note;
        feel(el);
        try { await db.set('s.' + sess.id, sess); } catch (e) { toast('Non sono riuscita a salvare la nota'); }
      };
      el.querySelector('#rpRpe').onchange = save; el.querySelector('#rpNote').onchange = save;
      el.querySelector('#rpPrint').onclick = async () => {
        if (desk) { try { await window.rulloDesktop.printPdf(file); } catch (e) { toast('PDF non salvato: ' + (e.message || e)); } }
        else { document.title = file; window.print(); }
      };
      el.querySelector('#rpCopy').onclick = () => copyText(coachText(sess, sum));
    }
  });
  return close;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Testo copiato: incollalo nella chat'); return true; } catch (e) { }
  try {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); if (ok) { toast('Testo copiato: incollalo nella chat'); return true; }
  } catch (e) { }
  toast('Non riesco a copiare: usa «Messaggio per il coach»'); return false;
}
/* ---------- Manda al coach ---------- */
// Il file .FIT dell'allenamento (stesso codice per "File .FIT" e per "Manda al coach")
function saveFit(sess, sum) {
  return shareFile(new Blob([Core.buildFit(sess, sum)], { type: 'application/octet-stream' }), `${localDate(sess.start)}_${safeName(sess.name)}.fit`);
}
// "Segna come caricato/inviato": lo mette lei, l'app non può sapere se il file è arrivato
async function markSent(sess, via) {
  if (via) sess.coachSent = { via, at: Date.now() }; else delete sess.coachSent;
  try { await db.set('s.' + sess.id, sess); } catch (e) { }
  const idx = store.get('sessions', []), e = idx.find(x => x.id === sess.id);
  if (e) { if (via) e.sent = 1; else delete e.sent; store.set('sessions', idx); }
  renderHistory();
}
const isPhone = () => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;
function coachSheet(sess, sum) {
  const mailOf = () => (S.profile.coachEmail || '').trim();
  const VIA = { coros: 'Segnato da te come caricato su COROS', strava: 'Segnato da te come caricato su Strava', 'strava-auto': 'Inviato in automatico a Strava' };
  const mark = () => sess.coachSent
    ? `<p class="g-ok">${VIA[sess.coachSent.via] || 'Segnato da te come inviato'} il ${new Date(sess.coachSent.at).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. <button class="btn subtle" id="cbUndo">Togli il segno</button></p>` : '';
  sheet(`<h2>Manda al coach</h2>
    <h3>Tramite Strava <span class="tag">consigliata</span></h3>
    ${Strava.ready() ? `<p class="muted">L’invio automatico è attivo: da Strava l’allenamento arriva a CoachPeaking da solo.</p><div id="cbAutoBox"></div>` : `
    <p class="muted">CoachPeaking prende le attività da Strava. Qui la strada a mano; con l’invio automatico non dovrai più farla.</p>
    <ol class="steps st-strava">
      <li><b>Salva il file.</b><div class="row"><button class="btn primary" id="cbSaveS">Salva il file</button></div></li>
      <li><b>Caricalo su Strava.</b><div class="row"><a class="btn" id="cbStrava" href="${esc(COACH_LINKS.stravaUpload)}" target="_blank" rel="noopener">Apri il caricamento di Strava</a></div>
        <p class="muted">Scegli «File», poi il file appena salvato, e premi Salva. Dal telefono, se Strava chiede di aprire l’app, usa nel menu del browser «Sito desktop».</p></li>
      <li><b>Controlla su CoachPeaking</b> dopo qualche minuto.</li>
    </ol>
    <div class="row"><button class="btn" id="cbMarkStrava">Segna come caricato</button><button class="btn" id="cbAuto">Attiva l’invio automatico</button></div>`}
    <p class="muted">Per i file caricati a mano l’app non può sapere se il file è arrivato: il segno «caricato» o «inviato» lo metti tu.</p>
    <h3>Tramite COROS</h3>
    <ol class="steps">
      <li><b>Salva il file.</b><div class="row"><button class="btn primary" id="cbSave">Salva il file</button></div></li>
      <li><b>Caricalo su COROS.</b><div class="row"><a class="btn" id="cbCoros" href="${esc(COACH_LINKS.corosHub)}" target="_blank" rel="noopener">Apri COROS Training Hub</a></div>
        <p class="muted">Cerca la voce «Importa attività» (in inglese «Import Data») e scegli il file appena salvato. Tipo di attività: Indoor Bike.</p></li>
      <li><b>Controlla su CoachPeaking.</b><div class="row"><a class="btn" id="cbCp" href="${esc(COACH_LINKS.coachPeaking)}" target="_blank" rel="noopener">Apri CoachPeaking</a></div>
        <p class="muted">Dopo qualche minuto l’attività dovrebbe comparire nel calendario, collegata all’allenamento. Se non compare, usa l’altra strada.</p></li>
    </ol>
    <div class="row"><button class="btn" id="cbMarkCoros">Segna come caricato</button></div>
    <h3>Direttamente al coach</h3>
    <p class="muted">${isPhone() ? 'Salva il file e apre la condivisione del telefono, con il messaggio già scritto.' : 'Salva il file e prepara una email con oggetto e testo già scritti: ricordati di allegare il file salvato.'}</p>
    <div id="cbMailAsk" hidden><label class="fld wide"><span>Email del coach (resta nel Profilo)</span><input id="cbMail" type="email" placeholder="nome@esempio.it"></label>
      <div class="row"><button class="btn primary" id="cbMailGo">Continua</button></div></div>
    <div class="row"><button class="btn" id="cbDirect">Salva il file e prepara il messaggio</button></div>
    <div class="row"><button class="btn" id="cbMarkDirect">Segna come inviato</button></div>
    <div id="cbState">${mark()}</div>`, {
    wide: true,
    onMount: el => {
      const state = () => { el.querySelector('#cbState').innerHTML = mark(); const u = el.querySelector('#cbUndo'); if (u) u.onclick = async () => { await markSent(sess, null); state(); }; };
      state();
      el.querySelector('#cbSave').onclick = () => saveFit(sess, sum);
      const q = s => el.querySelector(s);
      if (q('#cbAutoBox')) Strava.mountSession(q('#cbAutoBox'), sess.id, { inline: true });
      if (q('#cbSaveS')) q('#cbSaveS').onclick = () => saveFit(sess, sum);
      if (q('#cbMarkStrava')) q('#cbMarkStrava').onclick = async () => { await markSent(sess, 'strava'); state(); toast('Segnato come caricato'); };
      if (q('#cbAuto')) q('#cbAuto').onclick = Strava.openGuide;
      const subject = `Allenamento ${sess.name} del ${fmtDate(sess.start)}`;
      const send = async () => {
        const text = coachText(sess, sum), file = new File([Core.buildFit(sess, sum)], `${localDate(sess.start)}_${safeName(sess.name)}.fit`, { type: 'application/octet-stream' });
        if (!window.rulloDesktop && isPhone() && navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: subject, text }); } catch (e) { if (e.name !== 'AbortError') toast('Condivisione non riuscita: salva il file e mandalo a mano'); }
          return;
        }
        await saveFit(sess, sum);
        const a = document.createElement('a'); a.href = `mailto:${encodeURIComponent(mailOf()).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
        document.body.appendChild(a); a.click(); a.remove();
        toast('Allega il file salvato alla email');
      };
      el.querySelector('#cbDirect').onclick = () => {
        if (!isPhone() && !mailOf()) { el.querySelector('#cbMailAsk').hidden = false; el.querySelector('#cbMail').focus(); return; }
        send();
      };
      el.querySelector('#cbMailGo').onclick = () => {
        const v = el.querySelector('#cbMail').value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return toast('Scrivi un indirizzo email valido');
        S.profile.coachEmail = v; store.set('profile', S.profile); el.querySelector('#cbMailAsk').hidden = true; send();
      };
      el.querySelector('#cbMarkCoros').onclick = async () => { await markSent(sess, 'coros'); state(); toast('Segnato come caricato'); };
      el.querySelector('#cbMarkDirect').onclick = async () => { await markSent(sess, 'diretto'); state(); toast('Segnato come inviato'); };
    }
  });
}
async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  try {
    if (!window.rulloDesktop && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast('File pronto: ' + name);
}
async function openSession(id, justSaved) {
  const sess = await db.get('s.' + id);
  if (!sess) return toast('Allenamento non trovato');
  const sum = Core.summarize(sess, S.profile);
  const z = sum.zones, zt = z.reduce((a, b) => a + b, 0) || 1;
  const hz = sum.hrz, ht = hz.reduce((a, b) => a + b, 0) || 1;
  const stat = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
  const hrMax = S.profile.hrMax, hrB = [0, 0.6, 0.7, 0.8, 0.9, 1];
  if (justSaved && sess.bday) setTimeout(() => confetti(120), 300);
  sheet(`${justSaved && sess.bday ? `<div class="bday-card"><div class="bday-cake" aria-hidden="true">🎂</div><p class="dedica">${sess.bday === 18 ? 'Buon compleanno' : 'Auguri ancora'}${esc(bdayName())}!</p><p>Quattro gelati conquistati in sella 🍦🍦🍦🍦 ${BDAY_MSG ? '' : 'Te lo sei meritato tutto.'}</p>${BDAY_MSG ? `<p class="dedica bday-msg">${esc(BDAY_MSG)}</p>` : ''}</div>` : ''}
    ${justSaved && S.profile.endMsg ? `<p class="dedica">${esc(S.profile.endMsg)}</p>` : ''}
    <h2>${sess.bday ? '🎂 ' : ''}${esc(sess.name)}</h2><p class="muted">${new Date(sess.start).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p>
    ${justSaved ? `<div class="card"><b>Manda l’allenamento al coach</b><p>Ti guido passo passo: ci vuole un minuto.</p><div class="row"><button class="btn primary" id="shCoach2">Manda al coach</button></div></div>` : ''}
    ${sess.demo ? '<p class="g-warn">Fatto in modalità demo: i dati sono simulati, quindi non parte verso Strava e CoachPeaking.</p>' : ''}
    ${sess.rampFtp ? rampCard(sess) : ''}
    <div class="stats">${stat(fmtDur(sum.dur), 'tempo')}${stat(fmt(sum.dist / 1000, 1), 'km')}${stat(fmt(sum.avgP), 'W medi')}${stat(fmt(sum.np), 'NP')}${stat(fmt(sum.IF, 2), 'IF')}${stat(fmt(sum.tss), 'TSS')}${stat(fmt(sum.kj), 'kJ')}${stat(fmt(sum.avgC), sess.cadEst ? 'rpm medi (stimati)' : 'rpm medi')}${stat(fmt(sum.maxP), 'W max')}${sum.hasHr ? stat(fmt(sum.avgH), 'bpm medi') + stat(fmt(sum.maxH), 'bpm max') : ''}${stat(fmt(sum.avgV, 1), 'km/h medi')}</div>
    <canvas class="chart" id="sChart"></canvas>
    <p class="legend"><i style="background:var(--z4)"></i>potenza per zona <i class="dash"></i>obiettivo ${sum.hasHr ? '<i style="background:var(--hr)"></i>cardio' : ''}</p>
    <h3>Tempo nelle zone di potenza</h3>
    <div class="zones">${Core.ZONES.map((zz, i) => `<div class="zr"><span>${zz.name}</span><div class="zb"><i style="width:${z[i] / zt * 100}%;background:${zz.color}"></i></div><em>${fmtMin(z[i])}</em></div>`).join('')}</div>
    ${sum.hasHr ? `<h3>Tempo nelle zone cardio</h3><div class="zones">${hz.map((v, i) => `<div class="zr"><span>Z${i + 1} ${i === 0 ? '&lt; ' + Math.round(hrB[1] * hrMax) : i === 4 ? '&gt; ' + Math.round(hrB[4] * hrMax) : Math.round(hrB[i] * hrMax) + '–' + (Math.round(hrB[i + 1] * hrMax) - 1)}</span><div class="zb"><i style="width:${v / ht * 100}%;background:var(--hr)"></i></div><em>${fmtMin(v)}</em></div>`).join('')}</div>` : ''}
    <h3>Migliori potenze</h3>
    <div class="stats4">${[[5, '5″'], [60, '1′'], [300, '5′'], [1200, '20′']].map(([k, l]) => stat(fmt(sum.best[k]), l)).join('')}</div>
    ${sum.decoupling != null ? `<p><b>Disaccoppiamento potenza/cardio: ${fmt(sum.decoupling, 1)}%.</b> <span class="muted">Sotto il 5% su un lungo in Z2 indica una buona base aerobica.</span></p>` : ''}
    ${sum.laps.length > 1 ? `<h3>Blocchi</h3><table class="tbl"><thead><tr><th>Blocco</th><th>Tempo</th><th>W</th><th>Obiett.</th><th>rpm</th>${sum.hasHr ? '<th>bpm</th>' : ''}</tr></thead><tbody>${sum.laps.map(l => `<tr><td>${esc(l.label)}</td><td>${fmtDur(l.dur)}</td><td><b>${fmt(l.avgP)}</b></td><td>${fmt(l.target)}</td><td>${fmt(l.avgC)}</td>${sum.hasHr ? `<td>${fmt(l.avgH)}</td>` : ''}</tr>`).join('')}</tbody></table>` : ''}
    <h3>Condividi</h3>
    <p class="muted">Il file .FIT si carica su Strava, intervals.icu, TrainingPeaks, Garmin Connect e COROS Training Hub, con potenza, cadenza, cardio e blocchi.</p>
    <div class="row"><button class="btn primary" id="shCoach">Manda al coach</button></div>
    <div class="row"><button class="btn" id="shFit">File .FIT</button><button class="btn" id="shTxt">Messaggio per il coach</button><button class="btn" id="shRep">Report per il coach</button></div>
    <div id="sStrava"></div>
    <div class="row"><button class="btn danger subtle" id="delS">Elimina allenamento</button></div>`, {
    wide: true,
    onMount: (el, close) => {
      drawSessionChart(el.querySelector('#sChart'), sess, sum);
      Strava.mountSession(el.querySelector('#sStrava'), id);
      el.querySelector('#shFit').onclick = () => saveFit(sess, sum);
      el.querySelector('#shCoach').onclick = () => coachSheet(sess, sum);
      const c2 = el.querySelector('#shCoach2'); if (c2) c2.onclick = () => coachSheet(sess, sum);
      el.querySelector('#shTxt').onclick = async () => {
        const text = coachText(sess, sum);
        const phone = (S.profile.coachPhone || '').replace(/[^\d]/g, '');
        if (phone) { location.href = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`; return; }
        try { if (!window.rulloDesktop && navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(text); toast('Riepilogo copiato: incollalo nella chat del coach'); } catch (e) { location.href = `https://wa.me/?text=${encodeURIComponent(text)}`; }
      };
      el.querySelector('#shRep').onclick = () => openReport(sess, sum);
      el.querySelector('#delS').onclick = async () => {
        if (!confirm('Eliminare questo allenamento dallo storico?')) return;
        await db.del('s.' + id); store.set('sessions', store.get('sessions', []).filter(s => s.id !== id));
        close(); renderHistory();
      };
      const sf = el.querySelector('#setFtp');
      if (sf) sf.onclick = () => { S.profile.ftp = sess.rampFtp; store.set('profile', S.profile); toast(`FTP aggiornata a ${sess.rampFtp} W`); sf.disabled = true; };
    }
  });
}

/* ---------- Strava → CoachPeaking ---------- */
const Strava = (() => {
  // il servizio può essere scritto nel codice (STRAVA) oppure inserito una volta dal Profilo (passo 1 della guida)
  const cfg = () => (STRAVA.workerUrl && STRAVA.clientId) ? STRAVA : (store.get('strava.cfg', null) || {});
  const enabled = () => { const c = cfg(); return !!(c.workerUrl && c.clientId); };
  const base = () => cfg().workerUrl.replace(/\/+$/, '');
  // il ritorno da Strava arriva all'indirizzo web dell'app: si collega dal browser (Chrome, Edge, Bluefy), non dalle app installate
  const webOk = () => !window.rulloDesktop && !window.rulloAndroid;
  const ready = () => { const a = acct(); return enabled() && !!a && !a.bad; };
  const acct = () => store.get('strava', null);
  const done = () => store.get('strava.done', {});
  const queue = () => store.get('strava.q', []);
  const redirect = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const netErr = e => e instanceof TypeError;
  let busy = false, retryT = null, mounted = null, last = null;
  const fails = {};

  function connect() {
    if (!enabled()) return toast('Il collegamento a Strava non è configurato');
    const nonce = uid('n'); store.set('strava.nonce', nonce);
    const u = new URL('https://www.strava.com/oauth/authorize');
    u.search = new URLSearchParams({ client_id: cfg().clientId, redirect_uri: redirect(), response_type: 'code', approval_prompt: 'auto', scope: 'activity:write', state: nonce }).toString();
    logEvent('strava', 'avvio collegamento');
    location.href = u.toString();
  }
  // passo 1: verifica l'indirizzo del servizio e ne legge l'ID dell'app Strava
  async function setService(raw) {
    let v = String(raw || '').trim().replace(/\/+$/, '');
    if (/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^https:\/\//i.test(v)) throw new Error('L’indirizzo deve iniziare con https://');
    if (v && !/^https:\/\//i.test(v)) v = 'https://' + v;
    let url; try { url = new URL(v); } catch (e) { throw new Error('Indirizzo non valido: dovrebbe essere tipo https://rullo-strava.nome.workers.dev'); }
    if (url.protocol !== 'https:') throw new Error('L’indirizzo deve iniziare con https://');
    let d;
    try {
      const r = await fetch(url.origin + '/config', { method: 'GET' });
      d = await r.json().catch(() => ({}));
      if (r.status === 403) throw new Error('Il servizio risponde ma non accetta questa app: su Cloudflare ALLOWED_ORIGIN deve essere ' + location.origin);
      if (!r.ok) throw new Error('Il servizio risponde con un errore (' + r.status + '): ricopia su Cloudflare l’ultima versione di strava-worker.js');
    } catch (e) {
      if (e instanceof TypeError) throw new Error('Il servizio non risponde. Controlla l’indirizzo e che su Cloudflare ALLOWED_ORIGIN sia ' + location.origin);
      throw e;
    }
    if (!/^\d+$/.test(String(d.clientId || ''))) throw new Error('Il servizio non ha l’ID dell’app Strava: su Cloudflare controlla STRAVA_CLIENT_ID');
    store.set('strava.cfg', { workerUrl: url.origin, clientId: String(d.clientId) });
    logEvent('strava', 'servizio impostato: ' + url.host);
  }
  function resetService() {
    store.del('strava.cfg'); store.del('strava'); store.del('strava.q'); last = null;
    logEvent('strava', 'servizio tolto'); render();
  }
  function openGuide() {
    document.querySelectorAll('.sheet-wrap').forEach(e => e.remove());
    showView('profile');
    const el = $('pStrava');
    if (el) requestAnimationFrame(() => el.closest('.section').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  async function post(path, body) {
    const r = await fetch(base() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.detail || d.error || 'errore ' + r.status); e.status = r.status; throw e; }
    return d;
  }
  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('state') || !(q.has('code') || q.has('error'))) return;
    const clean = () => { try { history.replaceState(null, '', redirect()); } catch (e) { } };
    const mine = q.get('state') === store.get('strava.nonce', null);
    if (!mine) return;
    store.del('strava.nonce'); clean();
    if (q.get('error')) { logEvent('strava', 'autorizzazione negata'); toast('Collegamento a Strava annullato'); return; }
    if (!(q.get('scope') || '').includes('activity:write')) { toast('Per caricare gli allenamenti serve lasciare spuntata la scrittura delle attività. Riprova.'); return; }
    try {
      const d = await post('/token', { code: q.get('code') });
      const name = d.athlete ? [d.athlete.firstname, d.athlete.lastname].filter(Boolean).join(' ') : '';
      store.set('strava', { access: d.access_token, refresh: d.refresh_token, exp: d.expires_at, name, auto: true });
      logEvent('strava', 'collegato');
      // gli allenamenti degli ultimi 3 giorni non ancora inviati partono subito
      const dn = done(), recent = store.get('sessions', []).filter(s => Date.now() - s.start < 3 * 86400000 && !dn[s.id] && !s.demo).map(s => s.id);
      if (recent.length) { store.set('strava.q', [...new Set([...queue(), ...recent])]); toast(`Strava collegato. Invio ${recent.length === 1 ? 'l’allenamento recente' : 'gli allenamenti recenti'}…`); }
      else toast('Strava collegato');
      openGuide();
    } catch (e) { logEvent('strava', 'collegamento fallito: ' + e.message); toast('Collegamento a Strava non riuscito: ' + e.message); }
  }
  async function token() {
    const a = acct(); if (!a) throw new Error('Strava non collegato');
    if (a.exp - 120 > Date.now() / 1000) return a.access;
    let d;
    try { d = await post('/refresh', { refresh_token: a.refresh }); }
    catch (e) { if (e.status === 400 || e.status === 401) { e.auth = true; e.message = 'Strava non autorizza più l’app: ricollegalo dal Profilo'; } throw e; }
    Object.assign(a, { access: d.access_token, refresh: d.refresh_token, exp: d.expires_at, bad: false }); store.set('strava', a);
    return a.access;
  }
  async function sendOne(id) {
    const sess = await db.get('s.' + id);
    if (!sess || !sess.data) return 'gone';
    if (sess.demo) return 'demo';
    if (sess.data.t.length < 120) return 'short';
    const fit = Core.buildFit(sess, Core.summarize(sess, S.profile));
    for (let attempt = 0; attempt < 2; attempt++) {
      const tk = await token();
      const fd = new FormData();
      fd.append('file', new Blob([fit], { type: 'application/octet-stream' }), 'rullo.fit');
      fd.append('name', sess.name); fd.append('trainer', '1'); fd.append('external_id', 'rullo-' + sess.id);
      const r = await fetch(base() + '/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + tk }, body: fd });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401 && attempt === 0) { const a = acct(); if (a) { a.exp = 0; store.set('strava', a); } continue; }
      if (r.status === 401) { const e = new Error('Strava non autorizza più l’app: ricollegalo dal Profilo'); e.auth = true; throw e; }
      if (r.status === 429) { const e = new Error('Strava ha troppe richieste: riprovo più tardi'); e.wait = true; throw e; }
      if (!r.ok || !d.id) throw new Error(d.message || d.error || 'errore ' + r.status);
      let up = d;
      for (let i = 0; i < 8 && !up.activity_id && !up.error; i++) {
        await sleep(2500);
        const s2 = await fetch(`${base()}/status?id=${d.id}`, { headers: { Authorization: 'Bearer ' + tk } }).catch(() => null);
        if (s2 && s2.ok) up = await s2.json().catch(() => up);
      }
      if (up.error) {
        if (/duplicate/i.test(up.error)) return { u: d.id, a: (up.error.match(/activity (\d+)/) || [])[1] || null, dup: true };
        throw new Error(up.error);
      }
      return { u: d.id, a: up.activity_id || null };
    }
  }
  function enqueue(id) {
    const a = acct();
    if (!enabled() || !a || !a.auto || done()[id]) return false;
    const q = queue(); if (!q.includes(id)) { q.push(id); store.set('strava.q', q); }
    return true;
  }
  async function sync({ quiet } = {}) {
    const a = acct();
    if (busy || !enabled() || !a || a.bad || !queue().length) return;
    busy = true; render();
    try {
      for (const id of queue().slice()) {
        try {
          const res = await sendOne(id);
          store.set('strava.q', queue().filter(x => x !== id));
          if (typeof res === 'string') { const why = { gone: 'non trovato', short: 'troppo breve', demo: 'dati simulati' }[res]; logEvent('strava', `saltato ${id}: ${why}`); if (!quiet) toast('Non inviato a Strava: ' + why); continue; }
          delete fails[id];
          const dn = done(); dn[id] = { u: res.u, a: res.a, t: Date.now(), dup: !!res.dup }; store.set('strava.done', dn);
          try { const ss = await db.get('s.' + id); if (ss && !ss.coachSent) await markSent(ss, 'strava-auto'); } catch (e) { }
          last = { ok: true, t: Date.now() };
          logEvent('strava', `inviato ${id}${res.dup ? ' (già presente)' : ''}${res.a ? ', attività ' + res.a : ', in elaborazione'}`);
          toast(res.dup ? 'Già presente su Strava' : 'Allenamento inviato a Strava: arriverà a CoachPeaking tra pochi minuti');
        } catch (e) {
          const off = netErr(e);
          last = { ok: false, msg: off ? 'nessuna connessione' : e.message, t: Date.now() };
          logEvent('strava', `invio fallito ${id}: ${off ? 'rete' : e.message}`);
          if (e.auth) { const b = acct(); if (b) { b.bad = true; store.set('strava', b); } }
          fails[id] = (fails[id] || 0) + 1;
          if (!quiet || (!off && fails[id] === 1)) toast(off ? 'Nessuna connessione: l’allenamento resta in coda e parte appena torna la rete' : 'Invio a Strava non riuscito: ' + e.message);
          // si riprova da soli, sempre più di rado; un allenamento che Strava rifiuta non blocca quelli dopo
          if (!e.auth) { clearTimeout(retryT); retryT = setTimeout(() => sync({ quiet: true }), Math.min(3600000, 120000 * 2 ** Math.min(5, fails[id] - 1))); }
          if (off || e.auth || e.wait) break;
        }
      }
    } finally { busy = false; render(); }
  }
  function disconnect() {
    store.del('strava'); store.del('strava.q'); last = null;
    logEvent('strava', 'scollegato'); render();
  }
  function setAuto(v) { const a = acct(); if (a) { a.auto = v; store.set('strava', a); } }

  // --- schermate ---
  function renderProfileBox() {
    const el = $('pStrava'); if (!el) return;
    const box = el.closest('.section'); if (box) box.hidden = false;
    const a = acct(), q = queue().length, svc = enabled(), linked = !!a && !a.bad, cp = !!store.get('strava.cp', false);
    const fixed = !!(STRAVA.workerUrl && STRAVA.clientId);
    const li = (ok, body) => `<li class="${ok ? 'done' : ''}">${body}</li>`;
    let h = `<p class="muted">Una volta configurato, ogni allenamento che salvi parte da solo verso Strava e da lì arriva a CoachPeaking: il coach lo vede senza che tu faccia altro.</p><ol class="steps st-guide">`;
    // 1. servizio
    if (svc) h += li(true, `<b>Servizio di collegamento ✓</b><p class="muted">${esc(new URL(cfg().workerUrl).host)}</p>${fixed || linked ? '' : '<div class="row"><button class="btn subtle" id="stReset">Cambia indirizzo</button></div>'}`);
    else h += li(false, `<b>Servizio di collegamento</b><p class="muted">Si prepara una volta sola, al computer (circa 15 minuti, guida «STRAVA_SETUP.md»). Alla fine c’è un indirizzo tipo <i>https://rullo-strava.nome.workers.dev</i>: incollalo qui.</p>
      <label class="fld wide"><span>Indirizzo del servizio</span><input id="stUrl" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://rullo-strava.nome.workers.dev"></label>
      <div class="row"><button class="btn primary" id="stSet">Verifica e salva</button></div><p class="st-err" id="stErr" hidden></p>`);
    // 2. Strava
    if (linked) h += li(true, `<b>Strava collegato ✓</b><p class="muted">${a.name ? esc(a.name) : 'Account collegato'}</p>`);
    else if (!svc) h += li(false, `<b>Collega il tuo Strava</b><p class="muted">Dopo il passo 1.</p>`);
    else if (!webOk()) h += li(false, `<b>Collega il tuo Strava</b><p class="muted">Si fa dall’app nel browser (Chrome, Edge o Bluefy su iPhone), all’indirizzo pier-car.github.io/rullo: questa versione installata non può ricevere la risposta di Strava.</p>`);
    else h += li(false, `<b>${a && a.bad ? 'Ricollega il tuo Strava' : 'Collega il tuo Strava'}</b><p class="muted">${a && a.bad ? 'Strava non risponde più all’app: ricollegalo per riprendere l’invio.' : 'Si apre Strava: accedi, lascia spuntato «Carica le tue attività» e premi Autorizza. Poi torni qui da sola.'}</p>
      <div class="row"><button class="btn primary" id="stConnect">${a && a.bad ? 'Ricollega Strava' : 'Collega Strava'}</button></div>`);
    // 3. CoachPeaking
    h += li(cp, `<b>Strava collegato a CoachPeaking${cp ? ' ✓' : ''}</b>${cp ? '' : `<p class="muted">Su CoachPeaking: Calendario › menu in alto a destra › Account › Connessioni › Strava. Va fatto una volta sola.</p>
      <div class="row"><a class="btn" id="stCpLink" href="${esc(COACH_LINKS.coachPeaking)}" target="_blank" rel="noopener">Apri CoachPeaking</a></div>`}
      <label class="switch"><input id="stCp" type="checkbox" ${cp ? 'checked' : ''}> Fatto</label>`);
    h += '</ol>';
    // stato dell'invio
    if (linked) {
      h += `${cp ? '<p class="g-ok">Tutto pronto: ogni allenamento salvato parte da solo. Se manca la rete resta in coda e parte appena torna.</p>' : ''}
        <label class="switch"><input id="stAuto" type="checkbox" ${a.auto ? 'checked' : ''}> Invia in automatico a fine allenamento</label>
        ${q ? `<p class="muted">In coda: ${q} ${q === 1 ? 'allenamento' : 'allenamenti'}${last && !last.ok ? ' · ' + esc(last.msg) : ''}</p><div class="row"><button class="btn" id="stNow" ${busy ? 'disabled' : ''}>${busy ? 'Invio in corso…' : 'Invia ora'}</button></div>` : `<p class="muted">${last && last.ok ? 'Ultimo invio riuscito.' : 'Niente in coda.'}</p>`}
        <div class="row"><button class="btn subtle" id="stOff">Scollega Strava</button></div>`;
    }
    el.innerHTML = h;
    const on = (id, fn) => { const b = el.querySelector('#' + id); if (b) b.onclick = fn; };
    on('stConnect', connect); on('stNow', () => sync());
    on('stOff', () => { if (confirm('Scollegare Strava? Gli allenamenti non verranno più inviati.')) disconnect(); });
    on('stReset', () => { if (confirm('Togliere l’indirizzo del servizio?')) resetService(); });
    on('stSet', async () => {
      const b = el.querySelector('#stSet'), err = el.querySelector('#stErr');
      b.disabled = true; b.textContent = 'Verifico…'; err.hidden = true;
      try { await setService(el.querySelector('#stUrl').value); toast('Servizio pronto. Ora collega Strava.'); render(); }
      catch (e) { err.textContent = e.message; err.hidden = false; b.disabled = false; b.textContent = 'Verifica e salva'; }
    });
    const au = el.querySelector('#stAuto'); if (au) au.onchange = () => setAuto(au.checked);
    const c = el.querySelector('#stCp'); if (c) c.onchange = () => { store.set('strava.cp', c.checked); render(); };
  }
  function mountSession(el, id, opts = {}) {
    if (!el) return;
    if (!opts.inline) mounted = { el, id };
    const a = acct(), title = opts.inline ? '' : '<h3>Coach (Strava → CoachPeaking)</h3>';
    let html;
    if (!ready()) {
      html = `<p class="muted">${a && a.bad ? 'Strava non risponde più: ricollegalo dal Profilo.' : 'Vuoi che gli allenamenti arrivino da soli a CoachPeaking? Si attiva una volta sola dal Profilo, poi è automatico.'}</p>
        <div class="row"><button class="btn" id="stGuide">${a && a.bad ? 'Ricollega Strava' : 'Attiva l’invio automatico'}</button></div>`;
    } else {
      const d = done()[id], inQ = queue().includes(id);
      if (d) html = `<p><b>Su Strava ✓</b> <span class="muted">inviato ${new Date(d.t).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Arriva a CoachPeaking in pochi minuti.</span></p>`;
      else if (inQ) html = `<p><b>${busy ? 'Invio a Strava…' : 'In coda per Strava'}</b>${last && !last.ok ? ` <span class="muted">${esc(last.msg)}</span>` : ''}</p><div class="row"><button class="btn" id="stSend" ${busy ? 'disabled' : ''}>Invia ora</button></div>`;
      else html = `<div class="row"><button class="btn" id="stSend">Invia a Strava</button></div>`;
    }
    el.innerHTML = title + html;
    const g = el.querySelector('#stGuide'); if (g) g.onclick = openGuide;
    const b = el.querySelector('#stSend');
    if (b) b.onclick = () => { enqueue(id) || (() => { const q = queue(); if (!q.includes(id)) { q.push(id); store.set('strava.q', q); } })(); sync(); mountSession(el, id, opts); };
  }
  function render() {
    renderProfileBox();
    if (mounted && mounted.el.isConnected) mountSession(mounted.el, mounted.id);
  }
  return { enabled, ready, connect, handleRedirect, enqueue, sync, render, mountSession, acct, queue, setService, openGuide };
})();

/* ---------- Grafica delle feste ---------- */
function isFesta(d = new Date()) { const m = d.getMonth(), g = d.getDate(); return (m === 11 && g >= 8) || (m === 0 && g <= 6); }
function renderFesta() {
  const on = isFesta() && S.profile.festa !== false, root = document.documentElement;
  document.querySelectorAll('.festa,.neve').forEach(x => x.remove());
  if (on) root.dataset.festa = '1'; else delete root.dataset.festa;
  if (on) {
    const N = 4, luci = document.createElement('div'), neve = document.createElement('div');      // N festoni con 5 luci l'uno
    luci.className = 'festa'; neve.className = 'neve';
    luci.setAttribute('aria-hidden', 'true'); neve.setAttribute('aria-hidden', 'true');
    let path = 'M0 2', dots = '';
    for (let k = 0; k < N; k++) {
      path += ` Q${(k + 0.5) * 100 / N} 26 ${(k + 1) * 100 / N} 2`;
      for (let j = 0; j < 5; j++) { const u = (j + 0.5) / 5; dots += `<i style="left:${(k + u) * 100 / N}%;top:${2 + 48 * u * (1 - u)}px;animation-delay:-${(k * 5 + j) * 1.7 % 5}s"></i>`; }
    }
    luci.innerHTML = `<svg viewBox="0 0 100 26" preserveAspectRatio="none"><path d="${path}"/></svg>${dots}`;
    neve.innerHTML = Array.from({ length: 14 }, (_, i) => { const z = 3 + i % 3 * 1.5, t = 22 + i * 5 % 17; return `<i style="left:${(i * 37 + 5) % 100}%;width:${z}px;height:${z}px;animation-duration:${t}s;animation-delay:-${i * 7 % t}s"></i>`; }).join('');
    document.body.append(luci, neve);
  }
  if (R.wk || R.data) renderRide(true);
}

/* ---------- UI: Profilo ---------- */
function renderProfile() {
  const P = S.profile;
  $('pName').value = P.name; $('pFtp').value = P.ftp; $('pW').value = P.weight; $('pHr').value = P.hrMax;
  $('pCoach').value = P.coachPhone; $('pCoachMail').value = P.coachEmail || ''; $('pHrWarn').checked = !!P.hrWarnOff; $('pMsg').value = P.endMsg; $('pSound').checked = P.sound; $('pVoice').checked = P.voice !== false; $('pVoiceRate').value = String(P.voiceRate || 1); $('pCheer').checked = P.cheer !== false; $('pFesta').checked = P.festa !== false; $('pFestaRow').hidden = !isFesta();
  $('pWkg').textContent = P.ftp && P.weight ? `${fmt(P.ftp / P.weight, 2)} W/kg` : '';
  const lo = [0, 0.55, 0.75, 0.9, 1.05, 1.2, 1.5];
  $('pZones').innerHTML = Core.ZONES.map((z, i) => `<div class="pz"><i class="dot" style="background:${z.color}"></i><span>Z${i + 1} ${z.name}</span><em>${i === 6 ? `oltre ${Math.round(lo[i] * P.ftp)} W` : `${Math.round(lo[i] * P.ftp)}–${Math.round(z.max * P.ftp) - 1} W`}</em></div>`).join('');
  $('ver').textContent = 'Versione ' + APP_VERSION;
  cadPanel($('pCad'));
  Strava.render();
  $('pInstall').hidden = !installEvt;
  $('pSupport').innerHTML = `<div class="pz"><span>Bluetooth per rullo e cardio</span><em>${navigator.bluetooth ? 'disponibile' : 'non disponibile in questo browser'}</em></div>
    <div class="pz"><span>Schermo sempre acceso</span><em>${'wakeLock' in navigator ? 'disponibile' : 'disattiva il blocco schermo a mano'}</em></div>
    <div class="pz"><span>Allenamenti in archivio</span><em>${store.get('sessions', []).length}</em></div>`;
}
function bindProfile() {
  const save = () => {
    const P = S.profile, n = (id, a, b, d) => { const v = parseFloat($(id).value); return isFinite(v) ? clamp(Math.round(v), a, b) : d; };
    P.name = $('pName').value.trim(); P.ftp = n('pFtp', 40, 600, P.ftp); P.weight = n('pW', 30, 150, P.weight); P.hrMax = n('pHr', 120, 230, P.hrMax);
    P.coachPhone = $('pCoach').value.trim(); P.coachEmail = $('pCoachMail').value.trim(); P.hrWarnOff = $('pHrWarn').checked; P.endMsg = $('pMsg').value.trim(); P.sound = $('pSound').checked; P.voice = $('pVoice').checked; P.voiceRate = +$('pVoiceRate').value || 1; P.cheer = $('pCheer').checked; P.festa = $('pFesta').checked;
    store.set('profile', P);
    $('pWkg').textContent = P.ftp && P.weight ? `${fmt(P.ftp / P.weight, 2)} W/kg` : '';
    if (!P.voice) hush(); renderVoiceBtn(); renderFesta();
  };
  ['pName', 'pFtp', 'pW', 'pHr', 'pCoach', 'pCoachMail', 'pHrWarn', 'pMsg', 'pSound', 'pVoice', 'pCheer', 'pFesta', 'pVoiceRate'].forEach(id => $(id).addEventListener('change', () => { save(); renderProfile(); }));
  $('pRamp').onclick = () => { if (R.state !== 'idle') return toast('Termina prima l’allenamento in corso'); loadWorkout('p-ramp'); };
  $('pExport').onclick = async () => {
    const sessions = (await Promise.all(store.get('sessions', []).map(s => db.get('s.' + s.id)))).filter(Boolean);
    const out = { app: 'rullo', v: 1, profile: S.profile, workouts: S.custom, sessions };
    shareFile(new Blob([JSON.stringify(out)], { type: 'application/json' }), `backup_rullo_${new Date().toISOString().slice(0, 10)}.json`);
  };
  $('pImport').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      let o; try { o = JSON.parse(await f.text()); } catch (err) { throw new Error('il file è rovinato'); }
      if (!o || o.app !== 'rullo') throw new Error('non è un backup di questa app');
      if (R.state !== 'idle') throw new Error('termina prima l’allenamento in corso');
      // si importa solo quel che è integro e nel formato previsto
      const arr = v => Array.isArray(v) ? v : [], tot = arr(o.sessions).length + arr(o.workouts).length;
      const sessions = arr(o.sessions).map(s => Core.cleanSession(s)).filter(Boolean);
      const workouts = arr(o.workouts).map(w => { try { const c = Core.cleanWorkout(w); if (!c.id) c.id = uid('w'); return c; } catch (err) { return null; } }).filter(Boolean);
      const bad = tot - sessions.length - workouts.length;
      if (!confirm(`Importare ${sessions.length} allenamenti svolti e ${workouts.length} allenamenti salvati? Quelli già presenti restano. Nome, FTP e peso diventano quelli del backup.${bad ? ` ${bad} voci rovinate verranno saltate.` : ''}`)) return;
      S.profile = Core.cleanProfile(Object.assign({}, S.profile, Core.cleanProfile(o.profile, S.profile)), DEFAULT_PROFILE); store.set('profile', S.profile);
      const ids = new Set(S.custom.map(w => w.id)); workouts.forEach(w => { if (!ids.has(w.id)) S.custom.push(w); }); store.set('workouts', S.custom);
      const have = new Set(store.get('sessions', []).map(s => s.id));
      let n = 0;
      for (const s of sessions) if (!have.has(s.id) && await persistSession(s)) n++;
      logEvent('archivio', `backup importato: ${n} allenamenti nuovi${bad ? `, ${bad} voci scartate` : ''}`);
      toast('Backup importato'); renderProfile(); renderVoiceBtn();
    } catch (err) { toast('Backup non valido: ' + err.message); }
    finally { e.target.value = ''; }
  };
  const fillVoices = () => { const sel = $('pVoiceSel'), cur = S.profile.voiceName || ''; sel.innerHTML = '<option value="">Automatica (la più naturale)</option>' + itVoices().map(v => `<option value="${esc(v.name)}">${esc(v.name)}${v.localService ? '' : ' · online'}</option>`).join(''); sel.value = [...sel.options].some(o => o.value === cur) ? cur : ''; };
  const voiceInfo = () => { fillVoices(); $('pVoiceInfo').textContent = !window.speechSynthesis ? 'Questo browser non ha la voce: resti con i soli bip.' : itVoice() ? 'Voce italiana trovata sul telefono.' : 'Voce italiana non trovata: se non senti nulla, installala dalle impostazioni di sintesi vocale del telefono.'; };
  $('pVoiceSel').addEventListener('change', () => { S.profile.voiceName = $('pVoiceSel').value; store.set('profile', S.profile); });
  $('pVoiceTest').onclick = () => { unlockAudio(); unlockVoice(); voiceInfo(); const ok = say((S.profile.name ? 'Ciao ' + S.profile.name + '. ' : 'Ciao. ') + 'Sono la voce di Rullo: ti guiderò durante l’allenamento. Soglia. 150 watt, per 5 minuti. In zona.', 'high', true); if (!ok) toast('Questo browser non riesce a parlare'); else toast('Se non senti nulla: volume alzato, telefono non in silenzioso'); };
  if (window.speechSynthesis) { try { window.speechSynthesis.onvoiceschanged = voiceInfo; } catch (e) { } } voiceInfo();
  $('pDemo').onclick = () => { connectDemo(); showView('ride'); };
  const diagText = () => [`Rullo ${APP_VERSION}`, navigator.userAgent, `Bluetooth web: ${navigator.bluetooth ? 'sì' : 'no'}; schermo acceso: ${'wakeLock' in navigator ? 'sì' : 'no'}; archivio: ${db.usingIdb ? 'IndexedDB' : 'localStorage'}; installata: ${matchMedia('(display-mode: standalone)').matches ? 'sì' : 'no'}`, `Allenamenti salvati: ${store.get('sessions', []).length}`, '', ...LOG].join('\n');
  $('pLogShow').onclick = () => sheet(`<h2>Registro diagnostico</h2><p class="muted">Gli ultimi eventi di collegamento e allenamento. Se qualcosa non va, condividilo.</p><pre class="log">${esc(diagText())}</pre>`, { wide: true });
  $('pLogShare').onclick = () => shareFile(new Blob([diagText()], { type: 'text/plain' }), `registro_rullo_${new Date().toISOString().slice(0, 10)}.txt`);
  $('pInstall').onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch (e) { }
    installEvt = null; $('pInstall').hidden = true;
  };
  $('pWelcome').onclick = () => welcome('welcome');
  $('pGuide').onclick = guide;
}

/* ---------- Benvenuto ---------- */
function welcome(kind = 'welcome') {
  const name = (S.profile.name || WELCOME.name || '').trim();
  const isB = kind === 'birthday';
  const title = isB ? (name ? `Auguri, ${name}` : 'Auguri!') : (name ? `Benvenuta, ${name}` : 'Benvenuta');
  const text = isB ? WELCOME.birthdayMessage : WELCOME.message;
  const ov = document.createElement('div');
  ov.className = 'welcome';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  ov.innerHTML = `<div class="w-in">
    <div class="w-ribbon">${Core.ZONES.map((z, i) => `<span style="background:${z.color};animation-delay:${i * 110}ms"></span>`).join('')}</div>
    <h1>${esc(title)}</h1>
    <p class="w-msg">${esc(text).replace(/\n/g, '<br>')}</p>
    ${WELCOME.signature ? `<p class="w-sig">${esc(WELCOME.signature)}</p>` : ''}
    <button class="btn primary big" id="wGo">${isB ? 'Grazie!' : 'Iniziamo'}</button></div>`;
  document.body.appendChild(ov);
  ov.querySelector('#wGo').onclick = () => {
    ov.remove();
    if (isB) { store.set('bday-' + new Date().getFullYear(), true); return; }
    const first = !store.get('welcomed', false);
    store.set('welcomed', true);
    if (first) {
      if (!S.profile.name && WELCOME.name) { S.profile.name = WELCOME.name; store.set('profile', S.profile); }
      guide();
    }
  };
}

/* ---------- Guida al primo avvio ---------- */
function guide() {
  document.querySelectorAll('.guide').forEach(e => e.remove());
  const ov = document.createElement('div');
  ov.className = 'welcome guide';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  document.body.appendChild(ov);
  let step = 0, timer = null, err = null;
  const hasBt = !!navigator.bluetooth;
  const ios = IS_IOS;
  const done = () => { clearInterval(timer); ov.remove(); store.set('guided', true); showView('ride'); };
  const connected = () => S.trainer && !S.trainer.isDemo && S.trainerState === 'on';
  const fld = (id, label, val, type = 'number') => `<label class="fld"><span>${label}</span><input id="${id}" type="${type}" ${type === 'number' ? 'inputmode="numeric"' : 'autocomplete="given-name"'} value="${esc(val)}"></label>`;
  const screens = [
    () => `<h2>Dove la stai usando</h2>
      ${hasBt ? `<p class="g-ok">Questo browser può collegarsi al rullo: sei a posto.</p>
        <p class="muted">Usa sempre questo stesso dispositivo e questo stesso browser: gli allenamenti restano salvati qui.</p>`
      : `<p class="g-warn">Questo browser non può usare il Bluetooth, quindi da qui il rullo non si collega.</p>
        ${ios ? `<p><b>Su iPhone e iPad serve l’app gratuita Bluefy</b>, un browser fatto apposta per il Bluetooth.</p>${bluefyHtml()}`
              : '<p><b>Su computer (Windows o Mac) e su Android:</b> apri questo stesso indirizzo con <b>Chrome</b> o <b>Edge</b>.</p>'}
        <p class="muted">Puoi comunque andare avanti e guardarti l’app in modalità demo.</p>`}
      <div class="g-nav"><button class="btn primary big" data-go="1">Avanti</button></div>`,
    () => `<h2>I tuoi dati</h2>
      <p class="muted">Servono per calcolare zone e watt degli allenamenti. Li cambi quando vuoi dal Profilo.</p>
      <div class="form">${fld('gName', 'Nome', S.profile.name, 'text')}${fld('gW', 'Peso (kg)', S.profile.weight)}${fld('gHr', 'FC massima (bpm)', S.profile.hrMax)}${fld('gFtp', 'FTP (watt)', S.profile.ftp)}</div>
      <p class="muted">La FTP è la potenza che riesci a tenere per circa un’ora. Se il coach te l’ha data su CoachPeaking, metti quella. Se non la conosci lascia 150: la troverai con il test a rampa che c’è tra gli allenamenti.</p>
      <div class="g-nav"><button class="btn big" data-go="0">Indietro</button><button class="btn primary big" data-go="2">Avanti</button></div>`,
    () => `<h2>Chiudi Zwift, poi collega</h2>
      ${ZWIFT_STEPS}
      ${err ? `<p class="g-warn">${err}</p>` : ''}
      <div class="g-nav"><button class="btn big" data-go="1">Indietro</button>${hasBt ? '<button class="btn primary big" id="gConn">Ho chiuso Zwift: collega</button>' : '<button class="btn primary big" id="gDemo">Continua in demo</button>'}</div>
      <p class="g-skip"><button class="btn subtle" data-go="3">Lo collego dopo</button></p>`,
    () => `<h2>${connected() ? 'Rullo collegato' : 'Tutto pronto'}</h2>
      ${connected() ? `<p>Prova a pedalare: qui sotto devono comparire i watt.</p><div class="g-live"><b id="gPw">–</b><span>watt</span></div>
        <p class="muted" id="gCtl">${S.trainer.canControl ? 'L’app può regolare la resistenza del rullo.' : 'Il rullo invia i dati ma non accetta comandi: chiudi le altre app e ricollegalo.'}</p>`
      : `<p>${S.trainer && S.trainer.isDemo ? 'Sei in modalità demo: i dati sono simulati, così puoi provare tutto senza rullo.' : 'Quando vuoi collegare il rullo, tocca “Collega rullo” in alto nella schermata Allenati.'}</p>`}
      <ol class="steps">
        <li>In <b>Allenati</b> tocca “Scegli allenamento”, oppure pedala libera.</li>
        <li>Tocca <b>Avvia</b>. In modalità ERG scegli tu i watt e il rullo si regola da solo: tieni 80–95 pedalate al minuto.</li>
        <li>Alla fine tocca <b>Termina</b> e poi <b>Salva</b>: trovi statistiche e file per il coach nello Storico.</li>
        <li>Per vedere anche i battiti, tocca <b>Collega cardio</b>: l’app ti spiega come usare il COROS.</li>
      </ol>
      <div class="g-nav"><button class="btn primary big" id="gEnd">Inizia</button></div>`
  ];
  const saveData = () => {
    const P = S.profile, v = id => ov.querySelector('#' + id), n = (id, lo, hi, d) => { const x = parseFloat(v(id).value); return isFinite(x) ? clamp(Math.round(x), lo, hi) : d; };
    if (!v('gName')) return;
    P.name = v('gName').value.trim(); P.weight = n('gW', 30, 150, P.weight); P.hrMax = n('gHr', 120, 230, P.hrMax); P.ftp = n('gFtp', 40, 600, P.ftp);
    store.set('profile', P);
  };
  const show = () => {
    clearInterval(timer);
    ov.innerHTML = `<div class="w-in"><div class="g-dots">${screens.map((_, i) => `<i class="${i === step ? 'on' : i < step ? 'done' : ''}"></i>`).join('')}</div><p class="g-count">Passo ${step + 1} di ${screens.length}</p>${screens[step]()}</div>`;
    ov.scrollTop = 0;
    ov.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { saveData(); err = null; step = +b.dataset.go; show(); });
    bindBluefy(ov);
    const c = ov.querySelector('#gConn');
    if (c) c.onclick = async () => {
      c.disabled = true; c.textContent = 'Scegli il rullo nell’elenco…';
      const ok = await doConnectTrainer();
      if (ok) { err = null; step = 3; }
      else err = 'Collegamento non riuscito. Se nell’elenco il rullo non compariva, quasi sempre è ancora agganciato a Zwift: chiudilo del tutto (anche Zwift Companion sul telefono) e riprova.';
      show();
    };
    const d = ov.querySelector('#gDemo');
    if (d) d.onclick = () => { connectDemo(); step = 3; show(); };
    const e = ov.querySelector('#gEnd');
    if (e) e.onclick = done;
    if (ov.querySelector('#gPw')) timer = setInterval(() => { const el = ov.querySelector('#gPw'); if (!el) return clearInterval(timer); const p = livePower(); el.textContent = p == null ? '–' : Math.round(p); }, 500);
  };
  show();
}
function maybeWelcome() {
  const d = new Date(), md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!store.get('welcomed', false)) welcome('welcome');
  else if (WELCOME.birthday === md && !store.get('bday-' + d.getFullYear(), false)) welcome('birthday');
}

/* ---------- App installabile e scorciatoie ---------- */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; const b = $('pInstall'); if (b) b.hidden = false; });
function registerSW() {
  if (window.rulloDesktop || window.rulloAndroid) return;                        // app per computer: i file sono già nel pacchetto, niente service worker
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || local)) {
    navigator.serviceWorker.register('sw.js').catch(e => logEvent('app', 'service worker: ' + e.message));
  }
}
function bindKeys() {
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const top = [...document.querySelectorAll('.sheet-wrap')].pop();
      if (top) { e.preventDefault(); top.querySelector('.sheet-x').click(); }
      return;
    }
    if (e.target.closest('input,textarea,select') || document.querySelector('.sheet-wrap,.welcome') || $('v-ride').hidden) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space' && e.target.closest('button,a,label')) return;
    const click = sel => { const b = document.querySelector(sel); if (b && !b.hidden && !b.closest('[hidden]')) { b.click(); e.preventDefault(); } };
    if (e.key === 'm' || e.key === 'M') { if (!e.repeat) setVoice(S.profile.voice === false); return; }
    if (e.repeat && e.code === 'Space') return e.preventDefault();
    if (e.code === 'Space') click(R.state === 'idle' ? '#bStart' : R.state === 'running' ? '#bPause' : '#bResume');
    else if (e.key === 'ArrowUp') click($('adjSim').hidden ? '[data-erg="5"]' : '[data-grade="0.5"]');
    else if (e.key === 'ArrowDown') click($('adjSim').hidden ? '[data-erg="-5"]' : '[data-grade="-0.5"]');
    else if (e.key === 'ArrowRight' && !$('adjSim').hidden) click('[data-gear="1"]');
    else if (e.key === 'ArrowLeft' && !$('adjSim').hidden) click('[data-gear="-1"]');
  });
}

/* ---------- App Android (solo se l'involucro nativo espone window.rulloAndroid) ---------- */
// Valori correnti che il ponte manda all'orologio una volta al secondo.
window.rulloLive = () => { const cn = cadNow(); return { power: livePower() || 0, cadence: cn.v || 0, speed: fresh() && S.live.speed != null ? S.live.speed : 0 }; };
function androidSetup() {
  const A = window.rulloAndroid; if (!A) return;
  $('pInstall') && ($('pInstall').style.display = 'none');
  const box = $('bridgeBox'); if (!box) return; box.hidden = false;
  const sw = $('pBridge'), info = $('pBridgeInfo');
  const show = st => {
    sw.checked = !!st.running;
    info.textContent = st.error ? st.error
      : !st.running ? 'Spento: l’orologio non vede il rullo.'
      : st.clients ? (st.listening ? 'Orologio collegato: sta ricevendo potenza, cadenza e velocità.' : 'Orologio collegato, in attesa che attivi il sensore.')
      : 'Acceso: in attesa che l’orologio cerchi il sensore «Rullo».';
  };
  A.bridge.onState(show); show(A.bridge.state);
  A.onSaved = (name, where, err) => toast(err ? 'File non salvato: ' + (err.message || err) : `Salvato in ${where || 'Download'}`);
  const turn = async on => {
    S.profile.watchBridge = on; store.set('profile', S.profile);
    try { on ? await A.bridge.start(window.rulloLive) : await A.bridge.stop(); } catch (e) { S.profile.watchBridge = false; store.set('profile', S.profile); }
    show(A.bridge.state);
  };
  sw.onchange = () => turn(sw.checked);
  if (S.profile.watchBridge) A.bridge.start(window.rulloLive).catch(() => { S.profile.watchBridge = false; store.set('profile', S.profile); show(A.bridge.state); });
}

/* ---------- App per computer (solo se il programma espone window.rulloDesktop) ---------- */
function desktopSetup() {
  if (!window.rulloDesktop) return;
  document.querySelectorAll('#pInstall, .section.help h3:first-child, .section.help ul:first-of-type').forEach(e => { e.style.display = 'none'; });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  // Archivio vuoto: l’app del browser ha dati separati, spiega come portarli qui (una volta sola)
  if (store.get('desktopHint', false)) return;
  if (store.get('welcomed', false) || store.get('sessions', []).length) { store.set('desktopHint', true); return; }
  const t = setInterval(() => {
    if (document.querySelector('.welcome')) return;
    clearInterval(t); store.set('desktopHint', true);
    sheet(`<h2>Hai già dei dati?</h2><p>Hai già allenamenti nell’app del browser? Aprila, fai il backup dal Profilo, poi importalo qui.</p>
      <p class="muted">Nell’app del browser: Profilo › “Esporta backup”. Qui: Profilo › “Importa backup”.</p>
      <div class="row"><button class="btn primary" id="dhOk">Ho capito</button></div>`,
      { onMount: (el, close) => { el.querySelector('#dhOk').onclick = close; } });
  }, 800);
}

// Chrome su Android con «Sito desktop» attivo: si presenta come Linux, la pagina è larga 980 px
// e l'app si vede impaginata da computer, piccola e tagliata a destra (visto nel registro del 21/12).
const desktopModeOnPhone = () => /X11; Linux/.test(navigator.userAgent) && navigator.maxTouchPoints > 0 &&
  Math.min(screen.width, screen.height) < 700 && innerWidth > screen.width * 1.3;
function desktopModeHint() {
  if (!desktopModeOnPhone() || store.get('dmHint', 0) > Date.now() - 7 * 864e5) return;
  logEvent('app', `Chrome in modalità Sito desktop (finestra ${innerWidth} px, schermo ${screen.width} px)`);
  const t = setInterval(() => {
    if (document.querySelector('.welcome')) return;
    clearInterval(t);
    sheet(`<h2>Togli «Sito desktop»</h2><p>Chrome sta mostrando la versione per computer: l’app si vede piccola e tagliata.</p>
      <ol class="steps"><li>In Chrome tocca <b>⋮</b> in alto a destra e togli la spunta a <b>«Sito desktop»</b>.</li>
      <li>Se usi l’app installata: Chrome › <b>Impostazioni › Impostazioni sito › Sito desktop</b> › disattiva, poi riapri l’app.</li></ol>
      <div class="row"><button class="btn primary" id="dmOk">Ho capito</button></div>`,
      { onMount: (el, close) => { el.querySelector('#dmOk').onclick = () => { store.set('dmHint', Date.now()); close(); }; } });
  }, 800);
}

/* ---------- Avvio ---------- */
function init() {
  logEvent('app', `avvio ${APP_VERSION}`);
  renderFesta();
  registerSW(); bindKeys(); migrateSessions().then(reconcileSessions).catch(e => logEvent('archivio', e.message));
  desktopModeHint();
  document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) showView(b.dataset.v); };
  $('wkNew').onclick = () => builder(null);
  $('wkImport').onclick = importSheet;
  $('v-workouts').addEventListener('click', e => { const c = e.target.closest('.card.wk'); if (c) openWorkout(c.dataset.id); });
  $('histList').addEventListener('click', e => { const c = e.target.closest('.card.sess'); if (c) openSession(c.dataset.id); });
  bindRide(); bindProfile();
  renderDevices();
  if (liveDraft()) R.banner = canContinue(liveDraft()) ? { text: 'C’è un allenamento non salvato: tocca qui per continuarlo da dove eri, oppure salvalo dallo Storico.', kind: 'warn', draft: true } : { text: 'C’è un allenamento non salvato: lo trovi in Storico.', kind: 'warn' };
  else if (IS_IOS && !navigator.bluetooth) { R.banner = { text: 'Su iPhone il rullo si collega solo da Bluefy. Se ce l’hai già, apri questo indirizzo lì; altrimenti tocca qui per vedere come.', kind: 'warn', ios: true }; logEvent('app', 'iPhone senza Bluetooth: consigliata Bluefy'); }
  $('banner').onclick = () => { if (!R.banner) return; if (R.banner.ios) bluefySheet(); else if (R.banner.draft && R.state === 'idle') continueRide(); };
  showView('ride');
  desktopSetup();
  androidSetup();
  maybeWelcome();
  Strava.handleRedirect().then(() => { Strava.render(); Strava.sync({ quiet: true }); });
  window.addEventListener('online', () => Strava.sync({ quiet: true }));
  Mini.setup();
  startTicker(tick, 250);
  window.addEventListener('resize', () => renderRide(true));
  window.addEventListener('beforeunload', e => { if (R.state !== 'idle') { autosave(); e.preventDefault(); e.returnValue = ''; } });
}
document.addEventListener('DOMContentLoaded', init);
