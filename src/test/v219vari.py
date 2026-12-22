# Prove della 2.19 su allenamenti molto diversi, generati a caso, con il tempo accelerato: il rullo riceve i watt giusti al momento giusto,
# ogni blocco dura quanto deve, la registrazione coincide con il programma, la voce non annuncia cose sbagliate.
# Il programma atteso è calcolato qui, senza usare il codice dell'app.
import asyncio, random, time, sys
from playwright.async_api import async_playwright
from fontroute import setup
ok = lambda name, cond, extra='': print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(extra).replace('\n', ' ')[:330] if extra else ''))
URL = 'http://localhost:8765/index.html'; FTP = 162
STUB = """window.Worker=undefined; window.__say=[]; window.__cmd=[]; window.SpeechSynthesisUtterance=function(t){this.text=t};
{ let cur=null; const ss={speaking:false,pending:false,getVoices:()=>[{name:'V',lang:'it-IT',localService:false}],
  cancel(){ if(cur&&cur.text.trim()) __say.push(['taglio',R.ms/1000,cur.text,performance.now()-cur.t0]); cur=null; ss.speaking=false; },
  speak(u){ cur=u; u.t0=performance.now(); ss.speaking=true; setTimeout(()=>{ if(cur!==u) return; u.onstart&&u.onstart(); __say.push(['inizio',R.ms/1000,u.text]);
    setTimeout(()=>{ if(cur===u){ cur=null; ss.speaking=false; u.onend&&u.onend(); } },u.text.length*65); },1200); }};
  Object.defineProperty(window,'speechSynthesis',{value:ss}); }"""

def make(rnd, kind):
    """restituisce (file .zwo, [(durata, watt inizio, watt fine) o (durata, None, None) se libero])"""
    x, e = [], []
    def st(d, p): x.append(f'<SteadyState Duration="{d}" Power="{p}"/>'); e.append((d, p, p))
    def ramp(tag, d, a, b): x.append(f'<{tag} Duration="{d}" PowerLow="{a}" PowerHigh="{b}"/>'); e.append((d, a, b))
    def ints(n, d1, p1, d2, p2, old=False):
        k = ('PowerOnLow', 'PowerOnHigh', 'PowerOffLow', 'PowerOffHigh')
        w = f'{k[0]}="{p1}" {k[1]}="{p1}" {k[2]}="{p2}" {k[3]}="{p2}"' if old else f'OnPower="{p1}" OffPower="{p2}"'
        x.append(f'<IntervalsT Repeat="{n}" OnDuration="{d1}" OffDuration="{d2}" {w}/>')
        for _ in range(n): e.extend([(d1, p1, p1), (d2, p2, p2)])
    ramp('Warmup', rnd.choice([120, 180]), .45, .7)
    if kind == 'micro': ints(8, 15, 1.4, 15, .5); st(60, .5); ints(5, 40, 1.2, 20, .5, True)
    elif kind == 'sprint':
        for _ in range(4): st(10, rnd.choice([1.35, 2.2, 2.75, 4.5])); st(rnd.choice([50, 80]), .48)
        st(5, 2.0); st(5, .5); st(5, 2.0); st(60, .5)
    elif kind == 'piramide':
        for d in (30, 60, 90, 60, 30): st(d, round(1.3 - d / 300, 2)); st(45, .5)
    elif kind == 'rampe': ramp('Ramp', 90, .6, 1.1); ramp('Ramp', 60, 1.1, .6); st(60, .5); ramp('Ramp', 45, .5, 1.3)
    elif kind == 'libero': st(60, .9); x.append('<FreeRide Duration="45"/>'); e.append((45, None, None)); st(60, 1.0); st(60, .5)
    else:
        for _ in range(9): st(rnd.choice([5, 7, 10, 13, 20, 25, 30, 47, 60, 95]), round(rnd.uniform(.4, 1.6), 3))
    ramp('Cooldown', 90, .65, .4)
    return '<workout_file><name>Prova ' + kind + '</name><!-- <SteadyState Duration="999" Power="3"/> --><workout>' + ''.join(x) + '</workout></workout_file>', e

def target(e, t):
    for d, a, b in e:
        if t < d: return None if a is None else min(600, (a + (b - a) * t / d) * FTP)   # il rullo arriva a 600 W
        t -= d
    return None

