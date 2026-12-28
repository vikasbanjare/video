// shorts.js — do Shorts start where the moment starts and end where it ends?
// The AI names moments by line number and is often a line or two off; Pulse
// then fits the pick to whole sentences (smartedit.fitClip). This replays that
// on a labelled podcast, with and without punctuation (the on-computer Hindi
// engine often writes none), and scores where each short starts and ends.
//   node test/gates/accuracy-lib/shorts.js [--show]
'use strict';
const path = require('path');
const JS = path.join(__dirname, '..', '..', '..', 'js');
const SE = require(path.join(JS, 'smartedit.js'));
const SH = require(path.join(JS, 'shorts.js'));
const POD = require('./podcast.js');
const SHOW = process.argv.includes('--show');
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// words with timing; each sentence knows its index
function words(punct, seed) {
  const r = rng(seed), out = []; let t = 1;
  POD.forEach(([spk, text], si) => {
    t += si === 0 ? 0 : (POD[si - 1][0] === spk ? 0.25 + 0.5 * r() : 0.35 + 0.4 * r());
    let toks = text.split(/\s+/);
    if (!punct) toks = toks.map(w => w.replace(/[.,!?]+$/, ''));
    toks.forEach((w, k) => {
      if (k) t += /,$/.test(toks[k - 1]) ? 0.2 + 0.2 * r() : 0.04 + 0.1 * r();
      const d = Math.min(0.7, 0.1 + 0.055 * w.length) * (0.85 + 0.3 * r());
      out.push({ text: w, start: +t.toFixed(3), end: +(t + d).toFixed(3), sent: si, first: k === 0, last: k === toks.length - 1 });
      t += d;
    });
  });
  return out;
}
// main.js highlightSegments(): CPShorts.momentLines, each line knowing its words
function segments(w) {
  return SH.momentLines(w).map(s => Object.assign(s, { w: w.filter(x => x.start >= s.start - 1e-6 && x.end <= s.end + 1e-6) }));
}
const MOMENTS = []; let open = null;
POD.forEach((l, i) => { if (l[2] === '<') open = i; if (l[2] === '>') { MOMENTS.push({ a: open, b: i }); open = null; } });

function judge(w, start, end, m) {
  const first = w.find(x => x.start >= start - 0.01), last = w.slice().reverse().find(x => x.end <= end + 0.01);
  const startOk = first && first.first && first.sent === m.a;
  const startClean = first && first.first;                       // at least a sentence start
  const endOk = last && last.last && last.sent === m.b;
  const endClean = last && last.last;
  return { startOk, startClean, endOk, endClean, first, last };
}

function aiPath(punct) {
  const tally = { n: 0, start: 0, startClean: 0, end: 0, endClean: 0, none: 0 }, notes = [];
  for (let seed = 1; seed <= 12; seed++) {
    const w = words(punct, seed * 31), segs = segments(w), r = rng(seed);
    MOMENTS.forEach((m, mi) => {
      const sA = segs.findIndex(s => s.w[0].sent === m.a && s.w[0].first);
      let sB = -1; segs.forEach((s, k) => { if (s.w[s.w.length - 1].sent === m.b) sB = k; });
      // the AI's pick: right, or a line or two off at either end
      const off = () => { const x = r(); return x < 0.5 ? 0 : x < 0.7 ? -1 : x < 0.9 ? 1 : (r() < 0.5 ? -2 : 2); };
      const from = Math.max(0, sA + off()), to = Math.min(segs.length - 1, Math.max(from, sB + off()));
      const fit = SE.fitClip(segs, from, to, 15, 60);
      tally.n++;
      if (!fit) { tally.none++; notes.push('moment ' + (mi + 1) + ' dropped'); return; }
      const j = judge(w, fit.start, fit.end, m);
      if (j.startOk) tally.start++; if (j.startClean) tally.startClean++;
      if (j.endOk) tally.end++; if (j.endClean) tally.endClean++;
      if (!j.startClean || !j.endClean) notes.push('moment ' + (mi + 1) + ': opens "' + segs[fit.from].text.slice(0, 50) + '…" ends "…' + segs[fit.to].text.slice(-45) + '"');
    });
  }
  return { tally, notes };
}
function localPath(punct) {
  const w = words(punct, 7), segs = segments(w);
  const hl = SH.localHighlights(segs, { min: 15, max: 60, count: 4 });
  let hit = 0; const lines = [];
  hl.forEach(h => {
    const m = MOMENTS.find(mm => { const j = judge(w, h.start, h.end, mm); return j.first && j.first.sent >= mm.a && j.last.sent <= mm.b + 1 && j.first.sent <= mm.b; });
    if (m) hit++;
    lines.push((m ? '  ✓ ' : '  ✗ ') + h.hook.slice(0, 60) + ' … (' + Math.round(h.dur) + 's)');
  });
  return { hit, of: MOMENTS.length, lines };
}
module.exports = { aiPath, localPath, MOMENTS };
if (require.main === module) {
const pct = (a, b) => String(Math.round(100 * a / b)).padStart(3) + '%';
[true, false].forEach(punct => {
  const r = aiPath(punct), t = r.tally;
  console.log('\n== AI picks, ' + (punct ? 'punctuated transcript' : 'transcript with no punctuation') + ' (' + t.n + ' picks)');
  console.log('  starts on the moment\'s first sentence ' + pct(t.start, t.n) + '   on some sentence start ' + pct(t.startClean, t.n));
  console.log('  ends on the moment\'s last sentence   ' + pct(t.end, t.n) + '   on some sentence end   ' + pct(t.endClean, t.n));
  console.log('  dropped (no fit)                     ' + pct(t.none, t.n));
  if (SHOW) [...new Set(r.notes)].slice(0, 12).forEach(n => console.log('    ' + n));
  const l = localPath(punct);
  console.log('  without an AI key: ' + l.hit + ' of 4 picks are real moments');
  if (SHOW) l.lines.forEach(x => console.log('  ' + x));
});
}
