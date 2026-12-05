// Prove del ponte nativo (native-shim.js) con un telefono finto: nessun Bluetooth vero.
const assert = require('assert');
const { createShim, toUuid, toHex, fromHex } = require('../native-shim.js');

let pass = 0, fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('PASS ' + name); } catch (e) { fail++; console.log('FAIL ' + name + ' → ' + (e.stack || e).toString().split('\n').slice(0, 3).join(' | ')); } };

function fakePhone(over = {}) {
  const calls = [], listeners = {};
  const state = { enabled: true, services: [{ uuid: toUuid(0x1826), characteristics: [{ uuid: toUuid(0x2ad9), properties: { write: true } }, { uuid: toUuid(0x2ad2), properties: { notify: true } }] }], denied: false, ...over };
  const env = {
    storage: (() => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; })(),
    toBase64: async (b) => Buffer.from(await b.arrayBuffer()).toString('base64'),
    call: async (plugin, method, opts) => {
      calls.push([plugin, method, opts]);
      if (state.hook) { const h = await state.hook(plugin, method, opts, state); if (h !== undefined) return h; }
      if (plugin === 'BluetoothLe') {
        if (method === 'initialize' && state.denied) throw new Error('Missing permission');
        if (method === 'isEnabled') return { value: state.enabled };
        if (method === 'requestDevice') return { deviceId: 'AA:BB', name: 'D100' };
        if (method === 'getServices') return { services: state.services };
        if (method === 'read') return { value: '0102' };
      }
      if (plugin === 'RulloNative') {
        if (method === 'bridgeStart') return { running: true, clients: 0 };
        if (method === 'bridgeStop') return { running: false };
        if (method === 'ttsVoices') return { voices: [{ name: 'it-it-x-itd-local', lang: 'it-IT', local: true }] };
      }
      return {};
    },
    on: async (plugin, event, cb) => { (listeners[event] = listeners[event] || []).push(cb); return { remove: async () => { listeners[event] = (listeners[event] || []).filter(x => x !== cb); } }; },
    log: () => {},
  };
  return { env, calls, listeners, state };
}
const find = (calls, plugin, method) => calls.filter(c => c[0] === plugin && c[1] === method);

