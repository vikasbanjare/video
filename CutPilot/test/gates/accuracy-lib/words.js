// words.js — turn a hand-labelled script into a timed word list with a truth label per word.
//
// A case is a list of turns: [speaker, text]. Inside text:
//   {F um}            filler that should be cut            {D matlab,}   stand-alone discourse filler, cut
//   {R main}          a word said twice by mistake (cut)   {S I was go-} false start, cut
//   {T ...}           an earlier, worse take of a line (cut, the later take is kept)
//   {A arre ruko}     an off-script aside between takes (cut)
//   {K very very}     a trap: looks cuttable, must stay (emphasis, a reply, a verb)
//   |0.8|             the pause before the next word, in seconds
// A new turn starts after a 0.55 s pause (same speaker) or 0.3 s (the other person).
'use strict';
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function parse(text) {
  const out = []; let i = 0, gap = null;
  const re = /\{([FDRSTAK]) ([^}]*)\}|\|([\d.]+)\||(\S+)/g; let m;
  while ((m = re.exec(text))) {
    if (m[3]) { gap = +m[3]; continue; }
    const cat = m[1] || null, body = m[1] ? m[2] : m[4];
    body.split(/\s+/).filter(Boolean).forEach((w, k) => { out.push({ text: w, cat, gap: k === 0 ? gap : null }); gap = null; });
  }
  return out;
}

function timed(turns, seed) {
  const r = rng(seed || 7), words = [];
  let t = 0.5, prevSpk = null;
  turns.forEach(([spk, text], ti) => {
    const toks = parse(text);
    toks.forEach((tk, k) => {
      let gap;
      if (tk.gap != null) gap = tk.gap;
      else if (k === 0 && ti > 0) gap = spk === prevSpk ? 0.55 + 0.3 * r() : 0.25 + 0.15 * r();
      else if (tk.cat === 'F' || (toks[k - 1] && toks[k - 1].cat === 'F')) gap = 0.12 + 0.2 * r();
      else if (/[,]$/.test(toks[k - 1] ? toks[k - 1].text : '')) gap = 0.15 + 0.15 * r();
      else gap = 0.03 + 0.09 * r();
      if (k === 0 && ti === 0) gap = 0;
      t += gap;
      const bare = tk.text.replace(/[^\p{L}\p{N}']/gu, '');
      let d = tk.cat === 'F' ? 0.3 + 0.25 * r() : Math.min(0.75, 0.1 + 0.055 * [...bare].length) * (0.85 + 0.3 * r());
      words.push({ start: +t.toFixed(3), end: +(t + d).toFixed(3), text: tk.text, speaker: spk, cat: tk.cat });
      t += d;
    });
    prevSpk = spk;
  });
  return words;
}
module.exports = { parse, timed };
