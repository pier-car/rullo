# Prove della 2.13: sorprese del 18 dicembre con l'allenamento del coach (2 ore e 22, 4 salite in Z4),
# nomi dei blocchi lunghi in Z2 e cadenza a intervallo (80-90 rpm).
import asyncio, os, datetime
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:200] if extra else ''))
ZWO = open(os.path.join(HERE, 'coach_compleanno.zwo')).read()
SPRINT = open(os.path.join(HERE, 'coach_sprint.zwo')).read()
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""

async def page_at(b, when):
    ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx); await ctx.add_init_script(STUB)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.clock.set_fixed_time(when)
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
    await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); S.profile.name='Giulia'; S.profile.ftp=205; S.profile.hrWarnOff=true")
    await pg.evaluate("t => { const w = Core.parseWorkoutFile(t, 'allenamento.zwo'); const rec = { id: 'w_bday', name: w.name, blocks: w.blocks, source: 'coach' }; S.custom.unshift(rec); store.set('workouts', S.custom); }", ZWO)
    await pg.evaluate("t => { const w = Core.parseWorkoutFile(t, 'sprint.zwo'); S.custom.unshift({ id: 'w_sprint', name: w.name, blocks: w.blocks, source: 'coach' }); store.set('workouts', S.custom); }", SPRINT)
    return ctx, pg, errs

