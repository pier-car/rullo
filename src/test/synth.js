// Sessioni sintetiche per le prove del report (usate da test_report.js).
const C = require('../core.js'); const fs = require('fs'); const path = require('path');
const FTP = 150;
function loadSteps() {
  const w = C.parseWorkoutFile(fs.readFileSync(path.join(__dirname, 'coach_sprint.zwo'), 'utf8'), 'coach_sprint.zwo');
  return { w, steps: C.expand(w.blocks) };
}
// Segue il programma; negli sprint la potenza sale con 3 s di ritardo e l'ultima ripetuta è del ~5% più bassa.
function build({ lag = 3, lastScale = 0.95, full = true, withG = true, events } = {}) {
  const { w, steps } = loadSteps();
  const D = { t: [], p: [], c: [], h: [], v: [], d: [], g: [], st: [] };
  let t = 0, sprint = 0;
  steps.forEach((s, si) => {
    const tg = Math.round(C.stepTarget(s, 0, FTP)), isSp = s.label === 'Sprint';
    const rep = isSp ? sprint++ : -1;
    for (let k = 0; k < s.d; k++) {
      let p = tg;
      if (isSp) { const sc = rep === 11 ? lastScale : 1; p = k < lag ? 100 : (k === 5 ? Math.round(437 * sc) : Math.round(400 * sc)); }
      D.t.push(t++); D.p.push(p); D.c.push(90); D.h.push(140); D.v.push(30); D.d.push(t * 8); D.g.push(withG ? tg : null); D.st.push(si);
    }
  });
  const sess = { id: 's-synth', start: Date.UTC(2026, 11, 1, 18, 0), name: w.name, ftp: FTP, cadEst: false, data: D,
    steps: steps.map(s => full ? { label: s.label, d: s.d, a: s.a, b: s.b, abs: !!s.abs, free: !!s.free } : { label: s.label, d: s.d }) };
  if (events) sess.events = events;
  return sess;
}
module.exports = { build, loadSteps, FTP };
// da riga di comando: stampa la sessione in JSON  (node synth.js [libera|vecchia|eventi])
if (require.main === module) {
  const kind = process.argv[2] || '';
  let sess;
  if (kind === 'libera') { sess = build({ withG: false }); sess.steps = null; sess.name = 'Pedalata libera'; }
  else if (kind === 'vecchia') { sess = build({ full: false }); sess.name = 'Vecchia con programma'; }
  else sess = build({ events: [{ at: 700, k: 'pause' }, { at: 700, k: 'resume', dur: 95 }, { at: 1500, k: 'offset', step: 20, label: 'Soglia', v: -10 }, { at: 900, k: 'intensity', v: 95 }] });
  console.log(JSON.stringify(sess));
}
