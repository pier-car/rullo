# Prove della 2.17: stabilità, sicurezza, voce e comandi.
# Le prime sezioni riproducono difetti veri della 2.16 (comando perso, dati della demo congelati, bozza sovrascritta...).
import asyncio, json, os
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra != '' else ''))
URL = 'http://localhost:8765/index.html'
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""
# rullo finto senza cadenza (come il D100), con guasti a comando: __refuse = quanti comandi rifiutare, __failSetup = collegamento che cade a metà
BLE = r"""(() => {
  window.__cmds = []; window.__refuse = 0; window.__failSetup = false; window.__conn = 0; window.__req = 0; window.__spd = 28; window.__up = false;
  class Ch extends EventTarget { constructor(u){super();this.uuid=u;this.value=null;}
    async startNotifications(){ return this; }
    async readValue(){ const b = this.uuid===0x2ACC ? new DataView(new ArrayBuffer(8)) : new DataView(new ArrayBuffer(6));
      if(this.uuid===0x2ACC) b.setUint32(4,(1<<3)|(1<<13),true); else { b.setInt16(0,50,true); b.setInt16(2,600,true); b.setUint16(4,1,true); } return b; }
    async writeValueWithResponse(x){ if(!window.__up) throw new Error('GATT disconnected'); const a=[...new Uint8Array(x.buffer||x)]; window.__cmds.push(a);
      let res=1; if((a[0]===5||a[0]===0x11) && window.__refuse>0){ window.__refuse--; res=4; }
      setTimeout(()=>{ this.value=new DataView(new Uint8Array([0x80,a[0],res]).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); },10); } }
  const ch={}; [0x2AD2,0x2ACC,0x2AD8,0x2AD9].forEach(u=>ch[u]=new Ch(u));
  const dev=new EventTarget(); dev.name='VANRYSEL-HT-mock';
  dev.gatt={ connect: async()=>{ window.__conn++; window.__up=true; await new Promise(r=>setTimeout(r,20));
      if(window.__failSetup){ window.__up=false; dev.dispatchEvent(new Event('gattserverdisconnected')); throw new Error('caduto a metà'); }
      return { getPrimaryService: async u=>{ if(u===0x1826) return { getCharacteristic: async c=>{ if(ch[c]) return ch[c]; throw new Error('nf'); } }; throw new Error('no'); }, getPrimaryServices: async()=>[] }; },
    disconnect(){ if(!window.__up) return; window.__up=false; setTimeout(()=>dev.dispatchEvent(new Event('gattserverdisconnected')),30); } };
  window.__drop=()=>{ window.__up=false; dev.dispatchEvent(new Event('gattserverdisconnected')); };
  setInterval(()=>{ if(!window.__up) return; const b=new DataView(new ArrayBuffer(6)); b.setUint16(0,0x40,true); b.setUint16(2,window.__spd*100,true); b.setInt16(4,150,true);
    ch[0x2AD2].value=b; ch[0x2AD2].dispatchEvent(new Event('characteristicvaluechanged')); },250);
  Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async()=>{ window.__req++; await new Promise(r=>setTimeout(r,150)); return dev; }}});
})();"""
READY = "localStorage.setItem('rl.welcomed','true'); localStorage.setItem('rl.guided','true'); localStorage.setItem('rl.connectedOnce','true'); if(!localStorage.getItem('rl.profile')) localStorage.setItem('rl.profile', JSON.stringify({name:'Alice',ftp:205,weight:58,hrWarnOff:true,cadRing:34}));"
SHEETS = "document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove())"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        async def page(*init, **kw):
            kw.setdefault('viewport', {'width': 412, 'height': 915})
            ctx = await b.new_context(**kw); await setup(ctx); await ctx.add_init_script(STUB); await ctx.add_init_script(READY)
            for s in init: await ctx.add_init_script(s)
            pg = await ctx.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
            pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await pg.goto(URL); await pg.wait_for_timeout(500)
            return pg

        async def sez1():
            # ---------- 1. comandi al rullo ----------
            pg = await page(BLE)
            await pg.evaluate("R.mode='erg'; R.ergW=180; 0")
            await pg.evaluate("connectTrainer(); connectTrainer(); 0"); await pg.wait_for_timeout(1200)
            ok('doppio tocco su «Collega»: una sola richiesta', await pg.evaluate("__req") == 1, await pg.evaluate("__req"))
            ok('rullo collegato', await pg.evaluate("S.trainerState") == 'on')
            await pg.evaluate("__cmds.length=0; __refuse=1; R.ergW=200; 0"); await pg.wait_for_timeout(4500)
            last = await pg.evaluate("__cmds.filter(a=>a[0]===5).map(a=>a[1]|a[2]<<8)")
            ok('comando rifiutato: viene ripetuto da solo', last.count(200) >= 2, last)
            ok('...e non all’infinito dopo che è riuscito', last.count(200) == 2, last)
            await pg.evaluate("__cmds.length=0; R.ergW=30; 0"); await pg.wait_for_timeout(1000)
            last = await pg.evaluate("__cmds.filter(a=>a[0]===5).map(a=>a[1]|a[2]<<8)")
            ok('sotto il minimo del rullo (50 W): manda 50, non un valore che verrebbe rifiutato', last == [50], last)
            # caduta durante il ricollegamento: un solo tentativo alla volta
            await pg.evaluate("__conn=0; __failSetup=true; __drop(); 0"); await pg.wait_for_timeout(7500)
            n = await pg.evaluate("__conn")
            ok('ricollegamento che cade a metà: tentativi in fila, non accavallati', 2 <= n <= 3, n)
            await pg.evaluate("__failSetup=false; 0"); await pg.wait_for_timeout(6500)
            ok('poi si ricollega', await pg.evaluate("S.trainerState") == 'on', await pg.evaluate("S.trainerState"))
            # dal rullo vero alla demo: l'evento di scollegamento arriva dopo e non deve spegnere la demo
            await pg.evaluate("connectDemo(); 0"); await pg.wait_for_timeout(900)
            ok('dal rullo alla demo: la demo resta attiva', await pg.evaluate("S.trainerState") == 'on', await pg.evaluate("S.trainerState"))
            # dalla demo al rullo vero: cadenza e cardio finti non restano congelati
            await pg.evaluate("S.trainer.disconnect(); S.trainer=null; connectTrainer(); 0"); await pg.wait_for_timeout(1500)
            r = await pg.evaluate("({src:cadNow().src, hr:liveHr(), st:S.trainerState})")
            ok('dopo la demo: cadenza stimata dal rullo vero, non quella finta', r['st'] == 'on' and r['src'] == 'est', r)
            ok('dopo la demo: nessun cardio finto', r['hr'] is None, r)
            ok('nessun errore JS (rullo)', not pg.errs, pg.errs); await pg.context.close()

            # collegamento iniziale fallito: niente ricollegamenti fantasma
            pg = await page(BLE)
            await pg.evaluate("__failSetup=true; doConnectTrainer(); 0"); await pg.wait_for_timeout(600)
            await pg.evaluate("__failSetup=false; 0"); await pg.wait_for_timeout(3500)
            ok('primo collegamento fallito: nessun rullo «fantasma» che si ricollega', await pg.evaluate("S.trainerState") == 'off' and await pg.evaluate("__conn") == 1, await pg.evaluate("[S.trainerState, __conn]"))
            await pg.context.close()
        async def sez2():
            # ---------- 2. dati al sicuro ----------
            pg = await page()
            await pg.evaluate("connectDemo(); loadWorkout('p-ss'); 0"); await pg.wait_for_timeout(400)
            await pg.click('#bStart'); await pg.evaluate("R.sec=700; R.ms=700500; 0"); await pg.wait_for_timeout(3500)
            await pg.evaluate("Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true}); document.dispatchEvent(new Event('visibilitychange')); 0")
            n = await pg.evaluate("document.dispatchEvent(new Event('visibilitychange')), [(store.get('live',null)||{data:{t:[]}}).data.t.length, R.data.t.length]")
            ok('app in secondo piano: bozza salvata subito', n[0] == n[1], n)
            # chiusura improvvisa e ripresa
            await pg.evaluate("window.onbeforeunload=null; 0"); await pg.reload(); await pg.wait_for_timeout(600)
            ok('dopo la chiusura: avviso con la bozza', 'non salvato' in await pg.inner_text('#banner') or 'interrotto' in await pg.inner_text('#banner'), await pg.inner_text('#banner'))
            await pg.click('.tabs button[data-v="history"]')
            ok('Storico: pulsante «Continua»', await pg.locator('#recGo').count() == 1)
            if await pg.locator('#recGo').count():
                await pg.evaluate("connectDemo(); 0"); await pg.click('#recGo'); await pg.wait_for_timeout(500)
                r = await pg.evaluate("({s:R.state, sec:R.sec, n:R.data && R.data.t.length, w:R.wk && R.wk.name})")
                ok('continua: stesso allenamento, stesso punto, in pausa', r['s'] == 'paused' and r['sec'] >= 702 and r['n'] >= 3 and 'Sweet spot' in r['w'], r)
                await pg.click('#bResume'); await pg.wait_for_timeout(2300)
                ok('continua: registra dal punto in cui era', await pg.evaluate("R.data.t.length") > r['n'] and await pg.evaluate("R.state") == 'running')
                await pg.evaluate("for(let i=0;i<20;i++){ onSecond(); R.ms+=1000; R.sec++; } autosave(); 0")
            # avviare un nuovo allenamento non deve cancellare la bozza
            await pg.reload(); await pg.wait_for_timeout(500)
            n = await pg.evaluate("(store.get('live',null)||{data:{t:[]}}).data.t.length")
            await pg.evaluate("connectDemo(); 0"); await pg.wait_for_timeout(300); await pg.click('#bStart'); await pg.wait_for_timeout(1500)
            idx = await pg.evaluate("store.get('sessions', []).map(s=>s.dur)")
            ok('nuovo avvio con bozza in sospeso: la bozza finisce nello Storico, non si perde', n in idx, [n, idx])
            ok('nessun errore JS (dati)', not pg.errs, pg.errs)
            # un errore nella voce o nella grafica non deve fermare la registrazione
            await pg.evaluate("window.__sayOld=coachCues; R.wk={id:'x',name:'x',steps:Core.expand([{t:'steady',d:600,p:.8}])}; coachCues=function(){ throw new Error('prova') }; 0")
            a = await pg.evaluate("[R.sec, R.data.t.length]"); await pg.wait_for_timeout(3200); z = await pg.evaluate("[R.sec, R.data.t.length]")
            ok('un errore nei messaggi non ferma né duplica la registrazione', 2 <= z[0]-a[0] <= 4 and z[1]-a[1] == z[0]-a[0], [a, z])
            await pg.context.close()

            # sessione presente nell'archivio ma persa dall'elenco
            pg = await page()
            await pg.evaluate("""(async()=>{ const n=100, f=v=>Array(n).fill(v); const s={id:'sperso1',start:Date.now()-864e5,name:'Ritrovato',ftp:200,steps:null,events:[],
              data:{t:[...Array(n).keys()],p:f(150),c:f(88),h:f(120),v:f(30),d:f(10),g:f(null),st:f(null)}}; await db.set('s.sperso1', s); store.set('sessions', []); })()""")
            await pg.reload(); await pg.wait_for_timeout(900)
            ok('allenamento in archivio ma fuori elenco: ritorna nello Storico', 'sperso1' in await pg.evaluate("store.get('sessions',[]).map(s=>s.id)"))
            await pg.context.close()
        async def sez3():
            # ---------- 3. sicurezza ----------
            pg = await page()
            XSS = "<img src=x onerror=\"window.__hacked=1\">"
            wk = json.dumps({'name': 'Prova ' + XSS, 'blocks': [{'t': 'steady', 'd': 300, 'p': 0.7, 'cad': XSS, 'label': XSS}, {'t': 'int', 'n': 3, 'd1': 60, 'p1': 1, 'd2': 60, 'p2': .5, 'cad1': '"><img src=x onerror="window.__hacked=2">'}]})
            await pg.evaluate("t => { const w = Core.parseWorkoutFile(t, 'x.json'); S.custom.unshift({id:'wx', name:w.name, blocks:w.blocks, source:'coach'}); showView('workouts'); openWorkout('wx'); }", wk)
            await pg.wait_for_timeout(500); await pg.evaluate("builder(findWorkout('wx'))"); await pg.wait_for_timeout(500)
            ok('allenamento importato con codice nascosto: non viene eseguito', await pg.evaluate("window.__hacked || 0") == 0, await pg.evaluate("window.__hacked||0"))
            ok('...e non entra nella pagina', await pg.locator('.sheet img').count() == 0, await pg.locator('.sheet img').count())
            await pg.evaluate(SHEETS)
            n = 100
            bad = {'app': 'rullo', 'v': 1, 'profile': {'ftp': 'abc', 'weight': -5, 'name': 'Alice', 'evil': 1, 'cadRing': XSS}, 'workouts': [{'id': 'w"' + XSS, 'name': 'ok', 'blocks': [{'t': 'steady', 'd': 600, 'p': .7}]}, {'rotto': 1}],
                   'sessions': [{'id': 'z"><img src=x onerror="window.__hacked=3">', 'start': 1766300000000, 'name': 'S', 'ftp': XSS, 'rampFtp': XSS, 'rpe': '"><img src=x onerror="window.__hacked=4">',
                                 'data': {'t': list(range(n)), 'p': [150]*n, 'c': [90]*n, 'h': [None]*n, 'v': [30]*n, 'd': [1]*n, 'g': [None]*n, 'st': [None]*n}}, {'id': 'rotta', 'data': {}},
                                 {'id': 'buona1', 'start': 1766300000000, 'name': 'S ' + XSS, 'ftp': XSS, 'rampFtp': XSS, 'rpe': '"><img src=x onerror="window.__hacked=5">', 'note': XSS, 'events': [{'at': 5, 'k': 'skip', 'label': XSS}],
                                  'data': {'t': list(range(n)), 'p': [150]*n, 'c': [90]*n, 'h': [None]*n, 'v': [30]*n, 'd': [1]*n, 'g': [None]*n, 'st': [None]*n}}]}
            open('/tmp/bad_backup.json', 'w').write(json.dumps(bad))
            await pg.evaluate("showView('profile')"); await pg.set_input_files('#pImport', '/tmp/bad_backup.json'); await pg.wait_for_timeout(900)
            prof = await pg.evaluate("[S.profile.ftp, S.profile.weight, S.profile.evil, S.profile.cadRing]")
            ok('backup con profilo guasto: i valori sbagliati non entrano', prof[0] == 205 and 30 <= prof[1] <= 150 and prof[2] is None and prof[3] == 34, prof)
            await pg.evaluate("showView('history')"); await pg.wait_for_timeout(300)
            ids = await pg.evaluate("store.get('sessions',[]).map(s=>s.id)")
            if ids:
                await pg.evaluate("id => openSession(id)", ids[0]); await pg.wait_for_timeout(500)
                await pg.evaluate("async id => { const s = await db.get('s.'+id); openReport(s, Core.summarize(s, S.profile)); }", ids[0]); await pg.wait_for_timeout(500)
            ok('backup con codice nascosto: non viene eseguito', await pg.evaluate("window.__hacked || 0") == 0, await pg.evaluate("window.__hacked||0"))
            ok('backup: sessione valida importata, quelle rotte scartate', ids == ['buona1'], ids)
            await pg.evaluate(SHEETS)
            # politica di sicurezza della pagina: gli script non previsti sono bloccati
            await pg.evaluate("const d=document.createElement('div'); d.innerHTML='<img src=\"data:,\" onerror=\"window.__hacked=9\">'; document.body.append(d); const s=document.createElement('script'); s.textContent='window.__hacked=8'; document.body.append(s); 0"); await pg.wait_for_timeout(400)
            ok('la pagina blocca gli script estranei', await pg.evaluate("window.__hacked || 0") == 0, await pg.evaluate("window.__hacked||0"))
            r = await pg.evaluate("""() => { const t=(x,f)=>{ try{ const w=Core.parseWorkoutFile(x,f); return w.blocks.length+' '+Math.round(Core.totalDur(Core.expand(w.blocks))/3600)+'h' }catch(e){ return 'ERR '+e.message } };
              return [t('{"name":"a","blocks":[{"t":"int","n":100000000,"d1":60,"p1":1,"d2":0,"p2":0}]}','a.json'), t('{"blocks":[{"t":"steady","d":1e12,"p":0.7}]}','a.json'), t('null','a.json'), t('{"blocks":[]}','a.json')] }""")
            ok('file con durate impossibili: rifiutati, l’app non si blocca', all(x.startswith('ERR') for x in r), r)
            r = await pg.evaluate("Core.parseWorkoutFile('<workout_file><name>Forza &amp; ritmo &#232;</name><workout><SteadyState Duration=\"300\" Power=\"0.7\"/><Cooldown Duration=\"300\" PowerLow=\"0.4\" PowerHigh=\"0.7\"/></workout></workout_file>','a.zwo')")
            ok('nomi con caratteri speciali letti bene', r['name'] == 'Forza & ritmo è', r['name'])
            ok('defaticamento sempre a scendere', r['blocks'][1]['p0'] == 0.7 and r['blocks'][1]['p1'] == 0.4, r['blocks'][1])
            ok('nessun errore JS (sicurezza)', not pg.errs, pg.errs); await pg.context.close()
        async def sez4():
            # ---------- 4. voce ----------
            pg = await page(BLE)
            r = await pg.evaluate("typeof Core.sayText==='function' ? [Core.sayText('Ripetuta 1/4'), Core.sayText('3x10′ in Z2'), Core.sayText('Gradino 100 W'), Core.sayText('VO2max 30″')] : []")
            ok('nomi letti come si dicono', r == ['Ripetuta 1 di 4', '3 per 10 minuti in zona 2', 'Gradino 100 watt', 'Vu o due max 30 secondi'], r)
            r = await pg.evaluate("[...Core.expand([{t:'steady',d:300,p:.5},{t:'steady',d:10,p:1.35},{t:'steady',d:60,p:1.35},{t:'steady',d:300,p:.5}]).slice(1,3).map(Core.sayLabel), Core.sayLabel({label:'Tempo',d:180}), Core.sayLabel({label:'Soglia',d:300})]")
            ok('zone dette in modo chiaro: sprint e ritmo medio', r == ['Sprint', 'Anaerobico', 'Ritmo medio', 'Soglia'], r)
            r = await pg.evaluate('''(()=>{ const old=R.wk, c=R.cue, said=[], ss=window.speechSynthesis, sp=ss.speak; ss.speak=u=>said.push(u.text);
              const st=(label,d,a)=>({label,d,a,b:a,abs:true}); busyUntil=0;
              announceStep(st('Sprint',10,219),{i:1,tIn:0,left:10}); announceStep(st('Tempo',180,135),{i:2,tIn:0,left:180}); announceStep(st('Riscaldamento',60,118),{i:3,tIn:0,left:60}); ss.speak=sp; return said; })()''')
            ok('annunci: «Sprint!», «Ritmo medio», «un minuto»', r == ['Sprint! 219 watt.', 'Ritmo medio. 135 watt, per 3 minuti.', 'Riscaldamento. 118 watt, per un minuto.'], r)
            await pg.evaluate("R.mode='erg'; connectTrainer(); 0"); await pg.wait_for_timeout(1000)
            await pg.evaluate("R.wk={id:'t',name:'T',steps:Core.expand([{t:'steady',d:60,p:.7,cad:90},{t:'int',n:2,d1:700,p1:.9,d2:60,p2:.5},{t:'ramp',d:300,p0:.6,p1:.4,label:'Defaticamento'}])}; 0")
            await pg.click('#bStart'); await pg.wait_for_timeout(1500)
            said = lambda: pg.evaluate("window.__said.filter(t=>t.trim())")
            s = await said(); ok('primo blocco: dice anche la cadenza', any('Cadenza 90' in t for t in s), s)
            jump = lambda sec: pg.evaluate("s => { window.__said.length=0; busyUntil=0; R.sec=s; R.ms=s*1000+500; R.resume=null; }", sec)
            await jump(59); await pg.wait_for_timeout(1800); s = await said()
            ok('ripetute: «1 di 2», non «1/2»', any('Ripetuta 1 di 2' in t for t in s), s)
            await jump(60+349); await pg.wait_for_timeout(2500); s = await said()
            ok('metà di un blocco lungo', any(t.startswith('Metà blocco') for t in s), s)
            await jump(60+638); await pg.wait_for_timeout(3000); s = await said()
            ok('ultimo minuto di un blocco duro', 'Ultimo minuto.' in s, s)
            await jump(60+760+700); await pg.wait_for_timeout(300); await jump(1579); await pg.wait_for_timeout(1800); s = await said()
            ok('defaticamento: «a scendere», non «in salita»', any('A scendere da 123 a 82 watt' in t for t in s) and not any('In salita' in t for t in s), s)
            await jump(200); await pg.wait_for_timeout(1300); await pg.evaluate("window.__said.length=0; __drop(); 0"); await pg.wait_for_timeout(500); s = await said()
            ok('rullo perso: lo dice', any('Rullo scollegato' in t for t in s), s)
            await pg.wait_for_timeout(2200); s = await said()
            ok('rullo tornato: lo dice', any('Rullo ricollegato' in t for t in s), s)
            await jump(300); await pg.evaluate("__spd=3; 0")
            await pg.evaluate("S.trainer.cb = Object.assign({}, trainerCb, {data: r => trainerCb.data(Object.assign({}, r, {power: 20}))}); 0"); await pg.wait_for_timeout(4500); s = await said()
            ok('pedalata ferma: lo dice', any('Resistenza abbassata' in t for t in s), s)
            # interruttore della voce nella schermata di allenamento
            ok('pulsante voce presente durante l’allenamento', await pg.locator('#bVoice').is_visible() if await pg.locator('#bVoice').count() else False)
            if await pg.locator('#bVoice').count():
                await pg.click('#bVoice'); ok('un tocco spegne la voce (e lo ricorda)', await pg.evaluate("[S.profile.voice, store.get('profile').voice, say('prova','high')]") == [False, False, False])
                await pg.click('#bVoice'); ok('un altro la riaccende', await pg.evaluate("S.profile.voice") is True)
            ok('nessun errore JS (voce)', not pg.errs, pg.errs); await pg.context.close()
            # la voce del browser che si blocca su «sta parlando» non deve ammutolire l'app per sempre
            pg = await page("""window.__c=0; (()=>{ let sp=true; Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{get speaking(){return sp}, pending:false, speak:u=>window.__said.push(u.text), cancel(){window.__c++; sp=false}, getVoices:()=>[]}}); })();""")
            r = await pg.evaluate("(async()=>{ busyUntil = performance.now()-20000; const a = say('frase normale'); await sleep(400); return [a, window.__said.join('|')]; })()")
            ok('voce bloccata: si sblocca da sola', r[0] is True and 'frase normale' in r[1], r)
            await pg.context.close()
        async def sez5():
            # ---------- 5. comandi ----------
            pg = await page()
            await pg.evaluate("connectDemo(); loadWorkout('p-ss'); 0"); await pg.wait_for_timeout(300); await pg.click('#bStart'); await pg.wait_for_timeout(2300)
            a = await pg.evaluate("R.sec"); await pg.click('#bSkip'); await pg.wait_for_timeout(400)
            ok('Salta: passa al blocco dopo', await pg.evaluate("curLoc().i") == 1)
            ok('Salta: si può annullare', await pg.locator('#toast button').count() == 1)
            ok('...e l’avviso non copre Pausa, Salta e Termina', await pg.evaluate("document.querySelector('#toast').getBoundingClientRect().bottom <= $('bPause').getBoundingClientRect().top"))
            if await pg.locator('#toast button').count():
                await pg.click('#toast button'); await pg.wait_for_timeout(300)
                r = await pg.evaluate("[curLoc().i, R.sec, R.events.filter(e=>e.k==='skip').length]")
                ok('annullato: torna al punto di prima, senza lasciare traccia nel report', r[0] == 0 and a <= r[1] <= a+3 and r[2] == 0, [a, r])
            # tasto tenuto premuto
            box = await pg.locator('[data-erg="5"]').bounding_box()
            await pg.mouse.move(box['x']+box['width']/2, box['y']+box['height']/2); await pg.mouse.down(); await pg.wait_for_timeout(1300); await pg.mouse.up(); await pg.wait_for_timeout(100)
            v = await pg.evaluate("R.offset"); ok('+5 tenuto premuto: continua a salire', v >= 20, v)
            await pg.wait_for_timeout(500); ok('...e si ferma quando lasci', await pg.evaluate("R.offset") == v)
            await pg.click('[data-erg="5"]'); ok('tocco singolo: +5 esatto', await pg.evaluate("R.offset") == v+5, await pg.evaluate("R.offset"))
            await pg.keyboard.press('Space'); await pg.wait_for_timeout(200)
            ok('Spazio dopo un clic su +5: mette in pausa, non ripreme +5', await pg.evaluate("[R.state, R.offset]") == ['paused', v+5], await pg.evaluate("[R.state, R.offset]"))
            await pg.keyboard.press('Space'); await pg.keyboard.press('m'); ok('tasto M: voce spenta', await pg.evaluate("S.profile.voice") is False)
            await pg.evaluate("cadSheet()"); await pg.wait_for_timeout(200); await pg.keyboard.press('Escape'); ok('Esc chiude la finestra aperta', await pg.locator('.sheet-wrap').count() == 0)
            # cambio modalità con la protezione attiva: niente avviso vecchio
            await pg.evaluate("R.rescue=true; R.rescueWhy='slow'; R.banner={text:'Cadenza troppo bassa',kind:'warn',rescue:true}; 0"); await pg.click('#modeSeg button[data-mode="sim"]'); await pg.wait_for_timeout(300)
            ok('passando a Pendenza la protezione ERG si azzera', await pg.evaluate("[R.rescue, R.banner]") == [False, None], await pg.evaluate("[R.rescue, R.banner]"))
            # intensità dell'allenamento precedente
            await pg.click('#modeSeg button[data-mode="erg"]'); await pg.click('[data-int="-5"]'); await pg.click('[data-int="-5"]')
            await pg.evaluate("resetRide(); 0"); ok('allenamento nuovo: intensità di nuovo al 100%', await pg.evaluate("R.intensity") == 100)
            # taratura chiusa a metà: niente bip dopo
            await pg.wait_for_timeout(600); await pg.evaluate("window.__beeps=0; const o=beep; beep=function(){ window.__beeps++; }; cadSheet(); 0"); await pg.wait_for_timeout(300)
            await pg.click('#cCal'); await pg.click('#cGo'); n = await pg.evaluate("__beeps"); await pg.click('.sheet-x'); await pg.evaluate("window.__si=0; 0"); await pg.wait_for_timeout(31500)
            ok('taratura chiusa a metà: si ferma davvero', await pg.evaluate("__beeps") == n, [n, await pg.evaluate("__beeps")])
            ok('nessun errore JS (comandi)', not pg.errs, pg.errs); await pg.context.close()
            # telefono stretto: la barra in alto non esce dallo schermo
            pg = await page(viewport={'width': 340, 'height': 640})
            await pg.evaluate("connectDemo(); R.ergW=150; 0"); await pg.click('#bStart'); await pg.evaluate("R.sec=3700; R.ms=3700500; 0"); await pg.wait_for_timeout(1300)
            ok('schermo stretto (340 px): niente fuori bordo', await pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), await pg.evaluate("[document.documentElement.scrollWidth, innerWidth]"))
            await pg.context.close()
        async def sez6():
            # ---------- 6. dati simulati e coda di Strava ----------
            pg = await page("localStorage.setItem('rl.strava.cfg', JSON.stringify({workerUrl:'https://finto.example', clientId:'1'})); localStorage.setItem('rl.strava', JSON.stringify({access:'a',refresh:'r',exp:9e9,name:'x',auto:true}));")
            sent = []
            async def up(route):
                b_ = route.request.post_data_buffer or b''
                bad = b'rullo-cattiva' in b_
                sent.append('cattiva' if bad else 'buona' if b'rullo-buona' in b_ else 'altra')
                await route.fulfill(status=400 if bad else 200, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*'}, content_type='application/json', body='{"message":"file non accettato"}' if bad else '{"id":7,"activity_id":70}')
            await pg.context.route('https://finto.example/**', up)
            await pg.evaluate("connectDemo(); 0"); await pg.wait_for_timeout(200); await pg.click('#bStart')
            await pg.evaluate("for(let i=0;i<130;i++){ onSecond(); R.ms+=1000; R.sec++; } saveRide()"); await pg.wait_for_timeout(900)
            r = await pg.evaluate("[store.get('sessions',[])[0].demo, store.get('strava.q',[]).length]")
            ok('allenamento in demo: segnato come demo, non va a Strava', r == [1, 0] and not sent, [r, sent])
            ok('...e la scheda lo dice', 'dati sono simulati' in await pg.inner_text('.sheet'))
            await pg.evaluate("""(async()=>{ for (const id of ['cattiva','buona']) { const n=200, f=v=>Array(n).fill(v); await persistSession({id, start:Date.now()-1e6, name:id, ftp:200, steps:null, events:[],
              data:{t:[...Array(n).keys()],p:f(150),c:f(88),h:f(120),v:f(30),d:f(10),g:f(null),st:f(null)}}); Strava.enqueue(id); } await Strava.sync(); })()"""); await pg.wait_for_timeout(500)
            ok('Strava rifiuta un file: quello dopo parte lo stesso', 'buona' in sent and await pg.evaluate("store.get('strava.q',[])") == ['cattiva'], [sent, await pg.evaluate("store.get('strava.q',[])")])
            await pg.evaluate(SHEETS)
            # test FTP: fermato nel riscaldamento non dà una FTP; interrotto non si continua
            await pg.evaluate("resetRide(); loadWorkout('p-ramp'); 0"); await pg.wait_for_timeout(1300); await pg.click('#rtGo'); await pg.wait_for_timeout(300)
            await pg.evaluate("for(let i=0;i<90;i++){ onSecond(); R.ms+=1000; R.sec++; } autosave(); 0")
            ok('test FTP interrotto: niente «Continua»', await pg.evaluate("canContinue(liveDraft())") is False)
            await pg.evaluate("saveRide()"); await pg.wait_for_timeout(700)
            r = await pg.evaluate("db.get('s.'+store.get('sessions',[]).find(s=>s.name.includes('Test')).id).then(s=>s.rampFtp)")
            ok('test FTP fermato nel riscaldamento: nessuna FTP inventata', r is None, r)
            ok('nessun errore JS (demo e Strava)', not pg.errs, pg.errs); await pg.context.close()

        async def run(f):
            try: await f()
            except Exception as e: ok(f'{f.__name__} completata', False, e)
        await asyncio.gather(*(run(f) for f in (sez1, sez2, sez3, sez4, sez5, sez6)))
        await b.close()

asyncio.run(main())
