// cleanup.js — how well does one-tap Clean up (Balanced) cut what a careful editor cuts, and
// keep what they keep? Runs the panel's own word rules on the hand-labelled cases.
//   node test/gates/accuracy-lib/cleanup.js [--show]
'use strict';
const path = require('path');
const JS = path.join(__dirname, '..', '..', '..', 'js');
const T = require(path.join(JS, 'takes.js'));
const TR = require(path.join(JS, 'transcript.js'));
const { timed } = require('./words.js');
const CASES = require(process.env.CASES ? './' + process.env.CASES : './cleanup-cases.js');
const SHOW = process.argv.includes('--show');

function people(words) {   // main.js takesPeople, 'auto'
  const per = {}; let n = 0, talkers = 0;
  words.forEach(w => { if (w.speaker != null) { per[w.speaker] = (per[w.speaker] || 0) + 1; n++; } });
  if (!n) return null;
  for (const k in per) if (per[k] >= Math.max(3, 0.1 * n)) talkers++;
  return talkers >= 2 ? 'many' : 'one';
}
function sure(d) { return !d.needsReview && !d.estimated; }

// what each configuration cuts, as the panel computes it
const CONFIGS = {
  'takes': (w, on) => T.findRepeatedTakes(w, { minRun: 3, sim: 0.6, keep: 'best', people: people(w) }).deletes.filter(sure),
  'fillers': (w) => { const c = []; c.words = w; return TR.findFillerRanges(c, { extra: false, padding: 0.02 }).ranges; },
  'stumbles': (w) => T.findStumbles(w).filter(sure),
};
const CUT = { F: 'filler', D: 'filler', R: 'repeat', S: 'false start', T: 'retake', A: 'aside' };

function run(names, cases) {
  cases = cases || CASES;
  const tally = {}; const falseCuts = [], misses = [];
  cases.forEach((cs, ci) => {
    const w = timed(cs.turns, 11 + ci);
    const plain = w.map(x => ({ start: x.start, end: x.end, text: x.text, speaker: x.speaker }));
    let cuts = []; names.forEach(n => { cuts = cuts.concat(CONFIGS[n](plain)); });
    const isCut = x => cuts.some(c => (x.start + x.end) / 2 > c.start && (x.start + x.end) / 2 < c.end);
    w.forEach(x => {
      const key = x.cat && CUT[x.cat] ? CUT[x.cat] : (x.cat === 'K' ? 'trap (keep)' : 'speech (keep)');
      const t = tally[key] = tally[key] || { n: 0, ok: 0 };
      const want = !!(x.cat && CUT[x.cat]), got = isCut(x);
      t.n++; if (want === got) t.ok++;
      if (!want && got) falseCuts.push(cs.name + ': "' + x.text + '"');
      if (want && !got) misses.push(cs.name + ': "' + x.text + '"');
    });
  });
  return { tally, falseCuts, misses };
}

function report(label, names) {
  const r = run(names);
  console.log('\n== ' + label);
  Object.keys(r.tally).forEach(k => { const t = r.tally[k]; console.log('  ' + k.padEnd(16) + String(Math.round(100 * t.ok / t.n)).padStart(4) + '%  (' + t.ok + '/' + t.n + ' words right)'); });
  const cutW = Object.keys(r.tally).filter(k => !/keep/.test(k)).reduce((a, k) => a + r.tally[k].n, 0);
  const caught = Object.keys(r.tally).filter(k => !/keep/.test(k)).reduce((a, k) => a + r.tally[k].ok, 0);
  console.log('  → caught ' + caught + ' of ' + cutW + ' words an editor cuts; ' + r.falseCuts.length + ' words wrongly cut');
  if (SHOW) { r.misses.forEach(m => console.log('    missed  ' + m)); r.falseCuts.forEach(m => console.log('    WRONG   ' + m)); }
  return r;
}
const DEFAULT = ['takes', 'fillers', 'stumbles'];   // Clean up's one tap, as the boxes start
module.exports = { run, CONFIGS, DEFAULT };
if (require.main === module) {
  report('One tap, default ticks (silences, repeated takes, filler words)', DEFAULT);
  report('Only Repeated takes ticked', ['takes', 'stumbles']);
}