async def jump(pg, sec, wait=1600):
    await pg.evaluate(f"R.sec = {sec}; R.ms = {sec}*1000 + 500;"); await pg.wait_for_timeout(wait)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        # --- il giorno prima: niente sorprese
        ctx, pg, errs = await page_at(b, datetime.datetime(2026, 12, 17, 18, 0))
        await pg.evaluate("loadWorkout('w_bday')"); await pg.wait_for_timeout(400)
        lab = await pg.evaluate("R.wk.steps.map(s => s.label)")
        ok('nomi: i 50\' in Z2 restano «Fondo» (non riscaldamento/defaticamento)', lab[0] == 'Fondo' and lab[-1] == 'Fondo', lab)
        ok('nomi: salite «Soglia», recuperi e discese «Recupero»', lab[1] == 'Soglia' and lab[2] == 'Recupero' and lab[5] == 'Recupero' and lab[-2] == 'Recupero', lab)
        cad = await pg.evaluate("R.wk.steps.map(s => s.cad)")
        ok('cadenza 80-90 rpm → 85 sulle salite', cad[1] == 85 and cad[0] is None, cad[:3])
        w = await pg.evaluate("[Math.round(Core.stepTarget(R.wk.steps[0],0,205)), Math.round(Core.stepTarget(R.wk.steps[1],0,205)), Math.round(Core.stepTarget(R.wk.steps[2],0,205)), Core.totalDur(R.wk.steps)]")
        ok('watt con FTP 205: Z2 ≈ 135, Z4 ≈ 200, Z1 ≈ 98; durata 2:22:00', w == [135, 200, 98, 8520], w)
        ok('17 dicembre: nessuna sorpresa al caricamento', await pg.locator('.bday-card').count() == 0)
        await pg.evaluate("S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); S.trainerState='on'; startRide()"); await pg.wait_for_timeout(1200)
        ok('17 dicembre: allenamento normale', await pg.evaluate("R.bday") is None and await pg.evaluate("document.getElementById('bday').hidden"))
        await ctx.close()

        # --- 18 dicembre
        ctx, pg, errs = await page_at(b, datetime.datetime(2026, 12, 18, 18, 0))
        await pg.evaluate("loadWorkout('w_sprint')"); await pg.wait_for_timeout(400)
        ok('18 dicembre, altro allenamento: nessuna sorpresa', await pg.locator('.bday-card').count() == 0)
        await pg.evaluate("loadWorkout('w_bday')"); await pg.wait_for_timeout(500)
        card = await pg.locator('.bday-card').inner_text() if await pg.locator('.bday-card').count() else ''
        ok('18 dicembre + allenamento del coach: «Buon compleanno, Giulia!» con 4 candeline', 'Buon compleanno, Giulia!' in card and '🕯️🕯️🕯️🕯️' in card and 'quattro salite' in card, card[:160])
        ok('coriandoli', await pg.locator('.confetti').count() >= 1)
        await pg.screenshot(path=os.path.join(HERE, 'v213_benvenuto.png'))
        await pg.click('#bdGo'); await pg.evaluate("loadWorkout('w_bday')"); await pg.wait_for_timeout(400)
        ok('il benvenuto compare una volta sola', await pg.locator('.bday-card').count() == 0)
        await pg.evaluate("S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); S.trainerState='on'; startRide()"); await pg.wait_for_timeout(1800)
        said = await pg.evaluate("window.__said")
        ok('partenza: «Buon compleanno, Giulia! Si parte.»', any(t.startswith('Buon compleanno, Giulia! Si parte.') and 'Fondo. 135 watt, per 50 minuti' in t for t in said), said)
        ok('banner e 4 candeline sullo schermo', '🎂' in await pg.inner_text('#banner') and (await pg.inner_text('#bday')).replace(' ', '').replace('\n', '') == '🎂🕯️🕯️🕯️🕯️', await pg.inner_text('#bday'))
        await pg.screenshot(path=os.path.join(HERE, 'v213_partenza.png'))
        await jump(pg, 2998, 3000)
        said = await pg.evaluate("window.__said")
        ok('salita 1: «Candelina numero uno: salita!» con i watt', any(t.startswith('Candelina numero uno: salita! Soglia. 200 watt, per 4 minuti') for t in said), said[-2:])
        await jump(pg, 3238, 3000)
        said = await pg.evaluate("window.__said")
        ok('fine salita 1: «Candelina spenta! Ne mancano tre.»', any(t.startswith('Candelina spenta! Ne mancano tre. Recupero.') for t in said), said[-2:])
        ok('candelina spenta anche sullo schermo', (await pg.inner_text('#bday')).replace(' ', '').replace('\n', '') == '🎂✨🕯️🕯️🕯️', await pg.inner_text('#bday'))
        await jump(pg, 3838, 3000)
        said = await pg.evaluate("window.__said")
        ok('discesa: «goditi il panorama»', any('Discesa: goditi il panorama' in t for t in said), said[-2:])
        await jump(pg, 4272, 2500)
        said = await pg.evaluate("window.__said")
        ok('a metà: «metà torta»', any('metà torta' in t for t in said), said[-3:])
        ok('salita 3: «Candelina numero tre»', any(t.startswith('Candelina numero tre: salita!') for t in said))
        await pg.evaluate("R.bday.done = R.bday.climbs.slice(0, 3)")
        await jump(pg, 4918, 3000)
        said = await pg.evaluate("window.__said")
        ok('fine ultima salita: «Tutte le candeline spente! Esprimi un desiderio.»', any(t.startswith('Tutte le candeline spente! Esprimi un desiderio.') for t in said), said[-2:])
        await jump(pg, 7028, 2500)
        said = await pg.evaluate("window.__said")
        ok('ultimi 25 minuti: «La festa ti aspetta»', any('festa ti aspetta' in t for t in said), said[-2:])
        await jump(pg, 8518, 3500)
        said = await pg.evaluate("window.__said")
        ok('fine: «Allenamento completato! Buon compleanno, Giulia.»', any(t.startswith('Allenamento completato! Buon compleanno, Giulia.') for t in said), said[-2:])
        ok('fine: banner 🎉', '🎉' in await pg.inner_text('#banner'))
        await pg.screenshot(path=os.path.join(HERE, 'v213_fine.png'))
        await pg.evaluate("saveRide()"); await pg.wait_for_timeout(1200)
        t = await pg.inner_text('.sheet-wrap:last-child')
        ok('dopo il salvataggio: dedica di compleanno', 'Buon compleanno, Giulia!' in t and 'Quattro candeline spente' in t and '🎂' in t, t[:120])
        ok('sessione segnata come di compleanno (il file .FIT non cambia)', await pg.evaluate("(async()=>{ const id = store.get('sessions')[0].id; return (await db.get('s.'+id)).bday })()") == 18)
        await pg.screenshot(path=os.path.join(HERE, 'v213_salvato.png'))
        ok('nessun errore (18 dicembre)', not errs, errs)
        await ctx.close()

        # --- 19 dicembre (il giorno in calendario su CoachPeaking), voce spenta: messaggi sullo schermo
        ctx, pg, errs = await page_at(b, datetime.datetime(2026, 12, 19, 9, 0))
        await pg.evaluate("S.profile.voice = false; loadWorkout('w_bday')"); await pg.wait_for_timeout(400)
        ok('19 dicembre: «Auguri ancora, Giulia!»', 'Auguri ancora, Giulia!' in await pg.inner_text('.bday-card'))
        await pg.click('#bdGo')
        await pg.evaluate("S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); S.trainerState='on'; startRide()"); await pg.wait_for_timeout(800)
        await jump(pg, 3238, 2500)
        ok('voce spenta: niente parlato, ma il messaggio della candelina sullo schermo', await pg.evaluate("window.__said.filter(t => t.trim()).length") == 0 and 'Candelina spenta' in await pg.inner_text('#toast'), await pg.inner_text('#toast'))
        ok('nessun errore (19 dicembre)', not errs, errs)
        await b.close()
asyncio.run(main())
