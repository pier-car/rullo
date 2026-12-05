# Prova dell'interfaccia dentro l'involucro Android, con un "telefono" finto (nessun Bluetooth vero):
# la pagina è quella vera (www/index.html, con il ponte nativo inserito), serve prima `npm run web`.
import asyncio, os, sys
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'src', 'test'))
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:160] if extra else ''))

FAKE = """
window.__calls = []; window.__listeners = {};
window.Capacitor = { isNativePlatform: () => true,
  nativePromise: async (plugin, method, opts) => { window.__calls.push([plugin, method, opts]);
    if (plugin === 'RulloNative' && method === 'bridgeStart') return { running: true, clients: 0, listening: 0 };
    if (plugin === 'RulloNative' && method === 'bridgeStop') return { running: false };
    if (plugin === 'RulloNative' && method === 'ttsVoices') return { voices: [{ name: 'it-it-x-itd-local', lang: 'it-IT', local: true }] };
    if (plugin === 'BluetoothLe' && method === 'isEnabled') return { value: true };
    return {}; },
  addListener: (plugin, ev, cb) => { (window.__listeners[ev] = window.__listeners[ev] || []).push(cb); return { remove: async () => {} }; } };
"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 420, 'height': 900}, accept_downloads=True)
        await setup(ctx); await ctx.add_init_script(FAKE)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8766/index.html'); await pg.wait_for_timeout(800)
        await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true)")
        ok('il ponte nativo è attivo', await pg.evaluate("!!window.rulloAndroid && document.documentElement.classList.contains('android-app')"))
        ok('navigator.bluetooth, wakeLock, share e speechSynthesis sono quelli nativi', await pg.evaluate("typeof navigator.bluetooth.requestDevice === 'function' && 'wakeLock' in navigator && navigator.canShare({text:'x'}) && typeof speechSynthesis.getVoices === 'function'"))
        ok('nessun service worker registrato', await pg.evaluate("navigator.serviceWorker.getRegistrations().then(r => r.length === 0)"))
        await pg.evaluate("showView('profile')"); await pg.wait_for_timeout(300)
        ok('Profilo: compare la scheda «Orologio o ciclocomputer»', await pg.locator('#bridgeBox').is_visible())
        ok('stato iniziale: spento', 'Spento' in await pg.inner_text('#pBridgeInfo'))
        await pg.click('#pBridge'); await pg.wait_for_timeout(500)
        calls = await pg.evaluate("window.__calls.map(c => c[1])")
        ok('acceso: parte il ponte e arrivano i valori', 'bridgeStart' in calls and 'bridgeUpdate' in calls, calls)
        ok('acceso: la scelta resta salvata nel profilo', await pg.evaluate("S.profile.watchBridge === true"))
        ok('acceso: messaggio in attesa dell\'orologio', 'in attesa' in (await pg.inner_text('#pBridgeInfo')).lower())
        await pg.evaluate("window.__listeners.bridgeState.forEach(f => f({ running: true, clients: 1, listening: 2 }))"); await pg.wait_for_timeout(200)
        ok('orologio collegato: lo dice', 'Orologio collegato' in await pg.inner_text('#pBridgeInfo'))
        await pg.evaluate("S.live.buf = [[performance.now(), 142]]; S.live.power = 142; S.live.cad = 88; S.live.speed = 29; S.live.lastData = performance.now()"); await pg.wait_for_timeout(1300)
        up = await pg.evaluate("window.__calls.filter(c => c[1] === 'bridgeUpdate').slice(-1)[0][2]")
        ok('valori dal rullo verso l\'orologio: potenza e velocità', up['power'] == 142 and up['speed'] == 29, up)
        await pg.click('#pBridge'); await pg.wait_for_timeout(300)
        ok('spento: ferma il ponte', 'bridgeStop' in await pg.evaluate("window.__calls.map(c => c[1])") and await pg.evaluate("S.profile.watchBridge === false"))
        await pg.evaluate("shareFile(new Blob(['abc'], {type:'application/json'}), 'prova.json')"); await pg.wait_for_timeout(500)
        calls = await pg.evaluate("window.__calls.filter(c => ['shareFile','saveFile'].includes(c[1])).map(c => [c[1], c[2].name])")
        ok('un file passa dal menu Condividi di Android', calls and calls[-1] == ['shareFile', 'prova.json'], calls)
        await pg.evaluate("(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['x'])); a.download = 'dati.json'; document.body.appendChild(a); a.click(); })()"); await pg.wait_for_timeout(600)
        ok('un file «scaricato» viene salvato in Download', await pg.evaluate("window.__calls.some(c => c[1] === 'saveFile' && c[2].name === 'dati.json')"))
        await pg.evaluate("S.profile.voice = true; say('In zona.', 'high')"); await pg.wait_for_timeout(300)
        sp = await pg.evaluate("window.__calls.filter(c => c[1] === 'ttsSpeak').slice(-1)[0]")
        ok('la voce passa da Android', sp and sp[2]['text'] == 'In zona.' and sp[2]['lang'].startswith('it'), sp)
        ok('nessun errore di pagina', not errs, errs)
        await b.close()
asyncio.run(main())
