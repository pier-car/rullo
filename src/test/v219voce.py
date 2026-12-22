# Prove della 2.19: «Tra dieci secondi» e i bip coincidono con il tempo sullo schermo, anche con una voce che parte in ritardo.
import asyncio
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra else ''))
URL = 'http://localhost:8765/index.html'
# voce finta: parte dopo LAG ms e impiega 65 ms a carattere
STUB = """window.__log=[]; window.SpeechSynthesisUtterance=function(t){this.text=t}; window.shown=()=>{const e=document.getElementById('stepLeft'); return e?e.textContent:''};
{ let cur=null; const ss={speaking:false,pending:false,getVoices:()=>[{name:'Voce',lang:'it-IT',localService:LOCAL}],cancel(){cur=null;ss.speaking=false},
  speak(u){ cur=u; ss.speaking=true; setTimeout(()=>{ if(cur!==u) return; u.onstart&&u.onstart();
    const end=u.text.indexOf('secondi.')>=0 && /dieci secondi/.test(u.text) ? 1200 : 0; if(end) setTimeout(()=>__log.push(['fine «dieci secondi»',shown(),R.sec]),end);
    __log.push([u.text,shown(),R.sec]); setTimeout(()=>{ if(cur===u){cur=null;ss.speaking=false;u.onend&&u.onend()} },u.text.length*65); },LAG); }};
  Object.defineProperty(window,'speechSynthesis',{value:ss}); }"""
secs = lambda t: int(t.split(':')[0]) * 60 + int(t.split(':')[1]) if t else None

async def ride(b, lag, local):
    ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx)
    await ctx.add_init_script(STUB.replace('LAG', str(lag)).replace('LOCAL', local))
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(500)
    await pg.evaluate("""document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); S.profile.hrWarnOff=true; S.profile.ftp=162; connectDemo();
      const w=Core.cleanWorkout({name:'Prova',blocks:[{t:'steady',d:300,p:0.48},{t:'steady',d:180,p:0.835},{t:'steady',d:10,p:1.35},{t:'steady',d:300,p:0.48}]}); w.id='x'; S.custom.push(w); loadWorkout('x');
      const o=beep; beep=(f,d)=>{ setTimeout(()=>__log.push(['bip '+f,shown(),R.sec]),30); return o(f,d); }; 0""")
    await pg.click('#bStart'); await pg.wait_for_timeout(4500 + lag)
    await pg.evaluate("R.offset=10; R.sec=460; R.ms=460000; 0")
    await pg.wait_for_timeout(33500)
    log = await pg.evaluate("__log"); t = f'(ritardo {lag} ms)'
    end = [x for x in log if x[0].startswith('fine')]
    ok(f'«Tra dieci secondi» finisce quando sullo schermo mancano 9-11 {t}', len(end) == 1 and 9 <= secs(end[0][1]) <= 11, end)
    ok(f'la frase nomina lo sprint {t}', any(x[0].startswith('Tra dieci secondi. Sprint, 219') for x in log), [x[0] for x in log if 'dieci' in x[0]])
    b3 = [x for x in log if x[0] == 'bip 880' and x[2] > 470 and x[2] <= 480]
    ok(f'bip a 3, 2, 1 {t}', [secs(x[1]) for x in b3] == [3, 2, 1], b3)
    b1 = [x for x in log if x[0] == 'bip 1175']
    ok(f'bip lungo proprio al cambio di blocco {t}', 480 in [x[2] for x in b1] and 490 in [x[2] for x in b1], b1)
    sp = [x for x in log if x[0].startswith('Sprint!')]
    ok(f'«Sprint!» entro il ritardo della voce {t}', sp and sp[0][2] <= 480 + (lag + 999) // 1000, sp)
    d = await pg.evaluate("[R.data.g.slice(-14), R.data.st.slice(-14), R.offset]")
    ok(f'la correzione dei watt non passa al blocco dopo {t}', d[2] == 0, d[2])
    ok(f'nessun errore JS {t}', not errs, errs); await ctx.close()

async def same(b):
    # due blocchi identici di fila (il coach li divide per fare una scaletta): nessun finto cambio
    ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx)
    await ctx.add_init_script(STUB.replace('LAG', '100').replace('LOCAL', 'true'))
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(500)
    lab = await pg.evaluate("""document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); S.profile.hrWarnOff=true; S.profile.ftp=162; connectDemo();
      { const w=Core.cleanWorkout({name:'Scaletta',blocks:[[600,.48],[180,.48],[120,.66],[60,.73],[30,.835],[300,.48],[10,1.35],[180,.835],[300,.48]].map(x=>({t:'steady',d:x[0],p:x[1]}))}); w.id='x'; S.custom.push(w); loadWorkout('x');
        const o=beep; beep=(f,d)=>{ __log.push(['bip '+f,shown(),R.sec]); return o(f,d); }; } R.wk.steps.map(s=>s.label)""")
    ok('nomi: solo i blocchi leggeri sono riscaldamento, gli altri hanno la loro zona', lab == ['Riscaldamento', 'Riscaldamento', 'Fondo', 'Fondo', 'Tempo', 'Recupero', 'Sprint', 'Tempo', 'Defaticamento'], lab)
    await pg.click('#bStart'); await pg.wait_for_timeout(3000); await pg.evaluate("R.sec=585; R.ms=585000; __log.length=0; 0"); await pg.wait_for_timeout(19000)
    log = await pg.evaluate("__log"); said = [x[0] for x in log if not x[0].startswith('bip')]
    ok('blocco uguale al precedente: niente conto alla rovescia né bip', not any('Tra dieci' in t for t in said) and not any(x[0] in ('bip 880', 'bip 1175') for x in log), log)
    ok('...ma dice quanto si continua', any(t == 'Si continua a 78 watt, ancora 3 minuti.' for t in said), said)
    await pg.evaluate("R.sec=1330; R.ms=1330000; 0"); await pg.wait_for_timeout(1500)
    ok('sullo schermo lo stesso nome detto a voce', (await pg.inner_text('#stepName')).strip() == 'Ritmo medio', await pg.inner_text('#stepName'))
    ok('nessun errore JS (blocchi uguali)', not errs, errs); await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        await asyncio.gather(same(b), ride(b, 100, 'true'), ride(b, 1500, 'false'), ride(b, 2500, 'false'))
        await b.close()
asyncio.run(main())
