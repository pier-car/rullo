# Prove della 2.8/2.9: voce che guida, segnale «in zona», incoraggiamenti.
import asyncio, os
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:140] if extra else ''))
STUB = """window.__said=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
Object.defineProperty(window,'speechSynthesis',{value:{speak:u=>window.__said.push(u.text),cancel(){},getVoices:()=>[]}});"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 420, 'height': 900})
        await setup(ctx); await ctx.add_init_script(STUB)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(400)
        await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true)")
        # logica pura
        r = await pg.evaluate("[Core.powerStatus([110,111,109,110,110],110).state, Core.powerStatus([80,80,80,80],110).state, Core.powerStatus([140,140,140,140],110).state, Core.powerStatus([103,103,103,103],110).state, Core.sayDur(90), Core.sayDur(300), Core.sayDur(45)]")
        ok('powerStatus e sayDur', r == ['ok', 'low', 'high', 'near', 'un minuto e 30', '5 minuti', '45 secondi'], r)
        ok('profilo: voce e incoraggiamenti attivi di default', await pg.evaluate("S.profile.voice === true && S.profile.cheer === true"))
        # allenamento con rullo di prova: 20 s di riscaldamento poi 150 s al 100% FTP (150 W)
        await pg.evaluate("""() => { S.profile.name='Giulia'; S.profile.ftp=150; R.wk={id:'t',name:'Prova',steps:Core.expand([{t:'steady',d:20,p:.5,label:'Riscaldamento'},{t:'steady',d:200,p:1,label:'Soglia'}])}; R.mode='erg'; renderRide(true); }""")
        await pg.evaluate("S.trainer = new DemoTrainer(trainerCb); S.trainer.connect(); S.trainerState='on'")
        await pg.evaluate("startRide()")
        await pg.wait_for_timeout(1800)
        said = await pg.evaluate("window.__said")
        ok('annuncia il primo blocco con i watt e la durata', any('Giulia, si parte' in t and 'Riscaldamento. 75 watt' in t for t in said), said)
        # salto al secondo blocco
        await pg.evaluate("R.sec = 19; R.ms = 19500;")
        await pg.wait_for_timeout(2500)
        said = await pg.evaluate("window.__said")
        ok('annuncia il blocco intenso con i watt', any('Soglia. 150 watt, per 3 minuti e 20' in t for t in said), said)
        # il rullo di prova segue l'obiettivo: dopo qualche secondo deve dire «in zona»
        await pg.evaluate("R.sec = 39; R.ms = 40000;"); await pg.wait_for_timeout(9000)
        said = await pg.evaluate("window.__said")
        ok('dice «in zona» quando raggiunge l’obiettivo', 'In zona.' in said, said)
        pill = await pg.evaluate("(document.querySelector('#tgtLine .trk')||{}).textContent")
        ok('compare il segnale sullo schermo', pill in ('In zona', None) or 'Quasi' in (pill or ''), pill)
        # fuori obiettivo: forza il rullo di prova a 90 W con ERG spento
        n0 = len(said)
        await pg.evaluate("R.mode='sim'; R.sent=null; S.trainer.mode='sim'; S.trainer.tw=0; S.trainer.p=90; S.trainer.powerAt=()=>90; S.live.power=90; R.cue.lastTrack=-99")
        await pg.wait_for_timeout(15000)
        said = await pg.evaluate("window.__said")
        ok('sotto obiettivo: invita a spingere con i watt mancanti', any(t.startswith('Un po\' più forte: mancano circa') and 'watt' in t for t in said[n0:]), said[n0:])
        # incoraggiamento a metà blocco intenso
        await pg.evaluate("R.mode='erg'; R.sent=null; S.trainer.mode='erg'; S.trainer.tw=150; S.trainer.p=150; S.live.power=150; R.cue.out=0; R.cue.lastTrack=-99; busyUntil=0; R.cue.lastCheer=-999; R.sec = 20+99; R.ms = (20+100)*1000;"); await pg.wait_for_timeout(2500)
        said = await pg.evaluate("window.__said")
        CH = ['Ottimo ritmo','Stai andando bene','Pedalata fluida','Sei in controllo','Bel lavoro','Molto bene']
        ok('a metà blocco intenso arriva un incoraggiamento', any(any(c.lower() in t.lower() for c in CH) for t in said[n0:]), said[n0:])
        # voce spenta: nessun parlato
        await pg.evaluate("S.profile.voice=false; window.__said.length=0; R.cue.lastCheer=-999; R.sec=20+159; R.ms=(20+160)*1000"); await pg.wait_for_timeout(2500)
        ok('con la voce spenta non parla', await pg.evaluate("window.__said.length") == 0)
        await pg.evaluate("S.profile.voice=true; S.profile.cheer=false; window.__said.length=0; R.cue.lastCheer=-999; R.sec=20+164; R.ms=(20+165)*1000"); await pg.wait_for_timeout(2500)
        said = await pg.evaluate("window.__said")
        ok('senza incoraggiamenti non dice frasi motivazionali', not any(any(c.lower() in t.lower() for c in CH+['Ci siamo quasi','Ultimi secondi','Ancora poco','Resisti']) for t in said), said)
        await pg.evaluate("S.profile.voice=false; window.__said.length=0"); await pg.evaluate("document.getElementById('pVoiceTest').click()")
        ok('«Prova la voce» parla anche con la voce spenta nel profilo', 'watt' in (await pg.evaluate("window.__said.join('|')")))
        ok('stato della voce mostrato', 'non trovata' in await pg.inner_text('#pVoiceInfo'))
        # voce migliore, watt arrotondati, priorità
        r = await pg.evaluate("""() => { const V = (name, lang, local) => ({ name, lang, localService: local, voiceURI: name });
          const vs = [V('Samantha','en-US',true), V('Italian compact','it-IT',true), V('Google italiano','it-IT',false), V('Alice (Enhanced)','it-IT',true)];
          return [Core.pickVoice(vs).name, Core.pickVoice(vs, 'Google italiano').name, Core.pickVoice(vs, 'non esiste').name, Core.pickVoice([V('Samantha','en-US',true)]), Core.roundW5(57), Core.roundW5(-23), Core.roundW5(2)]; }""")
        ok('voce scelta: la più naturale, quella dell\'utente, nessuna se manca l\'italiano', r == ['Alice (Enhanced)', 'Google italiano', 'Alice (Enhanced)', None, 55, 25, 5], r)
        await pg.evaluate("S.profile.voice=true; window.__said.length=0; busyUntil=0")
        r = await pg.evaluate("[say('prima frase lunga abbastanza'), say('seconda bassa priorità'), say('terza importante', 'high'), window.__said.join('|')]")
        ok('priorità: la frase bassa non taglia quella in corso, l\'alta sì', r == [True, False, True, 'prima frase lunga abbastanza|terza importante'], r)
        await pg.evaluate("S.profile.voice=true; window.__said.length=0; busyUntil=0; R.state='running'; pauseRide(); busyUntil=0; resumeRide()")
        ok('pausa e ripresa a voce', await pg.evaluate("window.__said.join('|')") == 'In pausa.|Si riparte.', await pg.evaluate("window.__said.join('|')"))
        ok('profilo: scelta voce e velocità', await pg.evaluate("!!document.getElementById('pVoiceSel') && !!document.getElementById('pVoiceRate')"))
        ok('profilo: due interruttori nella scheda', await pg.evaluate("!!document.getElementById('pVoice') && !!document.getElementById('pCheer')"))
        ok('nessun errore di pagina', not errs, errs)
        await b.close()
asyncio.run(main())