(async () => {
  await test('uuid e esadecimale senza spazi', () => {
    assert.strictEqual(toUuid(0x1826), '00001826-0000-1000-8000-00805f9b34fb');
    assert.strictEqual(toUuid('cycling_power'), toUuid(0x1818));
    assert.strictEqual(toHex(new Uint8Array([5, 0xab, 0x10])), '05ab10');
    assert.deepStrictEqual(Array.from(new Uint8Array(fromHex('05ab10').buffer)), [5, 0xab, 0x10]);
  });

  await test('scelta rullo → collegamento → servizio → scrittura in esadecimale', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const d = await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }], optionalServices: [0x1818] });
    const req = find(f.calls, 'BluetoothLe', 'requestDevice')[0][2];
    assert.deepStrictEqual(req.services, [toUuid(0x1826)]);
    assert.deepStrictEqual(req.optionalServices, [toUuid(0x1818)]);
    assert.strictEqual(d.name, 'D100');
    await d.gatt.connect();
    assert.strictEqual(d.gatt.connected, true);
    const svc = await d.gatt.getPrimaryService(0x1826), cp = await svc.getCharacteristic(0x2ad9);
    await cp.writeValueWithResponse(new Uint8Array([0x05, 0x6e, 0x00]));
    assert.strictEqual(find(f.calls, 'BluetoothLe', 'write')[0][2].value, '056e00');
    await assert.rejects(() => svc.getCharacteristic(0x9999), e => e.name === 'NotFoundError');
    await assert.rejects(() => d.gatt.getPrimaryService(0x180d), e => e.name === 'NotFoundError');
  });

  await test('notifiche: il valore arriva come DataView e scatta l\'evento', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const d = await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] });
    await d.gatt.connect();
    const ch = await (await d.gatt.getPrimaryService(0x1826)).getCharacteristic(0x2ad2);
    let got = null; ch.addEventListener('characteristicvaluechanged', () => { got = ch.value; });
    await ch.startNotifications();
    const key = `notification|AA:BB|${toUuid(0x1826)}|${toUuid(0x2ad2)}`;
    f.listeners[key][0]({ value: '0a0b' });
    assert.strictEqual(got.getUint8(1), 0x0b);
    await ch.stopNotifications();
    assert.strictEqual((f.listeners[key] || []).length, 0);
  });

  await test('il rullo dà il segnale di scollegamento', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const d = await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] });
    await d.gatt.connect();
    let lost = 0; d.addEventListener('gattserverdisconnected', () => lost++);
    f.listeners['disconnected|AA:BB'][0]({});
    assert.strictEqual(lost, 1); assert.strictEqual(d.gatt.connected, false);
  });

  await test('nessun servizio al primo colpo: ripete la ricerca', async () => {
    let n = 0;
    const f = fakePhone({ services: [], hook: (p, m, o, st) => { if (m === 'getServices' && ++n >= 3) st.services = [{ uuid: toUuid(0x1826), characteristics: [] }]; } }), s = createShim(f.env);
    const d = await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] });
    await d.gatt.connect();
    assert.strictEqual(find(f.calls, 'BluetoothLe', 'discoverServices').length >= 1, true);
    assert.strictEqual(d.services.length, 1);
  });

  await test('permesso negato → NotAllowedError, e al secondo tentativo si riprova', async () => {
    const f = fakePhone({ denied: true }), s = createShim(f.env);
    await assert.rejects(() => s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] }), e => e.name === 'NotAllowedError');
    f.state.denied = false;
    const d = await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] });
    assert.strictEqual(d.id, 'AA:BB');
  });

  await test('Bluetooth spento → InvalidStateError', async () => {
    const f = fakePhone({ enabled: false, hook: (p, m) => { if (m === 'requestEnable') throw new Error('requestEnable failed'); } }), s = createShim(f.env);
    await assert.rejects(() => s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] }), e => e.name === 'InvalidStateError');
  });

  await test('dispositivi già scelti: getDevices li restituisce', async () => {
    const f = fakePhone(), s = createShim(f.env);
    await s.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] });
    const list = await createShim(f.env).bluetooth.getDevices();
    assert.strictEqual(list.length, 1); assert.strictEqual(list[0].name, 'D100');
    await list[0].forget();
    assert.strictEqual((await createShim(f.env).bluetooth.getDevices()).length, 0);
  });

  await test('schermo acceso: si spegne solo quando tutti rilasciano', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const a = await s.wakeLock.request('screen'), b = await s.wakeLock.request('screen');
    await a.release();
    assert.strictEqual(find(f.calls, 'RulloNative', 'keepAwake').filter(c => c[2].on === false).length, 0);
    let rel = 0; b.addEventListener('release', () => rel++);
    await b.release(); await b.release();
    assert.strictEqual(find(f.calls, 'RulloNative', 'keepAwake').filter(c => c[2].on === false).length, 1);
    assert.strictEqual(rel, 1); assert.strictEqual(b.released, true);
  });

  await test('condivisione: file e testo vanno al menu di Android', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const file = new File([new Uint8Array([1, 2, 3])], 'prova.fit', { type: 'application/octet-stream' });
    assert.strictEqual(s.share.canShare({ files: [file] }), true);
    assert.strictEqual(s.share.canShare({}), false);
    await s.share.share({ files: [file], title: 'Allenamento', text: 'ciao' });
    const c = find(f.calls, 'RulloNative', 'shareFile')[0][2];
    assert.strictEqual(c.name, 'prova.fit'); assert.strictEqual(c.data, Buffer.from([1, 2, 3]).toString('base64')); assert.strictEqual(c.text, 'ciao');
    await s.share.share({ text: 'solo testo' });
    assert.strictEqual(find(f.calls, 'RulloNative', 'shareText')[0][2].text, 'solo testo');
  });

  await test('voce: elenco voci e parlato con voce, velocità e lingua', async () => {
    const f = fakePhone(), s = createShim(f.env);
    let vc = 0; s.speech.onvoiceschanged = () => vc++;
    await s.speech.load();
    assert.strictEqual(s.speech.getVoices().length, 1); assert.strictEqual(vc, 1);
    assert.strictEqual(s.speech.getVoices()[0].lang, 'it-IT');
    s.speech.speak({ text: 'In zona.', lang: 'it-IT', voice: s.speech.getVoices()[0], rate: 0.9, pitch: 1 });
    const c = find(f.calls, 'RulloNative', 'ttsSpeak')[0][2];
    assert.deepStrictEqual([c.text, c.voice, c.rate], ['In zona.', 'it-it-x-itd-local', 0.9]);
    f.listeners.ttsState[0]({ speaking: true });
    assert.strictEqual(s.speech.speaking, true);
  });

  await test('ponte orologio: avvio, invio dei valori ogni secondo, stato, arresto', async () => {
    const f = fakePhone(), s = createShim(f.env);
    const seen = []; s.bridge.onState(st => seen.push(st));
    let live = { power: 150, cadence: 90, speed: 30 };
    await s.bridge.start(() => live);
    assert.strictEqual(s.bridge.state.running, true);
    let up = find(f.calls, 'RulloNative', 'bridgeUpdate'); assert.deepStrictEqual(up[0][2], { power: 150, cadence: 90, speed: 30 });
    live = { power: 200, cadence: 95, speed: 33 };
    await new Promise(r => setTimeout(r, 1150));
    up = find(f.calls, 'RulloNative', 'bridgeUpdate'); assert.deepStrictEqual(up[up.length - 1][2], { power: 200, cadence: 95, speed: 33 });
    f.listeners.bridgeState[0]({ running: true, clients: 1, listening: 2 });
    assert.strictEqual(s.bridge.state.clients, 1);
    await s.bridge.stop();
    assert.strictEqual(s.bridge.state.running, false);
    const n = find(f.calls, 'RulloNative', 'bridgeUpdate').length;
    await new Promise(r => setTimeout(r, 1150));
    assert.strictEqual(find(f.calls, 'RulloNative', 'bridgeUpdate').length, n, 'dopo lo stop non si manda più nulla');
    assert.ok(seen.length >= 2);
  });

  await test('ponte orologio: permesso negato → messaggio chiaro, non acceso', async () => {
    const f = fakePhone({ hook: (p, m) => { if (m === 'bridgeStart') throw new Error('permission: Bluetooth non autorizzato'); } }), s = createShim(f.env);
    await assert.rejects(() => s.bridge.start(() => ({})), e => e.name === 'NotAllowedError');
    assert.strictEqual(s.bridge.state.running, false);
    assert.ok(/Dispositivi vicini/.test(s.bridge.state.error));
  });

  console.log(`\n${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})();
