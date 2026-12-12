# Prove della 2.7: "Manda al coach" e avviso cardio.
import asyncio, json, subprocess, os, re, hashlib, urllib.parse
from playwright.async_api import async_playwright
from fontroute import setup

HERE = os.path.dirname(os.path.abspath(__file__))
GOLDEN_FIT = '9e6f618a1103e4850b06a4a5f1b45038f7b152023c1b2d4096d029c89c36e461'   # sha256 del .FIT della sessione sintetica, identico a quello della 2.5
def synth(kind=''):
    return json.loads(subprocess.run(['node', os.path.join(HERE, 'synth.js'), kind], capture_output=True, text=True, check=True).stdout)
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:140] if extra else ''))
BASE = open(os.path.join(HERE, 'bletest.py'), encoding='utf-8').read().split('MOCK = r"""')[1].split('"""')[0]
MOCK = BASE.replace("Object.defineProperty(navigator,'bluetooth',{value:{ requestDevice: async()=>device }});", """
  const hrCh=new EventTarget(); hrCh.startNotifications=async()=>hrCh; let hrOn=false, bpm=118;
  const watch=new EventTarget(); watch.name='COROS PACE 3 A1B2';
  watch.gatt={ connect: async()=>{ hrOn=true; return { getPrimaryService: async u=>{ if(u===0x180D) return { getCharacteristic: async()=>hrCh }; throw new Error('no svc'); } }; }, disconnect(){ hrOn=false; watch.dispatchEvent(new Event('gattserverdisconnected')); } };
  setInterval(()=>{ if(!hrOn) return; hrCh.value=new DataView(new Uint8Array([0x10,bpm,0x20,0x03]).buffer); hrCh.dispatchEvent(new Event('characteristicvaluechanged')); },1000);
  Object.defineProperty(navigator,'bluetooth',{value:{ requestDevice: async(o)=>{ const wantsHr=o.filters.length===1 && o.filters[0].services[0]===0x180D; return wantsHr ? watch : device; } }});""")
assert MOCK != BASE
CLEAN = "document.querySelectorAll('.sheet-wrap').forEach(e=>e.remove())"

async def boot(ctx, init=True):
    pg = await ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(400)
    await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); showView('history')")
    return pg, errs
