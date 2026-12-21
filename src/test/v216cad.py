# Prove della 2.16: la corona del rullo è la 50. Valore iniziale 50 e profili vecchi rimasti a 34 (mai tarati)
# portati a 50 una volta sola; una taratura o una corona diversa non si toccano.
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra else ''))
URL = 'http://localhost:8765/index.html'

async def load(b, prof, reloads=0):
    ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(300)
    await pg.evaluate("p => { localStorage.clear(); if (p) localStorage.setItem('rl.profile', JSON.stringify(p)); }", prof)
    for _ in range(1 + reloads):
        await pg.reload(); await pg.wait_for_timeout(2200)
    st = await pg.evaluate("({ring: S.profile.cadRing, k: S.profile.cadK, fix: S.profile.cadFix, saved: JSON.parse(localStorage.getItem('rl.profile')), moved: CAD_FIX.moved, log: LOG.join('\\n'), toast: document.getElementById('toast').textContent, ver: APP_VERSION, f: cadK(), f50: Core.cadFactor(50)})")
    await ctx.close()
    return st, errs

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        st, e = await load(b, None)
        ok('versione 2.16', st['ver'] == '2.16')
        ok('profilo nuovo: corona 50', st['ring'] == 50 and abs(st['f'] - st['f50']) < 1e-9, st['ring'])
        ok('profilo nuovo: nessun avviso', not st['moved'] and 'corona portata' not in st['log'])

        old = {'name': 'Alice', 'ftp': 170, 'weight': 58, 'cadEst': True, 'cadRing': 34, 'cadK': None}
        st, e = await load(b, old)
        ok('profilo vecchio a 34: passa a 50', st['ring'] == 50 and st['saved']['cadRing'] == 50 and st['saved']['cadFix'] == 1, st['saved'])
        ok('profilo vecchio: resto invariato', st['saved']['name'] == 'Alice' and st['saved']['ftp'] == 170 and st['saved']['weight'] == 58)
        ok('profilo vecchio: avviso e registro', st['moved'] and 'corona portata da 34 a 50' in st['log'] and 'corona da 50' in st['toast'], st['toast'])
        ok('nessun errore JS', not e, e)

        st, e = await load(b, old, reloads=1)
        ok('alla riapertura: nessun secondo avviso', st['ring'] == 50 and not st['moved'], st['moved'])

        st, e = await load(b, dict(old, cadK=3.21))
        ok('profilo tarato: resta 34 e tarato', st['ring'] == 34 and st['k'] == 3.21 and not st['moved'], (st['ring'], st['k']))

        st, e = await load(b, dict(old, cadRing=39))
        ok('corona scelta a mano (39): non si tocca', st['ring'] == 39 and not st['moved'])

        st, e = await load(b, dict(old, cadFix=1))
        ok('34 scelto dopo la 2.16: non si tocca', st['ring'] == 34 and not st['moved'])

        # dalla scheda Cadenza: 34 scritto a mano resta dopo la riapertura
        ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx)
        pg = await ctx.new_page(); await pg.goto(URL); await pg.wait_for_timeout(300)
        await pg.evaluate("localStorage.clear(); localStorage.setItem('rl.profile', JSON.stringify({name:'P', ftp:175, weight:58}))")
        await pg.reload(); await pg.wait_for_timeout(1500)
        await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); cadSheet()"); await pg.wait_for_timeout(300)
        hint = await pg.inner_text('.sheet'); v = await pg.input_value('#cRing')
        ok('scheda Cadenza: 50 e spiegazione', v == '50' and 'catena sta sulla grande: 50' in hint, v)
        await pg.fill('#cRing', '34'); await pg.dispatch_event('#cRing', 'change'); await pg.wait_for_timeout(200)
        await pg.reload(); await pg.wait_for_timeout(1500)
        ok('34 scritto a mano resta dopo la riapertura', await pg.evaluate("S.profile.cadRing") == 34)
        await ctx.close(); await b.close()

asyncio.run(main())
