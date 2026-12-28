/*
 * Pulse — the finished short.
 *
 * The owner: "how can we make the caption and short videos content more
 * better". "Make clip" cut the moment as it was spoken — every pause and
 * "um" kept, starting on "so…" / "accha…", no captions, no title — and the
 * moment finder needed an AI key. What holds viewers on a short (the short
 * tools and their retention data agree): the first 3 seconds decide (half
 * the drop-off happens there), burned-in captions (+15–25% retention), no
 * dead air, a short text hook on screen while the hook is said.
 *
 * Pure and DOM-free except drawHookCard (which is handed a canvas), so it
 * unit-tests in Node; main.js renders with ffmpeg and places the captions
 * with Pulse's own caption pipeline.
 *   trimEnds(words)          the clip starts on the hook, not on a filler
 *   tightenPlan(words, o)    which stretches of the source to keep (pauses
 *                            shortened, "um"/"uh" cut) and every kept word
 *                            on the short's own timeline
 *   localHighlights(segs, o) the strongest moments without an AI key
 *   hookText(h)              the few words shown on screen for 3 s
 *   drawHookCard(cv, text)   that text as a card at the top of the frame
 */
(function (root, factory) {
  var lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  if (root) root.CPShorts = lib;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function norm(t) {
    return String(t == null ? '' : t).toLowerCase()
      .replace(/^[\s"'“”‘’(\[¿¡]+|[\s"'“”‘’)\].,!?;:…।॥۔؟-]+$/g, '');
  }
  function has(set, t) { return Object.prototype.hasOwnProperty.call(set, norm(t)); }

  // sounds that carry no words — never kept in a short
  var HESITATION = { um: 1, umm: 1, ummm: 1, uh: 1, uhh: 1, uhm: 1, erm: 1, hmm: 1, hmmm: 1, hm: 1, mmm: 1, mhm: 1,   // not "mm": "a 35 mm lens"
                     // Hindi script: the same sounds Clean up cuts (transcript.js FILLER_WORDS)
                     'हम्म': 1, 'हम्मम': 1, 'हम्मम्म': 1, 'उम्म': 1, 'उम': 1, 'उम्मम': 1, 'अम्म': 1, 'अं': 1, 'अंअ': 1, 'अंह': 1,
                     'आआ': 1, 'आआआ': 1, 'एम्म': 1, 'उह': 1, 'उहह': 1, 'ऊह': 1, 'ऊं': 1, 'ऊँ': 1, 'एं': 1, 'एँ': 1, 'हं': 1, 'हँ': 1 };
  // words a speaker warms up with before the real first line. Only at the very
  // start (and end) of a clip — inside a sentence "so" and "to" are real words.
  // "because" too: "Because what I'm trying to do today is…" (the owner's
  // webinar) is a whole claim without it
  var LEAD_IN = { so: 1, okay: 1, ok: 1, alright: 1, right: 1, well: 1, yeah: 1, yes: 1, like: 1, basically: 1, actually: 1, and: 1, but: 1, because: 1, kyunki: 1, 'क्योंकि': 1,
                  accha: 1, achha: 1, acha: 1, toh: 1, to: 1, haan: 1, han: 1, ha: 1, matlab: 1, dekho: 1, aur: 1, lekin: 1, par: 1,
                  'अच्छा': 1, 'तो': 1, 'हाँ': 1, 'हां': 1, 'मतलब': 1, 'देखो': 1, 'और': 1, 'लेकिन': 1 };
  var TAIL_OFF = { so: 1, and: 1, but: 1, like: 1, okay: 1, ok: 1, right: 1, yeah: 1, toh: 1, to: 1, aur: 1, accha: 1, achha: 1, haan: 1,
                   'तो': 1, 'और': 1, 'अच्छा': 1, 'हाँ': 1 };

  function isHesitation(t) { return has(HESITATION, t); }

  /* The words of a moment without the warm-up before its first real word
     and the trail-off after its last ("so… accha… THE line … so"). Keeps at
     least `keep` words. */
  function trimEnds(words, keep) {
    var w = (words || []).filter(function (x) { return x && String(x.text || '').trim() && !isHesitation(x.text); });
    keep = keep || 3;
    var a = 0, b = w.length;
    while (b - a > keep && has(LEAD_IN, w[a].text)) a++;
    while (b - a > keep && has(TAIL_OFF, w[b - 1].text)) b--;
    return w.slice(a, b);
  }

  /* Which stretches of the source make the short, and where each kept word
     lands on the short's own timeline. words: [{text,start,end}] in source
     seconds, already trimmed. A pause longer than maxGap becomes keepGap;
     "um"/"uh" are cut like a pause. lead/tail: room before the first word
     and after the last.
     → { segments: [{start,end}] (source), words: [{text,start,end}] (short),
         duration, removed (seconds cut) } */
  function tightenPlan(words, o) {
    o = o || {};
    var maxGap = o.maxGap != null ? o.maxGap : 0.35, keepGap = o.keepGap != null ? o.keepGap : 0.14;
    var lead = o.lead != null ? o.lead : 0.08, tail = o.tail != null ? o.tail : 0.3;
    var w = (words || []).filter(function (x) { return x && String(x.text || '').trim() && !isHesitation(x.text) && +x.end >= +x.start; })
      .map(function (x) { return { text: String(x.text), start: +x.start, end: +x.end }; })
      .sort(function (a, b) { return a.start - b.start; });
    if (!w.length) return { segments: [], words: [], duration: 0, removed: 0 };
    if (o.tight === false) { maxGap = Infinity; }
    // where the "um"s sat: one between two kept words is cut out even when the
    // hole it leaves is shorter than a pause worth cutting (an "um" of up to
    // 0.3 s stayed audible in the short, with no caption under it; found by audit)
    var ums = (words || []).filter(function (x) { return x && isHesitation(x.text) && +x.end > +x.start; })
      .map(function (x) { return { start: +x.start, end: +x.end }; });
    function umBetween(a, b) { for (var u = 0; u < ums.length; u++) if (ums[u].start >= a - 0.001 && ums[u].end <= b + 0.001) return ums[u]; return null; }
    var segs = [], cur = { start: Math.max(0, w[0].start - lead), end: w[0].end };
    for (var i = 1; i < w.length; i++) {
      var gap = w[i].start - cur.end;
      var um = (o.tight === false) ? null : umBetween(cur.end, w[i].start);
      if (um && gap <= maxGap) {
        cur.end = Math.min(cur.end + keepGap / 2, um.start);
        segs.push(cur);
        cur = { start: Math.max(um.end, w[i].start - keepGap / 2), end: w[i].end };
      } else if (gap > maxGap) {
        cur.end = cur.end + keepGap / 2;
        segs.push(cur);
        cur = { start: w[i].start - keepGap / 2, end: w[i].end };
      } else cur.end = Math.max(cur.end, w[i].end);
    }
    cur.end += tail;
    segs.push(cur);
    // the short's clock: each segment follows the last with no gap
    var out = [], offs = [], t = 0;
    segs.forEach(function (s) { offs.push(t - s.start); t += s.end - s.start; });
    var si = 0;
    w.forEach(function (x) {
      while (si < segs.length - 1 && x.start >= segs[si].end) si++;
      out.push({ text: x.text, start: +(x.start + offs[si]).toFixed(3), end: +(Math.min(x.end, segs[si].end) + offs[si]).toFixed(3) });
    });
    var span = segs[segs.length - 1].end - segs[0].start;
    return { segments: segs.map(function (s) { return { start: +s.start.toFixed(3), end: +s.end.toFixed(3) }; }),
             words: out, duration: +t.toFixed(3), removed: +Math.max(0, span - t).toFixed(3) };
  }

  /* Sentence-sized lines of the short's words, for the caption pipeline. */
  // a line ends at its LATEST word's end (overlapping stamps), never before it starts
  function spanEnd(ws) {
    var e = -Infinity;
    for (var i = 0; i < ws.length; i++) if (ws[i].end > e) e = ws[i].end;
    return Math.max(e, ws[0].start);
  }
  function sentenceCues(words) {
    var cues = [], cur = [];
    (words || []).forEach(function (w, i, all) {
      cur.push(w);
      var nx = all[i + 1];
      if (/[.!?।॥۔؟…]["'”’)\]]*$/.test(w.text) || !nx || nx.start - w.end > 0.6 || cur.length >= 14) {
        cues.push({ start: cur[0].start, end: spanEnd(cur), text: cur.map(function (x) { return x.text; }).join(' ') });
        cur = [];
      }
    });
    return cues;
  }

  /* The transcript as sentence-sized lines for finding moments: [{text,start,end,brk}].
     brk: the line ends where the speaker really stopped (a sentence mark, a
     clear pause, the other person starting) — a short may end there.
     A transcript with sentence marks is split at them (and at a 0.8 s pause,
     or every 14 words). One with almost none — the on-computer Hindi engine
     often writes a whole answer as one run of words — was cut every 14 words,
     so lines began and ended mid-sentence and no short could fit to them
     (measured: 3 in 4 AI picks dropped, the rest opening mid-thought). There
     the speaker's own longest pauses are the sentence ends: a gap among the
     longest tenth of this recording's gaps (0.3–0.8 s) ends a line, and a run
     with no such pause is split at its longest gap by 25 words. */
  var SENT_MARK = /[.!?।॥۔؟…]["'”’)\]]*$/;
  function momentLines(words) {
    var w = (words || []).filter(function (x) { return x && String(x.text || '').trim(); }), segs = [], i;
    if (!w.length) return segs;
    var marks = 0, gaps = [];
    for (i = 0; i < w.length; i++) { if (SENT_MARK.test(w[i].text)) marks++; if (i) gaps.push(+w[i].start - +w[i - 1].end); }
    function line(a, b, brk) { var c = w.slice(a, b); segs.push({ text: c.map(function (x) { return x.text; }).join(' '), start: +c[0].start, end: +c[c.length - 1].end, brk: !!brk }); }
    function gapAt(k) { return k + 1 < w.length ? +w[k + 1].start - +w[k].end : 99; }
    function turn(k) { var a = w[k].speaker, b = k + 1 < w.length ? w[k + 1].speaker : null; return a != null && b != null && a !== '' && b !== '' && String(a) !== String(b); }
    var a = 0;
    if (marks * 30 >= w.length) {
      for (i = 0; i < w.length; i++) {
        var ends = SENT_MARK.test(w[i].text), g = gapAt(i);
        if (ends || g > 0.8 || turn(i) || i - a + 1 >= 14 || i === w.length - 1) { line(a, i + 1, ends || g > 0.8 || turn(i) || i === w.length - 1); a = i + 1; }
      }
      return segs;
    }
    gaps.sort(function (x, y) { return x - y; });
    var thr = Math.max(0.3, Math.min(0.8, gaps.length ? gaps[Math.floor(0.9 * (gaps.length - 1))] : 0.6));
    for (i = 0; i < w.length; i++) {
      var stop = i === w.length - 1 || turn(i) || (gapAt(i) >= thr && i - a + 1 >= 3);
      if (stop) { line(a, i + 1, true); a = i + 1; continue; }
      if (i - a + 1 >= 25) {                       // no pause long enough: split at the longest one
        var best = a + 2, bg = -1;
        for (var k = a + 2; k < i; k++) if (gapAt(k) > bg) { bg = gapAt(k); best = k; }
        line(a, best + 1, false); a = best + 1;
      }
    }
    return segs;
  }

  // ---- finding moments without an AI key ---------------------------------
  // Word edges that know Devanagari: JavaScript's \b only sees a–z/0–9, so
  // every Hindi word in these lists (क्या, सच, गलती, आप, और…) could never
  // match — a Hindi transcript had no hooks and "और फिर…" never read as
  // mid-thought.
  var L = 'A-Za-z0-9_\\u0900-\\u0963\\u0966-\\u097F';   // the danda (। ॥) ends a word, like "."
  function words(list, anchored) {
    return new RegExp((anchored ? '^' : '(?:^|[^' + L + '])') + '(' + list + ')(?=$|[^' + L + '])', 'i');
  }
  var QUESTION_START = words('why|how|what|who|when|where|which|is|are|do|does|did|can|should|would|kya|kyun|kyon|kaise|kaun|kitna|kitne|kab|kahan|क्या|क्यों|कैसे|कौन|कितना|कितने|कब|कहाँ|कहां', true);
  var STRONG = words('secret|secrets|mistake|mistakes|never|nobody|no one|truth|biggest|best|worst|stop|money|million|crore|lakh|lakhs|rich|broke|free|hack|hacks|why|warning|shocking|actually|exactly|important|problem|easy|simple|fastest|only|everyone|sach|galti|kabhi|sabse|raaz|paisa|paise|zindagi|asli|seedha|bilkul|सच|सच्चाई|गलती|गलतियां|कभी|सबसे|राज़|राज|पैसा|पैसे|ज़िंदगी|जिंदगी|असली|करोड़|लाख');
  var NUMBER = new RegExp('(\\d|[०-९]|%|(?:^|[^' + L + '])(one|two|three|five|ten|hundred|thousand|ek|teen|paanch|das|sau|hazaar|lakh|crore|एक|दो|तीन|पांच|पाँच|दस|सौ|हज़ार|हजार)(?=$|[^' + L + ']))', 'i');
  var YOU = words("you|your|you're|aap|aapko|aapka|aapki|tum|tumhe|tumhara|आप|आपको|आपका|आपकी|तुम|तुम्हें|तुम्हारा");
  var CONNECTIVE = words('and|but|so|because|also|then|which|that|aur|lekin|par|toh|to|kyunki|isliye|phir|matlab|yaani|yani|accha|achha|acha|haan|bilkul|wahi|और|लेकिन|पर|तो|क्योंकि|इसलिए|फिर|मतलब|यानी|अच्छा|हाँ|हां|बिल्कुल|वही', true);
  var BACKREF = words('as i said|like i said|earlier|that one|this one|jaise maine kaha|pehle bataya|wahi|जैसा मैंने कहा|पहले बताया|वही');
  var ENDS = /[.!?।॥۔؟…]["'”’)\]]*\s*$/;

  // Hindi asks in the middle or at the end: "सबसे बड़ी गलती क्या है?" ("what is
  // the biggest mistake"), often written with a comma, not a question mark
  var HI_QUESTION = words('क्या|क्यों|कैसे|कौन|कितना|कितने|कितनी|कब|कहाँ|कहां|kya|kyun|kyon|kaise|kaun|kitna|kitne|kitni|kab|kahan');
  var HI_ASK_END = new RegExp('(?:^|[^' + L + '])(है|हैं|था|थी|थे|hai|hain|tha|thi|the)[\\s,.!।]*$', 'i');
  function hookScore(text) {
    var t = String(text || '').trim(), s = 0, why = [];
    if (/\?\s*$/.test(t) || QUESTION_START.test(t) || (HI_QUESTION.test(t) && HI_ASK_END.test(t))) { s += 22; why.push('opens on a question'); }
    if (STRONG.test(t)) { s += 18; why.push('a bold claim'); }
    if (NUMBER.test(t)) { s += 10; why.push('a number'); }
    if (YOU.test(t)) { s += 8; why.push('talks to the viewer'); }
    if (CONNECTIVE.test(t)) { s -= 25; why.push('starts mid-thought'); }
    if (BACKREF.test(t)) { s -= 20; }
    return { score: s, why: why };
  }

  /* The strongest self-contained moments of a transcript, by its own words:
     a window of whole sentences, minLen–maxLen seconds, that opens on a hook
     (a question, a bold claim, a number, "you") and ends on a sentence end;
     brisk speech scores higher. Best first, no overlaps.
     segs: [{text,start,end}] (sentences); o: {min,max,count}. */
  function localHighlights(segs, o) {
    o = o || {};
    var minS = o.min || 15, maxS = o.max || 60, want = o.count || 6;
    segs = (segs || []).filter(function (s) { return s && String(s.text || '').trim() && +s.end > +s.start; });
    var cands = [];
    for (var i = 0; i < segs.length; i++) {
      var hk = hookScore(segs[i].text);
      if (hk.score < 0) continue;                    // never open mid-thought
      var words = 0, chars = 0;
      for (var j = i; j < segs.length; j++) {
        var dur = segs[j].end - segs[i].start;
        if (j > i && segs[j].start - segs[j - 1].end > 3) break;   // a long silence ends the moment
        words += String(segs[j].text).split(/\s+/).filter(Boolean).length;
        chars += String(segs[j].text).length;
        if (dur > maxS) break;
        if (dur < minS) continue;
        var endsClean = ENDS.test(segs[j].text);
        var wps = words / Math.max(1, dur);
        var s = 40 + hk.score + (endsClean ? 12 : -15) + Math.max(-10, Math.min(12, (wps - 2) * 8));
        // the middle of the length range reads best
        var mid = (minS + maxS) / 2, spread = Math.max(1, (maxS - minS) / 2);
        s -= Math.abs(dur - mid) / spread * 6;
        cands.push({ i: i, j: j, start: +segs[i].start, end: +segs[j].end, dur: dur, score: s, why: hk.why.concat(endsClean ? ['ends on a full stop'] : []) });
      }
    }
    cands.sort(function (a, b) { return b.score - a.score || a.start - b.start; });
    var picked = [];
    for (var k = 0; k < cands.length && picked.length < want; k++) {
      var c = cands[k];
      if (picked.some(function (p) { return c.start < p.end && p.start < c.end; })) continue;
      picked.push(c);
    }
    return picked.map(function (c) {
      var body = [];
      for (var m = c.i; m <= c.j; m++) body.push(String(segs[m].text).trim());
      var hook = String(segs[c.i].text).trim();
      return { start: c.start, end: c.end, dur: c.dur, score: Math.round(Math.max(1, Math.min(99, c.score))),
               title: titleFrom(hook), hook: hook.slice(0, 120), reason: c.why.length ? c.why.join(', ') : 'a complete thought',
               text: body.join(' '), local: true };
    });
  }

  /* A few words of a line as a title: up to 6 words, its own case. */
  function titleFrom(line) {
    var all = String(line || '').replace(/["“”]/g, '').split(/\s+/).filter(Boolean);
    var ws = all.length <= 8 ? all : all.slice(0, 6);
    var t = ws.join(' ').replace(/[,;:–—-]+$/, '') + (all.length > 8 ? '…' : '');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Clip';
  }

  /* The text shown on screen while the hook is said: the moment's title
     (3–6 words), else the start of its hook line — never more than 7 words. */
  function hookText(h) {
    var t = String((h && (h.title && h.title !== 'Clip' ? h.title : h.hook)) || '').replace(/\s+/g, ' ').trim();
    var ws = t.split(' ').filter(Boolean);
    if (ws.length > 7) t = ws.slice(0, 7).join(' ') + '…';
    return t;
  }

  /* Draw the hook card on a W×H transparent canvas: bold dark words on a
     white rounded card near the top (below the app's own top bar, above the
     face), at most 3 lines, the words shrunk until they fit 84% of the
     width. Returns the card's box. */
  function drawHookCard(cv, text, o) {
    o = o || {};
    var W = cv.width, H = cv.height, ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    text = String(text || '').trim();
    if (!text) return null;
    var deva = /[ऀ-ॿ]/.test(text);
    var family = deva ? '"Kohinoor Devanagari", "Noto Sans Devanagari", "Mukta", "Nirmala UI", sans-serif'
                      : '"Montserrat", "Arial Black", "Helvetica Neue", Arial, sans-serif';
    var maxW = W * 0.84, fs = Math.round(Math.min(W, H) * 0.075), minFs = Math.round(Math.min(W, H) * 0.04), lines;
    function wrap(limit) {
      ctx.font = '800 ' + fs + 'px ' + family;
      var ws = text.split(/\s+/), out = [], cur = '';
      for (var i = 0; i < ws.length; i++) {
        var tryL = cur ? cur + ' ' + ws[i] : ws[i];
        if (ctx.measureText(tryL).width <= limit || !cur) cur = tryL;
        else { out.push(cur); cur = ws[i]; }
      }
      if (cur) out.push(cur);
      return out;
    }
    for (;;) {
      lines = wrap(maxW - fs * 0.9);
      var widest = Math.max.apply(null, lines.map(function (l) { return ctx.measureText(l).width; }));
      if ((lines.length <= 3 && widest <= maxW - fs * 0.9) || fs <= minFs) break;
      fs = Math.max(minFs, Math.round(fs * 0.9));
    }
    // balanced lines: the narrowest width that still needs no more lines
    // ("Why most people / fail" → "Why most / people fail")
    if (lines.length > 1) {
      var lo = 0, hi = maxW - fs * 0.9;
      for (var it = 0; it < 14; it++) {
        var mid = (lo + hi) / 2;
        if (wrap(mid).length <= lines.length) hi = mid; else lo = mid;
      }
      lines = wrap(hi);
    }
    var lh = Math.round(fs * 1.18), padX = Math.round(fs * 0.45), padY = Math.round(fs * 0.3);
    var tw = Math.max.apply(null, lines.map(function (l) { return ctx.measureText(l).width; }));
    var bw = Math.min(W - 2, Math.round(tw + padX * 2)), bh = lines.length * lh + padY * 2;
    var bx = Math.round((W - bw) / 2), by = Math.round(H * (o.topPct != null ? o.topPct : 0.12));
    var r = Math.round(fs * 0.35);
    ctx.fillStyle = o.cardColor || '#ffffff';
    ctx.beginPath();
    ctx.moveTo(bx + r, by); ctx.lineTo(bx + bw - r, by); ctx.arcTo(bx + bw, by, bx + bw, by + r, r);
    ctx.lineTo(bx + bw, by + bh - r); ctx.arcTo(bx + bw, by + bh, bx + bw - r, by + bh, r);
    ctx.lineTo(bx + r, by + bh); ctx.arcTo(bx, by + bh, bx, by + bh - r, r);
    ctx.lineTo(bx, by + r); ctx.arcTo(bx, by, bx + r, by, r);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = o.textColor || '#111111';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    lines.forEach(function (l, i) { ctx.fillText(l, W / 2, by + padY + lh * i + lh / 2); });
    return { x: bx, y: by, w: bw, h: bh, fontSize: fs, lines: lines };
  }

  /* ffmpeg's select expression keeping these segments (times relative to `base`). */
  function selectExpr(segments, base) {
    base = base || 0;
    return segments.map(function (s) {
      return 'between(t,' + Math.max(0, s.start - base).toFixed(3) + ',' + Math.max(0, s.end - base).toFixed(3) + ')';
    }).join('+');
  }

  return {
    isHesitation: isHesitation,
    trimEnds: trimEnds,
    tightenPlan: tightenPlan,
    sentenceCues: sentenceCues,
    momentLines: momentLines,
    hookScore: hookScore,
    localHighlights: localHighlights,
    titleFrom: titleFrom,
    hookText: hookText,
    drawHookCard: drawHookCard,
    selectExpr: selectExpr
  };
});