async def open_sess(pg, sess, just=False):
    await pg.evaluate(CLEAN)
    await pg.evaluate("async ([s, j]) => { await persistSession(s); renderHistory(); await openSession(s.id, j); }", [sess, just]); await pg.wait_for_selector('#shCoach')

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 900, 'height': 1000}, color_scheme='dark', timezone_id='UTC', accept_downloads=True)
        await setup(ctx); await ctx.add_init_script(MOCK)
        pg, errs = await boot(ctx)
        s1 = synth('eventi'); s1['id'] = 's-uno'

        # ---- pulsante nel dettaglio e a fine allenamento
        await open_sess(pg, s1)
        ok('dettaglio: «Manda al coach» è il primo pulsante di Condividi', await pg.evaluate("(() => { const b = document.querySelector('#shCoach'); return b.classList.contains('primary') && b.compareDocumentPosition(document.querySelector('#shFit')) & Node.DOCUMENT_POSITION_FOLLOWING })()"))
        ok('dettaglio: nessun riquadro «a fine allenamento» se non appena salvato', await pg.locator('#shCoach2').count() == 0)
        await open_sess(pg, s1, True)
        ok('fine allenamento: compare anche il riquadro con «Manda al coach»', await pg.locator('#shCoach2').count() == 1)
        await pg.click('#shCoach2'); await pg.wait_for_selector('#cbSave')
        ok('dal riquadro di fine allenamento si apre la guida', 'Manda al coach' in await pg.inner_text('.sheet-wrap:last-child h2'))
        await pg.evaluate(CLEAN)

        # ---- la finestra: tre passaggi, indirizzi, testi
        await open_sess(pg, s1); await pg.click('#shCoach'); await pg.wait_for_selector('#cbSave')
        # dalla 2.12 sopra c'è anche la strada Strava (ol.st-strava): qui si controlla la lista COROS
        steps = await pg.locator('.sheet-wrap:last-child ol.steps:not(.st-strava) > li').all_inner_texts()
        ok('finestra: tre passaggi numerati', len(steps) == 3 and steps[0].startswith('Salva il file') and steps[1].startswith('Caricalo su COROS') and steps[2].startswith('Controlla su CoachPeaking'), [x[:25] for x in steps])
        for sel, url in [('#cbCoros', 'https://t.coros.com/'), ('#cbCp', 'https://www.coachpeaking.com/')]:
            at = await pg.eval_on_selector(sel, "a => [a.href, a.target, a.rel]")
            ok(f'link {sel}: indirizzo e nuova scheda', at == [url, '_blank', 'noopener'], at)
        sheet_txt = await pg.inner_text('.sheet-wrap:last-child')
        ok('testi: «Importa attività», «Dovrebbe/dovrebbe comparire», «Se non compare»', 'Importa attività' in sheet_txt and 'dovrebbe comparire' in sheet_txt and 'Se non compare' in sheet_txt and 'non può sapere se il file è arrivato' in sheet_txt)
        ok('testi: nessuna promessa né riferimenti a strumenti', not re.search(r'successo|garantit|claude|\bAI\b|generat', sheet_txt, re.I))
        ok('COACH_LINKS definito in cima all’app', await pg.evaluate("COACH_LINKS.corosHub === 'https://t.coros.com/' && COACH_LINKS.coachPeaking === 'https://www.coachpeaking.com/'"))

        # ---- passo 1: salva il file = stesso .FIT di sempre (stessi byte)
        async with pg.expect_download() as d1: await pg.click('#cbSave')
        dl1 = await d1.value; h1 = hashlib.sha256(open(await dl1.path(), 'rb').read()).hexdigest()
        await pg.evaluate(CLEAN); await open_sess(pg, s1)
        async with pg.expect_download() as d2: await pg.click('#shFit')
        h2 = hashlib.sha256(open(await (await d2.value).path(), 'rb').read()).hexdigest()
        ok('passo 1: il file è lo stesso di «File .FIT»', h1 == h2 and dl1.suggested_filename.endswith('.fit'), dl1.suggested_filename)
        ok('il file .FIT è identico a quello della 2.5 (stessi byte)', h1 == GOLDEN_FIT, h1[:16])

        # ---- segna come caricato -> etichetta nello Storico
        await pg.click('#shCoach'); await pg.wait_for_selector('#cbMarkCoros'); await pg.click('#cbMarkCoros'); await pg.wait_for_timeout(300)
        cs = await pg.evaluate("async () => (await db.get('s.s-uno')).coachSent")
        ok('«Segna come caricato» salva sess.coachSent', cs and cs['via'] == 'coros' and abs(cs['at'] - __import__('time').time() * 1000) < 60000, cs)
        ok('il segno è descritto come messo da lei', 'Segnato da te come caricato su COROS' in await pg.inner_text('#cbState'))
        await pg.evaluate(CLEAN); await pg.evaluate("showView('history')")
        ok('Storico: etichetta «Al coach»', (await pg.locator('.card.sess .tag', has_text='Al coach').count()) == 1)

        # ---- backup e ripristino
        await pg.evaluate("showView('profile')")
        async with pg.expect_download() as db_ : await pg.click('#pExport')
        bk = await db_.value; bkpath = os.path.join(HERE, 'backup_prova27.json'); await bk.save_as(bkpath)
        saved = json.load(open(bkpath))
        ok('backup: contiene coachSent', saved['sessions'][0]['coachSent']['via'] == 'coros')
        await pg.evaluate("async () => { await db.del('s.s-uno'); store.set('sessions', []); renderHistory(); }")
        pg.once('dialog', lambda dlg: asyncio.ensure_future(dlg.accept()))
        await pg.set_input_files('#pImport', bkpath); await pg.wait_for_timeout(800)
        ok('ripristino: coachSent ed etichetta tornano', await pg.evaluate("async () => !!(await db.get('s.s-uno')).coachSent && store.get('sessions', [])[0].sent === 1"))
        os.remove(bkpath)

        # ---- strada B su computer: con email -> mailto
        await pg.evaluate("S.profile.coachEmail = 'coach@esempio.it'; store.set('profile', S.profile); document.addEventListener('click', e => { const a = e.target.closest('a'); if (a && a.href.startsWith('mailto:')) { window.__mailto = a.href; e.preventDefault(); } }, true)")
        await pg.evaluate(CLEAN); await open_sess(pg, s1); await pg.click('#shCoach'); await pg.wait_for_selector('#cbDirect')
        async with pg.expect_download() as d3: await pg.click('#cbDirect')
        await d3.value; await pg.wait_for_timeout(300)
        mt = await pg.evaluate("window.__mailto")
        u = urllib.parse.urlparse(mt); q = urllib.parse.parse_qs(u.query)
        ok('strada B: mailto all’indirizzo del coach', u.path == 'coach@esempio.it', mt[:60])
        ok('strada B: oggetto con nome e data', q['subject'][0].startswith('Allenamento Coach sprint del '), q['subject'])
        ok('strada B: testo = messaggio per il coach (riga Sprint ×12)', 'Sprint 10″ ×12' in q['body'][0] and q['body'][0].startswith('🚴 Coach sprint'), q['body'][0][:60])
        ok('strada B: nota «Allega il file salvato»', 'Allega il file salvato' in await pg.inner_text('#toast'))
        await pg.click('#cbMarkDirect'); await pg.wait_for_timeout(300)
        ok('«Segna come inviato» salva via=diretto', await pg.evaluate("async () => (await db.get('s.s-uno')).coachSent.via") == 'diretto')
        await pg.click('#cbUndo'); await pg.wait_for_timeout(300)
        ok('«Togli il segno» lo rimuove (anche dallo Storico)', await pg.evaluate("async () => !(await db.get('s.s-uno')).coachSent && !store.get('sessions', [])[0].sent"))

        # ---- strada B senza email: la chiede
        await pg.evaluate("S.profile.coachEmail = ''; store.set('profile', S.profile); window.__mailto = null")
        await pg.evaluate(CLEAN); await open_sess(pg, s1); await pg.click('#shCoach'); await pg.wait_for_selector('#cbDirect'); await pg.click('#cbDirect'); await pg.wait_for_timeout(300)
        ok('senza email: chiede l’indirizzo e non apre nulla', await pg.is_visible('#cbMail') and await pg.evaluate("window.__mailto") is None)
        await pg.fill('#cbMail', 'sbagliata'); await pg.click('#cbMailGo'); await pg.wait_for_timeout(200)
        ok('email non valida: rifiutata', await pg.is_visible('#cbMail') and await pg.evaluate("S.profile.coachEmail") == '')
        await pg.fill('#cbMail', 'coach@esempio.it')
        async with pg.expect_download() as d4: await pg.click('#cbMailGo')
        await d4.value; await pg.wait_for_timeout(300)
        ok('email valida: salvata nel Profilo e bozza aperta', await pg.evaluate("S.profile.coachEmail") == 'coach@esempio.it' and (await pg.evaluate("window.__mailto") or '').startswith('mailto:coach@esempio.it'))
        await pg.evaluate("showView('profile')")
        ok('Profilo: campo «Email del coach»', await pg.input_value('#pCoachMail') == 'coach@esempio.it')

        # ---- sessione vecchia: senza il campo nuovo
        s_old = synth('vecchia'); s_old['id'] = 's-old'; await open_sess(pg, s_old)
        await pg.click('#shCoach'); await pg.wait_for_selector('#cbMarkCoros')
        ok('sessione vecchia: si apre, nessun segno', await pg.inner_text('#cbState') == '')
        await pg.evaluate(CLEAN); await pg.evaluate("showView('history')")
        ok('sessione vecchia: nessuna etichetta «Al coach»', await pg.locator('.card.sess[data-id="s-old"] .tag').count() == 0)

        # ---- strada B su telefono: condivisione di sistema con file e testo
        ctx2 = await b.new_context(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True, timezone_id='UTC', accept_downloads=True)
        await setup(ctx2)
        await ctx2.add_init_script("window.__shared = null; navigator.canShare = d => !!(d && d.files && d.files.length); navigator.share = async d => { window.__shared = { n: d.files.map(f => f.name), size: d.files[0].size, text: d.text, title: d.title }; };")
        pg2, errs2 = await boot(ctx2)
        await open_sess(pg2, s1); await pg2.click('#shCoach'); await pg2.wait_for_selector('#cbDirect'); await pg2.click('#cbDirect'); await pg2.wait_for_timeout(400)
        sh = await pg2.evaluate("window.__shared")
        ok('telefono: condivisione di sistema con il file e il testo, senza chiedere l’email', sh and sh['n'][0].endswith('.fit') and sh['size'] > 500 and 'Sprint 10″ ×12' in sh['text'] and not await pg2.is_visible('#cbMail'), sh and sh['n'])
        await ctx2.close()

        # ---- avviso cardio
        pg3, errs3 = await boot(ctx)
        await pg3.evaluate("showView('ride'); store.set('hrOnce', true)")
        await pg3.click('#devTrainer'); await pg3.wait_for_timeout(1200)
        async def ask():
            await pg3.click('#bStart'); await pg3.wait_for_timeout(400)
            return await pg3.locator('.sheet h2', has_text='Il cardio non è collegato').count() == 1
        asked = await ask()
        txt = await pg3.inner_text('.sheet') if asked else ''
        ok('cardio: l’avviso compare senza cardio e non fa partire', asked and await pg3.evaluate("R.state") == 'idle', txt[:80])
        ok('cardio: testo con «Trasmetti FC»', 'nel file e nel report del coach non ci sarà la frequenza' in txt and 'Sulla COROS attiva Trasmetti FC.' in txt)
        await pg3.click('#hwGo'); await pg3.wait_for_timeout(500)
        ok('cardio: «Parti lo stesso» avvia', await pg3.evaluate("R.state") == 'running' and await pg3.locator('.sheet h2', has_text='Il cardio').count() == 0)
        await pg3.wait_for_timeout(2500)
        ok('cardio: nessun avviso durante l’allenamento', await pg3.locator('.sheet-wrap').count() == 0)
        await pg3.evaluate("R.state = 'idle'; resetRide()"); await pg3.wait_for_timeout(200)
        ok('cardio: una volta per allenamento, poi di nuovo al successivo', await ask())
        await pg3.click('#hwConn'); await pg3.wait_for_timeout(2500)
        ok('cardio: «Collega il cardio» apre il flusso esistente (collega il COROS)', await pg3.evaluate("S.hrState") == 'on', await pg3.evaluate("S.hrState"))
        await pg3.evaluate(CLEAN); await pg3.click('#bStart'); await pg3.wait_for_timeout(400)
        ok('cardio: con il cardio collegato non compare', await pg3.evaluate("R.state") == 'running' and await pg3.locator('.sheet h2', has_text='Il cardio').count() == 0)
        await pg3.evaluate("resetRide(); S.hr.disconnect(); S.hr = null; S.hrState = 'off'; S.live.hr = null"); await pg3.wait_for_timeout(200)
        asked = await ask()
        await pg3.click('#hwOff'); await pg3.wait_for_timeout(400)
        ok('cardio: «Non ricordarmelo» avvia e lo spegne', asked and await pg3.evaluate("R.state") == 'running' and await pg3.evaluate("S.profile.hrWarnOff"))
        await pg3.evaluate("resetRide()"); await pg3.click('#bStart'); await pg3.wait_for_timeout(300)
        ok('cardio: spento, non compare più', await pg3.evaluate("R.state") == 'running')
        await pg3.evaluate("resetRide(); showView('profile')")
        ok('cardio: nel Profilo l’opzione è attiva', await pg3.is_checked('#pHrWarn'))
        await pg3.uncheck('#pHrWarn'); await pg3.wait_for_timeout(200)
        ok('cardio: dal Profilo si riaccende', await pg3.evaluate("S.profile.hrWarnOff") == False)
        await pg3.evaluate("showView('ride'); store.set('hrOnce', false)")
        await pg3.click('#bStart'); await pg3.wait_for_timeout(300)
        ok('cardio: chi non ha mai usato il cardio non viene disturbata', await pg3.evaluate("R.state") == 'running')
        ok('nessun errore JS', not errs and not errs3 and not errs2, errs + errs2 + errs3)
        await b.close()
asyncio.run(main())
