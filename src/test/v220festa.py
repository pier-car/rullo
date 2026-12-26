# Prove della 2.20: grafica delle feste (8 dicembre - 6 gennaio), interruttore nel Profilo, niente decorazioni mentre si pedala
import asyncio, datetime
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra)[:250] if extra else ''))
STATE = """()=>{ const v=q=>{const e=document.querySelector(q); return !!e && getComputedStyle(e).display!=='none'}; const r=getComputedStyle(document.documentElement);
  return {on:document.documentElement.dataset.festa==='1', luci:v('.festa'), neve:v('.neve'), bg:r.getPropertyValue('--bg').trim(), n:document.querySelectorAll('.festa').length}; }"""
CONTRAST = """()=>{ const c=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim(); const L=h=>{const v=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4); return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const k=(a,b)=>{const [x,y]=[L(c(a)),L(c(b))].sort((p,q)=>q-p); return +((x+.05)/(y+.05)).toFixed(2)};
  return [k('--ink','--bg'),k('--ink2','--bg'),k('--ink2','--surface'),k('--ink2','--surface2'),k('--primary-ink','--primary'),k('--primary','--surface')]; }"""

async def at(b, when, dark=False, w=420, h=900, reduce=False):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, color_scheme='dark' if dark else 'light', reduced_motion='reduce' if reduce else 'no-preference'); await setup(ctx)
    pg = await ctx.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.on('console', lambda m: pg.errs.append(m.text) if 'Content Security' in m.text else None)
    await pg.clock.set_fixed_time(when); await pg.goto('http://localhost:8765/index.html')
    await pg.evaluate("document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true)")
    return ctx, pg

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); D = datetime.datetime
        ctx, pg = await at(b, D(2026, 12, 26, 10))
        r = await pg.evaluate("[[11,7],[11,8],[11,31],[0,1],[0,6],[0,7],[5,24]].map(([m,g])=>isFesta(new Date(2026,m,g,12)))")
        ok('dall’8 dicembre al 6 gennaio, estremi compresi', r == [False, True, True, True, True, False, False], r)
        s = await pg.evaluate(STATE); ok('26 dicembre: colori e luci', s['on'] and s['luci'] and not s['neve'], s)
        c = await pg.evaluate(CONTRAST); ok('chiaro: testi leggibili (contrasto almeno 4,5)', min(c) >= 4.5, c)
        ok('le luci non coprono i pulsanti', await pg.evaluate("(()=>{const r=$('devTrainer').getBoundingClientRect(), l=[...document.querySelectorAll('.festa i')].map(e=>e.getBoundingClientRect().bottom); return Math.max(...l)<=r.top && document.elementFromPoint(r.left+r.width/2,r.top+4).closest('#devTrainer')!=null})()"))
        ok('nessuno scorrimento orizzontale', await pg.evaluate("document.documentElement.scrollWidth<=innerWidth"))
        await pg.evaluate("S.profile.hrWarnOff=true; connectDemo(); loadWorkout('p-vo2'); $('bStart').click()"); await pg.wait_for_timeout(600)
        s = await pg.evaluate(STATE); ok('mentre si pedala niente decorazioni', await pg.evaluate("R.state") == 'running' and s['on'] and not s['luci'] and not s['neve'], s)
        await pg.evaluate("R.state='idle'; document.body.classList.remove('riding'); showView('profile')"); await pg.wait_for_timeout(200)
        ok('interruttore visibile e acceso', await pg.is_visible('#pFesta') and await pg.is_checked('#pFesta'))
        await pg.uncheck('#pFesta'); s = await pg.evaluate(STATE); ok('spento: torna la grafica normale', not s['on'] and s['n'] == 0 and s['bg'].upper() == '#EDF0F4', s)
        await pg.evaluate("R.state='idle'; 0"); keep = await pg.evaluate("store.get('profile',{}).festa"); ok('la scelta resta salvata', keep is False, keep)
        await pg.check('#pFesta'); s = await pg.evaluate(STATE); ok('riacceso: una sola decorazione', s['on'] and s['n'] == 1, s)
        ok('backup vecchio senza questa voce: resta accesa', await pg.evaluate("Core.cleanProfile({name:'A'}, DEFAULT_PROFILE).festa") is True)
        ok('nessun errore', not pg.errs, pg.errs[:2]); await ctx.close()

        ctx, pg = await at(b, D(2027, 1, 7, 10)); s = await pg.evaluate(STATE); await pg.evaluate("showView('profile')")
        ok('7 gennaio: tutto torna normale, interruttore nascosto', not s['on'] and s['n'] == 0 and s['bg'].upper() == '#EDF0F4' and not await pg.is_visible('#pFesta'), s); await ctx.close()

        ctx, pg = await at(b, D(2026, 12, 26, 20), dark=True); s = await pg.evaluate(STATE); c = await pg.evaluate(CONTRAST)
        ok('scuro: luci e neve', s['on'] and s['luci'] and s['neve'], s); ok('scuro: testi leggibili', min(c) >= 4.5, c); await ctx.close()
        ctx, pg = await at(b, D(2026, 12, 26, 20), dark=True, reduce=True); s = await pg.evaluate(STATE); ok('con «riduci movimento» niente neve', s['on'] and not s['neve'], s); await ctx.close()
        await b.close()
asyncio.run(main())
