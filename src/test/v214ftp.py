# Prove della 2.14: test FTP a rampa guidato (spiegazione, controlli dei dispositivi, impostazioni fissate,
# comandi bloccati durante il test, voce dedicata, fine automatica e risultato).
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra else ''))
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
        await pg.evaluate("""document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true);
          S.profile.name='Alice'; S.profile.ftp=205; S.profile.weight=58; S.profile.hrWarnOff=false; store.set('hrOnce', true); store.set('profile', S.profile)""")

        # --- programma del test
        st = await pg.evaluate("Core.expand(findWorkout('p-ramp').blocks).map(s => [s.d, Math.round(s.a), Math.round(s.b ?? s.a)])")
        ok('programma: 5′ di riscaldamento da 60 a 100 W', st[0] == [300, 60, 100], st[0])
        ok('programma: gradini da 1′ che partono da 100 W e salgono di 20 W', st[1] == [60, 100, 100] and st[2] == [60, 120, 120] and all(s[0] == 60 and s[1] - prev[1] == 20 for prev, s in zip(st[1:], st[2:])), st[1:4])
        ok('programma: abbastanza gradini anche per una FTP alta (fino a 620 W)', st[-1][1] == 620, st[-1])

        # --- scelta dal Profilo: guida prima di tutto
        await pg.evaluate("showView('profile')"); await pg.click('#pRamp'); await pg.wait_for_timeout(600)
        g = await pg.inner_text('.sheet-body') if await pg.locator('.sheet-body').count() else ''
        ok('scelto il test: si apre la guida «in cosa consiste»', 'Test FTP a rampa' in g and 'In cosa consiste' in g and 'ogni minuto +20 W' in g and '75% del miglior minuto' in g, g[:200])
        ok('guida: obiettivo personale con FTP 205 → intorno a 280 W, verso il minuto 15', 'intorno a 280 W' in g and 'minuto 15' in g)
        ok('guida: consigli (riposata, ventilatore, rapporto fisso, Usa come FTP)', 'Riposata' in g and 'Ventilatore' in g and 'non cambiarlo' in g and 'Usa come FTP' in g)
        ok('guida: senza rullo «Inizia il test» è disattivato', await pg.is_disabled('#rtGo') and 'Rullo non collegato' in g and await pg.locator('[data-rt="tr"]').count() == 1)
        await pg.screenshot(path=os.path.join(HERE, 'v214_guida.png'), full_page=True)

        # rullo collegato (demo nel test): la lista si aggiorna da sola
        await pg.evaluate("connectDemo()"); await pg.wait_for_timeout(1800)
        chk = await pg.inner_text('#rtCheck')
        ok('rullo collegato: pulsante attivo, controlli aggiornati', not await pg.is_disabled('#rtGo') and 'modalità demo' in chk, chk)
        ok('cadenza misurata dal rullo: fine automatica sotto 55 rpm', 'Cadenza misurata' in chk and '55 rpm' in chk, chk)
        # parametri sbagliati prima di partire: vengono fissati
        await pg.evaluate("R.mode='sim'; R.intensity=115; R.offset=20")
        await pg.click('#rtGo'); await pg.wait_for_timeout(1500)
        v = await pg.evaluate("[R.state, R.mode, R.intensity, R.offset, document.querySelectorAll('.sheet-wrap').length]")
        ok('Inizia il test: parte in ERG, intensità 100%, nessuna correzione, nessun altro avviso', v == ['running', 'erg', 100, 0, 0], v)
        said = await pg.evaluate("window.__said")
        ok('voce: «Alice, si parte. Cinque minuti di riscaldamento…»', any(t.startswith('Alice, si parte. Cinque minuti di riscaldamento, da 60 a 100 watt.') for t in said), said)
        hid = await pg.evaluate("['modeSeg','adjErg','adjInt','bSkip'].map(i => document.getElementById(i).hidden)")
        ok('durante il test: niente cambio modalità, correzioni watt, intensità, Salta', hid == [True, True, True, True], hid)
        await pg.keyboard.press('ArrowUp'); await pg.keyboard.press('ArrowUp'); await pg.wait_for_timeout(200)
        ok('freccia su: i watt non cambiano', await pg.evaluate("R.offset") == 0)
        await pg.screenshot(path=os.path.join(HERE, 'v214_riscaldamento.png'))

        # inizio della rampa
        await pg.evaluate("window.__said=[]; R.sec=300; R.ms=300500"); await pg.wait_for_timeout(1500)
        said = await pg.evaluate("window.__said")
        ok('minuto 5: «Inizia il test: 100 watt. Ogni minuto si sale di 20 watt.»', any(t.startswith('Inizia il test: 100 watt. Ogni minuto si sale di 20 watt.') for t in said), said)
        ok('obiettivo 100 W', await pg.evaluate("Math.round(targetW())") == 100)
        # nessun preavviso «tra dieci secondi» (sarebbe ripetuto ogni minuto)
        await pg.evaluate("window.__said=[]; R.sec=467; R.ms=467500"); await pg.wait_for_timeout(3200)
        said = await pg.evaluate("window.__said")
        ok('niente «Tra dieci secondi» nei gradini', not any('Tra dieci secondi' in t for t in said), said)
        # gradini duri: watt + incoraggiamento breve
        await pg.evaluate("window.__said=[]; R.sec=840; R.ms=840500"); await pg.wait_for_timeout(1500)
        said = await pg.evaluate("window.__said")
        ok('gradino 280 W: «280 watt.» con incoraggiamento', any(t.startswith('280 watt.') and len(t) > 10 for t in said), said)

        # cadenza che cala: invito a girare le gambe
        await pg.evaluate("""S.trainer.tick = function(){ this.cb.data({ power: 270, cadence: 72, speed: 30, hr: 168 }); }; window.__said=[];""")
        await pg.evaluate("busyUntil=0; R.sec=860; R.ms=860500"); await pg.wait_for_timeout(2500)   # busyUntil=0: la frase di prima è finita
        ok('cadenza sotto 80: «Gira le gambe»', any('Gira le gambe' in t for t in await pg.evaluate("window.__said")), await pg.evaluate("window.__said"))

        # dati realistici fino a 30" nel gradino da 300 W, poi la pedalata crolla → fine automatica
        await pg.evaluate("""(()=>{ const D=R.data, S0=930; for (const k of Object.keys(D)) D[k].length=0;
          for (let i=0;i<S0;i++){ const l=Core.locate(R.wk.steps,i), tw=Math.round(Core.stepTarget(R.wk.steps[l.i],l.tIn,205));
            D.t.push(i);D.p.push(tw);D.c.push(90);D.h.push(150);D.v.push(30);D.d.push(i*8);D.g.push(tw);D.st.push(l.i);}
          R.sec=S0; R.ms=S0*1000+500; })()""")
        await pg.evaluate("S.trainer.tick = function(){ this.cb.data({ power: 300, cadence: 84, speed: 31, hr: 178 }); }; 0")
        await pg.wait_for_timeout(5000)
        await pg.evaluate("S.trainer.tick = function(){ this.cb.data({ power: 140, cadence: 40, speed: 18, hr: 182 }); }; window.__said=[]")
        await pg.wait_for_timeout(11000)
        r = await pg.evaluate("[R.rampFtp, Math.round(Core.bestAvg(R.data.p,60)*0.75), R.mode, R.wkDone, curLoc()]")
        ok('cadenza sotto 55 per 8": il test finisce da solo', r[0] is not None and r[0] > 0, r)
        ok('FTP = 75% del miglior minuto (≈ 215–225 W)', r[0] == r[1] and 210 <= r[0] <= 230, r)
        ok('dopo il test: pendenza leggera, programma chiuso', r[2] == 'sim' and r[3] is True and r[4] is None, r)
        said = await pg.evaluate("window.__said")
        ok('voce: «Test finito, bravissima! FTP stimata…»', any(t.startswith('Test finito, bravissima! FTP stimata: %d watt.' % r[0]) for t in said), said)
        ban = await pg.inner_text('#banner')
        ok('banner con FTP stimata e cosa fare dopo', 'FTP stimata: %d W' % r[0] in ban and 'Termina' in ban, ban)
        await pg.evaluate("window.__said=[]"); await pg.wait_for_timeout(2500)
        said = await pg.evaluate("window.__said")
        ok('dopo la fine nessun altro annuncio di gradini o «allenamento completato»', not any('watt.' in t or 'completato' in t for t in said), said)
        ok('comandi di nuovo disponibili (pendenza per sciogliere le gambe)', not await pg.evaluate("document.getElementById('modeSeg').hidden") and not await pg.evaluate("document.getElementById('adjSim').hidden"))
        await pg.screenshot(path=os.path.join(HERE, 'v214_fine.png'))

        # salvataggio e risultato
        await pg.evaluate("saveRide()"); await pg.wait_for_timeout(1500)
        card = await pg.inner_text('#rampRes') if await pg.locator('#rampRes').count() else ''
        wkg = '%.2f' % (r[0] / 58)
        ok('scheda: FTP stimata, W/kg, miglior minuto, ultimo gradino 300 W', ('FTP stimata: %d W' % r[0]) in card and wkg.replace('.', ',') in card and 'ultimo gradino 300 W' in card and 'FTP usata finora: 205 W' in card, card)
        ok('scheda: ricorda di aggiornare CoachPeaking / il coach', 'CoachPeaking' in card)
        await pg.screenshot(path=os.path.join(HERE, 'v214_risultato.png'), full_page=True)
        await pg.click('#setFtp'); await pg.wait_for_timeout(300)
        ok('«Usa come FTP» aggiorna il profilo', await pg.evaluate("S.profile.ftp") == r[0] and await pg.evaluate("store.get('profile').ftp") == r[0])
        txt = await pg.evaluate("(async () => { const id = store.get('sessions')[0].id; const s = await db.get('s.' + id); return coachText(s, Core.summarize(s, S.profile)); })()")
        ok('testo per il coach: riga del test con W/kg e miglior minuto', ('Test a rampa: FTP stimata %d W (' % r[0]) in txt and 'miglior minuto' in txt, txt[-160:])

        # --- scelta dalla lista degli allenamenti + Avvia senza conferma: la guida ricompare sempre
        await pg.evaluate("document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove()); showView('ride')")
        await pg.click('#pickWorkout'); await pg.wait_for_timeout(400)
        await pg.click('.sheet .item[data-id="p-ramp"]'); await pg.wait_for_timeout(500)
        ok('scelto dalla lista: si apre la guida (e la lista si chiude)', await pg.locator('#rtGo').count() == 1 and await pg.locator('.sheet-wrap').count() == 1)
        await pg.evaluate("document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove())")
        await pg.click('#bStart'); await pg.wait_for_timeout(400)
        ok('Avvia senza aver confermato: di nuovo la guida, non parte', await pg.locator('#rtGo').count() == 1 and await pg.evaluate("R.state") == 'idle')
        # gli altri allenamenti non sono toccati
        await pg.evaluate("document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove()); loadWorkout('p-rec')"); await pg.wait_for_timeout(300)
        ok('altri allenamenti: nessuna guida del test', await pg.locator('#rtGo').count() == 0)
        await pg.click('#bStart'); await pg.wait_for_timeout(800)
        ok('altri allenamenti: correzioni dei watt disponibili', await pg.evaluate("R.state") == 'running' and not await pg.evaluate("document.getElementById('adjErg').hidden"))
        ok('nessun errore JavaScript', not errs, errs)
        await ctx.close(); await b.close()

asyncio.run(main())