async def one(b, kind, seed):
    zwo, e = make(random.Random(seed), kind); tot = sum(x[0] for x in e); n = f'[{kind} {seed}]'
    ctx = await b.new_context(viewport={'width': 420, 'height': 900}); await setup(ctx)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda x: errs.append(str(x)))
    await pg.clock.install(); await pg.add_init_script(STUB); await pg.goto(URL); await pg.clock.run_for(500)
    await pg.evaluate("""z=>{ document.querySelectorAll('.welcome,.guide').forEach(e=>e.remove()); store.set('welcomed',true); store.set('connectedOnce',true); S.profile.hrWarnOff=true; S.profile.ftp=162; connectDemo();
      const w=Core.parseWorkoutFile(z,'x.zwo'); w.id='x'; S.custom.push(w); loadWorkout('x'); let pw=70, cmd=70; const sp=S.trainer.setPower;
      S.trainer.setPower=function(v){ cmd=v; __cmd.push([R.ms/1000,v]); return sp.call(this,v); };
      S.trainer.tick=function(){ pw+=(cmd-pw)*0.45; this.cb.data({power:Math.round(pw),speed:28}); }; $('bStart').click(); }""", zwo)
    while await pg.evaluate("R.sec") < tot + 6: await pg.clock.run_for(15000)
    g, st, cmds, say, done = await pg.evaluate("[R.data.g, R.data.st, __cmd, __say, R.wkDone]")
    ok(f'registrazione: ogni secondo ha l’obiettivo giusto {n}', all((target(e, t) is None and (g[t] is None or e and True)) or (target(e, t) is not None and abs(g[t] - target(e, t)) <= 1) for t in range(tot)),
       [(t, g[t], target(e, t)) for t in range(tot) if target(e, t) is not None and abs((g[t] or 0) - target(e, t)) > 1][:4])
    real = [st.count(i) for i in range(len(e))]
    ok(f'ogni blocco dura quanto deve {n}', real == [x[0] for x in e] and done, [real, [x[0] for x in e]] if real != [x[0] for x in e] else done)
    # comandi: al cambio di blocco il valore nuovo è partito da 0,6 a 1,2 s prima; a metà blocco il comando è quello giusto
    bad, t0 = [], 0
    for i, (d, a, z) in enumerate(e):
        if a is not None:
            want = min(600, a * FTP)
            prev = e[i - 1][2] if i else None
            if i and prev is not None and abs(a - prev) * FTP > 5:
                c = [t for t, v in cmds if abs(v - want) <= 1.5 and t0 - 2 <= t <= t0 + 2]
                if not c or not (0.6 <= t0 - c[0] <= 1.2): bad.append((i, 'cambio', t0, c[:2], round(want)))
            m = t0 + max(.5, d / 2 - 1); last = [v for t, v in cmds if t <= m]
            if last and not min(target(e, m), target(e, m + 1.2) or 0) - 1.5 <= last[-1] <= max(target(e, m), target(e, m + 1.2) or 0) + 1.5: bad.append((i, 'metà', m, last[-1], round(target(e, m))))
        t0 += d
    ok(f'i watt arrivano al rullo al momento giusto {n}', not bad, bad[:4])
    # «Tra dieci secondi»: la frase finisce con 8,5-11,5 s davanti e nomina il blocco che viene
    ends, a = [], 0
    for d, *_ in e: a += d; ends.append(a)
    cd = [(t + 1.3, x) for k, t, x, *_ in say if k == 'inizio' and x.startswith('Tra dieci secondi')]
    wrong = [(round(min((q - t for q in ends if q > t), default=99), 1), x) for t, x in cd if not 8.5 <= min((q - t for q in ends if q > t), default=99) <= 11.5]
    ok(f'conto alla rovescia a tempo {n}', not wrong, wrong[:3] or len(cd))
    cut = [x for x in say if x[0] == 'taglio' and x[3] > 1300]
    ok(f'nessuna frase tagliata a metà {n}', not cut, cut[:3])
    ok(f'nessun errore JS {n}', not errs, errs[:2]); await ctx.close()

PARSE = [
    ('intervalli con PowerOnLow/High', '<IntervalsT Repeat="2" OnDuration="30" OffDuration="20" PowerOnLow="1.1" PowerOnHigh="1.3" PowerOffLow="0.5" PowerOffHigh="0.5"/>', [[30, 1.2], [20, .5], [30, 1.2], [20, .5]]),
    ('blocco con minimo e massimo', '<SteadyState Duration="300" PowerLow="0.6" PowerHigh="0.7"/>', [[300, .65]]),
    ('riscaldamento con un solo valore', '<Warmup Duration="300" Power="0.55"/>', [[300, .55]]),
    ('uno sprint al 450% non trasforma tutto in watt', '<SteadyState Duration="600" Power="0.5"/><SteadyState Duration="10" Power="4.5"/><SteadyState Duration="300" Power="0.5"/>', [[600, .5], [10, 4.5], [300, .5]]),
    ('file in watt', '<SteadyState Duration="600" Power="100"/><SteadyState Duration="10" Power="450"/>', [[600, 100], [10, 450]]),
    ('blocco senza watt: libero', '<SteadyState Duration="300"/>', [[300, 0]]),
]
async def files(b):
    pg = await b.new_page(); await pg.goto(URL)
    for name, z, want in PARSE:
        r = await pg.evaluate("z=>Core.expand(Core.parseWorkoutFile('<workout_file><workout>'+z+'</workout></workout_file>','a.zwo').blocks).map(s=>[s.d,s.a])", z)
        ok('file: ' + name, r == want, r)
    lab = await pg.evaluate("Core.expand([{t:'ramp',d:300,p0:.4,p1:.7},{t:'ramp',d:60,p0:1.1,p1:.6},{t:'steady',d:300,p:1},{t:'ramp',d:300,p0:.6,p1:.4}]).map(s=>s.label)")
    ok('rampe: nomi giusti all’inizio, a metà e alla fine', lab == ['Riscaldamento', 'Rampa', 'Soglia', 'Defaticamento'], lab)
    await pg.close()

async def main():
    kinds = ['micro', 'sprint', 'piramide', 'rampe', 'libero'] + ['caso'] * 5
    async with async_playwright() as p:
        b = await p.chromium.launch(); sem = asyncio.Semaphore(3)
        async def job(k, s):
            async with sem:
                try: await one(b, k, s)
                except Exception as x: ok(f'prova completata [{k} {s}]', False, x)
        await files(b)
        await asyncio.gather(*(job(k, i) for i, k in enumerate(kinds)))
        await b.close()
asyncio.run(main())
