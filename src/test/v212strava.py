# Prove della 2.12: guida all'invio automatico Strava → CoachPeaking (servizio inserito dal Profilo, senza toccare il codice).
import asyncio, json, os
from playwright.async_api import async_playwright
from fontroute import setup
HERE = os.path.dirname(os.path.abspath(__file__))
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:180] if extra else ''))
W = 'https://rullo-strava.prova.workers.dev'
CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, OPTIONS'}
calls = []; st = {'cfg': 'ok'}
async def worker(route):
    r = route.request
    if r.method == 'OPTIONS': return await route.fulfill(status=204, headers=CORS)
    path = r.url.replace(W, '').split('?')[0]
    js = lambda o, s=200: route.fulfill(status=s, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps(o))
    calls.append(path)
    if path == '/config':
        if st['cfg'] == '403': return await js({'error': 'origine non consentita'}, 403)
        if st['cfg'] == 'down': return await route.abort('failed')
        return await js({'clientId': '777'})
    if path == '/token': return await js({'access_token': 'AT', 'refresh_token': 'RT', 'expires_at': 9999999999, 'athlete': {'firstname': 'Giulia', 'lastname': ''}})
    if path == '/upload': return await js({'id': 55, 'activity_id': None, 'error': None}, 201)
    if path == '/status': return await js({'id': 55, 'activity_id': 321, 'error': None})
    return await js({'error': 'nf'}, 404)
SESS = """(async()=>{ const n=400, t=[],p=[],c=[],h=[],v=[],d=[],g=[],s=[];
  for(let i=0;i<n;i++){t.push(i);p.push(120);c.push(85);h.push(null);v.push(7);d.push(i*7);g.push(0);s.push(0);}
  const sess={id:'%s',start:Date.now()-3600000,name:'Soglia',ftp:150,steps:null,rampFtp:null,data:{t,p,c,h,v,d,g,st:s}};
  await persistSession(sess); return sess.id; })()"""
