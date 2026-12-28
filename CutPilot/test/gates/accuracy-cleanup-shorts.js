/*
 * accuracy-cleanup-shorts.js — the edits are measured, not just "no crash".
 *
 * The owner (2026-12-28): the podcast edit, Clean up's defaults and Shorts were
 * still "not accurate" while every gate was green — no gate scored what the
 * cuts and picks actually were. This one does, on hand-labelled moments
 * (accuracy-lib/): Hinglish, Devanagari and English podcast speech, punctuated
 * and not, with fillers, words said twice, false starts, retakes and asides an
 * editor cuts, and traps they keep (emphasis, a list's points, a reply, "like"
 * the verb).
 *   · one-tap Clean up, as its boxes start, cuts every labelled word and
 *     wrongly cuts none — on the set it was fixed on AND on a second set
 *     written afterwards and never tuned on;
 *   · its boxes start the way that is measured (Filler words ticked) and the
 *     one tap runs the sure "said twice" rule;
 *   · AI-picked Shorts start and end on whole sentences, and none is dropped,
 *     even on a transcript with no punctuation (3 in 4 were dropped, the rest
 *     opened mid-sentence).
 * Pure Node.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('./accuracy-lib/cleanup.js');
const SH = require('./accuracy-lib/shorts.js');
let failed = 0;
const report = (ok, msg) => { if (!ok) failed++; console.log('  ' + (ok ? '✓' : '✗') + ' ' + msg); };
console.log('accuracy: Clean up and Shorts, scored against labelled edits');

for (const [label, file] of [['tuned set', 'cleanup-cases.js'], ['held-out set', 'cleanup-cases-2.js']]) {
  const r = C.run(C.DEFAULT, require('./accuracy-lib/' + file));
  const cut = Object.keys(r.tally).filter(k => !/keep/.test(k)).reduce((a, k) => a + r.tally[k].n, 0);
  report(!r.misses.length && !r.falseCuts.length, 'Clean up (' + label + '): ' + (cut - r.misses.length) + ' of ' + cut + ' words an editor cuts are cut, ' +
    r.falseCuts.length + ' kept words cut' + (r.misses.length ? ' — missed ' + r.misses.slice(0, 4).join('; ') : '') +
    (r.falseCuts.length ? ' — WRONG ' + r.falseCuts.slice(0, 4).join('; ') : ''));
}
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
report(/id="ac-do-fillers" checked/.test(html), 'Clean up starts with Filler words ticked (um / uh / aaa were never cut by the one tap)');
const main = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'main.js'), 'utf8');
const takesOn = (main.match(/function takesOn\(words, edges\) \{[\s\S]*?\n      \}\n/) || [''])[0];
report(/CPTakes\.findStumbles\(words\)/.test(takesOn) && /needsReview/.test(takesOn), 'the one tap cuts the sure "said twice" stumbles (main main, I I think), not the ones to hear first');

for (const punct of [true, false]) {
  const t = SH.aiPath(punct).tally;
  const what = punct ? 'punctuated transcript' : 'transcript with no punctuation';
  report(t.none === 0 && t.startClean === t.n && t.endClean === t.n, 'Shorts (' + what + '): ' + t.n + ' AI picks, ' + t.none + ' dropped, ' +
    t.startClean + ' start and ' + t.endClean + ' end on a whole sentence');
}
if (failed) { console.log('ACCURACY: ' + failed + ' failed'); process.exit(1); }
console.log('ACCURACY: Clean up cuts what an editor cuts and keeps what they keep; Shorts start and end on whole sentences ✓');
