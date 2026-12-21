# Prove della 2.15: nel test a rampa il richiamo sulla cadenza vale anche con la cadenza stimata (rapporto fisso),
# e il report del test mette in cima il risultato, senza carico «previsto» sull'intero programma.
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra else ''))
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""

# sessione simile a un test reale: cadenza stimata che cala da ~94 a ~56 rpm, ceduto a inizio gradino da 240 W
SESS = """(() => {
  const steps = Core.expand(findWorkout('p-ramp').blocks);
  const t=[],p=[],c=[],h=[],v=[],d=[],g=[],st=[]; const end = 300 + 7*60 + 80;
  for (let i=0;i<end;i++){ const l=Core.locate(steps,i), tw=Math.round(Core.stepTarget(steps[l.i],l.tIn,150));
    const k = l.i<=3 ? 0 : Math.min(1,(l.i-3)/5); const cad = Math.round(94 - 38*k);
    const pw = l.i===8 ? 200 : l.i>8 ? 70 : tw;
    t.push(i);p.push(pw);c.push(cad);h.push(null);v.push(cad*0.31);d.push(i*7);g.push(tw);st.push(l.i); }
  const best = Core.bestAvg(p,60);
  return { id:'s_ramp', start: Date.now()-3600000, name:'Test FTP a rampa', ftp:150, cadEst:true,
    steps: steps.map(s=>({label:s.label,d:s.d,a:s.a,b:s.b,abs:!!s.abs,free:!!s.free})), events:[],
    rampFtp: Math.round(best*0.75), data:{t,p,c,h,v,d,g,st} };
})()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500)
        await pg.evaluate("""document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true);
          S.profile.name='Alice'; S.profile.ftp=150; S.profile.weight=58; S.profile.cadRing=34; S.profile.hrWarnOff=true; store.set('profile', S.profile)""")
        ok('versione 2.15 o successiva', float(await pg.evaluate("APP_VERSION")) >= 2.15)

        # --- rullo che non manda la cadenza: stimata dalla velocità
        await pg.evaluate("""connectDemo(); S.trainer.tick = function(){ this.cb.data({ power: Math.round(R.sent && R.sent.k==='p' ? R.sent.v : 80), speed: window.__spd || 29 }); }; 0""")
        await pg.evaluate("loadWorkout('p-ramp')"); await pg.wait_for_timeout(1500)
        chk = await pg.inner_text('#rtCheck')
        ok('guida: cadenza stimata → «non cambiare rapporto»', 'Cadenza stimata' in chk and 'non cambiare rapporto' in chk, chk)
        await pg.click('#rtGo'); await pg.wait_for_timeout(800)
        await pg.evaluate("R.sec=600; R.ms=600500"); await pg.wait_for_timeout(2500)
        src = await pg.evaluate("cadNow()")
        ok('cadenza in uso: stimata', src['src'] == 'est', src)
        await pg.evaluate("window.__said=[]; window.__spd = 18"); await pg.wait_for_timeout(2500)
        await pg.evaluate("R.sec=610; R.ms=610500"); await pg.wait_for_timeout(2500)
        said = await pg.evaluate("window.__said"); cad = await pg.evaluate("cadNow().v")
        ok('cadenza stimata sotto 80: «Gira le gambe»', cad < 80 and any('Gira le gambe' in t for t in said), [round(cad or 0), said])
        await pg.evaluate("window.__said=[]; window.__spd = 30"); await pg.wait_for_timeout(2500)
        await pg.evaluate("R.sec=650; R.ms=650500"); await pg.wait_for_timeout(2500)
        ok('cadenza di nuovo alta: nessun richiamo', not any('Gira le gambe' in t for t in await pg.evaluate("window.__said")), await pg.evaluate("window.__said"))
        await pg.evaluate("resetRide(); document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove())")

        # --- sessione salvata: scheda e report
        sess = await pg.evaluate(f"(async () => {{ const s = {SESS}; await persistSession(s); return {{ ftp: s.rampFtp, best: Math.round(Core.bestAvg(s.data.p,60)) }}; }})()")
        await pg.evaluate("openSession('s_ramp')"); await pg.wait_for_timeout(800)
        card = await pg.inner_text('#rampRes')
        ok('scheda: nota sul calo di cadenza (da ~94 a ~56 rpm, stimata)', 'La cadenza è scesa da circa 94 a circa 56 rpm (stimata)' in card and 'probabilmente più bassa' in card, card)
        sm = await pg.evaluate(f"(async () => {{ const s = await db.get('s.s_ramp'); return reportHtml(s, Core.summarize(s, S.profile), Core.analyze(s, S.profile, Core.summarize(s, S.profile))); }})()")
        txt = await pg.evaluate("h => { const d = document.createElement('div'); d.innerHTML = h; return d.innerText || d.textContent; }", sm)
        ok('report: «Risultato del test» prima del grafico', 'Risultato del test' in txt and txt.index('Risultato del test') < txt.index('Programma e watt eseguiti'), txt[:200])
        ok('report: FTP stimata, W/kg, miglior minuto, ultimo gradino', ('%d W FTP stimata' % sess['ftp']) in txt and ('Miglior minuto %d W' % sess['best']) in txt and 'ultimo gradino raggiunto 260 W' in txt and 'W/kg' in txt, txt[:300])
        ok('report: avviso sul calo di cadenza', 'La cadenza è scesa da circa 94 a circa 56 rpm' in txt)
        ok('report: niente «Previsto» né «Rispetto del programma»', 'Previsto' not in txt and 'Rispetto del programma' not in txt)
        ok('report: carico eseguito presente', 'Carico' in txt and 'Eseguito' in txt and 'TSS' in txt)
        # altri allenamenti: report invariato
        other = await pg.evaluate("""(() => { const s = JSON.parse(JSON.stringify(%s)); s.id='s_x'; s.rampFtp=null; s.name='Altro'; const sum = Core.summarize(s, S.profile); return reportHtml(s, sum, Core.analyze(s, S.profile, sum)); })()""" % SESS)
        ok('altri allenamenti: «Previsto» e «Rispetto del programma» restano', 'Previsto' in other and 'Rispetto del programma' in other and 'Risultato del test' not in other)
        ok('nessun errore JavaScript', not errs, errs)
        await ctx.close(); await b.close()

asyncio.run(main())