CLEAN = "document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true)"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1100, 'height': 850}); await setup(ctx)
        await ctx.route(W + '/**', worker)
        auth = []
        async def strava(r): auth.append(r.request.url); await r.fulfill(status=200, body='strava')
        await ctx.route('https://www.strava.com/**', strava)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500); await pg.evaluate(CLEAN)
        await pg.evaluate("showView('profile')")
        ok('Profilo: guida visibile con tre passi', await pg.is_visible('#pStrava') and await pg.locator('#pStrava ol.st-guide > li').count() == 3)
        ok('passo 1 attivo, «Collega Strava» non ancora', await pg.is_visible('#stUrl') and await pg.locator('#stConnect').count() == 0)
        # indirizzo sbagliato
        await pg.fill('#stUrl', 'ftp://boh'); await pg.click('#stSet'); await pg.wait_for_timeout(300)
        ok('indirizzo non https: messaggio chiaro', 'https://' in await pg.inner_text('#stErr'), await pg.inner_text('#stErr'))
        st['cfg'] = '403'; await pg.fill('#stUrl', W); await pg.click('#stSet'); await pg.wait_for_timeout(600)
        ok('servizio che rifiuta l’app: spiega ALLOWED_ORIGIN', 'ALLOWED_ORIGIN' in await pg.inner_text('#stErr') and 'localhost:8765' in await pg.inner_text('#stErr'))
        st['cfg'] = 'down'; await pg.click('#stSet'); await pg.wait_for_timeout(600)
        ok('servizio irraggiungibile: «non risponde»', 'non risponde' in await pg.inner_text('#stErr'))
        # indirizzo giusto, anche senza https:// davanti e con / finale
        st['cfg'] = 'ok'; await pg.fill('#stUrl', W.replace('https://', '') + '/'); await pg.click('#stSet'); await pg.wait_for_timeout(700)
        cfg = await pg.evaluate("store.get('strava.cfg')")
        ok('servizio salvato con l’ID letto dal servizio', cfg == {'workerUrl': W, 'clientId': '777'}, cfg)
        ok('passo 1 spuntato, ora c’è «Collega Strava»', await pg.locator('#pStrava li.done').count() == 1 and await pg.is_visible('#stConnect'))
        # collega: va su Strava con l'ID giusto e il ritorno all'app
        await pg.click('#stConnect'); await pg.wait_for_timeout(800)
        u = auth[-1] if auth else ''
        ok('apre l’autorizzazione Strava con client_id=777 e scrittura attività', 'oauth/authorize' in u and 'client_id=777' in u and 'activity%3Awrite' in u and 'redirect_uri=http%3A%2F%2Flocalhost%3A8765%2F' in u, u)
        nonce = __import__('urllib.parse').parse.parse_qs(__import__('urllib.parse').parse.urlparse(u).query)['state'][0]
        await pg.goto(f'http://localhost:8765/index.html?state={nonce}&code=C0DE&scope=read,activity:write'); await pg.wait_for_timeout(1500)
        await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove())")
        ok('ritorno: account salvato', (await pg.evaluate("Strava.acct()") or {}).get('access') == 'AT')
        ok('ritorno: si apre il Profilo sulla guida, passo 2 spuntato', await pg.is_visible('#pStrava') and 'Strava collegato ✓' in await pg.inner_text('#pStrava') and 'Giulia' in await pg.inner_text('#pStrava'))
        ok('ritorno: indirizzo pulito', 'code=' not in pg.url, pg.url)
        await pg.check('#stCp'); await pg.wait_for_timeout(200)
        ok('passo 3 «Fatto»: «Tutto pronto»', 'Tutto pronto' in await pg.inner_text('#pStrava') and await pg.locator('#pStrava li.done').count() == 3)
        await pg.screenshot(path=os.path.join(HERE, 'v212_guida.png'), clip=await pg.eval_on_selector('#pStravaBox', "e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y + scrollY, width: r.width, height: r.height}; }"), full_page=True)
        # allenamento salvato: parte da solo
        sid = await pg.evaluate(SESS % 's_auto1')
        await pg.evaluate(f"Strava.enqueue('{sid}') && Strava.sync()"); await pg.wait_for_timeout(4500)
        dn = await pg.evaluate("store.get('strava.done', {})")
        ok('allenamento inviato da solo (upload sul servizio)', sid in dn and '/upload' in calls, dn)
        via = await pg.evaluate(f"(async()=>((await db.get('s.{sid}')).coachSent||{{}}).via)()")
        ok('segnato «Inviato in automatico a Strava» (Storico: «Al coach»)', via == 'strava-auto' and await pg.evaluate("store.get('sessions',[])[0].sent") == 1, via)
        await pg.evaluate(f"openSession('{sid}')"); await pg.wait_for_timeout(600)
        ok('dettaglio: «Su Strava ✓»', 'Su Strava ✓' in await pg.inner_text('#sStrava'))
        await pg.click('#shCoach'); await pg.wait_for_timeout(500)
        t = await pg.inner_text('.sheet-wrap:last-child')
        ok('Manda al coach: Strava consigliata e già automatico', 'Tramite Strava' in t and 'invio automatico è attivo' in t and 'Su Strava ✓' in t and 'Inviato in automatico a Strava' in t)
        # ricarica: resta tutto
        await pg.reload(); await pg.wait_for_timeout(700); await pg.evaluate("showView('profile')")
        ok('dopo la riapertura resta configurato', await pg.evaluate("Strava.ready()") and 'Tutto pronto' in await pg.inner_text('#pStrava'))
        ok('nessun errore', not errs, errs)
        await ctx.close()

        # --- senza invio automatico: strada a mano guidata dalla finestra del coach
        ctx = await b.new_context(viewport={'width': 1100, 'height': 850}); await setup(ctx)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500); await pg.evaluate(CLEAN)
        sid = await pg.evaluate(SESS % 's_man1')
        await pg.evaluate(f"openSession('{sid}')"); await pg.wait_for_timeout(600)
        ok('dettaglio: proposta «Attiva l’invio automatico»', await pg.is_visible('#stGuide'))
        await pg.click('#shCoach'); await pg.wait_for_timeout(500)
        li = await pg.locator('.sheet-wrap:last-child ol.st-strava > li').all_inner_texts()
        ok('Manda al coach: tre passi Strava', len(li) == 3 and li[0].startswith('Salva il file') and li[1].startswith('Caricalo su Strava') and li[2].startswith('Controlla su CoachPeaking'), [x[:22] for x in li])
        at = await pg.eval_on_selector('#cbStrava', "a => [a.href, a.target]")
        ok('link al caricamento di Strava in nuova scheda', at == ['https://www.strava.com/upload/select', '_blank'], at)
        async with pg.expect_download() as dl: await pg.click('#cbSaveS')
        ok('«Salva il file» dà il .FIT', (await dl.value).suggested_filename.endswith('.fit'))
        await pg.click('#cbMarkStrava'); await pg.wait_for_timeout(300)
        ok('«Segna come caricato» → caricato su Strava', 'Segnato da te come caricato su Strava' in await pg.inner_text('#cbState'))
        await pg.click('#cbAuto'); await pg.wait_for_timeout(500)
        ok('«Attiva l’invio automatico» porta alla guida nel Profilo', await pg.is_visible('#stUrl') and await pg.locator('.sheet-wrap').count() == 0)
        ok('nessun errore (strada a mano)', not errs, errs)
        await ctx.close()

        # --- app per computer: il collegamento a Strava si fa dal browser
        ctx = await b.new_context(viewport={'width': 1100, 'height': 850}); await setup(ctx)
        await ctx.add_init_script("window.rulloDesktop={platform:'darwin',keepAwake(){},printPdf(){},mini(){return Promise.resolve(true)}}; localStorage.setItem('rullo.strava.cfg', JSON.stringify({workerUrl:'%s',clientId:'777'}))" % W)
        pg = await ctx.new_page(); await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(500); await pg.evaluate(CLEAN)
        await pg.evaluate("store.set('strava.cfg', {workerUrl:'%s', clientId:'777'}); showView('profile')" % W)
        t = await pg.inner_text('#pStrava')
        ok('app per computer: spiega che si collega dal browser, nessun pulsante', 'Si fa dall’app nel browser' in t and await pg.locator('#stConnect').count() == 0, t[:120])
        await b.close()
asyncio.run(main())
