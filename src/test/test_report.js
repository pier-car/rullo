// Prove di Core.analyze / workLines / describeEvents con dati sintetici (nessun browser).
const C = require('../core.js'); const assert = require('assert'); const { build, loadSteps, FTP } = require('./synth.js');
const near = (a, b, e = 0.01) => assert(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const prof = { ftp: FTP, hrMax: 190 };

// 1. Il file del coach: 12 sprint da 413 W, durata 3240 s
const { steps } = loadSteps();
const sp = steps.filter(s => s.label === 'Sprint');
assert.strictEqual(sp.length, 12); sp.forEach(s => { assert.strictEqual(Math.round(C.stepTarget(s, 0, FTP)), 413); assert.strictEqual(s.d, 10); });
assert.strictEqual(C.totalDur(steps), 3240);

// 2. Sessione che segue il programma, con 3 s di ritardo negli sprint e ultima ripetuta al 95%
const sess = build();
const sum = C.summarize(sess, prof), an = C.analyze(sess, prof, sum);
assert.strictEqual(an.hasProgram, true);
const labels = an.groups.map(g => `${g.label} ${C.durLabel(g.d)} ×${g.n}`);
assert.deepStrictEqual(labels, ['Tempo 30″ ×5', 'Sprint 10″ ×12', 'Tempo 4′ ×1', 'Soglia 3′ ×1'], labels.join(' | '));
const s = an.groups.find(g => g.label === 'Sprint');
const repAvg = (300 + 6 * 400 + 437) / 10, lastAvg = (300 + 6 * 380 + Math.round(437 * 0.95)) / 10;   // 313,7 e 299,5
near(s.avgP, (11 * repAvg + lastAvg) / 12); near(s.target, 413, 0); assert.strictEqual(s.maxP, 437);
near(s.diff, s.avgP - 413); near(s.diffPct, (s.avgP - 413) / 413 * 100);
assert.strictEqual(s.n, 12); assert.strictEqual(s.reps.length, 12); assert(s.short);
assert.deepStrictEqual(s.reps.map(r => r.t90), new Array(12).fill(3)); near(s.t90, 3, 0); assert.strictEqual(s.t90Miss, 0);
near(s.drop, (repAvg - lastAvg) / repAvg * 100); near(s.drop, 4.53, 0.01);
// percentuale nel ±5%: ignorati i primi secondi (10 s se il blocco dura ≥60 s, altrimenti 3 s); fuori: il picco di 437 W (11 volte) e 6 s dell'ultima ripetuta
const scored = steps.reduce((a, x) => a + x.d - (x.d >= 60 ? 10 : 3), 0);
assert.strictEqual(an.compliance.secs, scored); assert.strictEqual(an.compliance.inSecs, scored - 11 - 6);
near(an.compliance.pct, (scored - 17) / scored * 100, 1e-9);
// blocchi lunghi: stabilità nulla, perché il programma è seguito esattamente
const soglia = an.groups.find(g => g.label === 'Soglia'); near(soglia.avgP, 147, 0); near(soglia.stab, 0, 1e-9); assert.strictEqual(soglia.n, 1);
// carico previsto dal programma salvato (estimate) ed eseguito
const est = C.estimate(steps, FTP); near(an.load.planned.tss, est.tss, 1e-9); near(an.load.planned.IF, est.IF, 1e-9); assert.strictEqual(an.load.planned.source, 'programma');
assert(an.load.actual.tss < an.load.planned.tss);

// 3. Messaggio per il coach: una riga per gruppo, niente 12 righe
const lines = C.workLines(an, false);
assert.strictEqual(lines.length, 4, lines.join('\n'));
const sl = lines.filter(l => l.startsWith('Sprint'));
assert.strictEqual(sl.length, 1);
assert.strictEqual(sl[0], 'Sprint 10″ ×12: media 313 W, picco 437 W (obiettivo 413 W), 90% in 3″, calo 5% sull’ultima');
assert(lines.some(l => l.startsWith('Tempo 30″ ×5: media 125 W (obiettivo 125 W)')));
assert(lines.some(l => l === 'Tempo 4′: media 125 W (obiettivo 125 W), 140 bpm, 90 rpm') || lines.some(l => l.startsWith('Tempo 4′:')));
assert(lines.some(l => l.startsWith('Soglia 3′: media 147 W (obiettivo 147 W), 140 bpm, 90 rpm')));
assert(!lines.some(l => /Riscaldamento|Defaticamento|Recupero|Fondo/.test(l)));
assert(C.workLines(an, true).some(l => l.includes('90 rpm (stimata)')));

// 4. Sprint non raggiunto: potenza che non arriva al 90%
const weak = build({ lastScale: 0.5 }); const aw = C.analyze(weak, prof);
const sw = aw.groups.find(g => g.label === 'Sprint'); assert.strictEqual(sw.t90Miss, 1); assert.strictEqual(sw.reps[11].t90, null);
assert(C.workLines(aw, false).find(l => l.startsWith('Sprint')).includes('mancato 1 volte su 12'));

// 5. Sessione vecchia: programma salvato senza a/b (solo etichetta e durata) -> carico previsto dagli obiettivi registrati
const old = build({ full: false }), ao = C.analyze(old, prof);
assert.strictEqual(ao.hasProgram, true); assert.strictEqual(ao.load.planned.source, 'obiettivi registrati');
near(ao.load.planned.tss, est.tss, 0.5); assert.deepStrictEqual(ao.groups.map(g => g.label), ['Tempo', 'Sprint', 'Tempo', 'Soglia']);
assert.strictEqual(ao.eventsRecorded, false); assert.deepStrictEqual(ao.events, []);

// 6. Senza programma (uscita libera, o sessione senza obiettivi): nessun errore, nessun confronto
const free = build({ withG: false }); free.steps = null; const af = C.analyze(free, prof);
assert.strictEqual(af.hasProgram, false); assert.deepStrictEqual(af.groups, []); assert.strictEqual(af.compliance, null);
assert.deepStrictEqual(C.workLines(af, false), []);
const noG = build({ withG: false }); assert.strictEqual(C.analyze(noG, prof).hasProgram, false);

// 7. Blocchi con ripetute numerate ("Ripetuta 1/3") raggruppati; recuperi esclusi
{
  const w = C.parseZwo('<workout_file><workout><Warmup Duration="300" PowerLow="0.5" PowerHigh="0.7"/><IntervalsT Repeat="3" OnDuration="120" OffDuration="60" OnPower="1.0" OffPower="0.5"/><Cooldown Duration="300" PowerLow="0.6" PowerHigh="0.4"/></workout></workout_file>');
  const st = C.expand(w.blocks); const D = { t: [], p: [], c: [], h: [], v: [], d: [], g: [], st: [] }; let t = 0;
  st.forEach((x, i) => { const tg = Math.round(C.stepTarget(x, 0, FTP)); for (let k = 0; k < x.d; k++) { D.t.push(t++); D.p.push(tg + (x.kind === 'on' ? (i === 3 ? -9 : 3) : 0)); D.c.push(null); D.h.push(null); D.v.push(0); D.d.push(0); D.g.push(tg); D.st.push(i); } });
  const a = C.analyze({ name: 'x', start: 0, ftp: FTP, steps: st.map(x => ({ label: x.label, d: x.d, a: x.a, b: x.b, abs: false })), data: D }, prof);
  assert.strictEqual(a.groups.length, 1); assert.strictEqual(a.groups[0].label, 'Ripetuta'); assert.strictEqual(a.groups[0].n, 3); assert.strictEqual(a.groups[0].target, 150);
  assert.strictEqual(C.workLines(a, false)[0], 'Ripetuta 2′ ×3: media 149 W (obiettivo 150 W)');
}

// 8. Modifiche e interruzioni registrate
const evs = [{ at: 700, k: 'pause' }, { at: 700, k: 'resume', dur: 95 }, { at: 800, k: 'resume', dur: 4 }, { at: 1500, k: 'offset', step: 20, label: 'Soglia', v: -10 },
  { at: 1600, k: 'offset', step: 21, label: 'Tempo', v: 0 }, { at: 900, k: 'intensity', v: 95 }, { at: 1000, k: 'mode', v: 'sim' }, { at: 1100, k: 'rescue', on: true }, { at: 1110, k: 'rescue', on: false }, { at: 1200, k: 'skip', step: 3, label: 'Recupero' }];
const ae = C.analyze(build({ events: evs }), prof);
assert.strictEqual(ae.eventsRecorded, true);
assert.deepStrictEqual(ae.events.map(e => e.text), [
  'Pausa di 1′35″ al minuto 11:40', 'Intensità portata al 95% dal minuto 15:00', 'Modalità pendenza dal minuto 16:40',
  'Protezione ERG attivata al minuto 18:20 (watt dimezzati)', 'Protezione ERG disattivata al minuto 18:30', 'Blocco Recupero saltato al minuto 20:00',
  'Blocco Soglia (25:00): −10 W rispetto al programma']);
assert.deepStrictEqual(C.analyze(build({ events: [] }), prof).events, []); assert.strictEqual(C.analyze(build({ events: [] }), prof).eventsRecorded, true);
console.log('test_report.js: ok');
