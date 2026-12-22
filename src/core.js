/* ===================== CORE: protocolli, allenamenti, statistiche, FIT ===================== */
const Core = (() => {
  'use strict';

  /* ---------- Bluetooth FTMS / CPS / HR ---------- */
  const UUID = {
    ftms: 0x1826, bikeData: 0x2AD2, control: 0x2AD9, feature: 0x2ACC, status: 0x2ADA, powerRange: 0x2AD8,
    cps: 0x1818, cpsMeas: 0x2A63, hrs: 0x180D, hrMeas: 0x2A37, csc: 0x1816, cscMeas: 0x2A5B
  };

  function parseIndoorBikeData(dv) {
    const r = {};
    if (dv.byteLength < 2) return r;
    const f = dv.getUint16(0, true);
    let o = 2;
    const has = n => o + n <= dv.byteLength;
    if (!(f & 0x0001)) { if (!has(2)) return r; r.speed = dv.getUint16(o, true) / 100; o += 2; }
    if (f & 0x0002) o += 2;
    if (f & 0x0004) { if (!has(2)) return r; r.cadence = dv.getUint16(o, true) / 2; o += 2; }
    if (f & 0x0008) o += 2;
    if (f & 0x0010) { if (!has(3)) return r; r.distance = dv.getUint16(o, true) + (dv.getUint8(o + 2) << 16); o += 3; }
    if (f & 0x0020) { if (!has(2)) return r; r.resistance = dv.getInt16(o, true); o += 2; }
    if (f & 0x0040) { if (!has(2)) return r; r.power = dv.getInt16(o, true); o += 2; }
    if (f & 0x0080) o += 2;
    if (f & 0x0100) o += 5;
    if (f & 0x0200) { if (!has(1)) return r; const h = dv.getUint8(o); if (h > 0) r.hr = h; o += 1; }
    return r;
  }

  function parseHeartRate(dv) {
    if (dv.byteLength < 2) return null;
    const f = dv.getUint8(0);
    if (f & 1) return dv.byteLength >= 3 ? dv.getUint16(1, true) : null;
    return dv.getUint8(1);
  }

  // cadenza dai giri di pedivella cumulativi (contatore a 16 bit, tempo in 1/1024 s)
  function makeCrank() {
    let lastRev = null, lastTime = null, cad = 0, lastChange = 0;
    return (rev, t, now) => {
      if (lastRev !== null) {
        const dr = (rev - lastRev + 65536) % 65536;
        const dt = ((t - lastTime + 65536) % 65536) / 1024;
        if (dr > 0 && dt > 0 && dr < 20) { cad = Math.min(200, dr / dt * 60); lastChange = now; }
        else if (now - lastChange > 3000) cad = 0;
      } else lastChange = now;
      lastRev = rev; lastTime = t;
      return cad;
    };
  }

  function makeCpsParser() {
    const crank = makeCrank();
    return (dv, now) => {
      const r = {};
      if (dv.byteLength < 4) return r;
      const f = dv.getUint16(0, true);
      r.power = dv.getInt16(2, true);
      let o = 4;
      if (f & 0x01) o += 1;
      if (f & 0x04) o += 2;
      if (f & 0x10) o += 6;
      if ((f & 0x20) && o + 4 <= dv.byteLength) r.cadence = crank(dv.getUint16(o, true), dv.getUint16(o + 2, true), now);
      return r;
    };
  }

  // sensore di cadenza Bluetooth (Cycling Speed and Cadence, 0x2A5B)
  function makeCscParser() {
    const crank = makeCrank();
    return (dv, now) => {
      const r = {};
      if (dv.byteLength < 1) return r;
      const f = dv.getUint8(0);
      let o = 1;
      if (f & 0x01) o += 6;                       // giri ruota (32 bit) + tempo
      if ((f & 0x02) && o + 4 <= dv.byteLength) r.cadence = crank(dv.getUint16(o, true), dv.getUint16(o + 2, true), now);
      return r;
    };
  }

  /* ---------- Cadenza stimata dalla velocità del volano ----------
     Con la Zwift Cog il pignone è uno solo: la velocità che il rullo manda segue le pedalate
     con un rapporto fisso (corona/pignone). rpm = km/h × k. */
  const COG_TEETH = 14, WHEEL_M = 2.105;
  const cadFactor = ring => 60 / (3.6 * (ring / COG_TEETH) * WHEEL_M);
  const cadFromSpeed = (kmh, k) => (kmh > 3 && k > 0) ? Math.min(160, kmh * k) : 0;

  function parseFeatures(dv) {
    if (dv.byteLength < 8) return null;
    const t = dv.getUint32(4, true);
    return { power: !!(t & (1 << 3)), sim: !!(t & (1 << 13)), resistance: !!(t & (1 << 2)) };
  }

  function parsePowerRange(dv) {
    if (dv.byteLength < 6) return null;
    return { min: dv.getInt16(0, true), max: dv.getInt16(2, true), inc: dv.getUint16(4, true) };
  }

  const cmd = {
    requestControl: () => new Uint8Array([0x00]),
    start: () => new Uint8Array([0x07]),
    targetPower: w => {
      const v = Math.max(0, Math.min(2000, Math.round(w)));
      return new Uint8Array([0x05, v & 0xff, (v >> 8) & 0xff]);
    },
    sim: (gradePct, windMs = 0, crr = 0.004, cw = 0.51) => {
      const b = new Uint8Array(7), dv = new DataView(b.buffer);
      b[0] = 0x11;
      dv.setInt16(1, Math.round(windMs * 1000), true);
      dv.setInt16(3, Math.round(gradePct * 100), true);
      b[5] = Math.max(0, Math.min(255, Math.round(crr * 10000)));
      b[6] = Math.max(0, Math.min(255, Math.round(cw * 100)));
      return b;
    }
  };

  /* ---------- Zone ---------- */
  const ZONES = [
    { max: 0.55, name: 'Recupero', color: '#8C97A8' },
    { max: 0.75, name: 'Fondo', color: '#3B82F6' },
    { max: 0.90, name: 'Tempo', color: '#22A86B' },
    { max: 1.05, name: 'Soglia', color: '#E9B32A' },
    { max: 1.20, name: 'VO2max', color: '#F07F2E' },
    { max: 1.50, name: 'Anaerobico', color: '#E2464C' },
    { max: Infinity, name: 'Sprint', color: '#9A5BE0' }
  ];
  const zoneIndex = frac => { for (let i = 0; i < ZONES.length; i++) if (frac < ZONES[i].max) return i; return 6; };
  const HR_ZONES = [0.6, 0.7, 0.8, 0.9, Infinity];
  const hrZoneIndex = frac => { for (let i = 0; i < 5; i++) if (frac < HR_ZONES[i]) return i; return 4; };

  /* ---------- Allenamenti ---------- */
  // blocchi: ramp {d,p0,p1}, steady {d,p}, int {n,d1,p1,d2,p2}, free {d}; abs:true => watt assoluti
  function expand(blocks) {
    const steps = [];
    for (const b of blocks || []) {
      const abs = !!b.abs;
      const d = Math.max(1, Math.round(b.d || 0));
      if (b.t === 'int') {
        const n = Math.max(1, Math.round(b.n || 1));
        for (let i = 0; i < n; i++) {
          steps.push({ d: Math.max(1, Math.round(b.d1)), a: b.p1, b: b.p1, abs, cad: b.cad1 || null, label: `Ripetuta ${i + 1}/${n}`, kind: 'on' });
          if (b.d2 > 0) steps.push({ d: Math.round(b.d2), a: b.p2, b: b.p2, abs, cad: b.cad2 || null, label: 'Recupero', kind: 'off' });
        }
      } else if (b.t === 'free') {
        steps.push({ d, a: 0, b: 0, abs, free: true, label: b.label || 'Libero' });
      } else if (b.t === 'ramp') {
        steps.push({ d, a: b.p0, b: b.p1, abs, cad: b.cad || null, label: b.label || 'Rampa', auto: !b.label });
      } else {
        steps.push({ d, a: b.p, b: b.p, abs, cad: b.cad || null, label: b.label || (abs ? 'Costante' : ZONES[zoneIndex(b.p)].name), auto: !b.label });
      }
    }
    autoLabels(steps);
    steps.forEach(s => { delete s.auto; });
    return steps;
  }

  // Gli allenamenti del coach (CoachPeaking) arrivano come semplici blocchi costanti, senza nomi.
  // I blocchi facili all'inizio diventano "Riscaldamento", quelli alla fine "Defaticamento", quelli facili accanto
  // a un blocco di lavoro "Recupero". Dal 65% in su un blocco tiene il nome della sua zona ("Fondo"): non è più riposo.
  function autoLabels(steps) {
    // una rampa facile vale come riscaldamento solo se sale, e come defaticamento solo se scende
    const easy = s => s.auto && !s.abs && !s.free && Math.max(s.a, s.b) < 0.76;
    const hard = s => s && !s.free && !s.abs && Math.max(s.a, s.b) >= 0.85;
    const n = steps.length;
    if (n < 3) return;
    let i = 0;
    // un blocco facile lungo (oltre 20 minuti, per esempio 50' in Z2) è lavoro di fondo, non riscaldamento
    const light = s => Math.max(s.a, s.b) < 0.65;
    const warm = (s, edge) => easy(s) && s.d <= 1200 && (edge || light(s));
    while (i < n - 1 && warm(steps[i], i === 0 || steps[i].b > steps[i].a) && steps[i].b >= steps[i].a) { steps[i].label = 'Riscaldamento'; i++; }
    let j = n - 1;
    while (j > i && warm(steps[j], j === n - 1 || steps[j].b < steps[j].a) && steps[j].b <= steps[j].a) { steps[j].label = 'Defaticamento'; j--; }
    for (let k = i; k <= j; k++) {
      const s = steps[k], h0 = hard(steps[k - 1]), h1 = hard(steps[k + 1]);
      if (easy(s) && s.d <= 600 && (light(s) ? h0 || h1 : h0 && h1 && s.d <= 300)) s.label = 'Recupero';
      if (s.auto && !s.abs && s.d <= 20 && s.a >= 1.2) s.label = 'Sprint';
    }
  }

  const stepTarget = (s, tIn, ftp) => {
    if (s.free) return null;
    const v = s.a + (s.b - s.a) * Math.min(1, Math.max(0, tIn / s.d));
    return s.abs ? v : v * ftp;
  };
  const totalDur = steps => steps.reduce((a, s) => a + s.d, 0);

  function locate(steps, t) {
    let acc = 0;
    for (let i = 0; i < steps.length; i++) {
      if (t < acc + steps[i].d) return { i, tIn: t - acc, left: acc + steps[i].d - t };
      acc += steps[i].d;
    }
    return null;
  }

  function estimateSeries(arr, ftp) {
    const n = normPower(arr) || 0;
    const IF = n / ftp, dur = arr.length;
    return { dur, IF, tss: dur / 3600 * IF * IF * 100 };
  }
  function estimate(steps, ftp) {
    const arr = [];
    for (const s of steps) for (let t = 0; t < s.d; t++) arr.push(s.free ? 0.5 * ftp : stepTarget(s, t, ftp));
    return estimateSeries(arr, ftp);
  }

  const num = v => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : null; };

  // nei file .zwo i caratteri speciali del nome sono codificati (&amp; → &)
  const unxml = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    e = e.toLowerCase();
    if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
    const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return c >= 32 && c <= 0x10FFFF ? String.fromCodePoint(c) : '';
  });

  // Watt veri o frazioni della FTP? Decide la maggior parte dei blocchi: un solo sprint al 450% non deve trasformare tutto in watt.
  function inWatts(blocks) {
    const v = blocks.flatMap(b => b ? [b.p, b.p0, b.p1, b.p2].map(num).filter(x => x > 0) : []).sort((a, b) => a - b);
    return v.length > 0 && v[v.length >> 1] > 4;
  }

  function parseZwo(text) {
    const name = unxml((text.match(/<name>([\s\S]*?)<\/name>/i) || [])[1]);
    text = text.replace(/<!--[\s\S]*?-->/g, '');      // le righe commentate non fanno parte dell'allenamento
    const body = (text.match(/<workout>([\s\S]*?)<\/workout>/i) || [, text])[1];
    const re = /<(Warmup|Cooldown|SteadyState|SolidState|Ramp|IntervalsT|FreeRide|Freeride|MaxEffort)\b([^>]*?)\/?>/gi;
    const blocks = [];
    let m;
    while ((m = re.exec(body))) {
      const tag = m[1].toLowerCase(), at = {};
      m[2].replace(/(\w+)\s*=\s*["']([^"']*)["']/g, (_, k, v) => { at[k.toLowerCase()] = v; });
      const d = num(at.duration) || 0;
      // watt scritti in modi diversi a seconda del programma: valore unico, oppure minimo e massimo (si tiene la metà)
      const pick = (...ks) => { for (const k of ks) { const v = num(at[k]); if (v != null) return v; } return null; };
      const mid = (lo, hi) => { const a = num(at[lo]), b = num(at[hi]); return a != null && b != null ? Math.round((a + b) * 5000) / 10000 : a ?? b; };
      const need = v => { if (v == null) throw new Error(`il blocco ${blocks.length + 1} non dice quanti watt fare.`); return v; };
      // cadenza singola (Cadence) o intervallo (CadenceLow/CadenceHigh, es. 80-90 rpm → 85)
      const cl = num(at.cadencelow), ch = num(at.cadencehigh);
      const cad = num(at.cadence) || (cl && ch ? Math.round((cl + ch) / 2) : cl || ch) || null;
      if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
        let p0 = need(pick('powerlow', 'power', 'powerhigh')), p1 = need(pick('powerhigh', 'power', 'powerlow'));
        if (tag === 'cooldown' && p1 > p0) [p0, p1] = [p1, p0];     // alcuni programmi scrivono i due valori invertiti: un defaticamento scende sempre
        blocks.push({ t: 'ramp', d, p0, p1, cad, label: tag === 'warmup' ? 'Riscaldamento' : tag === 'cooldown' ? 'Defaticamento' : undefined });
      } else if (tag === 'steadystate' || tag === 'solidstate') {
        const p = num(at.power) ?? mid('powerlow', 'powerhigh');
        blocks.push(p == null ? { t: 'free', d, label: 'Libero' } : { t: 'steady', d, p, cad });     // senza watt (per esempio a sensazione) si pedala libero
      } else if (tag === 'intervalst') {
        blocks.push({ t: 'int', n: num(at.repeat) || 1, d1: num(at.onduration) || 60, p1: need(pick('onpower', 'poweron') ?? mid('poweronlow', 'poweronhigh')), d2: num(at.offduration) || 0, p2: num(at.offduration) > 0 ? need(pick('offpower', 'poweroff') ?? mid('powerofflow', 'poweroffhigh')) : 0.5, cad1: cad, cad2: num(at.cadenceresting) || null });
      } else {
        blocks.push({ t: 'free', d, label: tag === 'maxeffort' ? 'Massimo sforzo' : 'Libero' });
      }
    }
    if (!blocks.length) throw new Error('Nel file non ho trovato blocchi di allenamento (.zwo).');
    if (inWatts(blocks)) blocks.forEach(b => { b.abs = true; });
    return { name: (name || '').trim(), blocks };
  }

  function parseErgMrc(text) {
    const up = text.toUpperCase();
    const abs = /MINUTES\s+WATTS/.test(up);
    const pct = /MINUTES\s+PERCENT/.test(up);
    if (!abs && !pct) throw new Error('Formato .erg/.mrc non riconosciuto (manca MINUTES WATTS o MINUTES PERCENT).');
    const name = (text.match(/DESCRIPTION\s*=\s*(.+)/i) || text.match(/FILE NAME\s*=\s*(.+)/i) || [])[1];
    const data = (text.match(/\[COURSE DATA\]([\s\S]*?)\[END COURSE DATA\]/i) || [])[1];
    if (!data) throw new Error('Sezione [COURSE DATA] mancante.');
    const pts = data.split(/\r?\n/).map(l => l.trim().split(/\s+/).map(num)).filter(a => a.length >= 2 && a[0] != null && a[1] != null);
    const blocks = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
      const d = Math.round((t1 - t0) * 60);
      if (d <= 0) continue;
      const a = abs ? v0 : v0 / 100, b = abs ? v1 : v1 / 100;
      blocks.push(Math.abs(a - b) < 1e-9 ? { t: 'steady', d, p: a, abs } : { t: 'ramp', d, p0: a, p1: b, abs });
    }
    if (!blocks.length) throw new Error('Nessun segmento valido nel file.');
    return { name: (name || '').trim(), blocks };
  }

  // nome leggibile dal nome del file: "2026-11-20_Soglia_3x8.zwo" -> "Soglia 3x8"
  function nameFromFile(filename) {
    let n = String(filename || '').replace(/\.[a-z0-9]{2,4}$/i, '');
    n = n.replace(/\s*\(\d+\)$/, '').replace(/^\d{4}[-_.]?\d{2}[-_.]?\d{2}[ _-]*/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!n || /^(workout|allenamento|download|file|export)( ?\(?\d+\)?)?$/i.test(n)) return '';
    return n.charAt(0).toUpperCase() + n.slice(1);
  }

  function parseWorkoutFile(text, filename = '') {
    const f = filename.toLowerCase();
    const t = text.trim();
    let w;
    if (f.endsWith('.json') || t.startsWith('{')) {
      let o; try { o = JSON.parse(t); } catch (e) { throw new Error('il file è rovinato o non è un allenamento.'); }
      if (!o || !Array.isArray(o.blocks)) throw new Error('JSON senza "blocks".');
      w = { name: o.name || '', blocks: o.blocks };
    } else if (f.endsWith('.zwo') || /<workout_file|<workout>/i.test(t)) w = parseZwo(t);
    else w = parseErgMrc(t);
    w.name = w.name || nameFromFile(filename) || 'Allenamento del coach';
    return cleanWorkout(w);
  }

  /* ---------- Controllo dei dati che arrivano da fuori (file del coach, backup) ----------
     Si tengono solo i campi previsti, del tipo previsto e con valori possibili. */
  const inRange = (v, a, b) => typeof v === 'number' && isFinite(v) && v >= a && v <= b;
  const text = (v, n) => typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, n) : '';
  const okId = v => typeof v === 'string' && /^[\w-]{1,60}$/.test(v);
  const MAX_HOURS = 12;

  function cleanWorkout(w) {
    if (!w || !Array.isArray(w.blocks) || !w.blocks.length) throw new Error('nel file non ci sono blocchi.');
    if (w.blocks.length > 1000) throw new Error('il file ha troppi blocchi.');
    const abs = w.blocks.some(b => b && b.abs) || inWatts(w.blocks);
    let total = 0;
    const blocks = w.blocks.map((b, i) => {
      if (!b || !['steady', 'ramp', 'int', 'free'].includes(b.t)) throw new Error(`il blocco ${i + 1} non è valido.`);
      const bad = () => { throw new Error(`il blocco ${i + 1} ha valori impossibili.`); };
      const n = (k, lo, hi) => { const v = num(b[k]); return inRange(v, lo, hi) ? v : bad(); };
      const pw = k => n(k, 0, abs ? 3000 : 10), cad = k => { const v = num(b[k]); return inRange(v, 20, 220) ? Math.round(v) : null; };
      const o = { t: b.t };
      if (b.t === 'int') {
        Object.assign(o, { n: Math.round(n('n', 1, 200)), d1: n('d1', 1, 43200), p1: pw('p1'), d2: b.d2 == null ? 0 : n('d2', 0, 43200), p2: b.p2 == null ? (abs ? 0 : 0.5) : pw('p2'), cad1: cad('cad1'), cad2: cad('cad2') });
        total += o.n * (o.d1 + o.d2);
      } else {
        o.d = n('d', 0, 43200); total += o.d;
        if (b.t === 'ramp') Object.assign(o, { p0: pw('p0'), p1: pw('p1') }); else if (b.t === 'steady') o.p = pw('p');
        if (b.t !== 'free') o.cad = cad('cad');
      }
      if (abs && b.t !== 'free') o.abs = true;
      const l = text(b.label, 80).trim(); if (l) o.label = l;
      return o;
    }).filter(b => b.t === 'int' || b.d > 0);
    if (!blocks.length) throw new Error('nel file non ci sono blocchi con una durata.');
    if (total > MAX_HOURS * 3600) throw new Error(`durerebbe più di ${MAX_HOURS} ore: il file non sembra giusto.`);
    return { ...(okId(w.id) ? { id: w.id } : {}), name: text(w.name, 120).trim() || 'Allenamento', ...(w.desc ? { desc: text(w.desc, 500) } : {}), blocks, ...(w.source === 'coach' ? { source: 'coach' } : {}) };
  }

  const PROFILE_RANGE = { ftp: [40, 600], weight: [30, 150], hrMax: [120, 230], voiceRate: [0.7, 1.3], cadRing: [20, 60], cadK: [1.2, 6] };
  function cleanProfile(p, def) {
    const out = Object.assign({}, def);
    if (!p || typeof p !== 'object') return out;
    for (const k of Object.keys(def)) {
      if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
      const v = p[k], r = PROFILE_RANGE[k];
      if (r) { if (inRange(v, r[0], r[1])) out[k] = v; else if (v === null && def[k] === null) out[k] = null; }
      else if (typeof def[k] === 'boolean') { if (typeof v === 'boolean') out[k] = v; }
      else if (typeof v === 'string') out[k] = text(v, 500);
    }
    return out;
  }

  // null se la sessione non è utilizzabile
  function cleanSession(s) {
    if (!s || !okId(s.id) || !inRange(s.start, 1, 1e14) || !s.data || !Array.isArray(s.data.t) || !Array.isArray(s.data.p)) return null;
    const n = Math.min(s.data.t.length, s.data.p.length);
    if (!n || n > 200000) return null;
    const col = (k, lo, hi) => { const a = Array.isArray(s.data[k]) ? s.data[k] : []; return Array.from({ length: n }, (_, i) => inRange(a[i], lo, hi) ? a[i] : null); };
    const t = []; for (let i = 0; i < n; i++) { const v = s.data.t[i], prev = i ? t[i - 1] : -1; t.push(inRange(v, prev + 1, 1e7) ? v : prev + 1); }
    const zero = a => a.map(v => v == null ? 0 : v);
    const out = {
      id: s.id, start: s.start, name: text(s.name, 200) || 'Allenamento', ftp: inRange(s.ftp, 20, 1000) ? s.ftp : null,
      steps: Array.isArray(s.steps) && s.steps.length <= 5000 ? s.steps.map(x => ({ label: text(x && x.label, 80), d: inRange(x && x.d, 0, 1e6) ? x.d : 0, a: inRange(x && x.a, 0, 5000) ? x.a : null, b: inRange(x && x.b, 0, 5000) ? x.b : null, abs: !!(x && x.abs), free: !!(x && x.free) })) : null,
      data: { t, p: zero(col('p', 0, 5000)), c: col('c', 0, 300), h: col('h', 0, 300), v: zero(col('v', 0, 200)), d: zero(col('d', 0, 1e8)), g: col('g', 0, 5000), st: col('st', -1, 5000) }
    };
    // i programmi vecchi non avevano i watt: in quel caso i campi a e b non ci devono essere
    if (out.steps) out.steps.forEach(x => { if (x.a == null || x.b == null) { delete x.a; delete x.b; } });
    if (Array.isArray(s.events)) out.events = s.events.slice(0, 2000).filter(e => e && typeof e.k === 'string' && inRange(e.at, 0, 1e7)).map(e => {
      const o = { at: e.at, k: text(e.k, 20) };
      if (typeof e.v === 'number' && isFinite(e.v)) o.v = e.v; else if (e.v === 'erg' || e.v === 'sim') o.v = e.v;
      ['dur', 'step'].forEach(k => { if (inRange(e[k], 0, 1e7)) o[k] = e[k]; });
      if (e.label != null) o.label = text(e.label, 80);
      if (typeof e.on === 'boolean') o.on = e.on;
      return o;
    });
    if (inRange(s.rampFtp, 1, 1000)) out.rampFtp = s.rampFtp;
    if (inRange(s.rpe, 1, 10)) out.rpe = Math.round(s.rpe);
    if (s.note) out.note = text(s.note, 600);
    if (inRange(s.bday, 1, 31)) out.bday = s.bday;
    if (s.cadEst) out.cadEst = true;
    if (s.demo) out.demo = true;
    if (s.coachSent && typeof s.coachSent === 'object' && inRange(s.coachSent.at, 1, 1e14)) out.coachSent = { via: text(s.coachSent.via, 20), at: s.coachSent.at };
    return out;
  }

  /* ---------- Statistiche ---------- */
  function normPower(arr) {
    if (!arr || arr.length < 30) return null;
    let s = 0, s4 = 0, n = 0;
    for (let i = 0; i < arr.length; i++) {
      s += arr[i]; if (i >= 30) s -= arr[i - 30];
      if (i >= 29) { s4 += Math.pow(s / 30, 4); n++; }
    }
    return Math.pow(s4 / n, 0.25);
  }
  function bestAvg(arr, w) {
    if (arr.length < w) return null;
    let s = 0, best = -1;
    for (let i = 0; i < arr.length; i++) { s += arr[i]; if (i >= w) s -= arr[i - w]; if (i >= w - 1 && s > best) best = s; }
    return best / w;
  }
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const max = a => a.length ? a.reduce((x, y) => (y > x ? y : x), -Infinity) : null;

  function summarize(sess, profile) {
    const D = sess.data, ftp = sess.ftp || profile.ftp, hrMax = profile.hrMax || 190;
    const n = D.t.length;
    const p = D.p.map(v => v || 0);
    const cads = D.c.filter(v => v > 0);
    const hrs = D.h.filter(v => v > 0);
    const sp = D.v.map(v => v || 0);
    const NP = normPower(p);
    const IF = NP ? NP / ftp : null;
    const zones = new Array(7).fill(0), hrz = new Array(5).fill(0);
    p.forEach(v => zones[zoneIndex(v / ftp)]++);
    hrs.forEach(v => hrz[hrZoneIndex(v / hrMax)]++);
    let decoupling = null;
    if (n >= 1200 && hrs.length >= n * 0.8) {
      const half = Math.floor(n / 2);
      const r = (a, b) => { const P = mean(p.slice(a, b)), H = mean(D.h.slice(a, b).filter(v => v > 0)); return P && H ? P / H : null; };
      const r1 = r(0, half), r2 = r(half, n);
      if (r1 && r2) decoupling = (r1 - r2) / r1 * 100;
    }
    const laps = [];
    if (D.st && D.st.some(v => v != null && v >= 0)) {
      let cur = null;
      for (let i = 0; i < n; i++) {
        const s = D.st[i];
        if (!cur || cur.step !== s) { cur = { step: s, from: i, to: i }; laps.push(cur); } else cur.to = i;
      }
      laps.forEach(l => {
        const sl = (a) => a.slice(l.from, l.to + 1);
        const tg = sl(D.g).filter(v => v != null);
        l.dur = l.to - l.from + 1;
        l.avgP = mean(sl(p)); l.maxP = max(sl(p));
        l.target = tg.length ? mean(tg) : null;
        l.avgC = mean(sl(D.c).filter(v => v > 0));
        l.avgH = mean(sl(D.h).filter(v => v > 0));
        l.label = (sess.steps && l.step != null && l.step >= 0 && sess.steps[l.step]) ? sess.steps[l.step].label : (l.step === -1 ? 'Libero' : 'Giro');
      });
    }
    const dist = D.d.length ? D.d[n - 1] : 0;
    return {
      dur: n, elapsed: n ? D.t[n - 1] + 1 : 0, dist,
      avgP: mean(p), maxP: max(p), np: NP, IF, tss: NP ? n / 3600 * IF * IF * 100 : null,
      kj: p.reduce((a, b) => a + b, 0) / 1000,
      avgC: mean(cads), maxC: max(cads), avgH: mean(hrs), maxH: max(hrs),
      avgV: mean(sp), maxV: max(sp),
      best: { 5: bestAvg(p, 5), 60: bestAvg(p, 60), 300: bestAvg(p, 300), 1200: bestAvg(p, 1200) },
      zones, hrz, decoupling, laps, ftp, hasHr: hrs.length > 0
    };
  }

  /* ---------- Programma contro eseguito ---------- */
  // Un solo posto per i calcoli: li usano sia il messaggio per il coach sia il report.
  const EASY_LABEL = /^(Riscaldamento|Defaticamento|Recupero|Libero|Giro)/i;
  const SETTLE_LIMIT = 60, SETTLE_LONG = 10, SETTLE_SHORT = 3;       // secondi di "salita del rullo" ignorati
  const settleSecs = d => d >= SETTLE_LIMIT ? SETTLE_LONG : SETTLE_SHORT;
  const baseLabel = l => String(l || '').replace(/\s+\d+\/\d+$/, '');
  const rnd = v => Math.round(v);
  const fmtT = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const durLabel = s => { s = Math.round(s); return s < 60 ? `${s}″` : (s % 60 ? `${Math.floor(s / 60)}′${String(s % 60).padStart(2, '0')}″` : `${s / 60}′`); };
  const meanOf = a => { a = a.filter(v => v != null && isFinite(v)); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };

  // Confronta il programma (D.g, watt obiettivo di ogni secondo) con i watt eseguiti.
  // Un "gruppo" raccoglie i blocchi intensi uguali (stessa etichetta, obiettivo e durata): 12 sprint da 10″ = un gruppo.
  function analyze(sess, profile, sum) {
    sum = sum || summarize(sess, profile);
    const D = sess.data, ftp = sum.ftp, n = D.t.length, steps = sess.steps || [];
    const p = D.p.map(v => v || 0), g = D.g || [];
    const hasProgram = !!(steps.length && g.some(v => v != null) && sum.laps.length);
    const out = { ftp, hasProgram, groups: [], compliance: null, load: null, events: describeEvents(sess), eventsRecorded: Array.isArray(sess.events),
      settle: { limit: SETTLE_LIMIT, long: SETTLE_LONG, short: SETTLE_SHORT } };
    if (!hasProgram) return out;
    const byKey = new Map();
    let inR = 0, counted = 0;
    for (const l of sum.laps) {
      const st = l.step != null && l.step >= 0 ? steps[l.step] : null;
      if (!st || l.target == null) continue;
      const plannedD = st.d || l.dur, settle = settleSecs(plannedD);
      const a0 = l.from + Math.min(settle, l.dur - 1);
      let lapIn = 0, lapN = 0;
      for (let i = a0; i <= l.to; i++) { const t = g[i]; if (t != null && t > 0) { lapN++; if (Math.abs(p[i] - t) <= 0.05 * t) lapIn++; } }
      inR += lapIn; counted += lapN;
      const label = baseLabel(l.label);
      // intensità del blocco secondo il programma (se salvato), altrimenti secondo l'obiettivo registrato
      const planW = st.a != null && !st.free ? (stepTarget(st, 0, ftp) + stepTarget(st, st.d, ftp)) / 2 : l.target;
      const work = !EASY_LABEL.test(label) && (/^(Sprint|Anaerobico)/i.test(label) || planW >= 0.75 * ftp);
      if (!work) continue;
      const trunc = l.dur < 0.8 * plannedD;
      const key = `${label}|${rnd(l.target)}|${plannedD}|${trunc ? 1 : 0}`;
      let grp = byKey.get(key);
      if (!grp) { grp = { key, label, d: plannedD, trunc, short: plannedD < 30, laps: [], from: l.from }; byKey.set(key, grp); }
      const t90 = (() => { for (let k = 0; k < l.dur; k++) { const t = g[l.from + k]; if (t != null && p[l.from + k] >= 0.9 * t) return k; } return null; })();
      let stab = null;
      if (plannedD >= 30) {
        const s0 = l.from + Math.min(settle, l.dur), len = l.to + 1 - s0;
        if (len >= 10) { const mid = s0 + Math.floor(len / 2); stab = meanOf(p.slice(mid, l.to + 1)) - meanOf(p.slice(s0, mid)); }
      }
      grp.laps.push({ from: l.from, avgP: l.avgP, maxP: l.maxP, target: l.target, t90, stab, inR: lapIn, inN: lapN,
        h: meanOf(D.h.slice(l.from, l.to + 1).filter(v => v > 0)), c: meanOf(D.c.slice(l.from, l.to + 1).filter(v => v > 0)) });
    }
    out.groups = [...byKey.values()].map(gr => {
      const L = gr.laps, nrep = L.length, avgP = meanOf(L.map(x => x.avgP)), target = meanOf(L.map(x => x.target));
      const inN = L.reduce((a, x) => a + x.inN, 0);
      const reached = L.filter(x => x.t90 != null);
      return { key: gr.key, label: gr.label, d: gr.d, trunc: gr.trunc, short: gr.short, n: nrep, from: gr.from,
        target, avgP, maxP: Math.max(...L.map(x => x.maxP)), diff: avgP - target, diffPct: target ? (avgP - target) / target * 100 : null,
        inRangePct: inN ? L.reduce((a, x) => a + x.inR, 0) / inN * 100 : null,
        stab: meanOf(L.map(x => x.stab)),
        reps: L.map(x => ({ avgP: x.avgP, maxP: x.maxP, t90: x.t90 })),
        t90: reached.length ? meanOf(reached.map(x => x.t90)) : null, t90Miss: nrep - reached.length,
        drop: nrep >= 2 && L[0].avgP > 0 ? (L[0].avgP - L[nrep - 1].avgP) / L[0].avgP * 100 : null,
        avgH: meanOf(L.map(x => x.h)), avgC: meanOf(L.map(x => x.c)) };
    }).sort((a, b) => a.from - b.from);
    out.compliance = { pct: counted ? inR / counted * 100 : null, secs: counted, inSecs: inR };
    // carico previsto: dal programma se salvato per intero, altrimenti dagli obiettivi registrati
    const fullSteps = steps.length && steps.every(s => s.a != null || s.free);
    const planned = fullSteps ? estimate(steps, ftp) : estimateSeries(g.map(v => v == null ? 0.5 * ftp : v), ftp);
    planned.np = planned.IF * ftp; planned.source = fullSteps ? 'programma' : 'obiettivi registrati';
    out.load = { planned, actual: { dur: sum.dur, np: sum.np, IF: sum.IF, tss: sum.tss } };
    return out;
  }

  // Modifiche e interruzioni registrate durante l'allenamento (sess.events); le sessioni vecchie non le hanno.
  function describeEvents(sess) {
    const ev = Array.isArray(sess.events) ? sess.events : [];
    const out = [];
    for (const e of ev) {
      const at = e.at || 0;
      if (e.k === 'resume' && e.dur >= 15) out.push({ at, text: `Pausa di ${durLabel(e.dur)} al minuto ${fmtT(at)}` });
      else if (e.k === 'offset' && e.v) out.push({ at, text: `Blocco ${e.label || ''} (${fmtT(at)}): ${e.v > 0 ? '+' : '−'}${Math.abs(e.v)} W rispetto al programma`.replace('Blocco  (', 'Blocco (') });
      else if (e.k === 'intensity') out.push({ at, text: e.v === 100 ? `Intensità riportata al 100% dal minuto ${fmtT(at)}` : `Intensità portata al ${e.v}% dal minuto ${fmtT(at)}` });
      else if (e.k === 'mode') out.push({ at, text: `Modalità ${e.v === 'erg' ? 'ERG' : 'pendenza'} dal minuto ${fmtT(at)}` });
      else if (e.k === 'rescue') out.push({ at, text: e.on ? `Protezione ERG attivata al minuto ${fmtT(at)} (watt dimezzati)` : `Protezione ERG disattivata al minuto ${fmtT(at)}` });
      else if (e.k === 'skip') out.push({ at, text: `Blocco ${e.label || ''} saltato al minuto ${fmtT(at)}`.replace('Blocco  saltato', 'Blocco saltato') });
    }
    return out.sort((a, b) => a.at - b.at);
  }

  // Una riga per gruppo di blocchi, adatta al messaggio per il coach.
  function workLines(an, cadEst) {
    return (an.groups || []).map(g => {
      const name = `${g.label} ${durLabel(g.d)}${g.n > 1 ? ` ×${g.n}` : ''}${g.trunc ? ' (interrotto)' : ''}`;
      if (g.short) {
        let s = `${name}: media ${rnd(g.avgP)} W, picco ${rnd(g.maxP)} W (obiettivo ${rnd(g.target)} W)`;
        if (g.t90 != null) s += `, 90% in ${rnd(g.t90)}″` + (g.t90Miss ? ` (mancato ${g.t90Miss} volte su ${g.n})` : '');
        else s += ', 90% non raggiunto';
        if (g.drop != null && Math.abs(g.drop) >= 0.5) s += `, ${g.drop > 0 ? 'calo' : 'aumento'} ${Math.abs(rnd(g.drop))}% sull’ultima`;
        return s;
      }
      return `${name}: media ${rnd(g.avgP)} W (obiettivo ${rnd(g.target)} W)` + (g.avgH ? `, ${rnd(g.avgH)} bpm` : '') + (g.avgC != null ? `, ${rnd(g.avgC)} rpm${cadEst ? ' (stimata)' : ''}` : '');
    });
  }

  /* ---------- Export FIT (Garmin Flexible & Interoperable Data Transfer) ---------- */
  const FIT_EPOCH = 631065600;
  const CRC_T = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
  function crc16(crc, byte) {
    let tmp = CRC_T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ tmp ^ CRC_T[byte & 0xF];
    tmp = CRC_T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ tmp ^ CRC_T[(byte >> 4) & 0xF];
    return crc;
  }
  const INVALID = { 0x00: 0xFF, 0x02: 0xFF, 0x84: 0xFFFF, 0x86: 0xFFFFFFFF, 0x8C: 0, 0x83: 0x7FFF };
  const LIMIT = { 0x00: 0xFE, 0x02: 0xFE, 0x84: 0xFFFE, 0x86: 0xFFFFFFFE, 0x8C: 0xFFFFFFFE, 0x83: 0x7FFE };

  function FitWriter() {
    const out = [], defs = {};
    return {
      def(local, global, fields) {
        out.push(0x40 | local, 0, 0, global & 0xff, (global >> 8) & 0xff, fields.length);
        fields.forEach(([n, s, bt]) => out.push(n, s, bt));
        defs[local] = fields;
      },
      rec(local, values) {
        out.push(local & 0x0f);
        defs[local].forEach(([, s, bt], i) => {
          let v = values[i];
          if (v == null || !isFinite(v)) v = INVALID[bt];
          else { v = Math.round(v); if (bt === 0x83 && v < 0) v = Math.max(-0x7FFF, v) + 0x10000; else v = Math.max(0, Math.min(LIMIT[bt], v)); }
          for (let k = 0; k < s; k++) out.push(Math.floor(v / Math.pow(256, k)) % 256);
        });
      },
      bytes() {
        const size = out.length;
        const h = [14, 0x20, 2132 & 0xff, 2132 >> 8, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, 0x2E, 0x46, 0x49, 0x54];
        let hc = 0; h.forEach(b => { hc = crc16(hc, b); });
        h.push(hc & 0xff, hc >> 8);
        const all = h.concat(out);
        let c = 0; all.forEach(b => { c = crc16(c, b); });
        all.push(c & 0xff, c >> 8);
        return new Uint8Array(all);
      }
    };
  }

  function buildFit(sess, sum) {
    const D = sess.data, n = D.t.length;
    const T0 = Math.floor(sess.start / 1000) - FIT_EPOCH;
    const ts = i => T0 + D.t[i];
    const tz = -new Date(sess.start).getTimezoneOffset() * 60;
    const w = FitWriter();
    const U8 = 0x02, U16 = 0x84, U32 = 0x86, EN = 0x00;
    w.def(0, 0, [[0, 1, EN], [1, 2, U16], [2, 2, U16], [3, 4, 0x8C], [4, 4, U32]]);
    w.rec(0, [4, 255, 1, (sess.start / 1000) % 4000000000 || 1, T0]);
    w.def(1, 21, [[253, 4, U32], [0, 1, EN], [1, 1, EN]]);
    w.def(2, 20, [[253, 4, U32], [7, 2, U16], [4, 1, U8], [3, 1, U8], [6, 2, U16], [5, 4, U32]]);
    w.rec(1, [T0 + (n ? D.t[0] : 0), 0, 0]);
    for (let i = 0; i < n; i++) {
      if (i > 0 && D.t[i] - D.t[i - 1] > 1) { w.rec(1, [ts(i - 1), 0, 4]); w.rec(1, [ts(i), 0, 0]); }
      w.rec(2, [ts(i), D.p[i], D.c[i], D.h[i] || null, D.v[i] != null ? D.v[i] / 3.6 * 1000 : null, D.d[i] != null ? D.d[i] * 100 : null]);
    }
    const tEnd = n ? ts(n - 1) : T0;
    w.rec(1, [tEnd, 0, 4]);
    w.def(3, 19, [[253, 4, U32], [254, 2, U16], [0, 1, EN], [1, 1, EN], [2, 4, U32], [7, 4, U32], [8, 4, U32], [9, 4, U32], [11, 2, U16], [13, 2, U16], [14, 2, U16], [15, 1, U8], [16, 1, U8], [17, 1, U8], [18, 1, U8], [19, 2, U16], [20, 2, U16], [24, 1, EN], [25, 1, EN], [39, 1, EN]]);
    const laps = sum.laps && sum.laps.length ? sum.laps : [{ from: 0, to: n - 1 }];
    const p = D.p.map(v => v || 0);
    laps.forEach((l, k) => {
      if (!n) return;
      const sl = a => a.slice(l.from, l.to + 1);
      const lp = sl(p), lc = sl(D.c).filter(v => v > 0), lh = sl(D.h).filter(v => v > 0), lv = sl(D.v).filter(v => v != null);
      const el = D.t[l.to] - D.t[l.from] + 1;
      const dist = (D.d[l.to] || 0) - (l.from > 0 ? D.d[l.from - 1] || 0 : 0);
      w.rec(3, [ts(l.to), k, 9, 1, ts(l.from), el * 1000, lp.length * 1000, dist * 100, lp.reduce((a, b) => a + b, 0) / 1000,
        lv.length ? mean(lv) / 3.6 * 1000 : null, lv.length ? max(lv) / 3.6 * 1000 : null,
        lh.length ? mean(lh) : null, lh.length ? max(lh) : null, lc.length ? mean(lc) : null, lc.length ? max(lc) : null,
        mean(lp), max(lp), k === laps.length - 1 ? 7 : 0, 2, 6]);
    });
    w.def(4, 18, [[253, 4, U32], [254, 2, U16], [0, 1, EN], [1, 1, EN], [2, 4, U32], [5, 1, EN], [6, 1, EN], [7, 4, U32], [8, 4, U32], [9, 4, U32], [11, 2, U16], [14, 2, U16], [15, 2, U16], [16, 1, U8], [17, 1, U8], [18, 1, U8], [19, 1, U8], [20, 2, U16], [21, 2, U16], [25, 2, U16], [26, 2, U16], [28, 1, EN], [34, 2, U16], [35, 2, U16], [36, 2, U16], [45, 2, U16]]);
    w.rec(4, [tEnd, 0, 8, 1, T0 + (n ? D.t[0] : 0), 2, 6, sum.elapsed * 1000, sum.dur * 1000, sum.dist * 100, sum.kj,
      sum.avgV != null ? sum.avgV / 3.6 * 1000 : null, sum.maxV != null ? sum.maxV / 3.6 * 1000 : null,
      sum.avgH, sum.maxH, sum.avgC, sum.maxC, sum.avgP, sum.maxP, 0, laps.length, 0,
      sum.np, sum.tss != null ? sum.tss * 10 : null, sum.IF != null ? sum.IF * 1000 : null, sum.ftp]);
    w.def(5, 34, [[253, 4, U32], [0, 4, U32], [1, 2, U16], [2, 1, EN], [3, 1, EN], [4, 1, EN], [5, 4, U32]]);
    w.rec(5, [tEnd, sum.dur * 1000, 1, 0, 26, 1, tEnd + tz]);
    return w.bytes();
  }


  // Scostamento dall'obiettivo sugli ultimi secondi: 'ok' entro ±5% (o ±4 W), 'near' entro ±10%, poi 'low' / 'high'.
  function powerStatus(recent, target) {
    if (!target || target <= 0 || !recent || recent.length < 4) return null;
    const m = mean(recent), d = Math.round(m - target), pct = (m - target) / target * 100;
    const a = Math.abs(pct), ad = Math.abs(d);
    const state = (a <= 5 || ad <= 4) ? 'ok' : a <= 10 ? 'near' : d < 0 ? 'low' : 'high';
    return { state, diff: d, pct };
  }
  // Durata detta a voce: 90 → «1 minuto e 30», 300 → «5 minuti», 45 → «45 secondi».
  function sayDur(s) {
    s = Math.round(s);
    if (s < 60) return s + ' secondi';
    const m = Math.floor(s / 60), r = s % 60;
    return (m === 1 ? 'un minuto' : m + ' minuti') + (r ? ' e ' + r : '');
  }
  // Le etichette scritte non sempre si leggono bene: «Ripetuta 1/4» → «Ripetuta 1 di 4», «3×10′» → «3 per 10 minuti».
  function sayText(s) {
    return String(s || '')
      .replace(/(\d+)\s*\/\s*(\d+)/g, (_, a, b) => `${a} ${+a <= +b ? 'di' : 'e'} ${b}`).replace(/(\d)\s*[x×]\s*(?=\d)/gi, '$1 per ')
      .replace(/(\d)\s*[′']/g, '$1 minuti').replace(/(\d)\s*[″"]/g, '$1 secondi')
      .replace(/(\d)\s*W\b/g, '$1 watt').replace(/(\d)\s*rpm\b/gi, '$1 pedalate al minuto')
      .replace(/\bZ(\d)\b/g, 'zona $1').replace(/VO2\s*max/gi, 'Vu o due max')
      .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/_+/g, ' ').replace(/ {2,}/g, ' ').trim();
  }
  const CHEERS = ['Ottimo ritmo.', 'Stai andando bene, continua così.', 'Pedalata fluida: respira e rilassa le spalle.', 'Sei in controllo.', 'Bel lavoro, mantieni questo ritmo.', 'Molto bene, la costanza paga.'];
  const CHEERS_END = ['Ci siamo quasi, tieni duro.', 'Ultimi secondi, resta regolare.', 'Ancora poco, forza.', 'Resisti, è quasi finita.'];
  // Voce italiana migliore tra quelle del telefono: se l'utente ne ha scelta una, quella; altrimenti la più naturale (premium/enhanced/neural, poi locale).
  function voiceScore(v) {
    const n = (v.name || '') + ' ' + (v.voiceURI || '');
    let sc = 0;
    if (/^it([-_]IT)?$/i.test(v.lang || '')) sc += 1;
    if (/premium|enhanced|migliorat|natural|neural|wavenet/i.test(n)) sc += 6;
    if (/google/i.test(n)) sc += 2;
    if (v.localService) sc += 3;
    if (/compact|espeak|robot|novelty/i.test(n)) sc -= 4;
    return sc;
  }
  function pickVoice(voices, wanted) {
    const it = (voices || []).filter(v => /^it([-_]|$)/i.test(v.lang || ''));
    if (!it.length) return null;
    if (wanted) { const w = it.find(v => v.name === wanted); if (w) return w; }
    return it.slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0];
  }
  // Watt detti a voce: arrotondati a 5 (mai meno di 5), così non suona da robot.
  const roundW5 = n => Math.max(5, Math.round(Math.abs(n) / 5) * 5);
  // nome del blocco durante l'allenamento, uguale a voce e sullo schermo: «Tempo» fa pensare ai minuti
  function sayLabel(step) {
    return step.label === 'Tempo' ? 'Ritmo medio' : step.label || '';
  }
  const cheer = (end, n) => { const a = end ? CHEERS_END : CHEERS; return a[Math.abs(n) % a.length]; };

  return { UUID, cleanWorkout, cleanProfile, cleanSession, sayText, sayLabel, powerStatus, sayDur, cheer, pickVoice, voiceScore, roundW5, parseIndoorBikeData, parseHeartRate, makeCpsParser, makeCscParser, cadFactor, cadFromSpeed, COG_TEETH, nameFromFile, parseFeatures, parsePowerRange, cmd,
    ZONES, zoneIndex, hrZoneIndex, expand, stepTarget, totalDur, locate, estimate, analyze, describeEvents, workLines, fmtT, durLabel,
    parseZwo, parseErgMrc, parseWorkoutFile, normPower, bestAvg, summarize, buildFit, mean };
})();
if (typeof module !== 'undefined') module.exports = Core;
