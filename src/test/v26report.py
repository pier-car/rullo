# Prove della 2.6: messaggio per il coach (sprint raggruppati) e report programma contro eseguito.
import asyncio, json, subprocess, os, re
from playwright.async_api import async_playwright
from fontroute import setup

HERE = os.path.dirname(os.path.abspath(__file__))
def synth(kind=''):
    return json.loads(subprocess.run(['node', os.path.join(HERE, 'synth.js'), kind], capture_output=True, text=True, check=True).stdout)
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra)[:160] if extra else ''))
FF = "for(let i=0;i<N;i++){ R.ms+=1000; S.live.lastData=performance.now(); onSecond(); R.sec++; }"

async def put(pg, sess):
    await pg.evaluate("async s => { await persistSession(s); renderHistory(); }", sess)

async def open_report(pg, sess):
    await pg.evaluate("document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove())")
    await pg.evaluate("id => openSession(id)", sess['id']); await pg.wait_for_selector('#shRep')
    await pg.click('#shRep'); await pg.wait_for_selector('.rp')

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 900, 'height': 1000}, color_scheme='dark')
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        await setup(ctx)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(400)
        await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); showView('history')")
        title0 = await pg.title()

        # ---------- 1. sessione che segue il programma, con eventi
        s1 = synth('eventi'); await put(pg, s1)
        txt = await pg.evaluate("async id => { const s = await db.get('s.'+id); return coachText(s, Core.summarize(s, S.profile)); }", s1['id'])
        sprint_lines = [l for l in txt.split('\n') if l.startswith('Sprint')]
        ok('messaggio: una sola riga per i 12 sprint', len(sprint_lines) == 1, sprint_lines)
        ok('messaggio: riga Sprint con i numeri attesi', sprint_lines and sprint_lines[0].startswith('Sprint 10″ ×12: media 313 W, picco 437 W (obiettivo 413 W), 90% in 3″'), sprint_lines)
        ok('messaggio: Tempo 30″ ×5, Tempo 4′ e Soglia 3′ presenti', all(k in txt for k in ['Tempo 30″ ×5:', 'Tempo 4′:', 'Soglia 3′:']))
        ok('messaggio: niente riscaldamento/recuperi/defaticamento tra i blocchi', not re.search(r'^(Riscaldamento|Recupero|Defaticamento|Fondo)', txt, re.M))
        ok('messaggio: righe di lavoro = 4', len([l for l in txt.split('Blocchi di lavoro:\n')[1].split('\n') if l]) == 4)

        await open_report(pg, s1)
        ok('report: grafico SVG con programma e watt', await pg.locator('.rp-chart path.plan').count() == 1 and await pg.locator('.rp-chart path.act-a').count() == 1)
        rows = await pg.locator('.rp-t').first.locator('tbody tr').all_inner_texts()
        ok('report: tabella con un gruppo per riga (4)', len(rows) == 4, rows)
        ok('report: riga Sprint nella tabella', any(r.startswith('Sprint 10″') and '12' in r and '413' in r and '437' in r for r in rows), rows)
        ok('report: indicatori sprint (mini-barre e matrice 12 ripetute)', await pg.locator('.rp-bars rect').count() == 12 and await pg.locator('.rp-m tr').nth(1).locator('td').count() == 12)
        ok('report: tempo al 90% e calo', '90% dell’obiettivo dopo 3' in await pg.inner_text('.rp-sum') and 'calo' in await pg.inner_text('.rp-sum'), await pg.inner_text('.rp-sum'))
        full = await pg.inner_text('.rp')
        ok('report: rispetto del programma in %', re.search(r'\d+%\s+del tempo entro ±5%', full) is not None)
        ok('report: nota sui secondi ignorati', 'primi 10 secondi dei blocchi da 60 secondi o più' in full and 'primi 3 secondi' in full)
        ok('report: carico previsto/eseguito', 'Previsto' in full and 'Eseguito' in full and 'TSS' in full and 'NP' in full)
        ok('report: cuore e cadenza', 'Cuore e cadenza' in full and '140 bpm' in full)
        ok('report: eventi registrati', 'Pausa di 1′35″' in full and 'Intensità portata al 95%' in full and '−10 W rispetto al programma' in full, full[-400:])
        ok('report: nessun riferimento a strumenti o generazione', not re.search(r'claude|\bAI\b|intelligenza|generat', full, re.I))
        ok('report: titolo del documento = nome file', re.fullmatch(r'\d{4}-\d\d-\d\d_coach-sprint_report', await pg.title()) is not None, await pg.title())
        # sforzo e note: si salvano e compaiono nel report
        await pg.emulate_media(media='print')
        ok('report: senza sforzo e note la sezione non compare nella stampa', await pg.evaluate("getComputedStyle(document.querySelector('.rp-feel')).display") == 'none')
        await pg.emulate_media(media='screen')
        await pg.fill('#rpRpe', '7'); await pg.fill('#rpNote', 'Gambe pesanti dopo il quarto sprint.\nBene il resto.'); await pg.dispatch_event('#rpNote', 'change'); await pg.dispatch_event('#rpRpe', 'change')
        await pg.wait_for_timeout(300)
        saved = await pg.evaluate("async id => { const s = await db.get('s.'+id); return [s.rpe, s.note]; }", s1['id'])
        ok('report: sforzo e nota salvati con l’allenamento', saved[0] == 7 and saved[1].startswith('Gambe pesanti'), saved)
        ok('report: sforzo e nota mostrati nel foglio', '7/10' in await pg.inner_text('#rpFeel') or '7/10' in await pg.evaluate("document.querySelector('#rpFeel').textContent"))
        # copia testo
        await pg.click('#rpCopy'); await pg.wait_for_timeout(300)
        clip = await pg.evaluate("navigator.clipboard.readText()")
        ok('copia testo: contiene riga Sprint e sforzo percepito', 'Sprint 10″ ×12' in clip and 'Sforzo percepito 7/10' in clip and clip.count('\nSprint') == 1, clip[-300:])
        # stampa: foglio A4 con solo il report
        await pg.emulate_media(media='print')
        vis = await pg.evaluate("""(() => { const d = e => e && getComputedStyle(e).display !== 'none';
          return { tabs: d(document.querySelector('.tabs')), other: [...document.querySelectorAll('#sheets .sheet-wrap:not(.report-wrap)')].some(d), bar: d(document.querySelector('.rp-bar')), x: d(document.querySelector('.report-wrap .sheet-x')), rp: d(document.querySelector('.rp')), feel: d(document.querySelector('#rpFeel')) } })()""")
        ok('stampa: nascosti menu, dettaglio e pulsanti; visibile il report', not vis['tabs'] and not vis['other'] and not vis['bar'] and not vis['x'] and vis['rp'] and vis['feel'], vis)
        pdf = await pg.pdf(format='A4', prefer_css_page_size=True, print_background=True)
        open(os.path.join(HERE, 'report_prova.pdf'), 'wb').write(pdf)
        await pg.emulate_media(media='screen'); await pg.wait_for_timeout(700)
        await pg.screenshot(path=os.path.join(HERE, 'report_schermo.png'))
        # chiusura: titolo e classe ripristinati
        await pg.click('.report-wrap .sheet-x'); await pg.wait_for_timeout(200)
        ok('chiusura: titolo e stato ripristinati', await pg.title() == title0 and not await pg.evaluate("document.body.classList.contains('printing-report')"), await pg.title())

        # ---------- 2. sessione vecchia (programma senza watt, nessun evento)
        s2 = synth('vecchia'); await put(pg, s2); await open_report(pg, s2)
        t2 = await pg.inner_text('.rp')
        ok('vecchia: report completo senza sezione eventi', 'Programma contro eseguito' in t2 and 'Modifiche e interruzioni' not in t2)
        ok('vecchia: carico previsto dagli obiettivi registrati', 'obiettivi registrati' in t2)

        # ---------- 3. uscita libera / senza programma
        s3 = synth('libera'); await put(pg, s3); await open_report(pg, s3)
        t3 = await pg.inner_text('.rp')
        ok('senza programma: riepilogo, grafico e zone, senza confronto', 'Riepilogo' in t3 and 'Tempo nelle zone di potenza' in t3 and await pg.locator('.rp-chart').count() == 1 and await pg.locator('.rp-t').count() == 1 and 'Programma contro eseguito' not in t3 and 'Sprint e ripetute brevi' not in t3, t3[:200])
        ok('senza programma: nessun grafico del programma', await pg.locator('.rp-chart path.plan').count() == 0)
        txt3 = await pg.evaluate("async id => { const s = await db.get('s.'+id); return coachText(s, Core.summarize(s, S.profile)); }", s3['id'])
        ok('senza programma: messaggio senza blocchi di lavoro', 'Blocchi di lavoro' not in txt3)

        # ---------- 4. registrazione vera: eventi e programma completo nella sessione
        await pg.evaluate("document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove()); showView('ride'); S.custom.push({id:'w-ev', name:'Prova eventi', blocks:[{t:'steady',d:300,p:0.5},{t:'steady',d:300,p:0.9}]}); store.set('workouts', S.custom); connectDemo(); loadWorkout('w-ev')")
        await pg.wait_for_timeout(500)
        await pg.evaluate("startRide()")
        await pg.evaluate(FF.replace('N', '20') .join(['(()=>{', '})()']) if False else "(()=>{const N=20;" + FF + "})()")
        await pg.click('[data-erg="5"]'); await pg.click('[data-erg="-5"]'); await pg.click('[data-erg="-5"]')
        await pg.click('[data-int="-5"]')
        await pg.click('#bPause'); await pg.wait_for_timeout(300); await pg.click('#bResume')
        await pg.evaluate("(()=>{const N=3;" + FF + "})()")
        await pg.click('#modeSeg button[data-mode="sim"]'); await pg.click('#modeSeg button[data-mode="erg"]')
        await pg.evaluate("skipStep()")
        await pg.evaluate("(()=>{const N=5;" + FF + "})()")
        ev = await pg.evaluate("R.events")
        kinds = [e['k'] for e in ev]
        ok('registrazione: pausa, ripresa, correzione watt, intensità, modalità, salto', all(k in kinds for k in ['pause', 'resume', 'offset', 'intensity', 'mode', 'skip']), kinds)
        off = [e for e in ev if e['k'] == 'offset']
        ok('registrazione: correzione watt unica per blocco, valore finale -5', len(off) == 1 and off[0]['v'] == -5 and off[0]['step'] == 0, off)
        ok('registrazione: intensità 95', [e for e in ev if e['k'] == 'intensity'][0]['v'] == 95)
        await pg.evaluate("finishRide()"); await pg.click('#f1'); await pg.wait_for_timeout(800)
        sv = await pg.evaluate("(async()=>{ const s = await db.get('s.'+store.get('sessions',[])[0].id); return {events: s.events.map(e=>e.k), steps: s.steps} })()")
        ok('salvataggio: eventi e programma completo (a, b) nella sessione', 'skip' in sv['events'] and sv['steps'][0].get('a') == 0.5 and sv['steps'][1].get('b') == 0.9, sv['events'])
        ok('salvataggio: pausa di fine allenamento non registrata', sv['events'].count('pause') == 1)
        await pg.click('#shRep'); await pg.wait_for_selector('.rp'); ro = await pg.inner_text('.rp')
        ok('report della registrazione vera: modifiche elencate', 'Modifiche e interruzioni' in ro and 'rispetto al programma' in ro and 'Intensità portata al 95%' in ro and 'saltato' in ro, ro[-350:])
        ok('nessun errore JS', not errs, errs)
        await b.close()
asyncio.run(main())
