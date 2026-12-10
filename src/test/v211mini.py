# Prove della 2.11: finestra mini (allenamento in piccolo sopra un film) e orologio che non rallenta.
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:160] if extra else ''))
STUB = """window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak(){},cancel(){},getVoices:()=>[]}});"""
DESK = """window.__mini=[]; window.rulloDesktop={platform:'darwin',keepAwake(){},printPdf(){},mini:on=>{window.__mini.push(on);return Promise.resolve(true)}};"""
PREP = """() => { document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); store.set('desktopHint',true);
  S.profile.ftp=150; S.profile.hrWarnOff=true; R.wk={id:'t',name:'Prova',steps:Core.expand([{t:'steady',d:20,p:.5,label:'Riscaldamento'},{t:'steady',d:200,p:1,label:'Soglia'}])}; R.mode='erg';
  S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); S.trainerState='on'; renderRide(true); }"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        # --- Chrome/Edge: Picture-in-Picture di documento ---
        ctx = await b.new_context(viewport={'width': 1200, 'height': 800})
        await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
        await pg.evaluate(PREP)
        has = await pg.evaluate("'documentPictureInPicture' in window")
        vis = await pg.evaluate("!document.getElementById('bMini').hidden")
        ok('pulsante Mini visibile dove il browser lo permette', vis == has, f'pip={has} visibile={vis}')
        await pg.evaluate("startRide()"); await pg.wait_for_timeout(1500)
        if has:
            async with ctx.expect_page() as pi:
                await pg.click('#bMini')
            pw = await pi.value; await pw.wait_for_timeout(1500)
            ok('si apre la finestrella con l’allenamento', await pw.evaluate("!!document.querySelector('#mini:not([hidden])')"))
            await pg.evaluate("R.sec = 30; R.ms = 30500;"); await pg.wait_for_timeout(7000)
            t = await pw.evaluate("({pw:document.querySelector('[data-m=pw]').textContent, tgt:document.querySelector('[data-m=tgt]').textContent, left:document.querySelector('[data-m=left]').textContent, step:document.querySelector('[data-m=step]').textContent, trk:document.querySelector('[data-m=trk]').textContent, bar:document.querySelector('[data-m=bar]').style.width})")
            ok('mostra watt, obiettivo, tempo del blocco, blocco', t['tgt'] == 'Obiettivo 150 W' and t['pw'] not in ('', '–') and ':' in t['left'] and t['step'].startswith('Soglia') and t['bar'].endswith('%'), t)
            ok('mostra il segnale «in zona»', t['trk'] in ('In zona', 'Quasi, un po\' di più', 'Quasi, un po\' meno') or t['trk'].startswith(('Spingi', 'Alleggerisci')), t['trk'])
            col = await pw.evaluate("getComputedStyle(document.querySelector('.minwin')).backgroundColor")
            ok('la finestrella ha lo stile dell’app', col not in ('rgba(0, 0, 0, 0)', ''), col)
            await pw.set_viewport_size({'width': 340, 'height': 220}); await pw.wait_for_timeout(300)
            await pw.screenshot(path=os.path.join(HERE, 'v211_mini.png'))
            ov = await pw.evaluate("[...document.querySelectorAll('.minwin > *')].filter(e=>!e.hidden && e.getBoundingClientRect().bottom > innerHeight+1).map(e=>e.className)")
            ok('tutto sta nella finestrella 340×220', not ov, ov)
            await pw.click('[data-m=pause]'); await pg.wait_for_timeout(500)
            ok('Pausa dalla finestrella', await pg.evaluate("R.state") == 'paused')
            ok('il pulsante diventa Riprendi', await pw.inner_text('[data-m=pause]') == 'Riprendi')
            await pw.click('[data-m=pause]'); await pg.wait_for_timeout(500)
            ok('Riprendi dalla finestrella', await pg.evaluate("R.state") == 'running')
            await pw.click('[data-m=close]'); await pg.wait_for_timeout(600)
            ok('Ingrandisci chiude la finestrella e riporta il riquadro nella pagina', await pg.evaluate("!!document.getElementById('mini') && document.getElementById('mini').hidden && !Mini.isOpen()"))
            # chiusura con la X della finestra
            async with ctx.expect_page() as pi:
                await pg.click('#bMini')
            pw = await pi.value; await pw.wait_for_timeout(500); await pw.close(); await pg.wait_for_timeout(600)
            ok('chiusa dalla X: torna tutto normale', await pg.evaluate("document.getElementById('mini').ownerDocument === document && !Mini.isOpen()"))
        # orologio: l'allenamento avanza
        s0 = await pg.evaluate("R.sec"); await pg.wait_for_timeout(3200); s1 = await pg.evaluate("R.sec")
        ok('il tempo dell’allenamento avanza (orologio a worker)', 2 <= s1 - s0 <= 4, (s0, s1))
        ok('nessun errore nella pagina', not errs, errs)
        await ctx.close()

        # --- App per computer (Electron simulata) ---
        ctx = await b.new_context(viewport={'width': 1100, 'height': 760})
        await setup(ctx); await ctx.add_init_script(STUB); await ctx.add_init_script(DESK)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
        await pg.evaluate(PREP)
        ok('app per computer: pulsante Mini visibile', await pg.is_visible('#bMini'))
        await pg.evaluate("startRide()"); await pg.wait_for_timeout(1200)
        await pg.evaluate("document.getElementById('sheets').innerHTML=''")  # avviso «Hai già dei dati?» della prima apertura
        await pg.click('#bMini'); await pg.set_viewport_size({'width': 340, 'height': 230}); await pg.wait_for_timeout(1500)
        ok('chiede alla finestra di rimpicciolirsi', await pg.evaluate("window.__mini") == [True])
        vis = await pg.evaluate("[...document.body.children].filter(e=>getComputedStyle(e).display!=='none').map(e=>e.id||e.tagName)")
        ok('si vede solo il riquadro mini', vis == ['mini'], vis)
        await pg.screenshot(path=os.path.join(HERE, 'v211_mini_desktop.png'))
        await pg.click('[data-m=close]'); await pg.set_viewport_size({'width': 1100, 'height': 760}); await pg.wait_for_timeout(500)
        ok('Ingrandisci: torna la schermata completa', await pg.evaluate("window.__mini") == [True, False] and await pg.is_visible('#pw') and not await pg.evaluate("document.body.classList.contains('mini-on')"))
        ok('nessun errore (computer)', not errs, errs)
        await ctx.close()

        # --- telefono: niente pulsante ---
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        await setup(ctx); await ctx.add_init_script(STUB)
        await ctx.add_init_script("window.rulloAndroid={platform:'android',bridge:{},log(){},onSaved(){}}")
        pg = await ctx.new_page(); await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
        ok('app Android: pulsante Mini nascosto', await pg.evaluate("document.getElementById('bMini').hidden"))
        await b.close()
asyncio.run(main())
