# Prove della 2.16 (dai dati del test del 21/12 sul Van Rysel D100):
# ripartenza dolce in ERG dopo una pedalata ferma (anche con cadenza stimata), pausa con resistenza al minimo,
# test a rampa che non finisce per una fermata breve, nota ERG e cadenza in risalto, pendenza massima del D100,
# avviso «Sito desktop» su Android.
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:220] if extra else ''))
URL = 'http://localhost:8765/index.html'
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""
PREP = """document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true);
  S.profile.name='Alice'; S.profile.ftp=205; S.profile.weight=58; S.profile.cadRing=34; S.profile.cadK=null; S.profile.hrWarnOff=true; store.set('profile', S.profile);
  connectDemo(); S.trainer.tick = function(){ const cmd = R.sent && R.sent.k==='p' ? R.sent.v : 80;
    this.cb.data({ power: window.__pw != null ? window.__pw : cmd, speed: window.__spd != null ? window.__spd : 28 }); }; 0"""
sent = "R.sent && R.sent.v"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(500)
        await pg.evaluate(PREP)
        ok('versione 2.16 o successiva', tuple(map(int, (await pg.evaluate("APP_VERSION")).split('.'))) >= (2, 16))

        # --- ERG libero a 200 W
        await pg.evaluate("R.mode='erg'; R.ergW=200; 0"); await pg.click('#bStart'); await pg.wait_for_timeout(2500)
        ok('ERG: comando 200 W', await pg.evaluate(sent) == 200, await pg.evaluate(sent))
        note = await pg.inner_text('#ergNote')
        ok('nota ERG visibile', 'i watt li tiene il rullo, tu tieni la cadenza' in note, note)
        ok('cadenza in risalto in ERG', await pg.evaluate("$('mCadBox').classList.contains('key')"))
        ok('cadenza stimata in uso', await pg.evaluate("cadNow().src") == 'est')

        # --- ripetuta di forza: cadenza 39 stimata ma watt al comando → nessuna protezione
        await pg.evaluate("window.__spd=12; 0"); await pg.wait_for_timeout(4500)
        ok('forza a bassa cadenza (watt tenuti): niente protezione', await pg.evaluate("R.rescue") is False, await pg.evaluate("[cadNow().v, R.rescue]"))
        await pg.evaluate("window.__spd=28; 0"); await pg.wait_for_timeout(1500)

        # --- pedalata ferma (come al gradino da 200 W del 21/12)
        await pg.evaluate("window.__spd=3; window.__pw=30; 0"); await pg.wait_for_timeout(3200)
        st = await pg.evaluate("({r:R.rescue, why:R.rescueWhy, v:R.sent.v, b:R.banner && R.banner.text})")
        ok('ferma: protezione attiva entro 3 s', st['r'] is True and st['why'] == 'stop', st)
        ok('ferma: comando dimezzato (100 W)', st['v'] == 100, st['v'])
        ok('ferma: avviso «Pedalata ferma»', st['b'] and 'Pedalata ferma' in st['b'])
        ok('obiettivo mostrato: 100 W', '100 W' in await pg.inner_text('#tgtLine'))
        lg = await pg.evaluate("LOG.join('\\n')")
        ok('registro: protezione per pedalata ferma', 'protezione ERG attivata (pedalata ferma)' in lg)

        # --- ripartenza: i watt risalgono piano, niente colpo
        await pg.evaluate("window.__spd=28; window.__pw=null; 0"); await pg.wait_for_timeout(2600)
        st = await pg.evaluate("({r:R.rescue, res:!!R.resume, v:R.sent.v})")
        ok('ripartenza: protezione tolta, risalita in corso', st['r'] is False and st['res'] and 100 <= st['v'] < 200, st)
        await pg.wait_for_timeout(2000)
        mid = await pg.evaluate(sent)
        ok('risalita graduale (tra 100 e 200 W)', 110 < mid < 200, mid)
        ok('nota: «Si torna all’obiettivo»', 'Si torna all’obiettivo' in await pg.inner_text('#ergNote'))
        await pg.wait_for_timeout(8000)
        ok('dopo la risalita: di nuovo 200 W', await pg.evaluate(sent) == 200 and await pg.evaluate("R.resume") is None, await pg.evaluate(sent))

        # --- pausa: resistenza al minimo, poi risalita
        await pg.click('#bPause'); await pg.wait_for_timeout(1500)
        ok('pausa: comando 50 W', await pg.evaluate(sent) == 50, await pg.evaluate(sent))
        ok('pausa: nota «resistenza al minimo»', 'resistenza al minimo' in await pg.inner_text('#ergNote'))
        await pg.click('#bResume'); await pg.wait_for_timeout(2500)
        v = await pg.evaluate(sent)
        ok('ripresa: risale da 50 W', 50 <= v < 200, v)
        await pg.wait_for_timeout(8000)
        ok('ripresa: di nuovo 200 W', await pg.evaluate(sent) == 200, await pg.evaluate(sent))
        ev = await pg.evaluate("R.events.map(e=>e.k).join(',')")
        ok('eventi registrati: protezione on/off, pausa, ripresa', 'rescue,rescue' in ev and 'pause' in ev and 'resume' in ev, ev)

        # --- pendenza: il D100 arriva al 6%
        await pg.evaluate("S.trainer.name='VANRYSEL-HT-1f04'; R.mode='sim'; R.grade=8; 0"); await pg.wait_for_timeout(1300)
        ok('pendenza oltre il 6%: avviso del D100', 'il rullo arriva al 6%' in await pg.inner_text('#tgtLine'), await pg.inner_text('#tgtLine'))
        ok('pendenza: niente nota ERG', await pg.evaluate("$('ergNote').hidden") is True)
        await pg.evaluate("R.grade=3; 0"); await pg.wait_for_timeout(1300)
        ok('pendenza 3%: nessun avviso', 'arriva al' not in await pg.inner_text('#tgtLine'))
        await pg.evaluate("S.trainer.name='Demo'; R.grade=8; 0"); await pg.wait_for_timeout(1300)
        ok('altro rullo: nessun limite al 6%', 'arriva al' not in await pg.inner_text('#tgtLine'))
        ok('nessun errore JS', not errs, errs)
        await ctx.close()

        # --- test a rampa: una fermata breve non lo chiude, e alla ripartenza niente colpo
        ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(500); await pg.evaluate(PREP)
        await pg.evaluate("loadWorkout('p-ramp')"); await pg.wait_for_timeout(1500)
        await pg.click('#rtGo'); await pg.wait_for_timeout(800)
        await pg.evaluate("R.sec=640; R.ms=640500"); await pg.wait_for_timeout(2500)
        ok('rampa: gradino da 200 W', await pg.evaluate(sent) == 200, await pg.evaluate(sent))
        await pg.evaluate("window.__spd=3; window.__pw=30; 0"); await pg.wait_for_timeout(3200)
        ok('rampa ferma: watt abbassati', await pg.evaluate("R.rescue") is True and await pg.evaluate(sent) == 100, await pg.evaluate(sent))
        await pg.evaluate("window.__spd=28; window.__pw=null; 0"); await pg.wait_for_timeout(4000)
        ok('rampa: il test continua dopo la fermata', await pg.evaluate("R.rampFtp") is None and await pg.evaluate("R.state") == 'running')
        ok('rampa: risalita in corso', await pg.evaluate("R.rescue") is False and await pg.evaluate(sent) < 220)
        # cedimento vero: watt che non tengono per più di 8 s → fine del test
        await pg.evaluate("window.__spd=14; window.__pw=60; 0"); await pg.wait_for_timeout(12000)
        ok('rampa: cedimento vero → test finito', await pg.evaluate("R.rampFtp") is not None, await pg.evaluate("R.rampFtp"))
        ok('nessun errore JS (rampa)', not errs, errs)
        await ctx.close()

        # --- Chrome su Android con «Sito desktop»
        dm = dict(viewport={'width': 980, 'height': 2000}, screen={'width': 412, 'height': 915}, has_touch=True,
                  user_agent='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36')
        for name, opts, want in [('Sito desktop', dm, True),
                                 ('Android normale', dict(viewport={'width': 412, 'height': 915}, screen={'width': 412, 'height': 915}, has_touch=True, is_mobile=True,
                                   user_agent='Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36'), False),
                                 ('telefono simulato con intestazione Linux, pagina giusta', dict(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True), False),
                                 ('computer', dict(viewport={'width': 1280, 'height': 800}), False)]:
            ctx = await b.new_context(**opts); await setup(ctx)
            await ctx.add_init_script("localStorage.setItem('rl.welcomed','true'); localStorage.setItem('rl.connectedOnce','true')")
            pg = await ctx.new_page(); await pg.goto(URL); await pg.wait_for_timeout(2500)
            shown = await pg.evaluate("[...document.querySelectorAll('.sheet h2')].some(h=>h.textContent.includes('Sito desktop'))")
            ok(f'{name}: avviso «Sito desktop» {"mostrato" if want else "assente"}', shown == want, shown)
            if want:
                await pg.click('#dmOk'); await pg.reload(); await pg.wait_for_timeout(2500)
                again = await pg.evaluate("[...document.querySelectorAll('.sheet h2')].some(h=>h.textContent.includes('Sito desktop'))")
                ok('Sito desktop: dopo «Ho capito» non ricompare subito', not again)
            await ctx.close()
        await b.close()

asyncio.run(main())
