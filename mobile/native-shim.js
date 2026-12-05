/* Rullo per Android: ponte tra l'app web e la parte nativa. Nel browser non viene mai caricato.
 *
 * Dentro l'app Android la pagina gira in una WebView, che non ha il Bluetooth del browser (Web Bluetooth),
 * né la condivisione di file, né la stampa, né lo schermo sempre acceso. Qui si costruiscono quelle funzioni
 * sopra i plugin nativi, con gli stessi nomi del browser: il resto dell'app non se ne accorge.
 * Il file è un modulo "puro": tutto passa da `createShim(env)`, così si prova con un telefono finto (test/shim.test.js).
 */
(function (root) {
  'use strict';

  const UUID_BASE = (n) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  const ALIASES = {
    heart_rate: 0x180d, battery_service: 0x180f, device_information: 0x180a, cycling_power: 0x1818,
    cycling_speed_and_cadence: 0x1816, fitness_machine: 0x1826, heart_rate_measurement: 0x2a37,
  };
  function toUuid(u) {
    if (typeof u === 'number') return UUID_BASE(u);
    if (ALIASES[u]) return UUID_BASE(ALIASES[u]);
    const s = String(u).toLowerCase();
    return /^[0-9a-f]{4}$/.test(s) ? UUID_BASE(parseInt(s, 16)) : s;
  }

  // Il plugin Bluetooth vuole e dà i valori come testo esadecimale, SENZA spazi tra i byte.
  function toHex(v) {
    const u8 = v instanceof DataView ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
      : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer || v);
    return Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  function fromHex(hex) {
    const pairs = String(hex || '').replace(/[^0-9a-f]/gi, '').match(/../g) || [];
    return new DataView(new Uint8Array(pairs.map((h) => parseInt(h, 16))).buffer);
  }

  /** Dal messaggio del plugin a un errore "da browser", che l'app sa già spiegare alla persona. */
  function webError(err, fallback) {
    if (typeof DOMException !== 'undefined' && err instanceof DOMException) return err;
    const raw = String((err && err.message) || err || 'errore sconosciuto');
    const make = (name, msg) => { const e = new DOMException(msg, name); e.pluginMessage = raw; return e; };
    if ((/permission/i.test(raw) && /den|revok|missing|not granted|autorizz/i.test(raw)) || /SecurityException/.test(raw)) return make('NotAllowedError', `Permesso Bluetooth negato (${raw})`);
    if (/cancel/i.test(raw)) return make('NotFoundError', 'Scelta annullata');
    if (/turned off|not enabled|is disabled|not available|requestEnable|spento/i.test(raw)) return make('InvalidStateError', `Bluetooth spento (${raw})`);
    if (/timeout|timed out/i.test(raw)) return make('NetworkError', `Tempo scaduto (${raw})`);
    if (/not connected|disconnected/i.test(raw)) return make('NetworkError', `Collegamento perso (${raw})`);
    return make(fallback || 'NetworkError', raw);
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * env: { call(plugin, method, opts) -> Promise, on(plugin, event, cb) -> { remove() }, storage, log(msg) }
   * Restituisce { bluetooth, wakeLock, speech, share, bridge, installDownloads(win) }
   */
  function createShim(env) {
    const { call, on } = env;
    const storage = env.storage;
    const log = env.log || (() => {});
    const BLE = (m, o) => call('BluetoothLe', m, o);
    const NATIVE = (m, o) => call('RulloNative', m, o);

    /* ---------------- Bluetooth (come navigator.bluetooth) ---------------- */
    // Le operazioni GATT vanno fatte una alla volta.
    let queue = Promise.resolve();
    const serial = (fn) => {
      const p = queue.then(fn, fn);
      queue = p.catch(() => {});
      return p.catch((e) => { throw webError(e); });
    };

    let ready = null;   // il rifiuto dei permessi NON si ricorda: dopo "Consenti" si deve poter riprovare
    const init = () => (ready = ready || (async () => {
      try { await BLE('initialize', { androidNeverForLocation: true }); } catch (e) { ready = null; throw webError(e, 'NotAllowedError'); }
    })());
    const ensureOn = async (silent) => {
      let on_ = true;
      try { const r = await BLE('isEnabled'); on_ = !r || r.value !== false; } catch (e) { /* non si sa: si prova comunque */ }
      if (on_) return;
      if (silent) throw new DOMException('Bluetooth spento', 'InvalidStateError');
      try { await BLE('requestEnable'); } catch (e) { throw new DOMException('Bluetooth spento', 'InvalidStateError'); }
    };

    class Characteristic extends EventTarget {
      constructor(device, service, info) {
        super();
        this.service = service; this.uuid = info.uuid; this._dev = device; this.value = null;
        const p = info.properties || {};
        this.properties = { read: !!p.read, write: !!p.write, writeWithoutResponse: !!p.writeWithoutResponse, notify: !!p.notify, indicate: !!p.indicate };
      }
      get _ids() { return { deviceId: this._dev.id, service: this.service.uuid, characteristic: this.uuid }; }
      async readValue() { const r = await serial(() => BLE('read', this._ids)); this.value = fromHex(r && r.value); return this.value; }
      writeValueWithResponse(v) { return serial(() => BLE('write', { ...this._ids, value: toHex(v) })); }
      writeValueWithoutResponse(v) { return serial(() => BLE('writeWithoutResponse', { ...this._ids, value: toHex(v) })); }
      writeValue(v) { return this.writeValueWithResponse(v); }
      async startNotifications() {
        const key = `notification|${this._dev.id}|${this.service.uuid}|${this.uuid}`;
        if (this._listener) await this._listener.remove();
        this._listener = await on('BluetoothLe', key, (ev) => {
          this.value = fromHex(ev && ev.value);
          this.dispatchEvent(new Event('characteristicvaluechanged'));
        });
        try { await serial(() => BLE('startNotifications', this._ids)); } catch (e) {
          await this._listener.remove(); this._listener = null;   // niente ascoltatori orfani se la sottoscrizione non è partita
          throw e;
        }
        return this;
      }
      async stopNotifications() {
        if (this._listener) { await this._listener.remove(); this._listener = null; }
        await serial(() => BLE('stopNotifications', this._ids));
        return this;
      }
    }

    class Service {
      constructor(device, info) { this.device = device; this.uuid = info.uuid; this.chars = (info.characteristics || []).map((c) => new Characteristic(device, this, c)); }
      async getCharacteristic(u) {
        const id = toUuid(u), c = this.chars.find((x) => x.uuid === id);
        if (!c) throw new DOMException('Caratteristica non trovata', 'NotFoundError');
        return c;
      }
      async getCharacteristics() { return this.chars; }
    }

    class Device extends EventTarget {
      constructor(id, name) {
        super();
        this.id = id; this.name = name; this.services = [];
        const dev = this;
        let attempt = 0, cancelledAt = 0;
        const release = async () => {
          try { if (dev._disc) await dev._disc.remove(); } catch (e) { /* già tolto */ }
          dev._disc = null;
          try { await BLE('disconnect', { deviceId: id }); } catch (e) { /* non era collegato */ }
        };
        this.forget = async () => {
          try { storage && storage.setItem('nativeDevices', JSON.stringify(JSON.parse(storage.getItem('nativeDevices') || '[]').filter((x) => x.id !== id))); } catch (e) { /* niente archivio */ }
        };
        this.gatt = {
          connected: false, device: dev,
          async connect(opts) {
            const mine = ++attempt, silent = !!(opts && opts.silent), timeout = opts && Number(opts.timeout) > 0 ? Number(opts.timeout) : 0;
            const aborted = () => cancelledAt >= mine;
            log(`connect ${id}`);
            try {
              await init();
              await ensureOn(silent);
              if (dev._disc) await dev._disc.remove();
              dev._disc = await on('BluetoothLe', `disconnected|${id}`, () => { dev.gatt.connected = false; dev.dispatchEvent(new Event('gattserverdisconnected')); });
              await serial(() => BLE('connect', timeout ? { deviceId: id, timeout } : { deviceId: id }));
              if (aborted()) throw new DOMException('Collegamento annullato', 'NetworkError');
              let res = await serial(() => BLE('getServices', { deviceId: id }));
              if (aborted()) throw new DOMException('Collegamento annullato', 'NetworkError');
              // Android a volte si collega ma non elenca nessun servizio (memoria Bluetooth del telefono vecchia): si ripete la ricerca, due volte al massimo.
              for (let k = 0; k < 2 && !((res && res.services) || []).length; k++) {
                log(`nessun servizio, nuova ricerca (${k + 1})`);
                await wait(400 + 600 * k);
                try { await serial(() => BLE('discoverServices', { deviceId: id })); } catch (e) { log(`discoverServices: ${webError(e).message}`); }
                if (aborted()) throw new DOMException('Collegamento annullato', 'NetworkError');
                res = await serial(() => BLE('getServices', { deviceId: id }));
              }
              dev.services = ((res && res.services) || []).map((s) => new Service(dev, s));
              this.connected = true;
              log(`pronto ${id}: ${dev.services.length} servizi`);
              return this;
            } catch (e) {
              const err = webError(e);
              log(`connect fallito (${err.name}): ${err.message}`);
              this.connected = false;
              await release();
              throw err;
            }
          },
          disconnect() {
            cancelledAt = attempt;   // annulla un connect() ancora in corso
            this.connected = false;
            Promise.resolve().then(() => BLE('disconnect', { deviceId: id })).catch(() => {});
          },
          async getPrimaryService(u) {
            const want = toUuid(u), s = dev.services.find((x) => x.uuid === want);
            if (!s) throw new DOMException('Servizio non trovato', 'NotFoundError');
            return s;
          },
          async getPrimaryServices() { return dev.services; },
        };
      }
    }

    const bluetooth = {
      async getAvailability() { return true; },
      // dispositivi scelti in passato: l'app prova a ricollegarli senza riaprire la scelta
      async getDevices() {
        try { return JSON.parse((storage && storage.getItem('nativeDevices')) || '[]').map((d) => new Device(d.id, d.name)); } catch (e) { return []; }
      },
      async requestDevice(opts) {
        opts = opts || {};
        await init();
        await ensureOn(false);
        const services = []; let namePrefix = null;
        for (const f of opts.filters || []) {
          if (f.services) services.push(...f.services.map(toUuid));
          if (f.namePrefix && !namePrefix) namePrefix = f.namePrefix;
        }
        const req = services.length ? { services: [...new Set(services)] } : namePrefix ? { namePrefix } : {};
        req.optionalServices = (opts.optionalServices || []).map(toUuid);
        log('requestDevice: selettore dei dispositivi');
        let d;
        try { d = await BLE('requestDevice', req); } catch (e) { throw webError(e, 'NotFoundError'); }
        if (!d || !d.deviceId) throw new DOMException('Nessun dispositivo scelto', 'NotFoundError');
        try {
          const list = JSON.parse((storage && storage.getItem('nativeDevices')) || '[]').filter((x) => x.id !== d.deviceId);
          list.unshift({ id: d.deviceId, name: d.name || 'Dispositivo' });
          storage && storage.setItem('nativeDevices', JSON.stringify(list.slice(0, 8)));
        } catch (e) { /* niente archivio */ }
        return new Device(d.deviceId, d.name || 'Dispositivo');
      },
    };

    /* ---------------- schermo sempre acceso (navigator.wakeLock) ---------------- */
    let locks = 0;
    const wakeLock = {
      async request() {
        locks++; await NATIVE('keepAwake', { on: true });
        const s = new EventTarget(); let open = true;
        s.type = 'screen';
        Object.defineProperty(s, 'released', { get: () => !open });
        s.release = async () => {
          if (!open) return; open = false; locks = Math.max(0, locks - 1);
          if (!locks) await NATIVE('keepAwake', { on: false });
          s.dispatchEvent(new Event('release'));
        };
        return s;
      },
    };

    /* ---------------- condivisione e salvataggio file ---------------- */
    const toBase64 = env.toBase64 || ((blob) => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    }));
    const share = {
      canShare(d) { return !!d && ((d.files && d.files.length > 0) || !!d.text || !!d.url); },
      async share(d) {
        if (d && d.files && d.files.length) {
          const f = d.files[0];
          await NATIVE('shareFile', { name: f.name, mime: f.type || 'application/octet-stream', data: await toBase64(f), title: d.title, text: d.text });
        } else await NATIVE('shareText', { text: [d && d.text, d && d.url].filter(Boolean).join('\n'), title: d && d.title });
      },
    };
    // Un file "scaricato" da una pagina web non va da nessuna parte in una WebView: lo si salva in Download.
    function installDownloads(win) {
      const proto = win.HTMLAnchorElement.prototype, orig = proto.click;
      proto.click = function () {
        if (this.hasAttribute('download') && /^blob:/.test(this.href)) {
          const name = this.getAttribute('download') || 'rullo';
          fetch(this.href).then((r) => r.blob()).then(async (b) => {
            const r = await NATIVE('saveFile', { name, mime: b.type || 'application/octet-stream', data: await toBase64(b) });
            if (win.rulloAndroid && win.rulloAndroid.onSaved) win.rulloAndroid.onSaved(name, r && r.where);
          }).catch((e) => { if (win.rulloAndroid && win.rulloAndroid.onSaved) win.rulloAndroid.onSaved(name, null, e); });
          return;
        }
        return orig.apply(this, arguments);
      };
    }

    /* ---------------- voce (speechSynthesis con la voce di Android) ---------------- */
    const speech = (() => {
      const target = new EventTarget();
      let voices = [], speaking = false, listener = null;
      const api = {
        get speaking() { return speaking; }, get pending() { return false; }, get paused() { return false; },
        getVoices() { return voices; },
        speak(u) {
          NATIVE('ttsSpeak', {
            text: u.text, lang: u.lang || 'it-IT', voice: u.voice && u.voice.name, rate: u.rate || 1, pitch: u.pitch || 1,
          }).catch(() => {});
        },
        cancel() { NATIVE('ttsStop').catch(() => {}); },
        pause() {}, resume() {},
        addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target),
        onvoiceschanged: null,
      };
      api.load = async () => {
        try {
          const r = await NATIVE('ttsVoices');
          voices = ((r && r.voices) || []).map((v) => ({ name: v.name, lang: v.lang, localService: !!v.local, voiceURI: v.name, default: false }));
          const ev = new Event('voiceschanged'); target.dispatchEvent(ev);
          if (typeof api.onvoiceschanged === 'function') api.onvoiceschanged(ev);
        } catch (e) { /* nessuna voce: l'app resta muta */ }
        if (!listener) listener = await on('RulloNative', 'ttsState', (e) => { speaking = !!(e && e.speaking); });
      };
      return api;
    })();

    /* ---------------- ponte verso l'orologio ---------------- */
    const bridge = (() => {
      let state = { running: false, clients: 0, listening: 0, advertising: false }, timer = null, sub = null;
      const cbs = new Set();
      const set = (s) => { state = { ...state, ...s }; cbs.forEach((f) => { try { f(state); } catch (e) { /* ascoltatore rotto */ } }); };
      const feed = (live) => { // una volta al secondo i valori correnti vanno al ponte nativo
        const l = (live && live()) || {};
        NATIVE('bridgeUpdate', { power: l.power || 0, cadence: l.cadence || 0, speed: l.speed || 0 }).catch(() => {});
      };
      return {
        get state() { return state; },
        onState(f) { cbs.add(f); return () => cbs.delete(f); },
        async start(live) {
          try {
            if (!sub) sub = await on('RulloNative', 'bridgeState', (s) => set(s || {}));
            const s = await NATIVE('bridgeStart');
            set({ ...s, error: undefined });
            if (timer) clearInterval(timer);
            feed(live); timer = setInterval(() => feed(live), 1000);
            return state;
          } catch (e) {
            const msg = String((e && e.message) || e);
            set({ running: false, error: /permission/i.test(msg) ? 'Serve il permesso «Dispositivi vicini»: consentilo nelle impostazioni del telefono.' : msg.replace(/^Ponte non avviato: /, '') });
            throw webError(e);
          }
        },
        async stop() {
          if (timer) { clearInterval(timer); timer = null; }
          try { const s = await NATIVE('bridgeStop'); set({ ...s, error: undefined }); } catch (e) { set({ running: false }); }
          return state;
        },
      };
    })();

    return { bluetooth, wakeLock, share, speech, bridge, installDownloads, _internals: { toHex, fromHex, toUuid, webError } };
  }

  /* ---------------- installazione nell'app (solo dentro Android) ---------------- */
  const cap = root.Capacitor;
  const native = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  if (native && root.document) {
    const env = {
      call: (plugin, method, opts) => cap.nativePromise(plugin, method, opts || {}),
      on: async (plugin, event, cb) => cap.addListener(plugin, event, cb),
      storage: (function () { try { return root.localStorage; } catch (e) { return null; } })(),
      log: (m) => { try { root.rulloAndroid && root.rulloAndroid.log && root.rulloAndroid.log('BLE · ' + m); } catch (e) { /* il diario non rompe il collegamento */ } },
    };
    const s = createShim(env);
    const def = (obj, name, value) => { try { Object.defineProperty(obj, name, { value, configurable: true, writable: true }); } catch (e) { /* proprietà bloccata */ } };
    def(root.navigator, 'bluetooth', s.bluetooth);
    def(root.navigator, 'wakeLock', s.wakeLock);
    def(root.navigator, 'canShare', s.share.canShare);
    def(root.navigator, 'share', s.share.share);
    def(root, 'speechSynthesis', s.speech);
    // la classe del browser rifiuta voci che non siano le sue: se ne usa una semplice, con gli stessi campi
    def(root, 'SpeechSynthesisUtterance', function SpeechSynthesisUtterance(text) { this.text = text == null ? '' : String(text); this.lang = ''; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; });
    root.print = function () { env.call('RulloNative', 'printPage', { name: root.document.title || 'Report' }).catch(() => {}); };
    s.installDownloads(root);
    root.rulloAndroid = { platform: 'android', bridge: s.bridge, log: null, onSaved: null };
    root.document.documentElement.classList.add('android-app');
    s.speech.load();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createShim, toUuid, toHex, fromHex, webError };
})(typeof window !== 'undefined' ? window : globalThis);
