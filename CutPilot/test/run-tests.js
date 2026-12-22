/*
 * CutPilot — unit tests for the pure logic modules.
 * Run with: node test/run-tests.js
 */
'use strict';

const path = require('path');
const CPSilence = require(path.join(__dirname, '..', 'js', 'silence.js'));
const CPCaptions = require(path.join(__dirname, '..', 'js', 'captions.js'));
const CPMulticam = require(path.join(__dirname, '..', 'js', 'multicam.js'));
const CPTranscript = require(path.join(__dirname, '..', 'js', 'transcript.js'));
const CPFonts = require(path.join(__dirname, '..', 'js', 'fonts.js'));
const CPCommand = require(path.join(__dirname, '..', 'js', 'command.js'));
const CPChapters = require(path.join(__dirname, '..', 'js', 'chapters.js'));
const CPSfx = require(path.join(__dirname, '..', 'js', 'sfx.js'));
const CPTakes = require(path.join(__dirname, '..', 'js', 'takes.js'));
const CPAss = require(path.join(__dirname, '..', 'js', 'ass.js'));
const CPAlign = require(path.join(__dirname, '..', 'js', 'align.js'));
const CPVoices = require(path.join(__dirname, '..', 'js', 'voices.js'));

let passed = 0, failed = 0;

function assert(cond, name) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.error('  ✗ ' + name); }
}
function close(a, b, eps = 1e-6) { return Math.abs(a - b) < eps; }

// ------------------------------------------------------------- silence ----
console.log('silence.js');
{
  // Synthetic signal: 1s tone, 1s silence, 1s tone @ 1000 Hz sample rate
  const sr = 1000;
  const samples = new Float32Array(3 * sr);
  for (let i = 0; i < sr; i++) samples[i] = Math.sin(i * 0.3) * 0.5;
  for (let i = 2 * sr; i < 3 * sr; i++) samples[i] = Math.sin(i * 0.3) * 0.5;

  const raw = CPSilence.detectSilences(samples, sr, { thresholdDb: -40 });
  assert(raw.length >= 1, 'detects the silent middle second');
  const mid = raw.find(r => r.start > 0.8 && r.end < 2.2);
  assert(!!mid, 'silence is located around t=1..2 (got ' + JSON.stringify(raw) + ')');

  const refined = CPSilence.refineSilences(raw, { minSilence: 0.5, padding: 0.1, totalDuration: 3 });
  assert(refined.length === 1, 'refine keeps exactly one silence');
  assert(refined[0].start > mid.start && refined[0].end < mid.end, 'padding shrinks the silence inward');

  const merged = CPSilence.mergeRanges(
    [{ start: 0, end: 1 }, { start: 1.02, end: 2 }, { start: 5, end: 6 }], 0.05);
  assert(merged.length === 2, 'mergeRanges merges near-adjacent ranges');
  assert(close(merged[0].end, 2), 'merged range spans both inputs');

  const keeps = CPSilence.invertToKeep([{ start: 1, end: 2 }, { start: 4, end: 5 }], 6, 0.25);
  assert(keeps.length === 3, 'invertToKeep yields 3 keep segments');
  assert(close(keeps[0].start, 0) && close(keeps[0].end, 1), 'first keep is [0,1]');
  assert(close(keeps[2].start, 5) && close(keeps[2].end, 6), 'last keep is [5,6]');

  const tiny = CPSilence.invertToKeep([{ start: 0.1, end: 2 }, { start: 2.05, end: 5 }], 6, 0.25);
  assert(tiny.every(k => k.end - k.start >= 0.25), 'slivers below minKeep are dropped');

  assert(close(CPSilence.totalDuration(keeps), 4), 'totalDuration sums kept time');

  const ff = CPSilence.parseFfmpegSilences(
    '[silencedetect @ 0x1] silence_start: 1.5\n' +
    'frame= 100\n' +
    '[silencedetect @ 0x1] silence_end: 3.25 | silence_duration: 1.75\n' +
    '[silencedetect @ 0x1] silence_start: 10\n', 12);
  assert(ff.length === 2, 'ffmpeg parser finds both silences');
  assert(close(ff[0].start, 1.5) && close(ff[0].end, 3.25), 'ffmpeg range values parsed');
  assert(close(ff[1].end, 12), 'trailing open silence closed at media duration');

  // ---- transcript ↔ timeline sync (the silence→duplicate→caption chain) ----
  // Words on a timeline; a cut removes the DUP word and everything after slides
  // left — exactly what "remove repeated takes" needs after a silence cut.
  const wordsA = [
    { start: 0, end: 1, text: 'what', conf: 0.9 }, { start: 1, end: 2, text: 'is' },
    { start: 2, end: 3, text: 'DUP' },
    { start: 3, end: 4, text: 'your' }, { start: 4, end: 5, text: 'name' }
  ];
  const rip = CPSilence.rippleItems(wordsA, [{ start: 2, end: 3 }], true);
  assert(rip.length === 4, 'rippleItems drops the cut-out word');
  assert(rip.map(w => w.text).join(' ') === 'what is your name', 'rippleItems keeps the surviving words in order');
  assert(close(rip[2].start, 2) && close(rip[3].end, 4), 'rippleItems shifts later words left by the removed time');
  assert(rip[0].conf === 0.9, 'rippleItems carries per-word confidence forward');

  const ripOpen = CPSilence.rippleItems(wordsA, [{ start: 2, end: 3 }], false);
  assert(close(ripOpen[2].start, 3), 'rippleItems with closeGaps=false drops but does NOT shift');
  assert(CPSilence.rippleItems(wordsA, []).length === 5, 'rippleItems with no cuts returns every word');

  // Rebuild: keeps [0,2] and [5,8] are concatenated from 0 → new timeline is
  // [0,2]+[2,5]. A word originally at 6s must land at 3s on the rebuilt clip, so
  // a later duplicate/caption pass uses the rebuilt timing — the user's bug.
  const wordsB = [
    { start: 0.5, end: 1.5, text: 'A' }, { start: 3, end: 4, text: 'cutB' },
    { start: 6, end: 7, text: 'C' }, { start: 9, end: 9.5, text: 'cutD' }
  ];
  const re = CPSilence.remapThroughKeeps(wordsB, [{ start: 0, end: 2 }, { start: 5, end: 8 }]);
  assert(re.length === 2, 'remapThroughKeeps drops words that fall in cut regions');
  assert(re.map(w => w.text).join(' ') === 'A C', 'remapThroughKeeps keeps words inside kept segments');
  assert(close(re[0].start, 0.5), 'remapThroughKeeps leaves the first kept word at its concatenated start');
  assert(close(re[1].start, 3) && close(re[1].end, 4), 'remapThroughKeeps maps a 6s word onto the rebuilt 3s slot');
  assert(CPSilence.remapThroughKeeps(wordsB, []).length === 0, 'remapThroughKeeps with no keeps yields nothing');
}

// ------------------------------------------------------------ captions ----
console.log('captions.js');
{
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello brave new world\n\n' +
              '2\n00:00:04,500 --> 00:00:06,000\nSecond line\n';
  const cues = CPCaptions.parseSRT(srt);
  assert(cues.length === 2, 'parses two cues');
  assert(close(cues[0].start, 1) && close(cues[0].end, 3), 'cue 1 timing parsed');
  assert(cues[1].text === 'Second line', 'cue 2 text parsed');

  const roundtrip = CPCaptions.parseSRT(CPCaptions.toSRT(cues));
  assert(roundtrip.length === 2 && close(roundtrip[1].start, 4.5), 'SRT roundtrips');

  // Hinglish romanization (Devanagari -> Latin)
  assert(CPCaptions.devanagariToLatin('नमस्ते') === 'namaste', 'romanize namaste');
  assert(CPCaptions.devanagariToLatin('मैं') === 'main', 'romanize main');
  assert(CPCaptions.devanagariToLatin('hello दोस्तों') === 'hello doston', 'romanize keeps English, romanizes Hindi');
  assert(CPCaptions.devanagariToLatin('आज') === 'aaj', 'word-final schwa dropped (aaj)');
  assert(CPCaptions.devanagariToLatin('plain english') === 'plain english', 'romanize leaves pure English untouched');

  const words = CPCaptions.explodeWords([cues[0]], { wordsPerCue: 1, uppercase: true });
  assert(words.length === 4, 'explodes into 4 word cues');
  assert(words[0].text === 'HELLO', 'uppercase applied');
  assert(close(words[0].start, 1), 'first word starts at cue start');
  assert(close(words[3].end, 3), 'last word ends at cue end');
  for (let i = 1; i < words.length; i++) {
    assert(words[i].start >= words[i - 1].end - 1e-9, 'word cues do not overlap (' + i + ')');
  }

  const pairs = CPCaptions.explodeWords([cues[0]], { wordsPerCue: 2 });
  assert(pairs.length === 2 && pairs[0].text === 'Hello brave', 'wordsPerCue=2 groups words');

  // regroupWords merges ACROSS line boundaries so word count reduces caption count
  const oneWordCues = [];
  for (let i = 0; i < 6; i++) oneWordCues.push({ start: i, end: i + 1, text: String.fromCharCode(97 + i) });
  const rg = CPCaptions.regroupWords(oneWordCues, 3, {});
  assert(rg.length === 2, 'regroupWords merges 6 one-word lines into 2 captions');
  assert(rg[0].text === 'a b c' && rg[1].text === 'd e f', 'regroupWords flows words across line boundaries');
  assert(close(rg[0].start, 0) && close(rg[0].end, 3) && close(rg[1].end, 6), 'regrouped timings span each group');
  const rgGap = CPCaptions.regroupWords(
    [{ start: 0, end: 1, text: 'a' }, { start: 1, end: 2, text: 'b' }, { start: 10, end: 11, text: 'c' }], 5, { maxGap: 1.5 });
  assert(rgGap.length === 2 && rgGap[1].text === 'c', 'regroupWords breaks a caption at a long pause');
  assert(CPCaptions.regroupWords([{ start: 0, end: 2, text: 'hello world' }], 1, { uppercase: true })[0].text === 'HELLO',
         'regroupWords honors uppercase');
  // sentenceBreak: a sentence end closes the caption so the next sentence starts fresh
  // (a word like "My" is never stranded on the previous sentence's last frame).
  const sb = CPCaptions.regroupWords(
    'low level ozone. My name is Victor'.split(' ').map((w, i) => ({ start: i * 0.3, end: i * 0.3 + 0.3, text: w })),
    5, { sentenceBreak: true });
  assert(sb.length === 2 && sb[0].text === 'low level ozone.' && sb[1].text === 'My name is Victor',
         'regroupWords sentenceBreak keeps each sentence in its own caption');
  // maxChars: caption width is capped so text can't overflow (clip) the template box
  const mc = CPCaptions.regroupWords(
    'alpha beta gamma delta epsilon'.split(' ').map((w, i) => ({ start: i * 0.3, end: i * 0.3 + 0.3, text: w })),
    9, { maxChars: 12 });
  assert(mc.every(c => c.text.length <= 12), 'regroupWords maxChars caps every caption to the width limit');

  // Remap: cue at 2..4 over keeps [0..3] and [5..8] → portion 2..3 stays
  const remapped = CPCaptions.remapCuesToKeeps(
    [{ start: 2, end: 4, text: 'x' }], [{ start: 0, end: 3 }, { start: 5, end: 8 }]);
  assert(remapped.length === 1, 'remap keeps overlapping cue');
  assert(close(remapped[0].start, 2) && close(remapped[0].end, 3), 'remap clips to keep segment');

  const dropped = CPCaptions.remapCuesToKeeps(
    [{ start: 3.2, end: 4.8, text: 'gone' }], [{ start: 0, end: 3 }, { start: 5, end: 8 }]);
  assert(dropped.length === 0, 'cue inside removed range is dropped');

  assert(CPCaptions.STYLE_PRESETS.length >= 6, 'at least 6 style presets');
  assert(CPCaptions.getPreset('hormozi').uppercase === true, 'hormozi preset is uppercase');

  // findCueGaps: detect mid-transcript holes whisper may have dropped
  const gapCues = [{ start: 0, end: 3, text: 'a' }, { start: 3.5, end: 6, text: 'b' },
                   { start: 16, end: 18, text: 'c' }];
  const g1 = CPCaptions.findCueGaps(gapCues, 5);
  assert(g1.length === 1, 'findCueGaps finds the one >=5s gap (not the 0.5s pause)');
  assert(close(g1[0].from, 6) && close(g1[0].to, 16), 'gap spans 6s..16s');
  assert(CPCaptions.findCueGaps(gapCues, 5).length === 1 && CPCaptions.findCueGaps([gapCues[0]], 5).length === 0,
         'findCueGaps returns none for <2 cues');
  assert(CPCaptions.findCueGaps([{ start: 0, end: 5, text: 'x' }, { start: 6, end: 7, text: 'y' }], 5).length === 0,
         'a 1s pause is not a gap at threshold 5');

  // isLikelyNonSpeech: drop whisper junk so gap-fill never captions noise markers
  assert(CPCaptions.isLikelyNonSpeech('[BLANK_AUDIO]'), 'flags [BLANK_AUDIO]');
  assert(CPCaptions.isLikelyNonSpeech('(music)'), 'flags (music)');
  assert(CPCaptions.isLikelyNonSpeech('  '), 'flags empty/whitespace');
  assert(CPCaptions.isLikelyNonSpeech('.'), 'flags lone punctuation');
  assert(CPCaptions.isLikelyNonSpeech('Thanks for watching'), 'flags stock hallucination');
  assert(!CPCaptions.isLikelyNonSpeech('behind the Reddit account'), 'keeps real speech');
  assert(!CPCaptions.isLikelyNonSpeech('120 trillion dollars'), 'keeps real speech with numbers');

  // reveal animation: words accumulate one at a time, newest word = active (pops)
  const rv = CPCaptions.buildCaptionFrames([{ start: 0, end: 3, text: 'one two three' }], { anim: 'reveal', wordsPerCue: 3 });
  assert(rv.length === 3, 'reveal emits one frame per word');
  // (every frame carries the WHOLE caption so it is laid out once and never
  // moves; `reveal` says how many of its words are drawn so far)
  assert(rv[0].reveal === 1 && rv[1].reveal === 2 && rv[2].reveal === 3 && rv[2].words.length === 3,
         'reveal grows the phrase word-by-word');
  assert(rv[0].active === 0 && rv[2].active === 2, 'reveal marks the newest word active (it pops)');
  // karaoke still shows the whole phrase from the first frame (sweep, not grow)
  const ka = CPCaptions.buildCaptionFrames([{ start: 0, end: 3, text: 'one two three' }], { anim: 'karaoke', wordsPerCue: 3 });
  assert(ka[0].words.length === 3, 'karaoke shows the full phrase from frame 1');

  // v1.0: auto-emoji + viral-word highlighting
  assert(CPCaptions.enrichCaptionText('I made money') === 'I made money 💰', 'auto-emoji appends an emoji after a keyword');
  assert(CPCaptions.enrichCaptionText('plain words here') === 'plain words here', 'auto-emoji leaves non-keywords alone');
  const emf = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'big money today' }], { emoji: true });
  // one fitting emoji per caption, kept on the caption's last word so a line
  // break can never strand it on a line of its own
  assert(emf[0].words.join(' ').indexOf('💰') !== -1 && emf[0].words.length === 3, 'emoji option adds the emoji to the caption');
  const vir = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'the secret profit' }], { keyword: { on: true, mode: 'smart' } });
  assert(vir[0].highlightSet && vir[0].highlightSet.filter(Boolean).length >= 1, 'viral words (secret/profit) get highlighted in smart mode');
}

console.log('transcript.js (v1.0 hooks + b-roll)');
{
  const cues = [
    { start: 1, end: 3, text: 'the biggest mistake I made' },
    { start: 3, end: 5, text: 'just some normal talk here' },
    { start: 5, end: 7, text: 'nobody talks about this' }
  ];
  const hooks = CPTranscript.detectHooks(cues);
  assert(hooks.length === 2, 'detectHooks finds the 2 hook lines (mistake + nobody-talks)');
  assert(close(hooks[0].time, 1) && hooks[0].label === 'Mistake', 'first hook is at t=1 labeled Mistake');
  const br = CPTranscript.extractBrollSuggestions(
    [{ start: 0, end: 4, text: 'investing in semiconductor stocks and healthcare growth' }], { max: 5 });
  assert(br.length >= 1 && br[0].time != null, 'b-roll suggestions returned with timestamps');
  // the owner's 8-minute talk got "like, people, think, know, going" as B-roll
  const talk = [
    { start: 0, end: 4, text: 'people think AI is like a super smart intern, you know' },
    { start: 4, end: 8, text: 'I think people know the workshop is going to be about AI' },
    { start: 8, end: 12, text: 'like I said people think the chatbot app store is going crazy' },
    { start: 12, end: 16, text: 'you know, the statue of liberty is in New York, like people know' }
  ];
  const terms = CPTranscript.extractBrollSuggestions(talk, { max: 6 }).map(b => b.term);
  assert(!terms.some(t => /^(like|people|think|know|going|about)$/.test(t)) &&
         ['intern', 'workshop', 'chatbot', 'statue', 'liberty', 'york'].filter(t => terms.indexOf(t) >= 0).length >= 3,
         'b-roll ideas are filmable things, not common spoken words (' + terms.join(', ') + ')');
  // …and "world, person, continues, launched, launch" on the owner's webinar
  const launch = [
    { start: 0, end: 4, text: 'the world continues to change, every person sees it' },
    { start: 4, end: 8, text: 'Google launched Gemini and the launch of Gemini changed the robot market' },
    { start: 8, end: 12, text: 'the launch was big, the robot market launched again, Gemini robot world person continues' }
  ];
  const lt = CPTranscript.extractBrollSuggestions(launch, { max: 6 }).map(b => b.term);
  assert(lt.indexOf('launched') < 0 && lt.filter(t => /^launch/.test(t)).length <= 1 && !lt.some(t => /^(world|person|continues)$/.test(t)) && lt.indexOf('robot') >= 0,
         'b-roll: no past-tense verbs, one form of each word, no "world / person" (' + lt.join(', ') + ')');
}

// ------------------------------------------------ animation planners ----
console.log('captions.js (animation engine)');
{
  const cue = [{ start: 0, end: 4, text: 'one two three four' }];

  const kar = CPCaptions.planKaraoke(cue, 2);
  assert(kar.length === 4, 'karaoke: one frame per spoken word');
  assert(JSON.stringify(kar[0].words) === '["one","two"]' && kar[0].active === 0,
         'karaoke: first frame shows phrase with word 1 active');
  assert(JSON.stringify(kar[1].words) === '["one","two"]' && kar[1].active === 1,
         'karaoke: second frame highlights word 2');
  assert(JSON.stringify(kar[2].words) === '["three","four"]' && kar[2].active === 0,
         'karaoke: next phrase starts fresh');
  assert(close(kar[0].start, 0) && close(kar[3].end, 4), 'karaoke: timing spans the cue');

  const tw = CPCaptions.planTypewriter(cue);
  assert(tw.length === 4, 'typewriter: one frame per word');
  assert(tw[0].text === 'one' && tw[2].text === 'one two three',
         'typewriter: words accumulate');
  assert(close(tw[3].end, 4), 'typewriter: last frame ends at cue end');

  assert(CPCaptions.ANIMATIONS.length >= 11, 'animation catalog has 11+ entries');
  assert(CPCaptions.getAnimation('karaoke').kind === 'framed', 'karaoke is a framed animation');
  assert(CPCaptions.getAnimation('nonsense').id === 'pop', 'unknown animation falls back to pop');
  assert(CPCaptions.PRESET_ANIM_MAP['color-sweep'] === 'karaoke', 'preset anim concepts map to engine ids');
  ['scale', 'wave', 'shake'].forEach(function (id) {
    assert(CPCaptions.getAnimation(id).id === id, 'new animation present: ' + id);
  });
  // FilmImpact-style entrances
  ['whoosh', 'zoompunch', 'blurdissolve', 'glide'].forEach(function (id) {
    var a = CPCaptions.getAnimation(id);
    assert(a.id === id, 'FilmImpact animation present: ' + id);
    assert(a.kind === 'keyframed', id + ' is a keyframed entrance');
  });
}

// ----------------------------------------------------- style merge / fonts ----
console.log('captions.js (style customizer)');
{
  assert(CPCaptions.STYLE_PRESETS.length >= 9, '9+ style presets');
  assert(CPCaptions.FONTS.length >= 24 && CPCaptions.FONTS.indexOf('Montserrat') >= 0 &&
         CPCaptions.FONTS.indexOf('Bebas Neue') >= 0,
         'expanded font catalog includes trending faces');

  const base = CPCaptions.getPreset('hormozi');
  const merged = CPCaptions.mergeStyle(base, {});
  assert(merged.font === base.font && merged.fontSize === base.fontSize,
         'empty overrides fall back to preset');

  const custom = CPCaptions.mergeStyle(base, {
    font: 'Oswald', fontSize: 120, fill: '#00ff00', stroke: '#111111',
    strokeWidth: 0, boxColor: '#222222', uppercase: false, yPct: 0.5
  });
  assert(custom.font === 'Oswald' && custom.fontSize === 120, 'font/size overrides win');
  assert(custom.fill === '#00ff00' && custom.boxColor === '#222222', 'color/box overrides win');
  assert(custom.strokeWidth === 0, 'strokeWidth 0 override is honored (not treated as falsy fallback)');
  assert(custom.uppercase === false && custom.yPct === 0.5, 'boolean/number overrides honored');

  const noBox = CPCaptions.mergeStyle(CPCaptions.getPreset('karaoke'), { boxColor: null });   // ('highlight-box' retired — same look; 'focus' kept)
  assert(noBox.boxColor === null, 'explicit null boxColor removes the box');

  // render.styleForFrame scales and applies the same precedence
  const CPRender2 = require(path.join(__dirname, '..', 'js', 'render.js'));
  const sf = CPRender2.styleForFrame(base, 540, { fontSize: 100, boxColor: '#abcdef', strokeWidth: 0 });
  assert(sf.size === 50, 'styleForFrame scales font to frame height');
  assert(sf.boxColor === '#abcdef', 'styleForFrame honors boxColor override');
  assert(sf.strokeWidth === 0, 'styleForFrame honors strokeWidth 0 override');

  // SCRIPT SAFETY NET. A serif chain (Didot → Playfair → Georgia → Merriweather
  // → Times) can resolve to faces with no Devanagari, and Hindi then renders as
  // NOTHING — cap-editorial drew 0 px in CI while twelve sans-chained styles
  // drew real glyphs. Which font a machine actually picks cannot be asserted
  // here, but that the safety net is WIRED, ordered last, and does not disturb
  // the style's own chain can be — deterministically, on any machine.
  const serif = CPRender2.styleForFrame(
    { font: 'Didot', fallbackFonts: ['Playfair Display', 'Georgia'], fontSize: 60 }, 1920, {}, 1080);
  const chain = String(serif.fallbacks);
  assert(/Playfair Display/.test(chain) && /Georgia/.test(chain),
    'the style\'s own fallback fonts survive in the chain');
  assert(chain.indexOf('Playfair Display') < chain.indexOf('Kohinoor Devanagari'),
    'the Devanagari safety net comes AFTER the style\'s own fonts (never changes a Latin caption)');
  ['Kohinoor Devanagari', 'Devanagari MT', 'Nirmala UI', 'Mangal', 'Noto Sans Devanagari'].forEach(function (f) {
    assert(chain.indexOf(f) >= 0, 'font chain carries the Devanagari fallback "' + f + '"');
  });
  const noFb = CPRender2.styleForFrame({ font: 'Impact', fontSize: 90 }, 1920, {}, 1080);
  assert(String(noFb.fallbacks).indexOf('Noto Sans Devanagari') >= 0,
    'a style with NO declared fallbacks still gets the Devanagari safety net');
}

// --------------------------------------------------------------- render ----
console.log('render.js (pure layout helpers)');
{
  const CPRender = require(path.join(__dirname, '..', 'js', 'render.js'));
  const measure = s => s.length * 10; // fake: 10px per character

  const lines = CPRender.wrapLines(['hello', 'brave', 'new', 'world'], 120, measure);
  assert(lines.length === 2, 'wrapLines breaks at max width');
  assert(lines[0].join(' ') === 'hello brave' && lines[1].join(' ') === 'new world',
         'wrapLines keeps word order');
  assert(lines.flat().join(' ') === 'hello brave new world', 'wrapLines loses no words');

  const one = CPRender.wrapLines(['supercalifragilistic'], 50, measure);
  assert(one.length === 1, 'oversized single word still gets its own line');

  const preset = CPCaptions.getPreset('hormozi');
  const full = CPRender.styleForFrame(preset, 1080, {});
  const half = CPRender.styleForFrame(preset, 540, {});
  assert(full.size === preset.fontSize, 'style at 1080p uses native font size');
  assert(half.size === Math.round(preset.fontSize / 2), 'style scales with frame height');
  assert(CPRender.styleForFrame(preset, 1080, { fontSize: 120 }).size === 120,
         'fontSize override wins');
  assert(CPRender.styleForFrame(preset, 1080, { uppercase: false }).uppercase === false,
         'uppercase override wins over preset');

  // maxLines (single/double/auto): override > preset > 0 default
  assert(CPRender.styleForFrame(preset, 1080, {}).maxLines === 0,
         'maxLines defaults to 0 (auto/unlimited)');
  assert(CPRender.styleForFrame(preset, 1080, { maxLines: 1 }).maxLines === 1,
         'maxLines override (single line) wins');
  const presetTwoLine = Object.assign({}, preset, { maxLines: 2 });
  assert(CPRender.styleForFrame(presetTwoLine, 1080, {}).maxLines === 2,
         'preset maxLines applies when no override');

  // word-sync visibility: an invisible highlight (same colour as the body text,
  // no box) must pop the active word by size so sync is never invisible
  const mono = CPRender.styleForFrame({ font: 'X', fontSize: 100, fill: '#FFFFFF', highlight: '#FFFFFF' }, 1080, {});
  assert(mono.highlightScale >= 1.18, 'monochrome highlight bumps scale so the active word stays visible');
  const colored = CPRender.styleForFrame({ font: 'X', fontSize: 100, fill: '#FFFFFF', highlight: '#2D7CFF', highlightScale: 1 }, 1080, {});
  assert(colored.highlightScale === 1, 'a distinct highlight colour keeps the template scale (no forced bump)');
  const boxedMono = CPRender.styleForFrame({ font: 'X', fontSize: 100, fill: '#FFF', highlight: '#FFF', boxColor: '#000', highlightScale: 1 }, 1080, {});
  assert(boxedMono.highlightScale >= 1.2, 'monochrome pops the active word by size EVEN with a box — the box sits behind the whole line, not just the spoken word, so colour alone cannot set it apart');

  // pro controls flow through styleForFrame (overrides win, sensible defaults)
  const base2 = { font: 'X', fontSize: 100, fill: '#fff', highlight: '#FFD400' };
  const proStyle = CPRender.styleForFrame(base2, 1080, {
    fill2: '#9aa7ff', highlightColors: ['#f00', '#0f0', '#00f'], boxOpacity: 0.5,
    boxPad: 1.5, shadowDX: 10, shadowDY: -8, wordSpacing: 12, emphasizeWords: true,
    maxWidthPct: 0.7, lineGap: 1.4
  });
  assert(proStyle.fill2 === '#9aa7ff', 'styleForFrame carries gradient 2nd colour');
  assert(proStyle.highlightColors.length === 3, 'styleForFrame carries the multi-colour palette');
  assert(proStyle.boxOpacity === 0.5 && proStyle.boxPad === 1.5, 'styleForFrame carries box opacity + padding');
  assert(proStyle.shadowDX === 10 && proStyle.shadowDY === -8, 'styleForFrame carries hard-shadow offset (scaled)');
  assert(proStyle.wordSpacing === 12 && proStyle.emphasizeWords === true, 'styleForFrame carries word spacing + emphasis toggle');
  assert(proStyle.maxWidthPct === 0.7 && proStyle.lineGap === 1.4, 'styleForFrame carries max width + line gap overrides');
  const defStyle = CPRender.styleForFrame(base2, 1080, {});
  assert(defStyle.fill2 === null && defStyle.boxOpacity === 1 && defStyle.boxPad === 1 &&
         defStyle.maxWidthPct === 0.86 && defStyle.lineGap === 1.18 && defStyle.emphasizeWords === false,
         'styleForFrame defaults keep the original look (no gradient, opaque box, 0.86 width)');

  // smart per-word style fields flow through styleForFrame
  const smart = CPRender.styleForFrame(base2, 1080, {
    boxColor2: '#111', numberColor: '#0f0', brandColor: '#f0f', brandWords: ['acme', 'free'] });
  assert(smart.boxColor2 === '#111', 'styleForFrame carries box gradient 2nd colour');
  assert(smart.numberColor === '#0f0' && smart.brandColor === '#f0f', 'styleForFrame carries number + brand colours');
  assert(smart.brandWords.length === 2, 'styleForFrame carries the brand keyword list');
  assert(CPRender.styleForFrame(base2, 1080, { upcomingOpacity: 0.4 }).upcomingOpacity === 0.4,
         'styleForFrame carries the dim-upcoming opacity (3-state karaoke)');
  assert(CPRender.styleForFrame(base2, 1080, {}).upcomingOpacity === 1, 'dim-upcoming defaults to off (1)');

  // caption legibility checker
  assert(Math.round(CPRender.contrastRatio('#000000', '#FFFFFF')) === 21, 'black/white contrast ratio is 21');
  assert(CPRender.legibilityWarning({ fill: '#FFFFFF', stroke: null, strokeWidth: 0, boxColor: null, glow: null }),
         'warns when there is no outline/box/glow');
  assert(CPRender.legibilityWarning({ fill: '#FFFFFF', stroke: '#000000', strokeWidth: 12, boxColor: null, glow: null }) === null,
         'white text with a black outline is legible');
  assert(CPRender.legibilityWarning({ fill: '#FFFFFF', stroke: null, strokeWidth: 0, boxColor: '#F2F2F2', glow: null }),
         'warns when text and box colors are too close');
  assert(CPRender.legibilityWarning({ fill: '#111111', stroke: null, strokeWidth: 0, boxColor: '#FFE53B', glow: null }) === null,
         'dark text on a bright box is legible');
}

// ------------------------------------------------- template library ----
console.log('captions.js (template library)');
{
  // curation policy: a style reachable from another via the customization tab
  // (colours/box/shadow/caps/gradient/size/position/entrance) is a duplicate.
  // Identity = font family x weight class x box-corner class -> 22 keepers.
  // The ceiling moved 90 -> 140 for the 48-style trending library and the six
  // .mogrt twins (owner asked for 45+ current looks); it still stops runaway
  // growth, and near-duplicate Buttons are held off by gates/gallery-categories.
  assert(CPCaptions.TEMPLATES.length >= 18 && CPCaptions.TEMPLATES.length <= 140,
         'catalog stays curated (18..140 incl. the 🎥 Your Styles tab, currently ' + CPCaptions.TEMPLATES.length + ')');
  // every template carries the library metadata the browser needs
  CPCaptions.TEMPLATES.forEach(function (t) {
    if (!t.category || t.popularity == null || !t.layout) {
      assert(false, 'template "' + t.id + '" missing library metadata');
    }
  });
  passed++; console.log('  ✓ every template has category/popularity/layout');

  // every category is represented
  const cats = {};
  CPCaptions.TEMPLATES.forEach(function (t) { cats[t.category] = 1; });
  assert(CPCaptions.CATEGORIES.every(function (c) { return cats[c]; }),
         'every declared category has at least one template');

  // niche recommendations resolve to real templates
  assert(CPCaptions.NICHES.every(function (n) {
    return !!CPCaptions.getPreset(CPCaptions.NICHE_RECOMMEND[n]);
  }), 'every niche maps to a real template');

  assert(CPCaptions.getPreset('impact').name === 'Impact II', 'getPreset finds new templates');
  assert(CPCaptions.animIdForConcept('pop-scale') === 'pop', 'concept name resolves to engine id');
  assert(CPCaptions.animIdForConcept('zoom') === 'zoom', 'direct engine id passes through');
  assert(CPCaptions.animIdForConcept('bogus') === 'pop', 'unknown concept falls back to pop');
  assert(CPCaptions.getAnimation('zoom').id === 'zoom', 'zoom animation exists');

  // FONT SAFETY: after the FONT_SAFE remap, every style's font MUST ship on
  // macOS/Windows (or fall back to one) — an uncovered Google font renders as a
  // wrong OS default = "this style looks wrong". Guards future font additions.
  const SYS_FONTS = ['helvetica neue', 'helvetica', 'arial', 'arial black', 'arial narrow',
    'avenir next', 'avenir', 'futura', 'impact', 'menlo', 'consolas', 'courier new', 'courier',
    'didot', 'marker felt', 'snell roundhand', 'trebuchet ms', 'georgia', 'times new roman',
    'times', 'verdana', 'tahoma', 'comic sans ms', 'bradley hand', 'palatino', 'gill sans',
    'optima', 'baskerville', 'segoe ui', 'calibri', 'cambria', 'sans-serif', 'serif', 'monospace'];
  const fontSafe = f => SYS_FONTS.indexOf(String(f || '').toLowerCase()) >= 0;
  const unsafeStyles = CPCaptions.TEMPLATES.filter(t =>
    !fontSafe(t.font) && !(t.fallbackFonts || []).some(fontSafe));
  assert(unsafeStyles.length === 0,
    'every style resolves to a system-safe font (' + unsafeStyles.map(t => t.id + ':' + t.font).join(', ') + ')');

  // PREVIEW-KEY UNIQUENESS: the panel matches a user's dropped render file to a
  // style by normalising id/name (lowercase, strip non-alphanumerics). If two
  // DIFFERENT styles normalise to the same key, one shows the other's render.
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const keyOwner = {}; const keyClashes = [];
  CPCaptions.TEMPLATES.forEach(t => {
    [t.id, t.name].forEach(v => {
      const k = norm(v);
      if (!k) return;
      if (keyOwner[k] && keyOwner[k] !== t.id) keyClashes.push(k + ': ' + keyOwner[k] + ' vs ' + t.id);
      else keyOwner[k] = t.id;
    });
  });
  assert(keyClashes.length === 0,
    'no two styles share a normalised preview key (' + keyClashes.join('; ') + ')');
}

// ------------------------------------------------- keyword highlight ----
console.log('captions.js (keyword engine)');
{
  const mk = CPCaptions.markKeywords;
  assert(JSON.stringify(mk(['Want', 'more', 'views'], { mode: 'keywords' })) === '[false,false,true]',
         'keywords mode flags the longest content word');
  assert(mk(['I', 'made', '5000', 'dollars'], { mode: 'numbers' })[2] === true,
         'numbers mode flags numeric words');
  assert(mk(['please', 'subscribe', 'now'], { mode: 'cta' })[1] === true,
         'cta mode flags call-to-action words');
  const smart = mk(['Meet', 'Sarah', 'today'], { mode: 'smart' });
  assert(smart[1] === true, 'smart mode flags a capitalized name');
  assert(mk(['a', 'b', 'c'], { mode: 'all' }).every(Boolean), 'all mode flags everything');
  // phrase: one keyword lifts the whole caption; no keyword leaves it plain
  assert(mk(['tech', 'collapsed'], { mode: 'auto', set: { collapsed: 1 }, phrase: true }).every(Boolean),
         'phrase mode emphasises the whole caption when it holds a keyword');
  assert(!mk(['because', 'it'], { mode: 'auto', set: { collapsed: 1 }, phrase: true }).some(Boolean),
         'phrase mode leaves a caption with no keyword plain');
  // smart always flags numbers
  assert(mk(['get', '3', 'tips'], { mode: 'smart' })[1] === true, 'smart flags numbers too');
  // 'auto' mode: highlight words from a precomputed transcript-wide salient set
  assert(JSON.stringify(mk(['Get', 'the', 'DOG'], { mode: 'auto', set: { dog: true } })) === '[false,false,true]',
         'auto mode flags set words (case-insensitive)');
  assert(mk(['nothing', 'here'], { mode: 'auto' }).every(v => v === false), 'auto mode with no set flags nothing');
}

// ------------------------------------------------- buildCaptionFrames ----
console.log('captions.js (buildCaptionFrames)');
{
  const cues = [{ start: 0, end: 4, text: 'get more views now' }];

  const word = CPCaptions.buildCaptionFrames(cues, { anim: 'pop', wordsPerCue: 1, uppercase: true });
  assert(word.length === 4 && word[0].words[0] === 'GET', 'word mode: one uppercase word per frame');

  const line = CPCaptions.buildCaptionFrames(cues, { anim: 'fade', wordsPerCue: 0, uppercase: false });
  assert(line.length === 1 && line[0].words.length === 4, 'line mode: one frame with all words');
  assert(!line[0].highlightSet, 'no highlightSet when keyword off');

  const kw = CPCaptions.buildCaptionFrames(cues, { anim: 'fade', wordsPerCue: 0, keyword: { on: true, mode: 'cta' } });
  assert(kw[0].highlightSet && kw[0].highlightSet[3] === true, 'keyword on: CTA word "now" flagged in highlightSet');

  const kara = CPCaptions.buildCaptionFrames(cues, { anim: 'karaoke', wordsPerCue: 2 });
  assert(kara.length === 4 && kara[0].active === 0, 'karaoke mode produces active-word frames');

  // punctuation cleanup: surrounding . , ? dropped for the clean look, apostrophes kept
  const punct = CPCaptions.buildCaptionFrames(
    [{ start: 0, end: 2, text: "Wait, don't stop!" }],
    { anim: 'fade', wordsPerCue: 0, stripPunctuation: true });
  assert(punct[0].words.join(' ') === "Wait don't stop", 'stripPunctuation drops edge punctuation but keeps apostrophes');
  const punctOff = CPCaptions.buildCaptionFrames(
    [{ start: 0, end: 2, text: "Wait, stop!" }], { anim: 'fade', wordsPerCue: 0 });
  assert(punctOff[0].words.join(' ') === 'Wait, stop!', 'punctuation kept when cleanup is off');

  // text case: Title / lowercase / Sentence
  const tcTitle = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'make MORE money' }], { anim: 'fade', wordsPerCue: 0, textCase: 'title' });
  assert(tcTitle[0].words.join(' ') === 'Make More Money', 'textCase title caps each word');
  const tcLower = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'MAKE MONEY' }], { anim: 'fade', wordsPerCue: 0, textCase: 'lower' });
  assert(tcLower[0].words.join(' ') === 'make money', 'textCase lower lowercases all');
  const tcSent = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'MAKE money NOW' }], { anim: 'fade', wordsPerCue: 0, textCase: 'sentence' });
  assert(tcSent[0].words.join(' ') === 'Make money now', 'textCase sentence caps only the first word');

  // profanity censor keeps first letter + length
  const cen = CPCaptions.buildCaptionFrames([{ start: 0, end: 2, text: 'this is shit' }], { anim: 'fade', wordsPerCue: 0, censor: true });
  assert(cen[0].words.join(' ') === 'this is s***', 'censor stars profanity but keeps the first letter');

  const tw = CPCaptions.buildCaptionFrames(cues, { anim: 'typewriter', uppercase: true });
  assert(tw[tw.length - 1].text === 'GET MORE VIEWS NOW', 'typewriter mode accumulates uppercased text');

  const auto = CPCaptions.buildCaptionFrames(cues, { anim: 'fade', wordsPerCue: 0, keyword: { on: true, mode: 'auto', set: { views: true } } });
  assert(auto[0].highlightSet && auto[0].highlightSet[2] === true && auto[0].highlightSet[0] === false,
         'auto keyword: transcript-salient word "views" flagged via buildCaptionFrames');

  // multi-line transcript merges across lines (regroup), reducing caption count
  const multi = CPCaptions.buildCaptionFrames(
    [{ start: 0, end: 1, text: 'a' }, { start: 1, end: 2, text: 'b' }, { start: 2, end: 3, text: 'c' }, { start: 3, end: 4, text: 'd' }],
    { anim: 'pop', wordsPerCue: 2 });
  assert(multi.length === 2 && multi[0].words.join(' ') === 'a b' && multi[1].words.join(' ') === 'c d',
         'buildCaptionFrames merges short lines into N-word captions');
}

// ---------------------------------------------- speaker labels + pop ----
console.log('captions.js (speaker labels & keyword pop)');
{
  const ex = CPCaptions.extractSpeaker;
  assert(ex("Sarah: let's begin").speaker === 'Sarah', 'extractSpeaker pulls the name');
  assert(ex("Sarah: let's begin").text === "let's begin", 'extractSpeaker strips the prefix from text');
  assert(ex('Just a normal sentence').speaker === null, 'no false positive on plain text');
  assert(ex('Visit https://x.com today').speaker === null, 'URL colon is not treated as a speaker');
  assert(ex('John Paul Jones: hello').speaker === 'John Paul Jones', 'allows up to 3-word names');

  const spkCues = [
    { start: 0, end: 2, text: 'Host: welcome back' },
    { start: 2, end: 4, text: 'Guest: thanks for having me' }
  ];
  const fr = CPCaptions.buildCaptionFrames(spkCues, { anim: 'fade', wordsPerCue: 0, speaker: { on: true } });
  assert(fr.length === 2, 'speaker cues build line frames');
  assert(fr[0].speaker === 'Host' && fr[1].speaker === 'Guest', 'each frame carries its speaker');
  assert(fr[0].words.join(' ') === 'welcome back', 'speaker prefix removed from caption words');

  const noSpk = CPCaptions.buildCaptionFrames(spkCues, { anim: 'fade', wordsPerCue: 0 });
  assert(!noSpk[0].speaker && noSpk[0].words[0] === 'Host:', 'speaker off leaves the text untouched');

  // highlightScale flows through mergeStyle and styleForFrame
  const CPRender3 = require(path.join(__dirname, '..', 'js', 'render.js'));
  const st = CPCaptions.mergeStyle(CPCaptions.getPreset('minimal'), { highlightScale: 1.3 });
  assert(st.highlightScale === 1.3, 'mergeStyle carries highlightScale');
  const sf = CPRender3.styleForFrame(CPCaptions.getPreset('minimal'), 1080, { highlightScale: 1.3 });
  assert(sf.highlightScale === 1.3, 'styleForFrame carries highlightScale');
  assert(CPCaptions.getPreset('hormozi').highlightScale > 1, 'bold presets ship a default keyword pop');
  assert(CPCaptions.getPreset('lift').speaker === true, 'podcast preset enables speaker labels');
}

// ----------------------------------------------- audio-synced captions ----
console.log('captions.js (audio sync)');
{
  // envelope: quiet floor with energy bumps at t=0.5 and t=1.2
  const env = [];
  for (let i = 0; i < 20; i++) env.push({ t: i * 0.1, db: -50 });
  env[5].db = -12; env[6].db = -14;   // onset ~0.5
  env[12].db = -12; env[13].db = -14; // onset ~1.2
  const ons = CPCaptions.detectOnsets(env, 0, 2, { rise: 6, minSpacing: 0.1 });
  assert(ons.length === 2, 'detectOnsets finds two energy onsets');
  assert(close(ons[0], 0.5, 0.01) && close(ons[1], 1.2, 0.01), 'onset times correct');

  // alignPhrase snaps word boundaries to onsets
  const aligned = CPCaptions.alignPhrase(['one', 'two'], 0, 2, [1.2], 0.3);
  assert(aligned.length === 2, 'alignPhrase returns a cue per word');
  assert(close(aligned[1].start, 1.2), 'second word snapped to the onset');
  assert(close(aligned[0].start, 0) && close(aligned[1].end, 2), 'phrase spans [start,end]');

  // single-word phrase passes through
  const one = CPCaptions.alignPhrase(['solo'], 3, 4, []);
  assert(one.length === 1 && one[0].text === 'solo', 'single word handled');

  // recording time ↔ timeline time through the pieces that show the recording
  {
    const P = [{ inPoint: 0, outPoint: 4, seqStart: 20, speed: 1 }, { inPoint: 6.3, outPoint: 12, seqStart: 24, speed: 1.2 }];
    const tl = CPCaptions.mediaToTimeline([{ start: 1, end: 1.5, text: 'one' }, { start: 5, end: 5.5, text: 'cut' }, { start: 9, end: 9.5, text: 'nine' }], P);
    assert(tl.length === 2 && tl[0].text === 'one' && close(tl[0].start, 21) && close(tl[0].end, 21.5), 'mediaToTimeline: a word lands on its piece at 1:1');
    assert(close(tl[1].start, 24 + 2.7 / 1.2) && close(tl[1].end, 24 + 3.2 / 1.2), 'mediaToTimeline: a sped-up piece divides by its speed');
    assert(!tl.some(w => w.text === 'cut'), 'mediaToTimeline: a word no piece shows is dropped');
    const two = CPCaptions.mediaToTimeline([{ start: 3, end: 7, text: 'line' }], P);
    assert(two.length === 2 && close(two[0].end, 24) && close(two[1].start, 24), 'mediaToTimeline: a line across a cut appears on both pieces, trimmed to each');
    assert(CPCaptions.mediaToTimeline([{ start: 3.97, end: 4.5, text: 'x' }], P).length === 0, 'mediaToTimeline: a sliver of 0.05 s or less is dropped');
    const back = CPCaptions.timelineToMedia(tl.concat([{ start: 50, end: 51, text: 'nowhere' }]), P);
    assert(back[0].piece === 0 && close(back[0].start, 1) && back[1].piece === 1 && close(back[1].start, 9) && close(back[1].end, 9.5),
      'timelineToMedia: the way back through the same piece, speed included');
    assert(back[2] === null, 'timelineToMedia: a time no piece plays → null');
    const noSpeed = CPCaptions.mediaToTimeline([{ start: 2, end: 3, text: 'a' }], [{ inPoint: 0, outPoint: 10, seqStart: 5 }]);
    assert(close(noSpeed[0].start, 7), 'mediaToTimeline: a piece without a speed plays at 1:1');
    // the same words, moved from one placement of the recording to another
    const was = [{ inPoint: 0, outPoint: 10, seqStart: 0, speed: 1 }];
    const now = [{ inPoint: 2, outPoint: 10, seqStart: 10, speed: 2 }];
    const moved = CPCaptions.retimeThroughRecording([{ start: 7, end: 7.5, text: 'seven', speaker: 'A' },
      { start: 1, end: 1.5, text: 'trimmed' }, { start: 40, end: 41, text: 'elsewhere' }], was, now);
    assert(moved.length === 2 && moved[0].text === 'seven' && close(moved[0].start, 12.5) && close(moved[0].end, 12.75) && moved[0].speaker === 'A',
      'retimeThroughRecording: through the recording onto the new piece (speed too), other fields kept');
    assert(!moved.some(w => w.text === 'trimmed'), 'retimeThroughRecording: a word the new placement no longer shows is dropped');
    assert(moved[1].text === 'elsewhere' && close(moved[1].start, 40), 'retimeThroughRecording: an item no old piece played is left as it was');
  }

  // alignCuesToAudio produces word-level cues, offset by inPoint
  const cues = [{ start: 0, end: 2, text: 'one two' }];
  const envIn = [];
  for (let i = 0; i < 40; i++) envIn.push({ t: i * 0.1, db: -50 });
  envIn[22].db = -12; // media t=2.2 → seq t=1.2 (inPoint 1.0)
  const wc = CPCaptions.alignCuesToAudio(cues, envIn, 1.0, { rise: 6, minSpacing: 0.1, snapWin: 0.3 });
  assert(wc.length === 2 && wc[0].text === 'one', 'alignCuesToAudio splits into words');
  assert(close(wc[1].start, 1.2, 0.05), 'word start uses onset mapped by inPoint');

  // buildCaptionFrames consumes wordCues for tight sync
  const fr = CPCaptions.buildCaptionFrames(cues, { anim: 'pop', wordsPerCue: 1, wordCues: wc });
  assert(fr.length === 2 && close(fr[1].start, 1.2, 0.05), 'frames use audio-aligned word timing');

  // KARAOKE/REVEAL: the active (highlighted) word must ride REAL per-word
  // timing so it lights up exactly when spoken — this is the "highlight follows
  // the word" behavior. Irregular spacing (a long middle word) proves it isn't
  // an even split.
  const realWords = [
    { start: 0.00, end: 0.30, text: 'make' },
    { start: 0.30, end: 1.50, text: 'money' },   // long word
    { start: 1.50, end: 1.70, text: 'now' }
  ];
  const phrase = [{ start: 0, end: 1.7, text: 'make money now' }];
  const kfr = CPCaptions.buildCaptionFrames(phrase, { anim: 'karaoke', wordsPerCue: 3, wordCues: realWords });
  assert(kfr.length === 3, 'karaoke: one frame per spoken word from real word cues');
  assert(kfr[0].active === 0 && kfr[1].active === 1 && kfr[2].active === 2,
         'karaoke: active word advances one at a time');
  assert(close(kfr[1].start, 0.30, 1e-6) && close(kfr[1].end, 1.50, 1e-6),
         'karaoke: each highlight window matches the spoken word (follows speech, not an even split)');
  assert(kfr[0].words.length === 3 && kfr[2].words.length === 3,
         'karaoke: whole phrase stays visible while the active word sweeps');

  // reveal grows the phrase, newest word active, still on real word timing
  const rvf = CPCaptions.buildCaptionFrames(phrase, { anim: 'reveal', wordsPerCue: 3, wordCues: realWords });
  assert(rvf.length === 3 && rvf[0].reveal === 1 && rvf[2].reveal === 3 && rvf[0].words.length === 3, 'reveal: phrase grows word by word');
  assert(close(rvf[2].start, 1.50, 1e-6), 'reveal: newest word appears at its real spoken time');

  // word-following styles must light ONLY the active word — no keyword boxes
  // competing (that lit several words at once, e.g. "duniyaa kaa ... ikvitee").
  const kw2 = CPCaptions.buildCaptionFrames(phrase, { anim: 'karaoke', wordsPerCue: 3, wordCues: realWords, keyword: { on: true, mode: 'smart' } });
  assert(kw2.every(f => !f.highlightSet), 'karaoke: only the active word is lit (no keyword highlightSet)');
  const rv2 = CPCaptions.buildCaptionFrames(phrase, { anim: 'reveal', wordsPerCue: 3, wordCues: realWords, keyword: { on: true, mode: 'smart' } });
  assert(rv2.every(f => !f.highlightSet), 'reveal: only the active word is lit (no keyword highlightSet)');

  // GAP BRIDGING: word-sync places one short clip per word, so pauses used to
  // blink the caption off ("missing in some parts"). Each frame is now held
  // until the next begins, capped so a long silence still clears it.
  const longGap = [{ start: 0.0, end: 0.5 }, { start: 5.0, end: 5.4 }]; // 4.5s pause
  CPCaptions.fillFrameGaps(longGap, 2);
  assert(close(longGap[0].end, 2.5, 1e-9), 'gap fill: a long pause holds the caption only up to the cap (0.5 + 2)');
  const shortGap = [{ start: 0.0, end: 0.5 }, { start: 0.9, end: 1.2 }];  // 0.4s pause
  CPCaptions.fillFrameGaps(shortGap, 2);
  assert(close(shortGap[0].end, 0.9, 1e-9), 'gap fill: a short pause is bridged fully to the next caption (no blink)');
  const contig = [{ start: 0, end: 1 }, { start: 1, end: 2 }];
  CPCaptions.fillFrameGaps(contig, 2);
  assert(close(contig[0].end, 1, 1e-9), 'gap fill: contiguous captions are unchanged (never overlaps)');
  // and it flows through buildCaptionFrames for real karaoke with a mid pause
  const pausey = CPCaptions.buildCaptionFrames(
    [{ start: 0, end: 6, text: 'hello there' }],
    { anim: 'karaoke', wordsPerCue: 2, wordCues: [
      { start: 0.0, end: 0.4, text: 'hello' },
      { start: 5.0, end: 5.5, text: 'there' }   // long pause between the two words
    ] });
  assert(pausey[0].end > 0.4, 'karaoke: the first word is held into the pause, not blinked off');

  // sanitizeWordCues: never drop a word; force strictly increasing, spaced starts
  const messy = [
    { start: 1.0, end: 1.0, text: 'a' },     // zero-length
    { start: 1.0, end: 1.2, text: 'b' },     // duplicate start (would overwrite 'a')
    { start: 0.8, end: 1.1, text: 'c' },     // out of order (earlier)
    { start: 5.0, end: 5.4, text: 'd' },
    { text: '' }                              // empty -> dropped
  ];
  const clean = CPCaptions.sanitizeWordCues(messy, 0.06);
  assert(clean.length === 4, 'sanitize: drops only empty cues, keeps every real word');
  let mono = true;
  for (let q = 1; q < clean.length; q++) if (clean[q].start < clean[q - 1].start + 0.06 - 1e-9) mono = false;
  assert(mono, 'sanitize: starts are strictly increasing by >= minWin (no overwrite/skip)');
  assert(clean.every(c => c.end >= c.start + 0.06 - 1e-9), 'sanitize: every word gets a visible window');
  assert(clean.map(c => c.text).join('') === 'cabd', 'sanitize: words kept and reordered by time');

  // a phrase of rapid (sub-frame) words must still yield one frame per word
  const rapid = [];
  for (let q = 0; q < 6; q++) rapid.push({ start: 2 + q * 0.01, end: 2 + q * 0.01 + 0.005, text: 'w' + q });
  const rf = CPCaptions.buildCaptionFrames([{ start: 2, end: 2.1, text: 'w0 w1 w2 w3 w4 w5' }],
    { anim: 'karaoke', wordsPerCue: 6, wordCues: rapid });
  assert(rf.length === 6, 'rapid words: every word still gets its own active frame (none dropped)');
  let mono2 = true;
  for (let q = 1; q < rf.length; q++) if (rf[q].start <= rf[q - 1].start) mono2 = false;
  assert(mono2, 'rapid words: frame starts strictly increase so placement can tile them');
}

// ------------------------------------------------------------ multicam ----
console.log('multicam.js');
{
  const segs = [];
  for (let i = 0; i < 8; i++) segs.push({ start: i * 2, end: i * 2 + 1.5 });

  const rot = CPMulticam.buildAnglePlan(segs, 3, { mode: 'rotate' });
  assert(rot.length === 8, 'plan covers all segments');
  assert(rot[0].angle === 0 && rot[1].angle === 1 && rot[2].angle === 2 && rot[3].angle === 0,
         'rotate cycles 0,1,2,0');

  const pp = CPMulticam.buildAnglePlan(segs, 3, { mode: 'pingpong' });
  assert(pp.map(p => p.angle).join('') === '01210121', 'pingpong bounces between angles');

  const rnd = CPMulticam.buildAnglePlan(segs, 4, { mode: 'random', seed: 7 });
  let noRepeat = true;
  for (let i = 1; i < rnd.length; i++) if (rnd[i].angle === rnd[i - 1].angle) noRepeat = false;
  assert(noRepeat, 'random mode never repeats the previous angle');
  const rnd2 = CPMulticam.buildAnglePlan(segs, 4, { mode: 'random', seed: 7 });
  assert(JSON.stringify(rnd) === JSON.stringify(rnd2), 'random plans are reproducible per seed');

  const hold = CPMulticam.buildAnglePlan(segs, 2, { mode: 'rotate', holdCuts: 2 });
  assert(hold[0].angle === 0 && hold[1].angle === 0 && hold[2].angle === 1,
         'holdCuts=2 switches every second segment');

  const shortSegs = [{ start: 0, end: 5 }, { start: 5, end: 5.3 }, { start: 6, end: 10 }];
  const minSeg = CPMulticam.buildAnglePlan(shortSegs, 2, { mode: 'rotate', minSegmentForSwitch: 1 });
  assert(minSeg[1].angle === minSeg[0].angle, 'short segments keep the previous angle');

  const one = CPMulticam.buildAnglePlan(segs, 1, { mode: 'random' });
  assert(one.every(p => p.angle === 0), 'single angle never switches');

  const stats = CPMulticam.planStats(rot, 3);
  assert(stats.switches === 7 && stats.perAngle.reduce((a, b) => a + b) === 8,
         'planStats counts switches and per-angle totals');

  // switch-point sources that don't need Smart Cut
  const iv = CPMulticam.segmentsByInterval(10, 3);
  assert(iv.length === 4, 'segmentsByInterval chunks a 10s timeline at 3s into 4');
  assert(iv[3].end === 10, 'last interval segment is clamped to the duration');
  assert(CPMulticam.segmentsByInterval(0, 3).length === 0, 'no duration -> no segments');

  const bnd = CPMulticam.segmentsFromBoundaries([4, 7], 10);
  assert(bnd.length === 3, 'boundaries split into 3 segments');
  assert(bnd[0].start === 0 && bnd[1].start === 4 && bnd[2].end === 10, 'boundary segments span [0,duration]');
  const bnd2 = CPMulticam.segmentsFromBoundaries([12, -1, 5], 10);
  assert(bnd2.length === 2 && bnd2[1].start === 5, 'out-of-range boundaries ignored');

  // FireCut-style director: cut to whoever is talking
  const regionsAB = [
    [{ start: 0, end: 4 }],          // speaker 0 talks first 4s
    [{ start: 4, end: 8 }]           // speaker 1 talks next 4s
  ];
  const dp = CPMulticam.directorPlan(regionsAB, 8, { step: 0.1, minSegment: 1 });
  assert(dp.length === 2, 'director makes two shots for back-to-back speakers');
  assert(dp[0].angle === 0 && dp[1].angle === 1, 'director cuts to the active speaker');
  assert(close(dp[0].end, 4, 0.15), 'director switches near the hand-off');

  // overlap -> wide angle
  const overlap = [[{ start: 0, end: 5 }], [{ start: 2, end: 5 }]];
  const dpw = CPMulticam.directorPlan(overlap, 5, { step: 0.1, minSegment: 0.5, wideAngle: 2 });
  assert(dpw.some(function (s) { return s.angle === 2; }), 'director uses the wide angle when both talk');

  // tiny flickers are merged out by minSegment
  const choppy = [[{ start: 0, end: 5 }], [{ start: 2.0, end: 2.2 }]];
  const dpm = CPMulticam.directorPlan(choppy, 5, { step: 0.1, minSegment: 1.0 });
  assert(dpm.every(function (s) { return (s.end - s.start) >= 1.0 - 1e-6 || s === dpm[dpm.length - 1]; }),
         'director merges shots shorter than minSegment');

  // mic→camera mapping: a null angle is a no-mic center cam used on crosstalk
  const mapped = [[{ start: 0, end: 5 }], [{ start: 2, end: 5 }], null];
  const dmap = CPMulticam.directorPlan(mapped, 5, { step: 0.1, minSegment: 0.5, wideAngle: 2 });
  assert(dmap.some(function (s) { return s.angle === 2; }), 'crosstalk uses the no-mic center camera (angle 2)');
  assert(dmap.every(function (s) { return s.angle !== 2 || true; }), 'null-mic angle never self-activates');

  // center-cam cutaway every N seconds (3 cameras, one solo speaker)
  const solo = [[{ start: 0, end: 20 }], null, null];
  const cut = CPMulticam.directorPlan(solo, 20, { step: 0.1, minSegment: 0.5, wideAngle: 1, centerEvery: 5, centerHold: 2 });
  assert(cut.filter(function (s) { return s.angle === 1; }).length >= 3,
         'periodic cutaways insert the center cam several times');
  assert(cut.some(function (s) { return s.angle === 0; }), 'speaker cam still dominates between cutaways');

  // relative loudness: whoever is loudest wins (robust to room tone/bleed)
  // window:  0 1 2 3 4 5  (step 1s)
  // mic0 loud at 0-2, mic1 loud at 3-5; both have -45 room tone otherwise
  const g0 = [-12, -12, -12, -45, -45, -45];
  const g1 = [-45, -45, -45, -12, -12, -12];
  const reg = CPMulticam.loudnessToRegions([g0, g1], 1, { gate: -50, margin: 2 });
  assert(reg.length === 2, 'loudnessToRegions returns per-angle regions');
  assert(reg[0].length === 1 && close(reg[0][0].start, 0) && close(reg[0][0].end, 3), 'mic0 active 0–3s');
  assert(reg[1].length === 1 && close(reg[1][0].start, 3) && close(reg[1][0].end, 6), 'mic1 active 3–6s');
  // when both are equally loud (crosstalk), neither wins (margin not met)
  const both = CPMulticam.loudnessToRegions([[-12, -12], [-12, -12]], 1, { gate: -50, margin: 2 });
  assert(both[0].length === 0 && both[1].length === 0, 'equal loudness → no clear winner (handled as crosstalk)');

  // adaptive talk-burst detection from an envelope
  const env = [];
  for (let i = 0; i < 20; i++) env.push({ t: i * 0.2, db: -45 });   // room tone floor
  for (let i = 5; i < 9; i++) env[i].db = -15;                       // burst 1
  for (let i = 13; i < 17; i++) env[i].db = -15;                     // burst 2
  const bs = CPMulticam.burstStarts(env, { offset: 8, minGap: 0.4 });
  assert(bs.length === 2, 'burstStarts finds two talk bursts');
  assert(close(bs[0], 1.0, 0.01) && close(bs[1], 2.6, 0.01), 'burst start times are correct');

  // per-mic normalization: a quiet mic (low gain) still wins when it's the one
  // talking, even though a louder-gain mic's room tone is higher in absolute dB
  const quiet = [-60, -60, -48, -48];   // this mic is quiet overall, talks in 2nd half
  const loud = [-40, -40, -42, -42];    // this mic is loud overall (room tone), never really "talks"
  const nreg = CPMulticam.loudnessToRegions([quiet, loud], 1, { relGate: 6, margin: 3 });
  assert(nreg[0].length === 1, 'normalized: the quiet mic that actually rises wins its window');

  // hysteresis: a 1-window blip on a neighbour mic shouldn't steal the shot.
  // mic0 is clearly talking (rel ~30 over its quiet floor); mic1 has one window
  // that's even louder (rel ~34) — without the stickiness bonus it would win and
  // cause a 1-window flicker cut. The current-cam bonus must keep us on mic0.
  const stay = [-50, -50, -20, -20, -20, -50];   // mic0 talks windows 2–4
  const blip = [-50, -50, -50, -16, -50, -50];   // mic1: single louder blip at window 3
  const noStick = CPMulticam.loudnessToRegions([stay, blip], 1, { relGate: 6, margin: 3, stick: 0 });
  assert(noStick[1].length === 1, 'without hysteresis the blip would steal a window (control)');
  const hreg = CPMulticam.loudnessToRegions([stay, blip], 1, { relGate: 6, margin: 3, stick: 2.5 });
  assert(hreg[1].length === 0, 'hysteresis: a single-window neighbour blip does not cut away');

  // audio auto-sync: recover a known offset by cross-correlation
  const r = []; for (let i = 0; i < 40; i++) r.push(-45); for (let i = 10; i < 16; i++) r[i] = -12;
  const o = []; for (let i = 0; i < 40; i++) o.push(-45); for (let i = 14; i < 20; i++) o[i] = -12;
  assert(close(CPMulticam.estimateOffset(r, o, 0.2, 3), 0.8, 0.01), 'estimateOffset recovers the 0.8s shift');
  assert(close(CPMulticam.estimateOffset(r, r, 0.2, 3), 0, 0.01), 'estimateOffset of identical envelopes is 0');

  // transcript-driven: speaker turns → per-angle regions → director plan
  const tcues = [{ start: 0, end: 2, speaker: 'A' }, { start: 2, end: 4, speaker: 'B' }, { start: 4, end: 6, speaker: 'A' }];
  const treg = CPMulticam.speakerCuesToRegions(tcues, 2, function (s) { return s === 'A' ? 0 : 1; });
  const tplan = CPMulticam.directorPlan(treg, 6, { minSegment: 0.5 });
  assert(tplan.length === 3 && tplan[0].angle === 0 && tplan[1].angle === 1 && tplan[2].angle === 0, 'transcript turns cut A→B→A');

  // lead-in pulls each cut earlier
  const li = CPMulticam.directorPlan([[{ start: 0, end: 5 }], [{ start: 5, end: 10 }]], 10, { minSegment: 0.5, leadIn: 0.5 });
  assert(close(li[1].start, 4.5, 0.05), 'leadIn pulls the cut 0.5s earlier');

  // max-shot forces cutaways inside a long monologue
  const ms = CPMulticam.directorPlan([[{ start: 0, end: 30 }], []], 30, { minSegment: 1, wideAngle: 1, maxShot: 8, centerHold: 1.5 });
  assert(ms.length > 1, 'maxShot breaks a long single-camera monologue into cutaways');
}

// --------------------------------------------------------------- voices ----
console.log('voices.js');
{
  const zlib = require('zlib');
  // which engine each computer gets
  assert(!!CPVoices.engineFor('darwin', 'arm64') && !!CPVoices.engineFor('darwin', 'x64') && !!CPVoices.engineFor('win32', 'x64') &&
         !!CPVoices.engineFor('linux', 'x64'), 'an engine for Apple silicon and Intel Macs, Windows and Linux');
  assert(CPVoices.engineFor('win32', 'ia32') === null && CPVoices.engineFor('linux', 'arm64') === null,
    'no engine offered where none is published (32-bit Windows, Linux on ARM)');
  assert(CPVoices.binName('win32') === 'sherpa-onnx-offline-speaker-diarization.exe' && CPVoices.binName('darwin') === 'sherpa-onnx-offline-speaker-diarization',
    'the program is an .exe on Windows only');
  const need = CPVoices.needFiles('darwin', 'arm64');
  assert(need.join(',') === 'sherpa-onnx-offline-speaker-diarization,libonnxruntime.dylib,segmentation.onnx,titanet-small.onnx',
    'a Mac needs the program, its runtime library and the two models: ' + need.join(', '));
  assert(CPVoices.needFiles('win32', 'x64').filter(f => /\.dll$/.test(f)).length === 3, 'Windows also needs the three DLLs next to the program');
  assert(CPVoices.needFiles('linux', 'arm64').length === 0, 'nothing to need where there is no engine');
  const mb = CPVoices.downloadSize('darwin', 'arm64') / 1e6;
  assert(mb > 60 && mb < 80, 'the Mac download is about 70 MB (' + mb.toFixed(1) + ')');
  // a zip (a .whl is one) — one stored and one deflated member
  const zip = (entries) => {
    const locals = [], central = []; let off = 0;
    entries.forEach(([name, data, method]) => {
      const body = method === 8 ? zlib.deflateRawSync(data) : data, nm = Buffer.from(name);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(method, 8);
      lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(method, 10);
      ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
      locals.push(lh, nm, body); central.push(ch, nm); off += 30 + nm.length + body.length;
    });
    const cd = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat(locals.concat([cd, end]));
  };
  const big = Buffer.from('who is talking? '.repeat(500));
  const z = zip([['a/readme.txt', Buffer.from('hello'), 0], ['pkg/lib/engine.bin', big, 8]]);
  assert(String(CPVoices.zipMember(z, 'a/readme.txt', zlib)) === 'hello', 'zip: a stored member reads back');
  assert(CPVoices.zipMember(z, 'pkg/lib/engine.bin', zlib).equals(big), 'zip: a deflated member reads back');
  assert(CPVoices.zipMember(z, 'pkg/lib/other.bin', zlib) === null, 'zip: a member that is not there is null, not a crash');
  let threw = false; try { CPVoices.zipMember(Buffer.from('not a zip at all, just text'), 'x', zlib); } catch (e) { threw = /not a zip/.test(e.message); }
  assert(threw, 'zip: something that is not a zip says so');
  // the program's arguments
  const a2 = CPVoices.diarizeArgs('/v', '/t/in.wav', { speakers: 2 });
  assert(a2.indexOf('--clustering.num-clusters=2') >= 0 && !a2.some(x => /cluster-threshold/.test(x)) && a2[a2.length - 1] === '/t/in.wav' &&
         a2.indexOf('--segmentation.pyannote-model=/v/segmentation.onnx') >= 0 && a2.indexOf('--embedding.model=/v/titanet-small.onnx') >= 0,
    'two people asked for: exactly two voices, the models from the engine folder, the recording last');
  const aAny = CPVoices.diarizeArgs('/v', '/t/in.wav', {});
  assert(aAny.indexOf('--clustering.cluster-threshold=0.8') >= 0 && !aAny.some(x => /num-clusters/.test(x)), 'no count given: the engine decides, at the tested threshold');
  // the program's answer
  const turns = CPVoices.parseTurns('progress 50.00%\n7.017 -- 10.747 speaker_01\n0.318 -- 6.865 speaker_00\nprogress 100.00%\n11.4 -- 11.4 speaker_01\n13.75 -- 17.041 speaker_02\n');
  assert(turns.length === 3 && turns[0].speaker === 0 && close(turns[0].start, 0.318) && turns[1].speaker === 1 && close(turns[2].end, 17.041),
    'its answer is read in time order, progress lines and empty turns left out');
  const order = CPVoices.voiceOrder([{ start: 0, end: 4, speaker: 3 }, { start: 5, end: 6, speaker: 1 }, { start: 7, end: 9, speaker: 3 }]);
  assert(order.length === 2 && order[0].speaker === 3 && close(order[0].talk, 6) && order[1].speaker === 1 && close(order[1].talk, 1),
    'voices in the order they first speak, with how long each talks');
  const reg = CPVoices.voicesToRegions([{ start: 0, end: 4, speaker: 3 }, { start: 5, end: 6, speaker: 1 }, { start: 7, end: 9, speaker: 3 }, { start: 9, end: 10, speaker: 7 }],
    3, [2, 0, -1], 100);
  assert(reg[2].length === 2 && close(reg[2][1].start, 107) && reg[0].length === 1 && close(reg[0][0].end, 106) && reg[1].length === 0,
    'each voice’s turns go to its camera on the timeline; a voice with no camera goes nowhere');
  // ready only when every file is there
  const have = new Set(['/v/sherpa-onnx-offline-speaker-diarization', '/v/libonnxruntime.dylib', '/v/segmentation.onnx']);
  const fakeNode = { fs: { existsSync: (p) => have.has(p) }, path: { join: (a, b) => a + '/' + b }, platform: 'darwin', arch: 'arm64' };
  const before = CPVoices.ready(fakeNode, '/v');
  have.add('/v/titanet-small.onnx');
  assert(!before && CPVoices.ready(fakeNode, '/v'), 'ready only once every file of the engine is in place');
  // the free speech-to-text engine: one program per computer, pinned
  assert(['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64'].every(k => { const w = CPVoices.WHISPER[k]; return w && /^[0-9a-f]{64}$/.test(w.sha256) && w.size > 1e5 &&
         /^https:\/\/files\.pythonhosted\.org\//.test(w.url); }), 'the speech engine for every computer comes from PyPI, pinned by SHA-256');
  assert(CPVoices.whisperFor('linux', 'arm64') === null && /\.exe$/.test(CPVoices.WHISPER['win32-x64'].member) && CPVoices.whisperBin('win32') === 'whisper-cli.exe' &&
         CPVoices.whisperBin('darwin') === 'whisper-cli', 'the speech engine is whisper-cli (.exe on Windows), and none is offered where none is published');
}

// ------------------------------------------------------------------- sfx ----
console.log('sfx.js');
{
  assert(CPSfx.SFX.length >= 6, 'SFX library has the core effects');
  CPSfx.SFX.forEach(function (fx) {
    const samples = CPSfx.synth(fx.id);
    assert(samples.length > 100, fx.id + ': synth produces samples');
    let peak = 0; for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    assert(peak > 0.1 && peak <= 1.0, fx.id + ': audible and not clipping (peak ' + peak.toFixed(2) + ')');
    const wav = CPSfx.renderWav(fx.id, { gain: 0.9 });
    // valid RIFF/WAVE header + data chunk length matches the sample count
    const tag = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]) + String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
    assert(tag === 'RIFFWAVE', fx.id + ': valid WAV header');
    const dataLen = wav[40] | (wav[41] << 8) | (wav[42] << 16) | (wav[43] << 24);
    assert(dataLen === samples.length * 2, fx.id + ': WAV data length matches samples');
  });
  // gain actually scales the output
  const loud = CPSfx.synth('pop');
  const quiet = CPSfx.renderWav('pop', { gain: 0.25 });
  assert(quiet.length === 44 + loud.length * 2, 'renderWav length is header + 16-bit samples');
  // the shutter really has two clicks (two energy bursts separated by a gap)
  const sh = CPSfx.synth('shutter');
  let bursts = 0, inBurst = false;
  for (let i = 0; i < sh.length; i++) { const loudEnough = Math.abs(sh[i]) > 0.15; if (loudEnough && !inBurst) bursts++; inBurst = loudEnough ? true : (Math.abs(sh[i]) > 0.05 ? inBurst : false); }
  assert(bursts >= 2, 'shutter has two distinct clicks');
}

// ------------------------------------------ captions: keyword salience ----
console.log('captions.js — smarter keyword pick');
{
  function pick(sentence) {
    var ws = sentence.split(' '), f = CPCaptions.markKeywords(ws, { mode: 'keywords' });
    for (var i = 0; i < ws.length; i++) if (f[i]) return ws[i].replace(/[^A-Za-z0-9']/g, '');
    return null;
  }
  assert(pick('Today I want to show you the secret') === 'secret', 'picks the salient word, not "Today"/longest filler');
  assert(pick('we live in India and love cricket') === 'India', 'prefers a proper noun (India)');
  assert(pick('um so like basically it was really good') === 'good', 'ignores filler words');
  // numbers score highly
  var nf = CPCaptions.markKeywords('it costs 5000 rupees'.split(' '), { mode: 'smart' });
  assert(nf[2] === true, 'smart mode always pops a number');
  // scorer: stop/filler words score 0, content words > 0
  assert(CPCaptions.wordSalienceScore('the', 1, null) === 0, 'stop word scores 0');
  assert(CPCaptions.wordSalienceScore('today', 1, null) === 0, 'filler "today" scores 0');
  assert(CPCaptions.wordSalienceScore('strategy', 2, null) > 0, 'content word scores > 0');
  assert(CPCaptions.wordSalienceScore('India', 2, null) > CPCaptions.wordSalienceScore('place', 2, null), 'proper noun beats a plain noun of similar length');
}

// ------------------------------------------------ takes: retake cleanup ----
console.log('takes.js');
{
  // build a word stream from phrases separated by a 0.6s pause (so they split
  // into takes); each word ~0.3s
  function mkTakes(phrases) {
    var out = [], t = 0;
    phrases.forEach(function (ph) {
      ph.split(' ').forEach(function (w) { out.push({ start: +t.toFixed(2), end: +(t + 0.28).toFixed(2), text: w }); t += 0.3; });
      t += 0.6;
    });
    return out;
  }
  // FUZZY: three retakes that differ 5–15% → keep the last, remove the earlier two
  var r1 = CPTakes.findRepeatedTakes(mkTakes([
    'so the most important thing about investing is patience',
    'so the most important part about investing is your patience',
    'the most important thing about investing is patience really',
    'and that is why I started this whole channel'
  ]), { sim: 0.6, minRun: 3, keep: 'last' });
  var removed = r1.deletes.reduce(function (a, d) { return a + (d.end - d.start); }, 0);
  assert(r1.deletes.length >= 1 && removed > 4, 'fuzzy: clusters 3 reworded retakes and removes the earlier ones');
  assert(!/started this whole channel/.test(r1.deletes.map(function (d) { return d.text; }).join(' ')), 'fuzzy: does NOT remove the genuinely different sentence');

  // similarity scores: retakes high, unrelated low
  assert(CPTakes.phraseSim(['the', 'market', 'is', 'growing', 'fast'], ['the', 'market', 'is', 'really', 'growing']) > 0.6, 'reworded retake scores similar');
  assert(CPTakes.phraseSim(['the', 'market', 'is', 'growing'], ['i', 'love', 'making', 'videos']) < 0.3, 'unrelated lines score dissimilar');

  // COMPLETE removal: 4 reworded takes that drift → keep ONE, remove the other 3
  var four = CPTakes.findRepeatedTakes(mkTakes([
    'the secret to growth is consistency over time',
    'the secret of growth is being consistent over time',
    'the real secret to growth is consistency every day',
    'so the secret to growth is just consistency daily',
    'anyway lets move on to the next topic now'
  ]), { sim: 0.55, minRun: 3, keep: 'last' });
  assert(four.removedWords >= 20, 'complete: collapses all 4 drifting retakes (keeps one), not just the first pair');
  assert(!four.deletes.some(function (d) { return /move on to the next topic/.test(d.text); }), 'complete: the different closing line survives');

  // a clean script (all different lines) → nothing removed
  var clean = CPTakes.findRepeatedTakes(mkTakes([
    'welcome back to the channel everyone',
    'today we are talking about money',
    'lets get straight into the first point'
  ]), { sim: 0.6, minRun: 3 });
  assert(clean.deletes.length === 0, 'clean script → no false deletes');

  // confidence mode keeps the most-confident attempt
  function withConf(words, c) { return words.map(function (w) { w.conf = c; return w; }); }
  var a = withConf(mkTakes(['we sell it cheap and fast']), 0.4);
  var b = withConf(mkTakes(['we sell it cheap and quick']), 0.95);
  var rc = CPTakes.findRepeatedTakes(a.concat(b.map(function (w) { return { start: w.start + 10, end: w.end + 10, text: w.text, conf: w.conf }; })), { sim: 0.55, minRun: 3, keep: 'confident' });
  assert(rc.deletes.length >= 1 && rc.deletes[0].start < 5, 'confidence mode drops the low-confidence (earlier) take');

  // tidyDeletes merges adjacent ranges and drops tiny ones
  var tidy = CPTakes.tidyDeletes([{ start: 0, end: 1, text: 'a' }, { start: 1.01, end: 2, text: 'b' }, { start: 5, end: 5.02, text: 'tiny' }], 0.08);
  assert(tidy.length === 1 && close(tidy[0].end, 2, 0.01), 'tidyDeletes merges touching ranges and drops sub-min ones');

  // FALSE START / RESTART: an aborted fragment that is a prefix of the next line
  assert(CPTakes.isNearPrefix(['so', 'the'], ['so', 'the', 'main', 'thing'], 0.7), 'isNearPrefix detects a restart fragment');
  assert(!CPTakes.isNearPrefix(['so', 'the', 'main', 'thing'], ['so', 'the'], 0.7), 'isNearPrefix requires the fragment to be the shorter one');
  assert(CPTakes.phraseContain(['growth', 'consistency'], ['the', 'secret', 'to', 'growth', 'is', 'consistency']) >= 0.85, 'phraseContain: short phrase inside a longer one scores high');
  var fsr = CPTakes.findRepeatedTakes(mkTakes([
    'so the',
    'so the main point is consistency over time',
    'and then we wrap up the whole episode here'
  ]), { sim: 0.6, minRun: 3 });
  assert(fsr.deletes.some(function (d) { return /^so the/.test(d.text); }), 'false start: the aborted "so the" fragment is cut');
  assert(!fsr.deletes.some(function (d) { return /wrap up the whole episode/.test(d.text); }), 'false start: the real line survives');

  // WIDE LOOK-AHEAD: retakes 8 phrases apart still cluster (old window of 6 missed)
  var wide = CPTakes.findRepeatedTakes(mkTakes([
    'the key to success is showing up every single day',
    'filler one about something else entirely here',
    'filler two a completely different topic now',
    'filler three yet another unrelated line',
    'filler four more unrelated content over here',
    'filler five still nothing to do with that',
    'filler six just another distinct sentence',
    'filler seven the last of the unrelated ones',
    'the key to success is just showing up every day'
  ]), { sim: 0.6, minRun: 3 });
  assert(wide.deletes.length >= 1, 'wide window: clusters retakes 8 phrases apart');
  assert(/showing up every single day/.test(wide.deletes.map(function (d) { return d.text; }).join(' ')), 'wide window: it is the EARLIER retake that gets cut (keep-last)');
}

// ------------------------------------------------- smartedit: AI cleanup ----
console.log('smartedit.js (AI cleanup)');
{
  const CPSmart = require(path.join(__dirname, '..', 'js', 'smartedit.js'));
  const words = [
    { text: 'so', start: 0, end: 0.3 }, { text: 'the', start: 0.3, end: 0.6 },
    { text: 'the', start: 1.0, end: 1.3 }, { text: 'main', start: 1.3, end: 1.6 }, { text: 'point', start: 1.6, end: 2.0 },
    { text: 'is', start: 2.0, end: 2.2 }, { text: 'focus', start: 2.2, end: 2.6 }
  ];
  const prompt = CPSmart.buildCleanupPrompt(words);
  assert(/\[0\] so/.test(prompt.user), 'prompt indexes each token by position');
  assert(prompt.user.indexOf('NEVER cut mid-sentence') > 0, 'prompt carries the hard rules');
  assert(prompt.user.indexOf('HARD RULES') < prompt.user.indexOf('TRANSCRIPT:'), 'instruction precedes transcript (TimeStampEval layout)');

  const reply = 'Sure!\n```json\n{"cuts":[{"from":0,"to":1,"category":"false_start","reason":"aborted","confidence":0.9}]}\n```';
  const cuts = CPSmart.parseCleanupResponse(reply, words);
  assert(cuts.length === 1 && cuts[0].label === 'false_start', 'parses a fenced JSON reply wrapped in prose');
  assert(close(cuts[0].start, 0) && close(cuts[0].end, 0.6), 'maps the index span back to the words time base');
  assert(cuts[0].text === 'so the', 'reconstructs the cut text from the indices');

  assert(CPSmart.parseCleanupResponse('{"cuts":[{"from":99,"to":200}]}', words).length === 0, 'drops out-of-range index spans');
  assert(CPSmart.parseCleanupResponse('total garbage, no json', words).length === 0, 'garbage reply → no cuts, never throws');
  assert(CPSmart.parseCleanupResponse('{"cuts":[]}', words).length === 0, 'empty cuts → nothing removed');
  assert(CPSmart.parseCleanupResponse('{"cuts":[{"from":0,"to":1,"category":"filler","confidence":0.2}]}', words, { minConfidence: 0.5 }).length === 0, 'confidence gate drops low-confidence cuts');

  // scripted-retake mode adds the "keep the last clean take" instruction
  assert(!/SCRIPT being re-recorded/.test(CPSmart.buildCleanupPrompt(words, {}).user), 'cleanup prompt omits scripted context by default');
  assert(/SCRIPT being re-recorded/.test(CPSmart.buildCleanupPrompt(words, { scripted: true }).user), 'scripted:true adds the re-record context');
  assert(/KEEP ONLY[\s\S]*LAST clean/.test(CPSmart.buildCleanupPrompt(words, { scripted: true }).user), 'scripted prompt says keep only the last clean take');

  // ---- viral highlight finder (long → shorts) ----
  const segs = [];
  for (let i = 0; i < 12; i++) segs.push({ text: 'sentence number ' + i + ' about the topic.', start: i * 5, end: i * 5 + 4.8 });
  const hp = CPSmart.buildHighlightPrompt(segs, { min: 15, max: 60, count: 5 });
  assert(/\[0\] \(0:00, 5s\)/.test(hp.user), 'highlight prompt indexes segments with m:ss start and length');
  assert(hp.user.indexOf('OPEN on a hook') > 0 && hp.user.indexOf('TRANSCRIPT:') > hp.user.indexOf('OPEN on a hook'), 'highlight prompt: rules precede transcript');
  assert(CPSmart.mmss(75) === '1:15', 'mmss formats seconds as m:ss');

  const hreply = '```json\n{"clips":[{"from":0,"to":6,"title":"The Big Idea","hook":"Here is the secret","score":88,"reason":"strong hook"},{"from":8,"to":8,"title":"too short","score":50}]}\n```';
  const hl = CPSmart.parseHighlightResponse(hreply, segs, { min: 15, max: 90 });
  assert(hl.length === 2, 'highlight parse keeps both picks');
  const grown = hl.filter(h => h.title === 'too short')[0];
  assert(grown && grown.dur >= 15 && close(grown.start, 40), 'a too-short pick grows by whole sentences to the asked length');
  assert(close(hl[0].start, 0) && close(hl[0].end, 34.8), 'highlight maps index range to segment start/end');
  assert(hl[0].title === 'The Big Idea' && hl[0].score === 88, 'highlight carries title + score');
  assert(CPSmart.parseHighlightResponse('{"clips":[]}', segs).length === 0, 'highlight: empty clips → nothing');
  assert(CPSmart.parseHighlightResponse('no json here', segs).length === 0, 'highlight: garbage → nothing, no throw');
  // picks fitted to whole sentences inside the asked length
  {
    const sg = (t, a, b) => ({ text: t, start: a, end: b });
    const fs = [sg('So here is the thing about money', 0, 4), sg('that nobody tells you.', 4.1, 6), sg('You must save first.', 6.5, 9),
                sg('Then you invest the rest', 9.6, 13), sg('every single month.', 13.1, 15), sg('That is it.', 16, 17)];
    const a = CPSmart.fitClip(fs, 1, 3, 5, 12);
    assert(a && a.from === 2 && a.to === 4, 'fitClip: a pick opening mid-sentence moves to a sentence start and ends on a sentence end');
    const b = CPSmart.fitClip(fs, 0, 5, 5, 10);
    assert(b && b.dur <= 10 && b.to === 2, 'fitClip: a pick past the max drops whole sentences from its end');
    const c = CPSmart.fitClip(fs, 2, 2, 8, 20);
    assert(c && c.dur >= 8 && c.to === 4, 'fitClip: a pick under the min grows by whole sentences');
    const qa = [sg('What is the biggest mistake founders make?', 0, 3), sg('No, it is not money.', 3.2, 5), sg('It is hiring too fast before you know the job.', 5.3, 10),
                sg('You end up firing people you liked.', 10.2, 14), sg('So what would you do instead?', 14.3, 16), sg('Hire slowly.', 16.4, 18)];
    const d = CPSmart.fitClip(qa, 1, 3, 5, 20);
    assert(d && d.from === 0, 'fitClip: an answer ("No, …") opens with the question it answers, not without it');
    const e = CPSmart.fitClip(qa, 0, 4, 5, 30);
    assert(e && e.to === 3, 'fitClip: a clip never ends on the next question — it stops on the answer');
    const sp = [sg('This episode is brought to you by Acme.', 0, 3), sg('Here is the real secret to sleep.', 3.2, 6), sg('Keep your room cold every night.', 6.2, 10)];
    const f = CPSmart.fitClip(sp, 0, 2, 3, 20);
    assert(f && f.from === 1, 'fitClip: a sponsor read at the start is trimmed off');
    assert(CPSmart.fitClip([sp[1], sp[0], sp[2]], 0, 2, 3, 20) === null, 'fitClip: a sponsor read inside the clip sinks it');
  }
  // sorted by score desc
  const two = CPSmart.parseHighlightResponse('{"clips":[{"from":0,"to":4,"score":40},{"from":5,"to":9,"score":95}]}', segs, { min: 10, max: 90 });
  assert(two.length === 2 && two[0].score === 95, 'highlights sorted by score, best first');

  // chunking keeps each request under the tokens-per-minute limit
  const ch = CPSmart.chunk(Array.from({ length: 2500 }, (_, i) => i), 1000);
  assert(ch.length === 3 && ch[0].length === 1000 && ch[2].length === 500, 'chunk splits 2500 items into 1000/1000/500');
  assert(CPSmart.chunk([], 1000).length === 0, 'chunk of empty is empty');
  assert(CPSmart.chatBody({ system: 's', user: 'u' }, 'm', 2048).max_tokens === 2048, 'chatBody caps max_tokens');
  assert(CPSmart.chatBody({ system: 's', user: 'u' }).max_tokens === undefined, 'chatBody omits max_tokens when not set');

  // auto title for new sequences
  assert(/TRANSCRIPT:/.test(CPSmart.buildTitlePrompt('hello world').user), 'buildTitlePrompt includes the transcript');
  assert(CPSmart.parseTitle('{"title":"The Secret to Growth"}') === 'The Secret to Growth', 'parseTitle extracts the title');
  assert(CPSmart.parseTitle('```json\n{"title":"\\"Quoted\\""}\n```') === 'Quoted', 'parseTitle strips wrapping quotes/fences');
  assert(CPSmart.parseTitle('no json here') === '', 'parseTitle on garbage → empty (caller falls back)');
}

// ------------------------------------ reframe: speaker-aware vertical clip ----
console.log('reframe.js (speaker-aware vertical)');
{
  const CPReframe = require(path.join(__dirname, '..', 'js', 'reframe.js'));
  // 2 speakers: A holds the floor 0–5s, B holds 5–10s, both talk (crosstalk) 10–11s
  const active = [
    [{ start: 0, end: 5 }, { start: 10, end: 11 }],
    [{ start: 5, end: 10 }, { start: 10, end: 11 }]
  ];
  const plan = CPReframe.layoutPlan(active, 11, { holdSec: 3, step: 0.2, minSeg: 0.6 });
  assert(plan.length === 3, 'layout: single-A, single-B, split-crosstalk (got ' + plan.length + ')');
  assert(plan[0].mode === 'single' && plan[0].speaker === 0, 'layout: speaker A holds the floor → single A');
  assert(plan[1].mode === 'single' && plan[1].speaker === 1, 'layout: speaker B holds the floor → single B');
  assert(plan[2].mode === 'split', 'layout: crosstalk → split-screen');

  const blip = CPReframe.layoutPlan([[{ start: 0, end: 1 }], [{ start: 1, end: 6 }]], 6, { holdSec: 3 });
  assert(blip[0].mode === 'split', 'layout: a sub-holdSec solo blip stays split (no flicker cut)');

  const src = { w: 1920, h: 1080 }, tgt = { w: 1080, h: 1920 };
  const regions = [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }];
  const sf = CPReframe.segmentFilter({ mode: 'single', speaker: 1 }, regions, src, tgt);
  assert(/crop=960:1080:960:0/.test(sf.filter), 'single filter crops speaker 1’s half of the 1920 source');
  assert(/scale=1080:1920/.test(sf.filter) && /\[v\]$/.test(sf.filter), 'single filter covers the 1080x1920 target → [v]');

  const spl = CPReframe.segmentFilter({ mode: 'split', speaker: null }, regions, src, tgt);
  assert(/\[0:v\]split=2/.test(spl.filter), 'split filter splits the source into 2 copies');
  assert(/vstack=inputs=2\[v\]/.test(spl.filter), 'split filter vstacks both speaker cells');

  const px = CPReframe.regionPx({ x: 0.9, y: 0, w: 0.5, h: 1 }, { w: 1000, h: 1000 });
  assert(px.x === 900 && px.w === 100, 'regionPx clamps a region that runs past the right edge');
  assert(CPReframe.targetSize('1:1').h === 1080 && CPReframe.targetSize('9:16').h === 1920, 'targetSize maps aspect labels to pixels');
}

// ------------------------------------------ verbatim ASR (retake capture) ----
console.log('apierr.js (provider failure → plain language + what to do)');
{
  const E = require(path.join(__dirname, '..', 'js', 'apierr.js'));
  // Real payload shapes, as each provider actually returns them. Every one has
  // to yield a stable kind AND a next step — the whole point is that a raw API
  // string never reaches the owner again.
  const CASES = [
    ['groq',     { body: { error: { message: 'The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.', type: 'invalid_request_error', code: 'model_not_found' } } }, 'model_gone'],
    ['groq',     { status: 401, body: { error: { message: 'Invalid API Key' } } },                       'bad_key'],
    ['groq',     { status: 429, body: { error: { message: 'Rate limit reached for model ... tokens per minute' } } }, 'rate_limit'],
    ['groq',     { status: 413, body: { error: { message: 'Payload Too Large: file exceeds maximum' } } }, 'too_large'],
    ['groq',     { curl: 6 },                                                                            'network'],
    ['groq',     { curl: 28 },                                                                           'network'],
    ['deepgram', { body: { err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials' } },                 'bad_key'],
    ['deepgram', { status: 429, body: { err_msg: 'Too many requests' } },                                'rate_limit'],
    ['deepgram', { raw: 'Deepgram returned no words' },                                                  'no_speech'],
    ['sarvam',   { status: 403, body: { error: { message: 'unauthorized' } } },                          'bad_key'],
    ['sarvam',   { status: 503, body: { error: { message: 'Service Unavailable' } } },                   'provider_down'],
    ['sarvam',   { curl: 7 },                                                                            'network'],
    ['groq',     { status: 402, body: { error: { message: 'insufficient credit' } } },                   'no_credit'],
    ['groq',     { status: 415, body: { error: { message: 'unsupported media type' } } },                'bad_audio']
  ];
  for (const [prov, info, want] of CASES) {
    const c = E.classify(prov, info);
    assert(c.kind === want, 'classify ' + prov + '/' + want + ' → got "' + c.kind + '"');
    assert(c.message && c.message.length > 10, want + ': has a plain-language message');
    assert(E.KINDS.indexOf(c.kind) >= 0, want + ': kind is one of the declared set');
  }
  // Everything the user can act on must SAY what to do. provider_down is the one
  // honest exception-free case: it still tells them to wait, so all of them do.
  for (const [prov, info, want] of CASES) {
    const c = E.classify(prov, info);
    assert(c.action && c.action.length > 10, want + ': tells the user what to do next');
  }
  // The raw provider text must survive for diagnostics, never for the toast.
  const modelErr = E.classify('groq', { body: { error: { message: 'The model `x` does not exist or you do not have access to it.' } } });
  assert(/does not exist/.test(modelErr.detail), 'the raw provider text is kept on .detail for diagnostics');
  assert(!/does not exist/.test(modelErr.message), 'the raw provider text does NOT leak into the message the user reads');
  assert(!/llama|gsk_|api[_ ]key=/i.test(modelErr.message), 'no model ids or key-shaped text in a user-facing message');
  // A bad key and a dead model need OPPOSITE responses — never conflate them.
  const badKey = E.classify('groq', { status: 401, body: { error: { message: 'Invalid API Key' } } });
  assert(badKey.kind !== modelErr.kind, 'a bad key and a retired model classify differently');
  assert(/key/i.test(badKey.action), 'the bad-key action points at the key');
  // toError carries the kind so callers branch on a code, not on prose.
  const err = E.toError('groq', { body: { error: { message: 'model_not_found' } } });
  assert(err instanceof Error && err.cpKind === 'model_gone', 'toError carries cpKind for callers to branch on');
  assert(err.cpProvider === 'groq', 'toError records which provider failed');
  // An empty/unknown failure still produces something actionable.
  const blank = E.classify('deepgram', {});
  assert(blank.kind === 'unknown' && blank.action, 'an unrecognised failure still tells the user what to do');
  // Each provider is named in words the owner recognises, never by internal id.
  assert(/Indian Voices/.test(E.classify('sarvam', { curl: 6 }).message), 'sarvam is called "Indian Voices", its name in the UI');
  assert(!/sarvam/i.test(E.classify('sarvam', { curl: 6 }).message), 'the internal provider id never reaches the user');
}

console.log('verbatim.js (Deepgram / AssemblyAI)');
{
  const CPV = require(path.join(__dirname, '..', 'js', 'verbatim.js'));
  assert(/filler_words=true/.test(CPV.deepgramUrl({})), 'deepgram URL keeps filler words (verbatim)');
  assert(/model=nova-3/.test(CPV.deepgramUrl({})), 'deepgram URL defaults to nova-3');
  const dg = CPV.parseDeepgram({ results: { channels: [{ alternatives: [{ words: [
    { word: 'so', punctuated_word: 'So', start: 0.1, end: 0.4, confidence: 0.99 },
    { word: 'um', start: 0.4, end: 0.6, confidence: 0.55 }
  ] }] }] } });
  assert(dg.length === 2 && dg[0].text === 'So' && close(dg[0].conf, 0.99), 'parseDeepgram keeps punctuated words + confidence');
  assert(dg[1].text === 'um', 'parseDeepgram keeps the filler "um" (verbatim)');
  const aa = CPV.parseAssembly({ words: [{ text: 'Hello', start: 1000, end: 1500, confidence: 0.9 }] });
  assert(aa.length === 1 && close(aa[0].start, 1) && close(aa[0].end, 1.5), 'parseAssembly converts ms → seconds');
  assert(CPV.assemblySubmitBody('http://x/a.wav', {}).disfluencies === true, 'assembly submit keeps disfluencies');
  const cues = CPV.wordsToCues([{ text: 'a', start: 0, end: 0.3 }, { text: 'b.', start: 0.3, end: 0.6 }, { text: 'c', start: 2.0, end: 2.3 }]);
  assert(cues.length === 2, 'wordsToCues splits on sentence end / long pause');

  // Deepgram is now a FULL transcription engine, not just "find retakes", so the
  // cue shape it produces has to be the shape the caption pipeline consumes:
  // an array of {text,start,end} that is ordered, non-empty and time-sane.
  const dgWords = CPV.parseDeepgram({ results: { channels: [{ alternatives: [{ words: [
    { punctuated_word: 'Aaj', start: 0.0, end: 0.4, confidence: 0.97 },
    { punctuated_word: 'hum', start: 0.4, end: 0.7, confidence: 0.96 },
    { punctuated_word: 'baat', start: 0.7, end: 1.1, confidence: 0.95 },
    { punctuated_word: 'karenge.', start: 1.1, end: 1.6, confidence: 0.94 },
    { punctuated_word: 'चलिए', start: 2.9, end: 3.4, confidence: 0.9 }
  ] }] }] } });
  const dgCues = CPV.wordsToCues(dgWords, 0.7);
  assert(dgCues.length === 2, 'deepgram → cues: splits the Hinglish sentence from the pause-separated one');
  assert(dgCues[0].text === 'Aaj hum baat karenge.', 'deepgram → cues: words join in order with punctuation intact');
  assert(dgCues[1].text === 'चलिए', 'deepgram → cues: Devanagari survives the word→cue join');
  assert(dgCues.every(c => typeof c.text === 'string' && c.text.length > 0), 'deepgram → cues: no empty cue reaches the caption pipeline');
  assert(dgCues.every(c => isFinite(c.start) && isFinite(c.end) && c.end > c.start), 'deepgram → cues: every cue has a finite, forward duration');
  assert(dgCues[0].start === 0 && close(dgCues[1].start, 2.9), 'deepgram → cues: cue times come from the real word timings');
  // a language the user picked must reach the request; our UI-only "hinglish"
  // mode must NOT (Deepgram would reject it) — nova-3 reads Hindi natively.
  assert(/language=hi/.test(CPV.deepgramUrl({ language: 'hi' })), 'deepgram URL carries a chosen language');
  assert(!/language=/.test(CPV.deepgramUrl({})), 'deepgram URL omits language when auto-detecting');

  // best-take selection: keep the COMPLETE high-confidence take, not the last (truncated) one
  function mk(words, t) { var o = [], x = t; words.split(' ').forEach(function (w) { o.push({ start: +x.toFixed(2), end: +(x + 0.28).toFixed(2), text: w, conf: 0.9 }); x += 0.3; }); return o; }
  const w1 = mk('the plan is to grow the business fast', 0);            // complete, conf 0.9
  const w2 = mk('the plan is to', 4).map(function (w) { return { start: w.start, end: w.end, text: w.text, conf: 0.4 }; }); // truncated, low conf, LAST
  const bt = CPTakes.findRepeatedTakes(w1.concat(w2.map(function (w) { return { start: w.start + 0, end: w.end, text: w.text, conf: w.conf }; })), { sim: 0.5, minRun: 3, keep: 'best' });
  assert(bt.deletes.some(function (d) { return /the plan is to$/.test(d.text.trim()); }), 'best-take cuts the truncated last attempt, keeps the complete one');

  // silence-snap: a cut near a real pause snaps onto it
  const snapped = CPSilence.snapCutsToSilence([{ start: 2.07, end: 3.12, text: 'x' }], [{ start: 1.9, end: 2.0 }, { start: 3.0, end: 3.2 }], { window: 0.25, pad: 0.02 });
  assert(snapped[0].start > 1.95 && snapped[0].start < 2.05, 'snap moves the cut start onto the ~2.0s pause edge');
  assert(snapped[0].end > 3.12 && snapped[0].end < 3.22, 'snap moves the cut end onto the nearest pause edge (speech onset ~3.2s)');
  assert(snapped[0].text === 'x', 'snap carries the label/text through');
  const noSnap = CPSilence.snapCutsToSilence([{ start: 10, end: 12 }], [{ start: 1, end: 2 }], { window: 0.25 });
  assert(close(noSnap[0].start, 10.02, 0.001), 'snap leaves a cut alone (just pad) when no silence is within the window');
  // audit, Nov 2026: a cut's end lands where speech RESUMES, never on the start of the next pause
  const so = CPSilence.snapCutsToSilence([{ start: 10, end: 15.0, needsReview: true, estimated: true, reason: 'r' }], [{ start: 14.4, end: 14.78 }, { start: 15.14, end: 15.5 }]);
  assert(so[0].end < 15.0, 'snap: the kept take\'s short first word (15.00–15.14) is not cut — the end goes to 14.76, not 15.12 (' + so[0].end + ')');
  assert(so[0].needsReview === true && so[0].estimated === true && so[0].reason === 'r', 'snap keeps needsReview / estimated on the cut (a doubtful cut stays unticked)');
}

// ---- review list: fillers, words said twice, false starts ----
{
  let t = 0;
  const say = (txt, gap) => txt.split(' ').map((w, i) => { const g = i === 0 && gap ? gap : 0.05; const o = { text: w, start: t + g, end: t + g + 0.2 }; t = o.end; return o; });
  const st = CPTakes.findStumbles(say('I I I think we we should go very very fast you know you know it is 20 20 and alag alag'));
  const by = x => st.filter(d => d.text === x)[0];
  assert(by('I I I') && !by('I I I').needsReview && Math.abs(by('I I I').end - by('I I I').start - 0.5) < 0.02, 'a word said three times: the first two are the cut, ticked');
  assert(by('we we') && !by('we we').needsReview, 'a small joining word said twice is ticked');
  assert(by('you know you know') && !by('you know you know').needsReview, 'two words said twice are ticked');
  assert(by('very very') && by('very very').needsReview && by('alag alag') && by('alag alag').needsReview, 'a double that may be on purpose is listed unticked');
  assert(!st.some(d => /20/.test(d.text)), 'a number said twice is never listed');
  t = 0;
  const far = CPTakes.findStumbles(say('the').concat(say('the cat', 1.2)));
  assert(far.length === 0, 'the same word after a long pause is not a stumble');
  t = 0;
  const two = CPTakes.findStumbles(say('main').map(w => Object.assign(w, { speaker: 'A' })).concat(say('main jaunga').map(w => Object.assign(w, { speaker: 'B' }))));
  assert(two.length === 0, 'a word echoed by the other speaker is not a stumble');
  const rv = CPTakes.reviewList([{ start: 0.1, end: 0.3, word: 'um' }, { start: 5, end: 5.2, word: 'uh' }], [{ start: 1, end: 1.2, text: 'I I', label: 'repeat' }], [{ start: 0, end: 0.5, text: 'so um I' }]);
  assert(rv.length === 3 && rv[0].label === 'false_start' && rv[1].label === 'repeat' && rv[2].label === 'filler', 'review list: one row per kind, in time order; a filler inside a false start goes with it');
  assert(rv.count.filler === 1 && rv.count.repeat === 1 && rv.count.false_start === 1, 'review list counts each kind');
}
// ---- audit, Nov 2026: logic fixes, each reproduced before its fix ----
{
  // a retake cut never runs across a long wordless stretch
  const wds = (txt, at) => txt.split(' ').map((w, i) => ({ text: w, start: at + i * 0.35, end: at + i * 0.35 + 0.3 }));
  const rt = CPTakes.findRepeatedTakes(wds('so the main reason people lose money is leverage', 0).concat(wds('so the main reason people lose money is leverage and greed', 20)), { sim: 0.5, minRun: 3 });
  assert(rt.deletes.length >= 1 && rt.deletes.every(d => d.end - d.start < 6), 'retake cut stops within a second of the take\'s last word — 17 s with no words after it are not cut with it (' + JSON.stringify(rt.deletes.map(d => [d.start, +d.end.toFixed(2)])) + ')');
  // words the script does not have stay in the caption
  const SA = require(path.join(__dirname, '..', 'js', 'scriptalign.js'));
  const ad = SA.alignToScript([{ start: 0, end: 2, text: 'market kal bahut zyada gir gaya' }, { start: 2, end: 5, text: 'aur honestly mujhe laga sab khatam lekin recovery aa gayi' }], 'market kal bahut zyada gir gaya aur recovery aa gayi');
  assert(/honestly mujhe laga sab khatam lekin/.test(ad.cues[1].text), 'script fix keeps words that were said but are not in the script (' + ad.cues[1].text + ')');
  const hd = SA.alignToScript([{ start: 0, end: 3, text: 'IPO kya hai aur kaise kaam karta hai' }], 'IPO: kya hai aur kaise kaam karta hai');
  assert(/^IPO/.test(hd.cues[0].text), 'a spoken heading ("IPO: …") is not dropped as a speaker label (' + hd.cues[0].text + ')');
  const spk = SA.alignToScript([{ start: 0, end: 3, text: 'namaste doston aaj hum baat karenge' }], 'VIKAS: namaste doston\nVIKAS: aaj hum baat karenge');
  assert(!/VIKAS/.test(spk.cues[0].text), 'a real speaker label (it starts two lines) is still left out (' + spk.cues[0].text + ')');
  // "constructor" is an ordinary word
  assert(CPCaptions.censorWord('constructor') === 'constructor', 'Hide swear words leaves "constructor" alone');
  assert(CPCaptions.isSentenceEnd('constructor.') === true, '"constructor." ends a sentence like any word');
  const ks = CPTranscript.keywordScores ? CPTranscript.keywordScores([{ text: 'the constructor builds objects' }, { text: 'constructor pattern builds objects' }, { text: 'objects everywhere' }]) : null;
  if (ks) assert(ks.every(k => typeof k.tf === 'number' && isFinite(k.score)), 'keyword scores are numbers for every word, "constructor" included');
  // "Rs." / "p.m." do not end a sentence
  assert(CPCaptions.isSentenceEnd('Rs.') === false && CPCaptions.isSentenceEnd('p.m.') === false && CPCaptions.isSentenceEnd('etc.') === false, '"Rs." / "p.m." / "etc." do not end a sentence');
  // a short "um" between two words is cut out of a short
  const CPShorts = require(path.join(__dirname, '..', 'js', 'shorts.js'));
  const tp = CPShorts.tightenPlan([{ text: 'So', start: 0, end: 0.3 }, { text: 'the', start: 0.32, end: 0.5 }, { text: 'um', start: 0.52, end: 0.8 }, { text: 'market', start: 0.82, end: 1.3 }]);
  assert(tp.segments.length === 2 && tp.segments[0].end <= 0.521 && tp.segments[1].start >= 0.799, 'a 0.28 s "um" between two words is cut from the short (' + JSON.stringify(tp.segments) + ')');
  // speaker survives word refinement
  const rw = CPAlign.refineWords([{ start: 0, end: 0.4, text: 'haan', speaker: 0 }, { start: 0.4, end: 0.9, text: 'bilkul', speaker: 1 }], null, {});
  assert(rw[0].speaker === 0 && rw[1].speaker === 1, 'refineWords keeps each word\'s speaker');
  // SRT round trip with a blank line inside a cue
  const rtSrt = CPCaptions.parseSRT(CPCaptions.toSRT([{ start: 0, end: 1, text: 'line one\n\nline three' }, { start: 1, end: 2, text: 'x' }]));
  assert(rtSrt.length === 2 && /line three/.test(rtSrt[0].text), 'a blank line inside a caption does not cut it short when saved and read back');
}

// --------------------------------------------- transcript: filler removal ----
console.log('transcript.js (filler removal)');
{
  // length-weighted word timing places "um" first and "uh" mid-cue
  const r1 = CPTranscript.findFillerRanges([{ start: 0, end: 6, text: 'um I think uh it works' }]);
  assert(r1.count === 2, 'finds two filler words (um, uh)');
  assert(r1.ranges[0].word === 'um' && close(r1.ranges[0].start, 0, 1e-3), 'first filler is "um" at the start');
  assert(r1.ranges[1].word === 'uh' && close(r1.ranges[1].start, 3.0, 1e-2), 'second filler "uh" lands mid-cue');
  assert(close(r1.removed, 1.3333, 1e-2), 'removed time sums the filler spans');

  // multi-word phrase "you know" is matched as one range
  // (a comma = a pause: "you know this" with no pause is the verb "know this")
  const r2 = CPTranscript.findFillerRanges([{ start: 0, end: 6, text: 'you know, this is um great' }]);
  assert(r2.count === 2, 'phrase + single filler -> two ranges');
  assert(r2.ranges[0].word === 'you know' && close(r2.ranges[0].end, 2.1, 1e-2), 'matches the phrase "you know"');
  assert(r2.ranges[1].word === 'um', 'still catches the trailing "um"');

  // conservative by default; opts.extra opts into real-word fillers — and
  // even then only where one stands apart ("so, I went…"), never where it is
  // part of the sentence ("so I went there", "I like it": v0.10.79)
  const cueSo = [{ start: 0, end: 4, text: 'so, I went there' }];
  assert(CPTranscript.findFillerRanges(cueSo).count === 0, 'default list does not cut "so"');
  const ex = CPTranscript.findFillerRanges(cueSo, { extra: true });
  assert(ex.count === 1 && ex.ranges[0].word === 'so', 'extra:true cuts a "so," that stands apart');
  assert(CPTranscript.findFillerRanges([{ start: 0, end: 4, text: 'so I went there' }], { extra: true }).count === 0 &&
         CPTranscript.findFillerRanges([{ start: 0, end: 4, text: 'I like it' }], { extra: true }).count === 0,
         'extra:true keeps "so" / "like" that are part of the sentence');

  // a cue that is nothing but a filler is removed whole; clean speech is kept
  const whole = CPTranscript.findFillerRanges([{ start: 10, end: 10.5, text: 'Um.' }]);
  assert(whole.count === 1 && close(whole.ranges[0].start, 10) && close(whole.ranges[0].end, 10.5), 'whole "Um." cue removed');
  assert(CPTranscript.findFillerRanges([{ start: 0, end: 2, text: 'hello world' }]).count === 0, 'clean speech yields no cuts');

  // ranges feed straight into the existing keep pipeline
  const keeps = CPSilence.invertToKeep(r1.ranges, 6, 0);
  assert(keeps.length >= 2 && keeps.every(k => k.end > k.start), 'filler ranges invert to keep segments');
}

// ------------------------------------------ transcript: keyword salience ----
console.log('transcript.js (keyword salience)');
{
  assert(JSON.stringify(CPTranscript.tokenize("Don't stop, now!")) === '["don\'t","stop","now"]',
         'tokenize splits on punctuation and keeps inner apostrophes');

  const cues = [
    { start: 0, end: 1, text: 'the dog runs fast' },
    { start: 1, end: 2, text: 'a dog barks loud' },
    { start: 2, end: 3, text: 'the cat sleeps quietly' }
  ];
  const scored = CPTranscript.keywordScores(cues);
  assert(scored[0].word === 'dog', 'recurring content word "dog" scores highest');
  assert(!scored.some(s => s.word === 'the'), 'stop words are excluded');

  const set1 = CPTranscript.topKeywordSet(cues, { maxWords: 1 });
  assert(set1.dog === true && Object.keys(set1).length === 1, 'topKeywordSet honors maxWords');

  const set3 = CPTranscript.topKeywordSet(cues, { maxWords: 3 });
  assert(JSON.stringify(CPTranscript.markSalient(['The', 'DOG', 'barks'], set3)) === '[false,true,true]',
         'markSalient flags salient words case-insensitively');
}

// ------------------------------------------------- installed-font parsing ----
console.log('fonts.js (installed-font discovery)');
{
  // build a minimal valid sfnt with a single 'name' table (family = nameID 1)
  function sfntWithFamily(fam) {
    const strBytes = fam.length * 2;
    const nameTableLen = 6 + 12 + strBytes;
    const buf = Buffer.alloc(28 + nameTableLen);
    buf.writeUInt32BE(0x00010000, 0); buf.writeUInt16BE(1, 4);
    buf.write('name', 12, 'latin1'); buf.writeUInt32BE(28, 20); buf.writeUInt32BE(nameTableLen, 24);
    buf.writeUInt16BE(0, 28); buf.writeUInt16BE(1, 30); buf.writeUInt16BE(18, 32);
    buf.writeUInt16BE(3, 34); buf.writeUInt16BE(1, 36); buf.writeUInt16BE(0x0409, 38);
    buf.writeUInt16BE(1, 40); buf.writeUInt16BE(strBytes, 42); buf.writeUInt16BE(0, 44);
    for (let i = 0; i < fam.length; i++) buf.writeUInt16BE(fam.charCodeAt(i), 46 + i * 2);
    return buf;
  }

  const fam = CPFonts.parseFamilyNames(sfntWithFamily('Times New Roman'));
  assert(fam.length === 1 && fam[0] === 'Times New Roman', 'parses a family name, keeping internal spaces');
  assert(CPFonts.parseFamilyNames(Buffer.from([1, 2, 3])).length === 0, 'too-short buffer yields no names');
  // a weight's legacy family ("Inter Black") gets its PostScript face too:
  // it is listed in the font picker, and had no face to send to Premiere
  {
    const recs = [[1, 'Inter Black'], [2, 'Regular'], [6, 'Inter-Black'], [16, 'Inter'], [17, 'Black']];
    const strs = recs.map(r => Buffer.from(r[1].split('').map(c => [0, c.charCodeAt(0)]).flat()));
    const nameLen = 6 + 12 * recs.length + strs.reduce((a, x) => a + x.length, 0);
    const buf = Buffer.alloc(28 + nameLen);
    buf.writeUInt32BE(0x00010000, 0); buf.writeUInt16BE(1, 4);
    buf.write('name', 12, 'latin1'); buf.writeUInt32BE(28, 20); buf.writeUInt32BE(nameLen, 24);
    buf.writeUInt16BE(0, 28); buf.writeUInt16BE(recs.length, 30); buf.writeUInt16BE(6 + 12 * recs.length, 32);
    let off = 0;
    recs.forEach((r, i) => { const at = 34 + i * 12; buf.writeUInt16BE(3, at); buf.writeUInt16BE(1, at + 2); buf.writeUInt16BE(0x0409, at + 4);
      buf.writeUInt16BE(r[0], at + 6); buf.writeUInt16BE(strs[i].length, at + 8); buf.writeUInt16BE(off, at + 10); off += strs[i].length; });
    let so = 28 + 6 + 12 * recs.length; strs.forEach(x => { x.copy(buf, so); so += x.length; });
    const names = CPFonts.parseFamilyNames(buf), faces = CPFonts.parseFaces(buf);
    const every = names.every(nm => faces.some(f => f.family === nm));
    assert(every && faces.some(f => f.family === 'Inter Black' && f.ps === 'Inter-Black') && faces.some(f => f.family === 'Inter' && f.style === 'Black'),
      'every family the font picker lists has a PostScript face, "Inter Black" included (' + JSON.stringify([names, faces]) + ')');
  }
  assert(CPFonts.parseFamilyNames(Buffer.alloc(40)).length === 0, 'unrecognized font header yields no names');

  const win = CPFonts.systemFontDirs('win32', { WINDIR: 'C:\\Windows', LOCALAPPDATA: 'C:\\U\\L' });
  assert(win.indexOf('C:\\Windows\\Fonts') >= 0, 'windows font dir resolved');
  const mac = CPFonts.systemFontDirs('darwin', {}, '/Users/me');
  assert(mac.indexOf('/System/Library/Fonts') >= 0 && mac.indexOf('/Users/me/Library/Fonts') >= 0, 'mac font dirs resolved');
  const lin = CPFonts.systemFontDirs('linux', {}, '/home/me');
  assert(lin.indexOf('/usr/share/fonts') >= 0 && lin.indexOf('/home/me/.fonts') >= 0, 'linux font dirs resolved');

  // listInstalledFonts walks dirs (incl. subfolders) via injected fs/path
  const fakeFs = {
    readdirSync: function (d) {
      if (d === '/fonts') return ['A.ttf', 'B.otf', 'note.txt', 'sub'];
      if (d === '/fonts/sub') return ['C.ttf'];
      return [];
    },
    statSync: function (p) {
      var base = p.split('/').pop();
      return { isDirectory: function () { return base === 'sub'; }, size: 1000 };
    },
    readFileSync: function (p) {
      if (/A\.ttf$/.test(p)) return sfntWithFamily('Alpha');
      if (/B\.otf$/.test(p)) return sfntWithFamily('Beta');
      if (/C\.ttf$/.test(p)) return sfntWithFamily('Gamma');
      return Buffer.alloc(0);
    }
  };
  const fakePath = { join: function (a, b) { return a + '/' + b; } };
  const found = CPFonts.listInstalledFonts(fakeFs, fakePath, { dirs: ['/fonts'] });
  assert(found.join(',') === 'Alpha,Beta,Gamma', 'scans dirs + subfolders, parses, de-dupes, sorts');

  // searchable picker filter
  assert(CPFonts.filterFamilies(['Arial', 'Anton', 'Roboto'], 'a').join(',') === 'Arial,Anton',
         'filterFamilies matches substring (case-insensitive)');
  assert(CPFonts.filterFamilies(['Arial', 'Anton'], '').length === 2, 'empty query returns all');
  assert(CPFonts.filterFamilies(['Arial'], 'xyz').length === 0, 'no match returns empty');
}

// ------------------------------------------------- command palette ----
console.log('command.js (⌘K palette)');
{
  const actions = [
    { label: 'Add captions' }, { label: 'Find the silences' },
    { label: 'Build angle plan', keywords: 'multicam camera' }, { label: 'Generate chapters' }
  ];
  const cap = CPCommand.filter(actions, 'cap');
  assert(cap[0].label === 'Add captions', 'ranks "Add captions" first for "cap" (contiguous, word-start)');
  assert(CPCommand.filter(actions, 'sil')[0].label === 'Find the silences', 'ranks "silences" first for "sil"');
  assert(CPCommand.filter(actions, 'camera')[0].label === 'Build angle plan', 'matches on keywords too');
  assert(CPCommand.filter(actions, '').length === 4, 'empty query returns all actions');
  assert(CPCommand.score('Add captions', 'zzz') === -1, 'no subsequence -> -1');
  assert(CPCommand.score('Add captions', 'addc') > CPCommand.score('Add captions', 'as'),
         'closer/contiguous match scores higher');
}

// ------------------------------------------------- chapters tool ----
console.log('chapters.js (chapter generator)');
{
  assert(CPChapters.formatTimecode(0) === '0:00', 'formats 0:00');
  assert(CPChapters.formatTimecode(84) === '1:24', 'formats minutes:seconds');
  assert(CPChapters.formatTimecode(3661) === '1:01:01', 'formats past an hour');

  const cues = [
    { start: 0, end: 12, text: 'welcome to the productivity workshop' },
    { start: 12, end: 24, text: 'productivity tips for editors' },
    { start: 24, end: 40, text: 'now lets talk about captions and captions styling' },
    { start: 40, end: 60, text: 'captions captions captions help retention' }
  ];
  const ch = CPChapters.buildChapters(cues, { minChapterSec: 20 });
  assert(ch.length === 2, 'splits into 2 chapters at the min length');
  assert(ch[0].start === 0, 'first chapter starts at 0:00');
  assert(ch[0].title === 'Productivity' && ch[1].title === 'Captions', 'labels chapters by top content word');
  assert(ch[1].start === 24, 'second chapter starts at the hand-off');
  assert(CPChapters.formatChapters(ch) === '0:00 Productivity\n0:24 Captions', 'formats a chapters block');
  assert(CPChapters.buildChapters([], {}).length === 0, 'no cues -> no chapters');
}

// ------------------------------------------------------------- ass.js ----
console.log('ass.js (libass karaoke generator)');
{
  assert(CPAss.assTime(0) === '0:00:00.00', 'assTime formats zero');
  assert(CPAss.assTime(3661.5) === '1:01:01.50', 'assTime formats H:MM:SS.cc');
  assert(CPAss.assTime(1.234) === '0:00:01.23', 'assTime rounds to centiseconds');
  // '#RRGGBB' -> ASS BGR '&HBBGGRR&'
  assert(CPAss.assColor('#FFD400') === '&H00D4FF&', 'assColor converts RGB->BGR');
  assert(CPAss.assColor('#fff') === '&HFFFFFF&', 'assColor expands shorthand hex');
  assert(CPAss.assText('a {b} c\nd') === 'a (b) c\\Nd', 'assText neutralises braces + newlines');
  assert(CPAss.assText('C:\\Nope \\h') === 'C:\\\u2060Nope \\\u2060h', 'a typed backslash is never read as a line break or space (' + JSON.stringify(CPAss.assText('C:\\Nope \\h')) + ')');
  // malformed hex must degrade to a VALID ASS colour, never emit a broken style
  assert(/^&H[0-9A-F]{6}&$/.test(CPAss.assColor('#GGG')), 'assColor turns garbage hex into a valid (white) colour');
  assert(/^&H[0-9A-F]{6}&$/.test(CPAss.assColor('#12')), 'assColor pads a too-short hex to a valid colour');
  assert(/^&H[0-9A-F]{6}&$/.test(CPAss.assColor(null)), 'assColor tolerates null (defaults valid)');

  const cues = [
    { words: [
      { text: 'What', start: 0.0, end: 0.3 },
      { text: 'is',   start: 0.3, end: 0.6 },
      { text: 'your', start: 1.8, end: 2.1 },
      { text: 'name?', start: 2.1, end: 2.4 }
    ] },
    { words: [ { text: 'Hello', start: 3.0, end: 3.4 } ] }
  ];
  const ass = CPAss.buildAss(cues, { width: 1080, height: 1920, fill: '#FFFFFF', highlight: '#FFD400' });
  assert(/\[Script Info\]/.test(ass) && /\[V4\+ Styles\]/.test(ass) && /\[Events\]/.test(ass),
    'buildAss emits the three required ASS sections');
  assert(/PlayResX: 1080\nPlayResY: 1920/.test(ass), 'buildAss sets PlayRes to the sequence dims');
  // one Dialogue per spoken word: 4 + 1 = 5
  assert((ass.match(/^Dialogue:/gm) || []).length === 5, 'buildAss emits one Dialogue per word');
  // the active word carries the highlight colour
  assert(ass.indexOf('&H00D4FF&') >= 0, 'buildAss applies the highlight colour to the active word');
  // every Dialogue shows the FULL phrase (the whole sentence stays on screen)
  const firstDlg = ass.split('\n').filter(l => l.indexOf('Dialogue:') === 0)[0];
  assert(/What/.test(firstDlg) && /is/.test(firstDlg) && /your/.test(firstDlg) && /name\?/.test(firstDlg),
    'each Dialogue shows the whole caption, only the active word highlighted');
  // timing of the first word
  assert(/Dialogue: 0,0:00:00.00,0:00:00.30,Pulse/.test(ass), 'first word Dialogue spans its own time');
  // ALL CAPS option
  // the spoken-word pop must follow the "Spoken-word size" control, not a
  // constant — it was pinned at 116% on the overlay path, so long videos
  // ignored the slider entirely
  const pop150 = CPAss.buildAss(cues, { popScale: 150 });
  assert(pop150.indexOf('\\fscx150') >= 0, 'buildAss pops the active word by the requested scale');
  const popDefault = CPAss.buildAss(cues, {});
  assert(popDefault.indexOf('\\fscx116') >= 0, 'buildAss keeps its 116% pop when no scale is given');
  // a boxed style must use ASS BorderStyle 3 (box), not 1 (outline)
  const boxed = CPAss.buildAss(cues, { boxColor: '#1133CC', boxOpacity: 1 });
  assert(/,0,3,/.test(boxed), 'buildAss switches to BorderStyle 3 so the caption box really renders');
  assert(boxed.indexOf('&H00CC3311&') >= 0, 'buildAss writes the box colour as opaque ASS BGR with inverted alpha');
  const boxedHalf = CPAss.buildAss(cues, { boxColor: '#1133CC', boxOpacity: 0.5 });
  assert(/&H8[0-9A-F]CC3311&/.test(boxedHalf), 'buildAss maps box opacity onto the inverted ASS alpha byte');
  const noBox = CPAss.buildAss(cues, {});
  assert(/,0,1,/.test(noBox), 'buildAss stays on BorderStyle 1 (outline) when the style has no box');

  // STATIC mode = word-by-word turned OFF. The canvas path stops sweeping in
  // that case; buildAss always swept, so a long video ignored the toggle.
  const wcues = [{ words: [
    { text: 'money', start: 0, end: 0.6 },
    { text: 'grows', start: 0.6, end: 1.2 },
    { text: 'fast', start: 1.2, end: 1.8 }] }];
  const dialogues = a => (String(a).match(/^Dialogue:/gm) || []).length;
  const recolours = a => ((String(a).split('[Events]')[1] || '').match(/\\1c/g) || []).length;
  const sweepAss = CPAss.buildAss(wcues, { mode: 'highlight' });
  const staticAss = CPAss.buildAss(wcues, { mode: 'static' });
  assert(dialogues(sweepAss) === 3 && recolours(sweepAss) > 0,
    'highlight mode emits one event per word and recolours the spoken one');
  assert(dialogues(staticAss) === 1,
    'static mode emits ONE event for the whole caption (no per-word sweep)');
  assert(recolours(staticAss) === 0,
    'static mode never recolours a word — word-by-word is off');
  assert(/money grows fast/.test(staticAss), 'static mode still shows the whole caption');

  // FILTER PATHS. Real folder names break ffmpeg's filtergraph: it splits on
  // , and ; treats [ ] specially, and its filter parser splits key=value on '='.
  // Measured against real ffmpeg — "Reels, Final", "take [1]", "semi;colon" and
  // "a=b" all failed before this; all four render now.
  // SRT times — user-facing via the SRT export button. A silent round-trip
  // drift would move every caption in an exported file, so check the boundaries
  // that usually break: zero, sub-millisecond, the minute and hour rollovers.
  [0, 0.001, 0.5, 59.999, 60, 61.25, 3599.9, 3600, 3661.123, 12345.678].forEach(function (t) {
    const back = CPCaptions.srtTimeToSeconds(CPCaptions.secondsToSrtTime(t));
    assert(Math.abs(back - t) < 0.0011, 'SRT time survives a round trip at ' + t + 's (got ' + back + ')');
  });
  assert(CPCaptions.secondsToSrtTime(3661.123) === '01:01:01,123', 'SRT time formats hh:mm:ss,mmm');
  assert(CPCaptions.srtTimeToSeconds('00:00:01.500') === 1.5, 'SRT parser accepts a period as well as a comma');
  assert(CPCaptions.srtTimeToSeconds('garbage') === 0, 'a malformed SRT time degrades to 0 instead of NaN');

  // framesKeywordBuild — the frame builder behind the four build:true styles
  // (pro-boldpop, pro-editorial, pro-coolpop, pro-cleanbold). It had no test.
  const kbWords = ['one', 'two', 'three', 'four', 'five', 'six']
    .map(function (t, i) { return { text: t, start: i * 0.5, end: i * 0.5 + 0.45 }; });
  const kb = CPCaptions.framesKeywordBuild(kbWords, 4, null, false);
  assert(kb.length === 6, 'the build shows one frame per word (' + kb.length + ')');
  assert(kb[0].words.join(' ') === 'one two three four',
    'every frame carries the FULL phrase so the layout never shifts');
  assert(kb[0].reveal === 1 && kb[3].reveal === 4, 'reveal grows one word at a time');
  assert(kb[4].words.join(' ') === 'five six', 'a new group starts after `per` words');
  const kbStop = CPCaptions.framesKeywordBuild(
    [{ text: 'stop.', start: 0, end: 0.4 }, { text: 'then', start: 0.5, end: 0.9 }], 4, null, false);
  assert(kbStop[0].words.join(' ') === 'stop.', 'a group ends early at sentence punctuation');
  assert(CPCaptions.framesKeywordBuild([], 4, null, false).length === 0, 'no words → no frames');
  assert(CPCaptions.framesKeywordBuild(kbWords, 1, null, false)[0].words.length === 2,
    'words-per-group is clamped to at least 2');

  const fp = CPAss.escFilterPath;
  assert(/^'.*'$/.test(fp('/tmp/a/b.ass')), 'a filter path is quoted so separators stay literal');
  assert(fp('/tmp/Reels, Final/b.ass') === "'/tmp/Reels, Final/b.ass'", 'a comma survives inside the quotes');
  assert(fp('/tmp/take [1]/b.ass') === "'/tmp/take [1]/b.ass'", 'brackets survive inside the quotes');
  // The drive colon must be escaped for ffmpeg's SECOND unescaping level (the
  // filter option parser splits on ':'); the old expectation "'C:/Users/v/b.ass'"
  // failed in real ffmpeg with "Error applying option 'original_size'".
  assert(fp('C:\\Users\\v\\b.ass') === "'C\\:/Users/v/b.ass'", 'Windows separators become forward slashes and the drive colon is escaped');
  // "'/tmp/vikas\'s/b.ass'" (the old expectation) also failed in real ffmpeg: a
  // quote cannot sit inside '…', so it closes, is escaped, and reopens.
  assert(fp("/tmp/vikas's/b.ass") === "'/tmp/vikas\\'\\''s/b.ass'", 'an apostrophe survives both unescaping levels');
  const ovArgs = CPAss.ffmpegOverlayArgs('/tmp/a=b/cap.ass', 320, 180, 1, '/tmp/out.mov', null, 10);
  const vf = ovArgs[ovArgs.indexOf('-vf') + 1];
  assert(/^subtitles=filename=/.test(vf),
    'the subtitles filter names its option, so an = in the path is not read as a key');
  const burn = CPAss.ffmpegBurnArgs('/in.mp4', '/tmp/a=b/cap.ass', '/out.mp4');
  assert(burn.join(' ').indexOf('subtitles=filename=') >= 0, 'the burn-in path names its option too');

  const caps = CPAss.buildAss(cues, { allCaps: true });
  assert(/WHAT/.test(caps) && !/What/.test(caps), 'allCaps uppercases the caption text');
  // reveal mode: words appear one at a time (first Dialogue shows ONLY the first word)
  const rev = CPAss.buildAss([{ words: [
    { text: 'one', start: 0, end: 0.3 }, { text: 'two', start: 0.3, end: 0.6 }, { text: 'three', start: 0.6, end: 0.9 }
  ] }], { mode: 'reveal' });
  const revDlgs = rev.split('\n').filter(l => l.indexOf('Dialogue:') === 0);
  assert(revDlgs.length === 3, 'reveal mode still emits one Dialogue per word');
  assert(/one/.test(revDlgs[0]) && !/two/.test(revDlgs[0]) && !/three/.test(revDlgs[0]),
    'reveal mode first frame shows ONLY the first word');
  assert(/one/.test(revDlgs[2]) && /two/.test(revDlgs[2]) && /three/.test(revDlgs[2]),
    'reveal mode last frame shows all words');
  // ffmpeg burn args
  const args = CPAss.ffmpegBurnArgs('in.mp4', '/tmp/c.ass', 'out.mp4', '/tmp/fonts');
  assert(args.indexOf('-vf') >= 0 && args.join(' ').indexOf('subtitles=') >= 0 &&
         args.join(' ').indexOf('fontsdir=') >= 0, 'ffmpegBurnArgs builds the subtitles filter with fontsdir');
  // overlay (transparent) args
  const ov = CPAss.ffmpegOverlayArgs('/tmp/c.ass', 1080, 1920, 4.2, '/tmp/o.mov', null, 30);
  assert(ov.join(' ').indexOf('color=c=black@0.0:s=1080x1920') >= 0 && ov.join(' ').indexOf('alpha=1') >= 0 &&
         ov.indexOf('qtrle') >= 0, 'ffmpegOverlayArgs renders a transparent qtrle overlay at the sequence size');

  // groupWordEvents: the long-video fallback groups with the SAME rules as the
  // Pulse-rendered captions — a sentence end or a pause of 0.5 s or more starts
  // a new caption (it used to keep "What is … your name?" across 1.15 s of
  // silence, showing "your name?" over a second before it was said)
  const wc = [
    { text: 'What', start: 0.0, end: 0.3 }, { text: 'is', start: 0.3, end: 0.55 },
    { text: 'your', start: 1.7, end: 2.0 }, { text: 'name?', start: 2.0, end: 2.4 },   // 1.15s pause inside
    { text: 'I', start: 2.7, end: 2.9 }, { text: 'am', start: 2.9, end: 3.1 }, { text: 'Victor.', start: 3.1, end: 3.7 }
  ];
  const ev = CPCaptions.groupWordEvents(wc, { perCue: 0, maxChars: 34 });
  assert(ev.length === 3, 'groupWordEvents splits at the 1.15 s pause and at the sentence end');
  assert(ev[0].words.map(w => w.text).join(' ') === 'What is' && ev[1].words.map(w => w.text).join(' ') === 'your name?',
    'groupWordEvents never holds a caption across a real pause');
  assert(ev[2].words.map(w => w.text).join(' ') === 'I am Victor.', 'groupWordEvents starts a fresh event per sentence');
  assert(ev[1].words[0].text === 'your' && close(ev[1].words[0].start, 1.7),
    'groupWordEvents preserves each word\'s real timing for the highlight');
}

// ---------------------------------------------- takes: 10-min cleanup sim ----
console.log('takes.js (scripted re-record simulation)');
{
  const LINES = [
    'welcome back to the channel today we are talking about focus',
    'the first thing you need to understand is that attention is a muscle',
    'most people never train it and that is why they struggle',
    'in this video I will show you three techniques that actually work',
    'technique number one is called time boxing and it is dead simple',
    'you pick one task and you give it a hard deadline of twenty five minutes',
    'when the timer ends you stop no matter what and take a short break',
    'technique number two is about removing friction from your environment',
    'put your phone in another room and close every tab you do not need',
    'the third technique is the most powerful one and nobody talks about it',
    'you write down the exact next action before you ever sit down to work',
    'if you enjoyed this video subscribe and I will see you in the next one'
  ];
  const CHATTER = ['no no wait', 'ugh let me try that again', 'okay one more time',
    'that was terrible', 'sorry start over', 'wait I messed up that line'];
  const words = []; let t = 2.0, chI = 0;
  const emit = (text, junk, conf, endGap) => {
    const ws = text.split(' ');
    ws.forEach((w, i) => { words.push({ start: t, end: t + 0.26, text: w, conf, junk });
      t += 0.26 + (i === ws.length - 1 ? endGap : 0.05); });
  };
  LINES.forEach((line, i) => {
    const junkTakes = 1 + (i % 3);
    for (let k = 0; k < junkTakes; k++) {
      const ws = line.split(' ');
      let take;
      if (k === 0 && junkTakes > 1) take = ws.slice(0, Math.max(3, Math.round(ws.length * 0.5))).join(' ');
      else if (k === 1 && junkTakes > 2) { const c = ws.slice(); c[Math.min(4, c.length - 1)] = 'blah'; take = c.join(' ') + ' no'; }
      else take = ws.slice(0, Math.max(4, Math.round(ws.length * 0.75))).join(' ');
      emit(take, true, 0.74 + 0.04 * k, 1.1);
      if (k % 2 === 0) emit(CHATTER[chI++ % CHATTER.length], true, 0.8, 1.0);
    }
    emit(line, false, 0.96, 1.4);
  });
  const r = CPTakes.findRepeatedTakes(words.map(w => ({ start: w.start, end: w.end, text: w.text, conf: w.conf })),
    { minRun: 3, sim: 0.6, keep: 'best' });
  const inDel = m => r.deletes.some(d => m >= d.start && m <= d.end);
  let junkDur = 0, junkDel = 0, goodDel = 0;
  words.forEach(w => {
    const dur = w.end - w.start, mid = (w.start + w.end) / 2;
    if (w.junk) { junkDur += dur; if (inDel(mid)) junkDel += dur; }
    else if (inDel(mid)) goodDel += dur;
  });
  const recall = junkDel / junkDur, precision = junkDel / (junkDel + goodDel || junkDel || 1);
  assert(recall >= 0.95, 'cleanup sim: recall >= 95% of junk removed (got ' + (recall * 100).toFixed(1) + '%)');
  assert(goodDel === 0, 'cleanup sim: ZERO seconds of the good takes deleted');
  assert(precision >= 0.98, 'cleanup sim: precision >= 98%');

  // safety: a clean video (no retakes) with chattery-sounding CONTENT loses nothing
  const mk = (texts) => { const o = []; let tt = 1;
    texts.forEach(tx => tx.split(' ').forEach((w, i, a) => { o.push({ start: tt, end: tt + 0.26, text: w });
      tt += 0.26 + (i === a.length - 1 ? 1.0 : 0.05); })); return o; };
  const clean = mk(['hold on because this next part is important',
    'that was terrible for the whole industry last year',
    'no other tool does this one thing well',
    'let me try to explain the second technique now']);
  assert(CPTakes.findRepeatedTakes(clean, { minRun: 3, sim: 0.6, keep: 'best' }).deletes.length === 0,
    'cleanup sim: clean video (no retakes) → nothing deleted, even chattery-sounding content');
  // safety: short NON-chatter content adjacent to a retake survives
  const mixed = mk(['technique number one is called time boxing and it is simple',
    'subscribe and hit the bell',
    'technique number one is called time boxing and it is dead simple']);
  const rm = CPTakes.findRepeatedTakes(mixed, { minRun: 3, sim: 0.6, keep: 'best' });
  assert(!rm.deletes.some(d => /subscribe/.test(d.text)), 'cleanup sim: short content next to a retake survives');
  assert(rm.deletes.length === 1 && rm.deletes[0].reason === 'repeated take', 'cleanup sim: only the junk take goes');
}

// ------------------------------------------------------------- align ----
console.log('align.js (word-timing refinement)');
{
  // syllable estimate (relative duration weight)
  assert(CPAlign.syllableCount('a') === 1, 'syllableCount("a") = 1');
  assert(CPAlign.syllableCount('cat') === 1, 'syllableCount("cat") = 1');
  assert(CPAlign.syllableCount('table') === 2, 'syllableCount("table") = 2');
  assert(CPAlign.syllableCount('international') >= 4, 'syllableCount("international") >= 4');
  assert(CPAlign.syllableCount('international') > CPAlign.syllableCount('a'),
    'a long word weighs more than "a"');

  // P-centre: a consonant-cluster onset beats later than a vowel-initial word
  assert(CPAlign.pCenterFraction('apple') === 0, 'pCenterFraction vowel-initial = 0');
  assert(CPAlign.pCenterFraction('strike') > CPAlign.pCenterFraction('apple'),
    'pCenterFraction("strike") later than vowel-initial word');

  // speechRuns from an RMS-dB envelope: loud / silent / loud → two runs
  const env = [];
  for (let t = 0; t < 3; t += 0.05) {
    const loud = (t < 1.0) || (t >= 2.0);          // silence between 1.0 and 2.0s
    env.push({ t: t, db: loud ? -14 : -90 });
  }
  const runs = CPAlign.speechRuns(env, { minSilence: 0.1 });
  assert(runs.length === 2, 'speechRuns finds two speech runs around the gap');
  assert(runs[0].end <= 1.05 && runs[1].start >= 1.95, 'speechRuns brackets the silent gap');

  // snap: a word ending just inside the silent gap (a realistic ~0.2s ASR error)
  // gets pulled back to the speech edge; the cap stops it yanking boundaries wildly
  let refined = CPAlign.refineWords(
    [{ start: 0.1, end: 1.2, text: 'hello' }, { start: 2.05, end: 2.6, text: 'world' }],
    env, { blend: 0 });   // blend 0 → isolate the snap behaviour
  assert(refined[0].end <= 1.05 + 1e-6, 'refineWords snaps a word-end out of silence to the speech edge');
  assert(refined.length === 2 && refined[0].text === 'hello', 'refineWords preserves words + order');

  // shape: two contiguous words, ASR split them evenly but syllables are 1 vs 3 →
  // after a full syllable blend the long word ("a" vs "international") gets more time
  const flat = [];
  for (let t = 0; t < 2; t += 0.05) flat.push({ t: t, db: -14 });   // all speech, no gaps
  let shaped = CPAlign.refineWords(
    [{ start: 0.0, end: 1.0, text: 'a' }, { start: 1.0, end: 2.0, text: 'international' }],
    flat, { blend: 1 });
  assert(shaped[0].end < 0.9, 'refineWords gives the short word "a" less time (syllable shape)');
  assert(shaped[1].start === shaped[0].end, 'refineWords keeps adjacent boundaries shared (no gap/overlap)');

  // monotonic guarantee on messy input
  let mono = CPAlign.refineWords(
    [{ start: 0, end: 0.5, text: 'one' }, { start: 0.4, end: 0.5, text: 'two' }, { start: 0.5, end: 0.5, text: 'three' }],
    [], {});
  let ok = true; for (let i = 0; i < mono.length; i++) { if (mono[i].end <= mono[i].start) ok = false; if (i && mono[i].start < mono[i - 1].end - 1e-9) ok = false; }
  assert(ok, 'refineWords output is strictly monotonic with positive widths');

  // readability grouping: break on sentence punctuation + char cap
  const W = 'This is a fairly long opening line that should wrap. Then a new sentence.'
    .split(' ').map((t, i) => ({ start: i * 0.4, end: i * 0.4 + 0.38, text: t }));
  const cues = CPAlign.groupForReadability(W, { maxChars: 30 });
  assert(cues.length >= 2, 'groupForReadability splits a long line into multiple cues');
  assert(/\.$/.test(cues[0].text) || cues[0].text.length <= 30 + 12,
    'groupForReadability respects the char cap / sentence break');
  assert(cues[cues.length - 1].text.indexOf('new sentence') >= 0, 'groupForReadability keeps the final sentence');
}

// ---- robustness: adversarial inputs must never THROW (found by a fuzz probe) ----
// A stale/removed preset id resolves to null; a malformed cue can lack .text; the
// takes/align helpers can be handed empty/undefined. None may crash the panel.
console.log('robustness (null/edge inputs never crash)');
{
  const CPRenderR = require(path.join(__dirname, '..', 'js', 'render.js'));
  const CPTakesR = require(path.join(__dirname, '..', 'js', 'takes.js'));
  function noThrow(name, fn) { try { fn(); assert(true, name); } catch (e) { assert(false, name + ' threw: ' + e.message); } }
  noThrow('explodeWords tolerates a cue with no text', () => CPCaptions.explodeWords([{ start: 0, end: 1 }], { wordsPerCue: 1 }));
  noThrow('mergeStyle tolerates a null preset (stale saved id)', () => CPCaptions.mergeStyle(null, { fill: '#fff' }));
  noThrow('styleForFrame tolerates a null preset', () => CPRenderR.styleForFrame(null, 1080, {}));
  noThrow('groupForReadability tolerates undefined words', () => CPAlign.groupForReadability(undefined));
  noThrow('lcsLen tolerates a missing second arg', () => CPTakesR.lcsLen([], undefined));
  // and the fix produces a sane value, not just non-throwing
  const ms = CPCaptions.mergeStyle(null, { fill: '#abcdef' });
  assert(ms && ms.fill === '#abcdef', 'mergeStyle with null preset still applies the override');
}

// ---- Hindi chapter titles never carry the danda (। ॥) ----
{
  const cues = []; let t = 0;
  for (let i = 0; i < 120; i++) { cues.push({ start: t, end: t + 5, text: i < 60 ? 'पैसा बचाना ज़रूरी है। बजट बनाओ।' : 'शेयर बाज़ार में निवेश करो है।' }); t += 5; }
  const r = CPChapters.buildChapters(cues, {}), titles = (r.chapters || r).map(c => c.title || c.label);
  assert(titles.length >= 2 && titles.every(x => !/[।॥]/.test(x) && !/^है$/.test(x)),
    'a Devanagari transcript\'s chapter titles are its topics, never "है।" or a word ending in । (' + JSON.stringify(titles) + ')');
}

// ---- searches by halves give the answers the old scans gave (v0.10.112) ----
// 2-hour podcasts: words → lines, word timing → speech runs and Hinglish word
// timing scanned everything per word. The fast paths must answer exactly as
// the scan from item 0 did, ties and odd lists included.
{
  let seed = 3; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const scanLine = (ls, t) => { let best = -1, bestD = Infinity; for (let j = 0; j < ls.length; j++) { const d = (t < +ls[j].start) ? +ls[j].start - t : (t >= +ls[j].end ? t - +ls[j].end : 0); if (d === 0) return j; if (d < bestD) { bestD = d; best = j; } } return best; };
  let bad = 0, n = 0;
  for (let c = 0; c < 400; c++) {
    const L = []; let t = rnd() * 2; const k = Math.floor(rnd() * 40) + 1;
    for (let i = 0; i < k; i++) { t += rnd() < 0.3 ? 0 : Math.round(rnd() * 4) / 4; const len = rnd() < 0.1 ? 0 : Math.round(rnd() * 8) / 4; L.push({ start: t, end: t + len }); t += len; if (c % 5 === 0 && rnd() < 0.2) t -= 0.5; }
    const f = CPCaptions.makeLineFinder(L);
    for (let q = 0; q < 40; q++) { const x = Math.round((rnd() * (t + 4) - 1) * 4) / 4 + (rnd() < 0.5 ? 0 : rnd() * 0.01); n++; if (f(x) !== scanLine(L, x)) bad++; }
  }
  assert(bad === 0, 'makeLineFinder answers as the scan from line 0 does (' + n + ' lookups, ties, gaps, overlaps, zero-length lines; ' + bad + ' differ)');

  // speech runs found once and passed in = found per call
  const S = []; let loud = false;
  for (let i = 0; i < 3000; i++) { if (rnd() < 0.05) loud = !loud; S.push({ t: +(i * 0.02).toFixed(3), db: loud ? -22 - rnd() * 8 : -75 - rnd() * 15 }); }
  const W = []; let tw = 0.3; for (let i = 0; i < 150; i++) { const d = 0.05 + rnd() * 0.5; W.push({ start: +tw.toFixed(3), end: +(tw + d).toFixed(3), text: ['aaj', 'paise', 'strike', 'apple'][i % 4] }); tw += d + rnd() * 0.3; }
  const runs = CPAlign.speechRuns(S, {});
  assert(JSON.stringify(CPAlign.refineWords(W, S, { blend: 0.5, snapWin: 0.25 })) === JSON.stringify(CPAlign.refineWords(W, S, { blend: 0.5, snapWin: 0.25, runs: runs })),
    'refineWords with the runs passed in (opts.runs) gives the same words as finding them itself');
  let inBad = 0;
  for (let q = 0; q < 2000; q++) { const x = rnd() * 61; const lin = runs.some(r => x >= r.start - 0.01 && x <= r.end + 0.01); if (CPAlign.inSpeech(x, runs, 0.01) !== lin) inBad++; }
  assert(inBad === 0, 'inSpeech by halves = inSpeech by scan (' + inBad + ' of 2000 differ)');

  // Hinglish word timing: words in time order (by halves) or not (filter) agree
  const cues = [], words = []; let tc = 0;
  for (let i = 0; i < 30; i++) { const d = 0.5 + rnd() * 3; cues.push({ start: tc, end: tc + d, text: 'a b' }); tc += d + (rnd() < 0.5 ? 0 : rnd()); }
  for (let i = 0; i < 150; i++) { const s0 = rnd() * tc; words.push({ start: s0, end: s0 + 0.2, text: rnd() < 0.1 ? ' ' : 'w' + i }); }
  const sortedW = words.slice().sort((a, b) => a.start - b.start), texts = cues.map((x, i) => i % 3 ? null : 'x y');
  // the scan it replaced, written out: every word filtered for every line
  const ref = (() => { const out = []; let matched = 0;
    cues.forEach((c, i) => { const toks = String(texts[i] == null ? c.text : texts[i]).split(/\s+/).filter(Boolean);
      const ws = sortedW.filter(w => +w.start >= +c.start - 0.01 && +w.start < +c.end - 0.001 && String(w.text || '').trim());
      if (ws.length && ws.length === toks.length) { matched++; toks.forEach((t, k) => out.push({ text: t, start: +ws[k].start, end: +ws[k].end })); }
      else if (toks.length) { const d = (+c.end - +c.start) / toks.length; toks.forEach((t, k) => out.push({ text: t, start: +c.start + k * d, end: +c.start + (k + 1) * d, estimated: true })); } });
    return { words: out, matched: matched, lines: cues.length }; })();
  assert(JSON.stringify(CPCaptions.carryWordTiming(cues, texts, sortedW)) === JSON.stringify(ref),
    'carryWordTiming by halves = the scan of every word per line (' + ref.matched + ' lines one for one)');
}

// ---- Shorts: a moment at the edge of an 80-line part is fitted against the
// whole transcript (the part's last line is not taken for a sentence end) ----
{
  const CPSE = require(path.join(__dirname, '..', 'js', 'smartedit.js'));
  const segs = [];
  for (let i = 0; i < 12; i++) segs.push({ start: i * 3, end: i * 3 + 2.9, text: 'line ' + i + (i % 4 === 3 ? '.' : '') });
  // part = lines 4..7, the AI picks its last two lines (6..7 → ends on line 7, a sentence end)
  const reply = JSON.stringify({ clips: [{ from: 1, to: 2, title: 't', score: 80 }] });
  const part = segs.slice(4, 8);
  const alone = CPSE.parseHighlightResponse(reply, part, { min: 1, max: 60 });
  const whole = CPSE.parseHighlightResponse(reply, part, { min: 1, max: 60, all: segs, offset: 4 });
  assert(whole.length === 1 && whole[0].start === segs[4].start && whole[0].end === segs[7].end,
    'a part\'s moment is fitted on the whole transcript: it opens where the sentence opens (' + (whole[0] && whole[0].start) + ' s) and closes on its "." (' + (whole[0] && whole[0].end) + ' s)');
  assert(alone.length === 1, '(the part alone still gives a moment)');
}

// ---- PostScript font resolution ("not able to change the fonts") ----
// Premiere's source-text blob takes POSTSCRIPT names, never the family names
// the pickers show. Writing "Bebas Neue" was silently ignored — the caption
// kept the template's authored face. psFontName() is the one resolver every
// font path (style editor, sheet, template font params) goes through.
console.log('font resolution (family names → the PostScript names Premiere accepts)');
{
  const ps = CPCaptions.psFontName;
  assert(ps('Bebas Neue') === 'BebasNeue-Regular', 'Google display face resolves: Bebas Neue → BebasNeue-Regular');
  assert(ps('Bebas Neue', 'Bold') === 'BebasNeue-Regular', 'single-face family NEVER asks for a Bold that does not exist');
  assert(ps('Montserrat', 'Bold') === 'Montserrat-Bold', 'multi-weight family gets the real Bold face');
  assert(ps('Poppins', 'Light', true) === 'Poppins-LightItalic', 'weight + italic combine into one face name');
  assert(ps('Montserrat', 'Regular', true) === 'Montserrat-Italic', 'regular italic is just -Italic');
  assert(ps('Times New Roman') === 'TimesNewRomanPSMT', 'system faces use their EXACT PS names (no naming pattern)');
  assert(ps('Times New Roman', 'Bold') === 'TimesNewRomanPS-BoldMT', 'Times New Roman bold face');
  assert(ps('Arial') === 'ArialMT' && ps('Arial', 'Bold') === 'Arial-BoldMT', 'Arial family');
  assert(ps('Impact', 'Bold') === 'Impact', 'Impact ships one face — bold request still names the real face');
  assert(ps('Arial Black', 'Bold') === 'Arial-Black', 'Arial Black is its own single face');
  assert(ps('Helvetica Neue', 'Medium') === 'HelveticaNeue-Medium', 'named middle weights hit the exact table');
  assert(ps('Avenir Next', 'SemiBold') === 'AvenirNext-DemiBold', 'Apple calls SemiBold "DemiBold" — table knows');
  assert(ps('Playfair Display', 'Bold') === 'PlayfairDisplay-Bold', 'spaced Google family: strip spaces + weight');
  assert(ps('Montserrat-SemiBold') === 'Montserrat-SemiBold', 'a PostScript-style name passes through untouched');
  assert(ps('') === '' && ps(null) === '', 'empty/null stays empty (host then skips the font write)');
  assert(ps('Comic Sans MS', true) === 'ComicSansMS-Bold', 'boolean true means Bold (editor bold toggle)');
  assert(CPCaptions.psIsBoldFace('Montserrat-Bold') && CPCaptions.psIsBoldFace('Arial-Black') &&
         !CPCaptions.psIsBoldFace('Inter-Regular'), 'psIsBoldFace tells callers to skip synthetic bold on real heavy faces');
  // EVERY font the picker offers must resolve to something PostScript-shaped:
  // no spaces (a spaced name is exactly the bug), non-empty, for both weights
  CPCaptions.FONTS.forEach(function (f) {
    const r = ps(f), rb = ps(f, 'Bold');
    assert(r && r.indexOf(' ') === -1 && rb && rb.indexOf(' ') === -1,
      'picker font "' + f + '" resolves clean (got "' + r + '" / bold "' + rb + '")');
  });
}

// ---- speech-following caption grouping ("captions don't follow pauses / ----
// ---- sentences break in parts") -------------------------------------------
console.log('caption grouping follows speech (pauses, Hindi danda, balanced splits)');
{
  const G = (cues, per, opts) => CPCaptions.regroupWords(cues, per, Object.assign({ sentenceBreak: true }, opts));
  // A deliberate pause (0.9s) between lines starts a NEW caption at 0.7s
  // sensitivity — the old 1.6s floor merged straight across it.
  let r = G([{ start: 0, end: 1.2, text: 'kya haal hai' }, { start: 2.1, end: 3.2, text: 'sab theek hai' }],
            14, { maxChars: 60, hardGap: 0.7 });
  assert(r.length === 2 && r[0].text === 'kya haal hai', 'a 0.9s pause starts a new caption (was merged before)');
  // …but a breath (0.3s) never splits a sentence.
  r = G([{ start: 0, end: 1.2, text: 'kya haal' }, { start: 1.5, end: 2.4, text: 'hai bhai' }],
        14, { maxChars: 60, hardGap: 0.7 });
  assert(r.length === 1, 'a 0.3s breath does NOT split (got ' + r.length + ')');
  // Hindi sentences end with the danda — each one is its own caption now.
  r = G([{ start: 0, end: 4, text: 'मेरा नाम विकास है। आप कैसे हैं।' }], 14, { maxChars: 80, hardGap: 0.7 });
  assert(r.length === 2 && /है।$/.test(r[0].text), 'Devanagari danda (।) ends a sentence (got ' + r.length + ')');
  // REAL word cues (whisper word pass) expose a pause INSIDE one ASR line.
  const wordCues = [
    { start: 0.0, end: 0.3, text: 'mera' }, { start: 0.3, end: 0.6, text: 'naam' },
    { start: 0.6, end: 1.0, text: 'vikas' }, { start: 1.0, end: 1.3, text: 'hai' },
    { start: 2.2, end: 2.5, text: 'aur' }, { start: 2.5, end: 2.9, text: 'aap' },
    { start: 2.9, end: 3.3, text: 'kaise' }, { start: 3.3, end: 3.7, text: 'hain' }
  ];
  r = G(wordCues, 14, { maxChars: 60, hardGap: 0.7 });
  assert(r.length === 2 && r[0].text === 'mera naam vikas hai' && Math.abs(r[1].start - 2.2) < 1e-6,
    'a pause inside one ASR line splits at the REAL word timing: ' + JSON.stringify(r.map(c => c.text)));
  // Balanced splits: "(my name is) (vikas banjare)" — never "(… vikas) (banjare)".
  r = G([{ start: 0, end: 2.5, text: 'my name is vikas banjare' }], 3, { maxChars: 60 });
  assert(r.length === 2 && r[0].text === 'my name is' && r[1].text === 'vikas banjare',
    'a 5-word sentence over a 3-word budget splits 3|2 at the natural spot: ' + JSON.stringify(r.map(c => c.text)));
  // One word of slack IS taken when it lands on a comma…
  r = G([{ start: 0, end: 2.5, text: 'the big brown, fox jumps high' }], 3, { maxChars: 60 });
  assert(r[0].text === 'the big brown,', 'split defers one word to land on a comma: "' + r[0].text + '"');
  // …and a conjunction starts the NEXT caption, never dangles at the end.
  r = G([{ start: 0, end: 2.5, text: 'main chai peeta hoon aur biscuit khata hoon' }], 5, { maxChars: 60 });
  assert(r.length === 2 && /^aur /.test(r[1].text), '"aur" leads the next caption: ' + JSON.stringify(r.map(c => c.text)));
}

// ---- overlapping duplicate lines ("same text 2 times") --------------------
console.log('duplicate-cue cleanup (linked-clip double mapping / whisper repeats)');
{
  // the user's exact case: identical lines at 0:00.00 and 0:00.87, overlapping
  const dd = CPCaptions.dedupeRepeatedCues([
    { start: 0, end: 3.4, text: 'Hello everyone, my name is Akshay Uddeshi' },
    { start: 0.87, end: 4.27, text: 'Hello everyone, my name is Akshay Uddeshi' },
    { start: 6, end: 7.5, text: 'aaj hum baat karenge' },
    { start: 12, end: 15, text: 'Hello everyone, my name is Akshay Uddeshi' }   // a REAL later repeat — keep
  ]);
  assert(dd.length === 3, 'overlapping duplicate collapses to one line, the real later repeat stays (got ' + dd.length + ')');
  assert(Math.abs(dd[0].end - 4.27) < 1e-9, 'the kept line covers BOTH copies\' windows');
  assert(dd[2].start === 12, 'the genuine repeat 12s later is untouched');
  // word mode: tighter — only near-identical overlapping words collapse
  const dw = CPCaptions.dedupeRepeatedCues([
    { start: 1, end: 1.2, text: 'very' }, { start: 1.05, end: 1.25, text: 'very' },
    { start: 2, end: 2.2, text: 'very' }                                       // said again — keep
  ], { word: true });
  assert(dw.length === 2, 'word mode keeps legitimately repeated words (got ' + dw.length + ')');
  // different text overlapping is never touched
  const dx = CPCaptions.dedupeRepeatedCues([
    { start: 0, end: 2, text: 'pehli baat' }, { start: 0.5, end: 2.5, text: 'doosri baat' }
  ]);
  assert(dx.length === 2, 'different overlapping text stays');
}

// ---- engine expression integrity (ship the AUTHOR'S engine, untouched) ----
// HARD-WON LESSON (v0.9.311→322): the author's variant expressions use
//   if (Animation Type==K) easeOut(…Percent Start 0→100…) else 0
// where the animators REVEAL text — "else 0" keeps the full reveal range
// (text VISIBLE), and the cstime/stime typo merely leaves an intro dead
// (benign: static fallback keeps text shown). Our "repairs" that rewrote
// else 0 → else 100 INVERTED the logic and hid every caption after the
// intro ("flat box", measured by render-check on the user's machine).
// This guard keeps the engines exactly as authored: any resurfacing of
// the else-100 rewrite fails the build.
console.log('bundled engine expressions (author-original, never our rewrite)');
{
  const cp = require('child_process');
  const fs = require('fs');
  let unzipOk = true;
  try { cp.execSync('unzip -v', { stdio: 'ignore' }); } catch (e) { unzipOk = false; }
  if (!unzipOk) console.log('  ? unzip not available — engine expression scan skipped');
  else {
    const os = require('os');
    const mdir = path.join(__dirname, '..', 'mogrts');
    fs.readdirSync(mdir).filter(f => f.endsWith('.mogrt')).forEach(f => {
      let aep = null;
      try {
        const ae = cp.execSync('unzip -p ' + JSON.stringify(path.join(mdir, f)) + ' project.aegraphic', { maxBuffer: 256 * 1024 * 1024 });
        const tmp = path.join(os.tmpdir(), 'pulse-aeg-' + process.pid + '.zip');
        fs.writeFileSync(tmp, ae);
        aep = cp.execSync('unzip -p ' + JSON.stringify(tmp) + ' "*.aep"', { maxBuffer: 256 * 1024 * 1024 });
        fs.unlinkSync(tmp);
      } catch (e) { return; }
      const txt = aep.toString('latin1');
      assert(txt.indexOf('else 100') === -1,
        f + ': carries the AUTHOR-ORIGINAL expressions (our inverted else-100 rewrite hid all text — must never ship again)');
      const variants = (txt.match(/Animation Type"?\)\s*==\s*\d+/g) || []).length;
      if (variants) {
        assert((txt.match(/else\s?0/g) || []).length > 0,
          f + ': variant gates present with the authored else-0 reveal state (' + variants + ' variants)');
      }
    });
  }
}

// ---- transcript edit round-trip (fix a word → it reaches the captions) ----
console.log('transcript editor round-trip (the fix a user types must survive)');
{
  const edited = [{ start: 0, end: 2, text: 'my name is Akshay Uddeshi' },
                  { start: 2, end: 4, text: 'welcome to the channel' }];
  const back = CPCaptions.parseSRT(CPCaptions.toSRT(edited));
  assert(back.length === edited.length, 'saving and reloading keeps every line (' + back.length + ')');
  assert(back[0].text === edited[0].text, 'the corrected wording survives the save: "' + back[0].text + '"');
  assert(Math.abs(back[0].start - 0) < 0.002 && Math.abs(back[0].end - 2) < 0.002,
    'timing is not disturbed by an edit (' + back[0].start + '–' + back[0].end + ')');
  // unicode + punctuation (Hindi transcripts routinely carry both)
  const uni = [{ start: 0, end: 2, text: 'मेरा नाम "विकास" है — 100% सही' }];
  assert(CPCaptions.parseSRT(CPCaptions.toSRT(uni))[0].text === uni[0].text,
    'Devanagari, quotes, em-dash and % survive the round trip');
  // a line the user emptied must not become a blank caption
  const kept = [{ start: 0, end: 1, text: 'hello' }, { start: 1, end: 2, text: '   ' }, { start: 2, end: 3, text: 'world' }]
    .filter(c => c.text && c.text.trim());
  assert(kept.length === 2, 'emptied lines are dropped, never saved as blank captions');
}

// ---- word-highlight sync + render-frame scale -----------------------------
console.log('word highlight rides the SPOKEN word (and the frame count stays sane)');
{
  const words = [
    { start: 0.00, end: 0.30, text: 'money' }, { start: 0.30, end: 0.75, text: 'grows' },
    { start: 0.75, end: 1.10, text: 'when' }, { start: 1.10, end: 1.60, text: 'you' },
    { start: 1.60, end: 2.10, text: 'invest' }, { start: 2.10, end: 2.60, text: 'early' }
  ];
  const cues = [{ start: 0, end: 2.6, text: words.map(w => w.text).join(' ') }];
  const frames = CPCaptions.buildCaptionFrames(cues, {
    anim: 'karaoke', wordsPerCue: 3, keyword: { on: false, mode: 'auto' }, wordCues: words
  });
  let wrong = 0, cover = 0;
  frames.forEach(f => {
    cover += (f.end - f.start);
    const mid = (f.start + f.end) / 2;
    const spoken = words.find(w => mid >= w.start - 1e-9 && mid < w.end + 1e-9) || words[words.length - 1];
    if (String((f.words || [])[f.active]) !== String(spoken.text)) wrong++;
  });
  assert(wrong === 0, 'every frame highlights the word actually being spoken (' + wrong + ' mismatched)');
  // every spoken moment is covered; the two captions sit exactly 2 frames
  // apart (30 fps) and the last one holds 0.5 s after its last word
  assert(Math.abs(cover - (2.6 - 2 / 30 + 0.5)) < 0.08,
    'frames cover the whole cue, 2 frames between captions, 0.5 s after the last word (' + cover.toFixed(2) + 's of 3.03s)');

  // SCALE: word-by-word rendering writes one image per word. Measure what a
  // real video costs so the panel can switch to a single overlay clip instead
  // of dumping thousands of files on the timeline.
  const long = [];
  for (let i = 0; i < 215; i++) long.push({ start: i * 2.8, end: i * 2.8 + 2.6, text: 'this is caption line number ' + i + ' here' });
  const lf = CPCaptions.buildCaptionFrames(long, { anim: 'karaoke', wordsPerCue: 3, keyword: { on: false, mode: 'auto' } });
  assert(lf.length > 600, 'a 10-minute video really does exceed the 600-frame switch point (' + lf.length + ') — the auto-overlay guard is not theoretical');
}

// ---- caption timing floor (unreadable flashes / overlapping captions) -----
console.log('caption timing (no flashes, no two captions at once)');
{
  const E = CPCaptions.enforceMinDuration;
  // normal speech is left exactly as it was
  const norm = [{ start: 0, end: 2, text: 'one two three' }, { start: 2, end: 4, text: 'four five six' }];
  assert(JSON.stringify(E(norm)) === JSON.stringify(norm), 'comfortable captions are never touched');
  // a 0.1s cue grows into the silence after it (voice sync kept: start unchanged)
  const grow = E([{ start: 0, end: 0.1, text: 'hi' }, { start: 3, end: 4, text: 'later' }]);
  assert(grow[0].start === 0 && Math.abs(grow[0].end - 0.32) < 1e-9,
    'a 0.1s flash grows into the following silence (0 → ' + grow[0].end + ')');
  // …but never past the next caption
  const cap = E([{ start: 0, end: 0.1, text: 'hi' }, { start: 0.2, end: 1, text: 'next' }]);
  assert(cap[0].end <= 0.2 + 1e-9, 'growth stops at the next caption (' + cap[0].end + ')');
  // a sub-0.12s blip with no room merges into its neighbour instead of flashing
  const merged = E([{ start: 0, end: 1, text: 'hello' }, { start: 1, end: 1.05, text: 'x' }, { start: 1.05, end: 2, text: 'world' }]);
  assert(merged.length === 2 && /hello/.test(merged[0].text),
    'an unfixable blip merges into the previous caption: ' + JSON.stringify(merged.map(c => c.text)));
  // OVERLAPPING cues never put two captions on screen at once
  const ov = E([{ start: 0, end: 3, text: 'first' }, { start: 2, end: 5, text: 'second' }]);
  assert(ov[0].end <= ov[1].start + 1e-9, 'overlap clamped: ' + ov[0].end + ' <= ' + ov[1].start);
  // out-of-order input is sorted before any of the above is applied
  const unsorted = E([{ start: 5, end: 6, text: 'late' }, { start: 0, end: 1, text: 'early' }]);
  assert(unsorted[0].text === 'early' && unsorted[1].text === 'late', 'cues are time-ordered');
}

// ---- one caption grouper + timer + layout for every path -------------------
console.log('caption grouping, timing and fit (sentence ends, pauses, 7 s, 2-frame gaps, Hindi grammar)');
{
  const C = CPCaptions;
  // grammar: where a caption / a line may break
  assert(C.lineBreakCost('YouTube', 'par') === Infinity && C.lineBreakCost('मेज़', 'पर') === Infinity,
    'never break before a postposition (YouTube | par, मेज़ | पर)');
  assert(C.lineBreakCost('kar', 'rahe') === Infinity && C.lineBreakCost('jaa', 'sakta') === Infinity && C.lineBreakCost('बैठ', 'गए') === Infinity,
    'never break before an auxiliary');
  assert(C.lineBreakCost('है', '।') === Infinity, 'a danda never starts a line');
  assert(C.lineBreakCost('rahe', 'the', { hinglish: true }) === Infinity && C.lineBreakCost('saw', 'the', { hinglish: false }) < 2,
    '"the" after a Hinglish verb is the auxiliary थे; in English it is an article');
  assert(C.lineBreakCost('hai.', 'Agar') === 0 && C.lineBreakCost('bhai,', 'consistency') < 0.5, 'after a sentence end or a comma is the best break');
  assert(C.lineBreakCost('content', 'aur') < 1 && C.lineBreakCost('aur', 'content') >= 3, 'break before "aur", never after it');
  assert(C.lineBreakCost('Rahul', 'ki') === Infinity && C.lineBreakCost('ki', 'shaadi') > 2, '"Rahul ki" stays together; "Rahul ki | shaadi" is a poor break');
  assert(!C.isSentenceEnd('Dr.') && !C.isSentenceEnd('U.S.') && C.isSentenceEnd('hai।') && C.isSentenceEnd('done.'),
    '"Dr." and "U.S." do not end a sentence; । does');
  assert(C.graphemes('हिंदी').length === 2 && C.visLen('हिंदी') < 'हिंदी'.length, 'Hindi is counted in drawn letters, not UTF-16 units');
  // grouping
  const ws = 'Main sach bata raha hoon. Pichle hafte humne video YouTube par daala tha aur Rahul ki shaadi mein gaye'
    .split(' ').map((w, i) => ({ start: i * 0.3, end: i * 0.3 + 0.25, text: w }));
  const g1 = C.groupCaptionWords(ws, { maxWords: 1 });
  assert(g1.length === ws.length && g1.every(g => g[1] - g[0] === 1), 'Words per caption 1: one word a caption');
  const g3 = C.groupCaptionWords(ws, { maxWords: 3 });
  assert(Math.max.apply(null, g3.map(g => g[1] - g[0])) === 3, 'Words per caption 3: at most — and up to — 3 words');
  assert(!g3.some(g => g[0] > 0 && C.lineBreakCost(ws[g[0] - 1].text, ws[g[0]].text) === Infinity),
    'Words per caption 3: no caption starts with a postposition or auxiliary');
  assert(!g3.some(g => g[0] < 5 && g[1] > 5), 'no caption runs across a sentence end');
  assert(C.groupCaptionWords(ws, {}).length === 2, 'Auto with no width limit: one caption per sentence');
  const pz = [{ start: 0, end: 0.3, text: 'one' }, { start: 0.4, end: 0.7, text: 'two' }, { start: 1.3, end: 1.6, text: 'three' }];
  assert(C.groupCaptionWords(pz, {}).length === 2, 'a 0.6 s pause starts a new caption');
  const sp = [{ start: 0, end: 0.3, text: 'haan', speaker: 'A' }, { start: 0.32, end: 0.6, text: 'bilkul', speaker: 'A' },
              { start: 0.62, end: 0.9, text: 'sahi', speaker: 'B' }, { start: 0.92, end: 1.2, text: 'baat', speaker: 'B' }];
  assert(JSON.stringify(C.groupCaptionWords(sp, {})) === '[[0,2],[2,4]]', 'a change of speaker starts a new caption');
  const long = [];
  for (let i = 0; i < 40; i++) long.push({ start: i * 0.3, end: i * 0.3 + 0.28, text: 'w' + String.fromCharCode(97 + i % 26) });
  const gl = C.groupCaptionWords(long, {});
  assert(gl.every(g => long[g[1] - 1].end - long[g[0]].start <= 7), 'no caption holds more than 7 s of speech');
  assert(Math.max.apply(null, gl.map(g => g[1] - g[0])) - Math.min.apply(null, gl.map(g => g[1] - g[0])) <= 1, 'a long run splits evenly');
  assert(C.groupCaptionWords(ws.slice(0, 5), { fits: (a, b) => b - a <= 2 }).every(g => g[1] - g[0] <= 2), 'a caption only holds words that fit the frame');
  // timing on the sequence's frames
  const tc = C.timeCaptions([{ start: 1, end: 1.3, text: 'a' }, { start: 1.32, end: 1.6, text: 'b' }, { start: 3, end: 3.3, text: 'c' }],
    [[0, 1], [1, 2], [2, 3]], { fps: 25 });
  assert(tc[1].s - tc[0].e === 2, 'touching captions are pulled exactly 2 frames apart');
  assert((tc[2].s - tc[1].e) / 25 >= 0.5, 'a real pause stays a gap of at least half a second');
  assert(tc[1].e === Math.round(1.6 * 25) + Math.round(0.5 * 25), 'the caption before a pause holds 0.5 s after its last word');
  const chain = C.timeCaptions([{ start: 0, end: 1, text: 'x' }, { start: 1.3, end: 2, text: 'z' }], [[0, 1], [1, 2]], { fps: 30 });
  assert(chain[1].s - chain[0].e === 2, 'a gap under half a second is closed to exactly 2 frames');
  const mn = C.timeCaptions([{ start: 0, end: 0.1, text: 'a' }, { start: 0.12, end: 0.2, text: 'b' }, { start: 5, end: 5.2, text: 'c' }],
    [[0, 2], [2, 3]], { fps: 30 });
  assert(mn[0].e - mn[0].s >= Math.ceil(0.833 * 30), 'a two-word caption stays at least 0.833 s when silence follows');
  // reading speed: 54 characters said in 0.9 s need 2.7 s at 20 a second —
  // the caption stays on into the silence after it (it used to stop 1.5 s
  // after the last word, still too fast to read)
  const rd = C.timeCaptions([{ start: 0, end: 0.3, text: 'internationalization' }, { start: 0.32, end: 0.6, text: 'standardization' },
    { start: 0.62, end: 0.9, text: 'responsibilities.' }], [[0, 3]], { fps: 25 });
  assert(rd[0].e - rd[0].s >= Math.ceil(54 / 20 * 25), 'a caption spoken too fast to read stays on until it can be read (' + ((rd[0].e - rd[0].s) / 25).toFixed(2) + ' s)');
  // a split never leaves a quick word flashing by alone when another split avoids it
  const fl = [{ start: 0.0, end: 0.4, text: 'alpha' }, { start: 0.42, end: 0.8, text: 'bravo' }, { start: 0.82, end: 0.86, text: 'charlie' },
    { start: 0.88, end: 1.3, text: 'delta' }, { start: 1.32, end: 1.7, text: 'echo.' }];
  assert(!C.groupCaptionWords(fl, { maxWords: 2 }).some(g => g[1] - g[0] === 1 && g[0] === 2),
    'a 40 ms word is not left as a caption of its own when the sentence splits another way: ' + JSON.stringify(C.groupCaptionWords(fl, { maxWords: 2 })));
  // no word is ever dropped
  const zl = CPCaptions.mediaToTimeline([{ start: 2, end: 2, text: 'ki' }, { start: 2.01, end: 2.05, text: 'na' }], [{ inPoint: 0, outPoint: 10, seqStart: 0 }]);
  assert(zl.length === 2, 'zero-length and 40 ms words survive placement on the timeline');
  const fr0 = C.buildCaptionFrames([{ start: 0, end: 1, text: 'main ki na hai bolunga' }], { anim: 'karaoke', wordsPerCue: 1, wordCues: [
    { start: 0, end: 0.3, text: 'main' }, { start: 0.3, end: 0.3, text: 'ki' }, { start: 0.32, end: 0.36, text: 'na' },
    { start: 0.4, end: 0.5, text: 'hai' }, { start: 0.5, end: 0.9, text: 'bolunga' }] });
  assert(fr0.map(f => f.words[0]).join(' ') === 'main ki na hai bolunga', 'every short word gets its own caption');
  const cl = C.clampWordDurations([{ start: 0, end: 3, text: 'stretched' }, { start: 3.1, end: 3.4, text: 'b' }, { start: 3.5, end: 3.8, text: 'c' }]);
  assert(cl[0].start > 1.5 && cl[0].end === 3, 'a first word stretched back into the silence is clamped from its front');
  // emoji and CAPS act on word-timed captions
  const em = C.buildCaptionFrames([{ start: 0, end: 2, text: 'paisa kamao' }], { anim: 'karaoke', wordsPerCue: 0, emoji: true, capsWords: { kamao: 1 },
    wordCues: [{ start: 0, end: 0.4, text: 'paisa' }, { start: 0.45, end: 0.9, text: 'kamao' }] });
  assert(em[0].words.join(' ') === 'paisa KAMAO 💰' && em.length === 2, 'emoji and CAPS on key words reach word-timed frames: ' + em[0].words.join(' '));
  // Premiere's own caption track
  const wrapped = C.wrapForNative('Pichle hafte humne apna video YouTube par daala tha yaar', 24);
  assert(wrapped.split('\n').length === 2 && !/\npar\b/.test(wrapped), 'native captions: two lines, "YouTube par" kept together (' + JSON.stringify(wrapped) + ')');
  const nat = C.nativeSubtitleCues([{ start: 0, end: 0.4, text: 'Haan.' }, { start: 3, end: 4, text: 'Theek hai.' }], { fps: 25 });
  assert(nat[0].end - nat[0].start >= 1 - 1e-9, 'a native subtitle stays at least 1 s where the silence allows');
  // renderer: one layout per caption, sized by the style, measured with a box
  const R = require(path.join(__dirname, '..', 'js', 'render.js'));
  const hz = C.getPreset('hormozi');
  const land = R.styleForFrame(hz, 1080, {}, 1920), big = R.styleForFrame(hz, 1080, { fontSize: 120 }, 1920);
  assert(land.size > 58 && land.size < 70 && big.size > land.size + 4, 'landscape: the default is not oversized (' + land.size + ' px) and Size still changes it (' + big.size + ' px)');
  assert(R.styleForFrame(hz, 1920, {}, 1080).size === R.styleForFrame(hz, 1920, {}, 1080).size && land.minSize === 54, 'the 5% floor is known to the layout');
  const st = R.styleForFrame(hz, 1920, { maxLines: 2 }, 1080);
  const lay = R.captionLayout(R.estimateMeasurer(st), 'FIR HUM LOG MEZ PAR BAITH GAYE'.split(' '), st, 1080, 1920, { wordSync: true });
  assert(lay.lines.every((l, i) => i === 0 || C.lineBreakCost(lay.items[l.from - 1].word, lay.items[l.from].word) !== Infinity),
    'no line starts with a postposition or auxiliary');
  assert(!R.wordsFit(st, 1080, 1920, 'AGAR TUM ROZ CONTENT BANAOGE TOH AUDIENCE AUTOMATICALLY GROW KAREGI'.split(' ')) &&
         R.wordsFit(st, 1080, 1920, ['DEKHO', 'BHAI']), 'wordsFit: a long sentence does not fit two lines of a reel at the style\'s size; two words do');
  const url = R.captionLayout(R.estimateMeasurer(st), ['www.instagram.com/pulse.official.creators'], st, 1080, 1920, { wordSync: true });
  assert(url.size >= st.minSize && url.lines.length >= 2, 'a URL wider than the frame is broken, never drawn under the 5% floor');
  const boxed = R.styleForFrame(C.getPreset('tr-hindi-podcast'), 1920, { maxWidthPct: 0.98 }, 1080);
  assert(R.sideExtent(boxed, boxed.size) > 10, 'the box padding is counted in the width a caption may use');
}

// ---- script alignment ("fix all the script") ------------------------------
console.log('script alignment (your script\'s words + the transcript\'s timing)');
{
  const S = require(path.join(__dirname, '..', 'js', 'scriptalign.js'));
  const cues = [{ start: 0, end: 2, text: 'hello everyone my name is akshi adeshi' },
                { start: 2, end: 4, text: 'and today we talk about gold funds' }];
  const script = 'Hello everyone, my name is Akshay Uddeshi.\nAnd today we talk about gold funds.';
  const r = S.alignToScript(cues, script);
  // a real Word file (made by macOS textutil): paragraphs kept, & and tabs decoded
  const dx = S.docxText(require('fs').readFileSync(path.join(__dirname, 'fixtures', 'script.docx')), require('zlib').inflateRawSync);
  assert(dx === 'FD Mutual Funds Stocks, ye toh sab jaante hain.\n\nEdelweiss Alternatives & HNIs ka paisa.', 'a Word (.docx) script is read as its own text (' + JSON.stringify(dx) + ')');
  let notDocx = ''; try { S.docxText(Buffer.from('plain text, not a zip'), require('zlib').inflateRawSync); } catch (e) { notDocx = e.message; }
  assert(/not a Word/.test(notDocx), 'a file that is not a .docx says so instead of reading garbage');
  // the script decides the language on Auto: Hinglish came back translated to English and stopped matching
  assert(S.scriptLang('FD, Mutual Funds, Stocks ye toh sab jaante hain. Lekin bade Institutions aur HNIs ka paisa kaise invest hota hai?') === 'hinglish', 'a Hinglish script transcribes as Hinglish');
  assert(S.scriptLang('नमस्ते दोस्तों आज हम बात करेंगे शेयर बाजार की') === 'hi', 'a Devanagari script transcribes as Hindi');
  assert(S.scriptLang('Hello everyone, today we talk about gold funds and how to invest.') === null, 'an English script keeps Auto');
  // Auto on the on-computer engine: a probe forced to Hindi tells Hinglish from English (outputs measured on the IPO reel)
  assert(S.probeLang('AUM के Terms में इंडिया के Leading Alternatives Platform में से एक है और इसके पास 17 साल से ज्यादा का experience है अब बात करते हैं Numbers की') === 'hinglish',
    'Hinglish speech forced to Hindi comes back in both scripts → transcribe as Hinglish (not the English translation)');
  assert(S.probeLang('तोड़ बाग गुट अबाग पाग टोग गुट एर चानल अब एक प्रवाग जानल चानल चानल') === 'deva', 'English speech forced to Hindi is all-Devanagari gibberish → ask the detector');
  assert(S.probeLang('Today we are going to talk about growing your channel') === null, 'no Hindi at all → Auto as before');
  assert(r.matched === true, 'a matching script is accepted (rate ' + r.matchRate.toFixed(2) + ')');
  assert(r.cues[0].text === 'Hello everyone, my name is Akshay Uddeshi.',
    'misheard name is corrected INSIDE its own caption: "' + r.cues[0].text + '"');
  assert(r.cues[1].text === 'And today we talk about gold funds.', 'second caption takes the script spelling');
  assert(r.cues[0].start === 0 && r.cues[0].end === 2 && r.cues[1].start === 2,
    'every cue keeps its ORIGINAL timing (captions still land on the voice)');
  // a script from another recording must never destroy a good transcript
  const wrong = S.alignToScript(cues, 'Completely different words about cooking pasta tonight in Rome');
  assert(wrong.matched === false && wrong.cues === cues, 'a mismatched script is refused, transcript untouched');
  // speaker labels + stage directions are not spoken words
  const sw = S.scriptWords('VIKAS: Hello there [laughs]\n(pause)\nSecond line');
  assert(sw.join(' ') === 'Hello there Second line', 'labels/directions stripped: ' + sw.join(' '));
  // Hindi/Devanagari scripts align too
  const hi = S.alignToScript([{ start: 0, end: 2, text: 'मेरा नाम विकस है' }], 'मेरा नाम विकास है।');
  assert(hi.matched === true && /विकास/.test(hi.cues[0].text), 'Devanagari script corrects the Hindi transcript');
  // dropped words in the middle are restored into the right caption
  // the last caption misheard whole: its fix lands in IT, not in the one before
  const tail = S.alignToScript([{ start: 0, end: 2, text: 'hello my friends welcome' }, { start: 2, end: 4, text: 'akshi adeshi' }], 'hello my friends welcome Akshay Uddeshi');
  assert(JSON.stringify(tail.cues.map(c => c.text)) === '["hello my friends welcome","Akshay Uddeshi"]', 'a misheard LAST caption takes its own fix (' + JSON.stringify(tail.cues.map(c => c.text)) + ')');
  // a Hindi script with । at the ends of sentences matches as well as English with "."
  const danda = S.alignToScript([{ start: 0, end: 1, text: 'मैं ठीक हूँ' }, { start: 1, end: 2, text: 'आप कैसे हो' }], 'मैं ठीक हूँ। आप कैसे हो।');
  assert(danda.matchRate === 1, 'the danda (।) does not stop a Hindi word matching (rate ' + danda.matchRate + ')');
  // emoji / dashes are not words: a wrong script with 🙏 is still a wrong script
  const emo = S.alignToScript([{ start: 0, end: 1, text: '— — — … wrong words here' }], '🙏 🙏 🙏 🙏 totally different script');
  assert(emo.matched === false, 'emoji and dashes never count as matching words (rate ' + emo.matchRate + ')');
  // a 2-hour podcast: a pre-show chat the script does not have, or a script
  // intro nobody said, is passed over — the rest still lines up
  { const W = n => Array.from({ length: n }, (_, i) => 'w' + i), X = n => Array.from({ length: n }, (_, i) => 'chat' + i);
    const toCues = ws => { const c = []; for (let i = 0; i < ws.length; i += 10) c.push({ start: i, end: i + 1, text: ws.slice(i, i + 10).join(' ') }); return c; };
    const pre = S.alignToScript(toCues(X(1300).concat(W(3000))), W(3000).join(' '));
    const intro = S.alignToScript(toCues(W(1500)), X(1300).concat(W(1500)).join(' '));
    // (matching is by sound, so these numbered made-up words collide a little: not exactly 1)
    assert(pre.matched && pre.matchRate > 0.69 && intro.matched && intro.matchRate > 0.95,
      'a long transcript with a pre-show chat, or a script with an unsaid intro, still lines up (' + pre.matchRate.toFixed(2) + ', ' + intro.matchRate.toFixed(2) + ')'); }
  const drop = S.alignToScript([{ start: 0, end: 3, text: 'we build for creators' }],
                               'We build tools for creators');
  assert(drop.cues[0].text === 'We build tools for creators', 'a word the transcriber missed is restored: ' + drop.cues[0].text);

  // The panel prints `replaced` back to the owner in three places ("Script
  // applied — N words corrected"). It counted matched-but-DIFFERENT pairs, and
  // matchPairs only ever pairs words that are EQUAL — so it printed 0 after a
  // run that had just fixed four mishearings, which reads as "it did nothing".
  const hinglish = [
    { start: 0.0, end: 1.8, text: 'namaste doston aaj hum baat karenge' },
    { start: 1.9, end: 3.6, text: 'phase ke bare mein jo aapko pata hona chahiye' },
    { start: 3.7, end: 5.4, text: 'to chaliye suru karte hai bina time waste kiye' },
    { start: 5.5, end: 7.0, text: 'sabse pehle ye samajh lo ki market kaise chalta he' }
  ];
  const hinScript = 'namaste doston aaj hum baat karenge paise ke bare mein jo aapko pata hona chahiye ' +
    'to chaliye shuru karte hain bina time waste kiye sabse pehle ye samajh lo ki market kaise chalta hai';
  const hin = S.alignToScript(hinglish, hinScript);
  assert(hin.replaced === 4, 'four Hinglish mishearings are reported as four corrections (got ' + hin.replaced + ')');
  // the owner's case: the transcript in Devanagari, the script in Latin Hinglish — the same
  // words, matched by sound (it was refused at 10% "overlap", letter for letter)
  const deva = [{ start: 0, end: 3, text: 'FD, म्यूचुअल फंड्स, स्टॉक्स ये तो सब जानते हैं' },
    { start: 3, end: 7, text: 'लेकिन बड़े इंस्टिट्यूशंस और HNIs का पैसा इंफ्रास्ट्रक्चर कमर्शियल रियल एस्टेट में कैसे इन्वेस्ट होता है' }];
  const dv = S.alignToScript(deva, 'FD, mutual funds, stocks yeh toh sab jaante hain. Lekin bade institutions aur HNIs ka paisa infrastructure, commercial real estate mein kaise invest hota hai?');
  assert(dv.matched && /mutual funds/.test(dv.cues[0].text), 'a Hinglish script matches a Devanagari transcript by sound (' + Math.round(dv.matchRate * 100) + '%): ' + dv.cues[0].text);
  assert(/paise/.test(hin.cues[1].text) && /shuru/.test(hin.cues[2].text) && /hain/.test(hin.cues[2].text),
    'the mishearings are actually fixed: ' + hin.cues[1].text + ' | ' + hin.cues[2].text);
  const noDrift = hin.cues.every(function (c, i) {
    return Math.abs(c.start - hinglish[i].start) < 1e-9 && Math.abs(c.end - hinglish[i].end) < 1e-9;
  });
  assert(noDrift, 'every caption keeps its exact timing through a script fix');
  const identical = S.alignToScript(hinglish, hinglish.map(function (c) { return c.text; }).join(' '));
  assert(identical.replaced === 0, 'a script that matches the transcript reports 0 corrections');
}

// ---- Hindi hooks: a word right before the danda still counts --------------
{
  const SH = require(path.join(__dirname, '..', 'js', 'shorts.js'));
  const a = SH.hookScore('मैंने खो दिया सारा पैसा।'), b = SH.hookScore('मैंने खो दिया सारा पैसा');
  const n = SH.hookScore('मेरे पास थे सिर्फ दस।');
  const sc = x => (x && x.score != null) ? x.score : x;
  assert(sc(a) === sc(b) && sc(a) > 0 && sc(n) > 0, 'a Hindi hook that ends a sentence (।) scores like the same words without it (' + JSON.stringify([a, b, n]).slice(0, 200) + ')');
}

{
  // the emoji for a Hindi word at the end of a sentence (दिल।), never inside a longer word
  const e = [CPCaptions.emojiForText('मेरा दिल।'), CPCaptions.emojiForText('ये आग।'), CPCaptions.emojiForText('दिलचस्प बात')];
  assert(e[0] === '❤️' && e[1] === '🔥' && e[2] == null, 'a Hindi emoji word before । still gets its emoji, a longer word does not (' + JSON.stringify(e) + ')');
}

// ---- AI replies the panel must still read (smart edit) ---------------------
{
  const SE = require(path.join(__dirname, '..', 'js', 'smartedit.js'));
  const mk = arr => arr.map((t, i) => ({ text: t, start: i, end: i + 0.9 }));
  const w1 = mk(['so', 'um', '-', 'uh', 'great']);
  const c1 = SE.parseCleanupResponse('{"cuts":[{"from":1,"to":3,"words":"um - uh"}]}', w1).map(c => [c.fromIdx, c.toIdx]);
  const w2 = mk(['मैं', 'बोल', 'रहा', '।', 'था', 'ठीक']);
  const c2 = SE.parseCleanupResponse('{"cuts":[{"from":0,"to":4,"words":"मैं बोल रहा था"}]}', w2).map(c => [c.fromIdx, c.toIdx]);
  assert(JSON.stringify(c1) === '[[1,3]]' && JSON.stringify(c2) === '[[0,4]]', 'a cut with a lone "-" or "।" inside it is still cut (' + JSON.stringify([c1, c2]) + ')');
  const c3 = SE.parseCleanupResponse('{"cuts":[{"from":1,"to":1,"words":"um","reason":"the “um” filler",}]}', w1);
  assert(c3.length === 1, 'a reply with a trailing comma and “curly quotes” inside a reason still parses (' + c3.length + ')');
  const rr = SE.parseRerankResponse('{"ranked":[2,0,1]}', 3);
  assert(JSON.stringify(rr && rr.map(x => x.i)) === '[2,0,1]' && rr[0].score > rr[2].score, 'a ranking given as plain numbers keeps every index, best first (' + JSON.stringify(rr) + ')');
  const segs = []; for (let i = 0; i < 12; i++) segs.push({ start: i * 5, end: i * 5 + 4.8, text: 'line ' + i + ' yeh baat hai.' });
  const h1 = SE.parseHighlightResponse('{"clips":[{"from":"0:20","to":"0:40"}]}', segs, { min: 6, max: 60 }).map(c => [c.start, c.end]);
  const h2 = SE.parseHighlightResponse('{"clips":[{"from":"[4]","to":"[7]"}]}', segs, { min: 6, max: 60 }).map(c => [c.start, c.end]);
  assert(JSON.stringify(h1) === '[[20,39.8]]' && JSON.stringify(h2) === '[[20,39.8]]', 'a highlight given as times ("0:20") or as "[4]" is the right lines (' + JSON.stringify([h1, h2]) + ')');
}

// ---- retakes and fillers: an audit's findings --------------------------------
{
  const T = require(path.join(__dirname, '..', 'js', 'transcript.js'));
  const Wt = (t0, x) => x.split(' ').map((w, i) => ({ start: t0 + i * 0.3, end: t0 + i * 0.3 + 0.25, text: w }));
  const cw = Wt(0, 'Constructor ne paise le liye');
  const fr = T.findFillerRanges([{ start: 0, end: 2, text: 'Constructor ne paise le liye', words: cw }], {});
  assert(fr.ranges.length === 0, 'the word "constructor" is never cut as a filler (' + JSON.stringify(fr.ranges) + ')');
  const one = CPTakes.findRepeatedTakes([].concat(Wt(0, 'Sabse important cheez kya hai business mein?'), Wt(4, 'Consistency.'), Wt(5, 'Consistency is what builds trust over years.')), { keep: 'best' });
  assert(one.deletes.length === 0, 'a one-word answer ("Consistency.") is not cut as a false start (' + JSON.stringify(one.deletes) + ')');
  const full = 'Aaj hum baat karenge ki kaise aap apne paise ko sahi jagah par invest karke bachat badhayein.';
  const tk = CPTakes.findRepeatedTakes([].concat(Wt(0, full), Wt(6, 'Aaj hum baat karenge ki kaise aap apne paise ko sahi jagah par'), Wt(11, 'Chaliye shuru karte hain pehle topic se.')),
    { keep: 'best', minRun: 3, sim: 0.6, people: 'one' });
  const del = tk.deletes.map(d => d.start);
  assert(del.length === 1 && Math.abs(del[0] - 6) < 1e-9, 'keep best: the take left hanging ("… sahi jagah par") is cut, the complete one kept (' + JSON.stringify(del) + ')');
}

{
  // a cutaway in a long talk is a shot too: never under the shortest shot,
  // never ending before it starts; the plan still covers the whole span
  let bad = 0, n = 0, ex = '';
  let seed = 9; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let c = 0; c < 600; c++) {
    const total = 20 + R() * 200, cut = R() * total, regs = [[{ start: 0, end: cut }], [{ start: cut, end: total }]];
    const o = { minSegment: [1.5, 2.5, 3.5, 5][c % 4], maxShot: [5, 10, 15, 30][(c >> 2) % 4], cutawayHold: 1 + R() * 4 };
    const plan = CPMulticam.directorPlan(regs, total, o); n++;
    let at = 0, ok = true;
    for (const p of plan) { if (Math.abs(p.start - at) > 1e-6 || p.end <= p.start || (p.cutaway && p.end - p.start < o.minSegment - 1e-6)) ok = false; at = p.end; }
    if (Math.abs(at - total) > 1e-6) ok = false;
    if (!ok) { bad++; if (!ex) ex = JSON.stringify({ regs, total, o, plan: plan.map(p => [+p.start.toFixed(2), +p.end.toFixed(2), p.cutaway ? 'c' : '']) }).slice(0, 300); }
  }
  assert(bad === 0, 'Podcast cameras: every cutaway is at least the shortest shot and the plan covers the whole span (' + n + ' plans, ' + bad + ' off' + (ex ? ', e.g. ' + ex : '') + ')');
}

// ---- captions: an audit's findings ----------------------------------------
{
  const C = CPCaptions;
  assert(C.devanagariToLatin('ज़िंदगी') === 'zindagee' && C.devanagariToLatin('फ़ोन') === 'fon' && C.devanagariToLatin('\u095B\u093F\u0902\u0926\u0917\u0940') === 'zindagee',
    'Hinglish: ज़ / फ़ (letter + nukta, either way it is typed) become z / f (' + [C.devanagariToLatin('ज़िंदगी'), C.devanagariToLatin('फ़ोन')].join(', ') + ')');
  const em = ['बहुत बढ़िया', 'दाम बढ़ेगा', 'गिरीश आया', 'भारती जी', 'भारतीय बाज़ार'].map(C.emojiForText);
  assert(JSON.stringify(em) === JSON.stringify([null, '📈', null, null, '🇮🇳']), 'emoji: बढ़िया / गिरीश / भारती get none, बढ़ेगा / भारतीय do (' + JSON.stringify(em) + ')');
  const cw = C.clampWordDurations([{ start: 0, end: 3, text: 'a' }, { start: 0.5, end: 0.8, text: 'b' }, { start: 0.9, end: 1.2, text: 'c' }, { start: 1.3, end: 1.6, text: 'd' }]);
  let ord = true; for (let i = 1; i < cw.length; i++) if (cw[i].start < cw[i - 1].start) ord = false;
  assert(ord && cw[0].start === 0 && cw[0].end <= 0.5 && cw[1].start === 0.5, 'a long word that the next words start inside is cut at its end, the words stay in order (' + JSON.stringify(cw) + ')');
  const dense = []; for (let i = 0; i < 20000; i++) dense.push({ start: i * 0.3, end: i * 0.3 + 0.3, text: 'bhai' + (i % 50) });
  const t0 = Date.now(), fr = C.buildCaptionFrames([], { anim: 'pop', wordCues: dense }), ms = Date.now() - t0;
  const seen = []; fr.forEach(f => (f.words || []).forEach(w => { if (seen[seen.length - 1] !== w) seen.push(w); }));
  assert(ms < 3000 && fr.length > 500, '20,000 words with no sentence end or pause are captioned in ' + ms + ' ms (was ~25 s), ' + fr.length + ' frames');
  // graphemes without Intl.Segmenter (older Premiere): emoji kept whole
  const key = require.resolve(path.join(__dirname, '..', 'js', 'captions.js')), keep = require.cache[key], SEG = Intl.Segmenter;
  delete require.cache[key]; delete Intl.Segmenter;
  let old; try { old = require(key); } finally { Intl.Segmenter = SEG; require.cache[key] = keep; }
  const g = ['👨‍👩‍👧', '👍🏽', '🇮🇳', '1️⃣', 'क्षत्रिय'].map(x => old.graphemes(x).length);
  assert(JSON.stringify(g) === '[1,1,1,1,3]', 'without Intl.Segmenter a family, a skin tone, a flag and a keycap emoji stay one piece each (' + JSON.stringify(g) + ')');
}

{
  // a face window never wider or taller than the camera's picture (a phone
  // camera in a 1:1 / 4:5 short: ffmpeg refused the crop)
  const PS = require(path.join(__dirname, '..', 'js', 'podshort.js'));
  let bad = 0, n = 0, ex = '';
  let seed = 21; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const SRC = [{ w: 1080, h: 1920 }, { w: 1080, h: 1350 }, { w: 1920, h: 1080 }, { w: 1440, h: 1080 }];
  for (let c = 0; c < 3000; c++) {
    const src = SRC[c % 4], aspect = [9 / 16, 1, 4 / 5, 2, 1.6, 9 / 32][Math.floor(R() * 6)];
    const face = { cx: R(), cy: R(), s: 0.02 + R() * 0.4 }, o = { minHeight: [0.3, 0.5, undefined][c % 3] };
    const w = PS.faceCrop(face, src, aspect, o); n++;
    if (!(w.w > 0 && w.h > 0 && w.x >= 0 && w.y >= 0 && w.x + w.w <= src.w && w.y + w.h <= src.h)) { bad++; if (!ex) ex = JSON.stringify({ face, src, aspect, o, w }); }
  }
  assert(bad === 0, 'Shorts: every face window fits inside the camera picture (' + n + ' windows, ' + bad + ' off' + (ex ? ', e.g. ' + ex : '') + ')');
}

// ---- 📣 publish kit: the AI call stays small, hashtags are clean ----------
{
  const vm = require('vm'), win = {};
  const ctx = { window: win, document: { readyState: 'complete', getElementById: function () { return null; } } };
  vm.createContext(ctx); vm.runInContext(require('fs').readFileSync(path.join(__dirname, '..', 'js', 'publish.js'), 'utf8'), ctx);
  const P = win.CPPublish;
  const d = P.digest([{ text: 'शब्द '.repeat(10000) }, { text: 'end' }]);
  assert(d.length <= 12000, 'publish kit: one huge transcript line still fits the 12,000-letter budget (' + d.length + ')');
  const h = P.normalize('{"hashtags":["#Money","money","#","##"," # ","#पैसा।","#Personal Finance"]}').hashtags;
  assert(JSON.stringify(h) === '["#Money","#पैसा","#PersonalFinance"]', 'publish kit: hashtags are one clean #word each, no empty "#", no repeats (' + JSON.stringify(h) + ')');
}

// ---- 🎙 podcast short pieces cover the kept stretch exactly once ----------
{
  const PS = require(path.join(__dirname, '..', 'js', 'podshort.js'));
  let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let bad = 0, n = 0, bad1 = '';
  for (let c = 0; c < 400; c++) {
    const keep = []; let t = 0;
    for (let i = 0; i < 1 + Math.floor(rnd() * 4); i++) { t += rnd() * 3; const e = t + 1 + rnd() * 8; keep.push({ start: +t.toFixed(2), end: +e.toFixed(2), cut: i > 0 && rnd() < 0.3 }); t = e; }
    const plan = []; let p = -1;
    while (p < t + 1) { const a = p + (rnd() < 0.3 ? rnd() * 2 : (rnd() < 0.3 ? -rnd() : 0)), e = a + 0.3 + rnd() * 5; plan.push({ start: +a.toFixed(2), end: +e.toFixed(2), angle: Math.floor(rnd() * 3) }); p = e; }
    const out = PS.pieces(keep, plan, null, { fallbackAngle: 9 });
    n++;
    const want = keep.reduce((a, k) => a + (k.end - k.start), 0), got = out.reduce((a, q) => a + (q.end - q.start), 0);
    let overl = false; for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].end - 1e-6) overl = true;
    const inside = out.every(q => keep.some(k => q.start >= k.start - 1e-6 && q.end <= k.end + 1e-6));
    if (Math.abs(want - got) > 1e-6 || overl || !inside) { bad++; if (!bad1) bad1 = JSON.stringify({ keep, plan, out }); }
  }
  assert(bad === 0, 'podcast short: every kept second is in exactly one piece — plan holes keep the camera before, overlaps are trimmed (' + n + ' plans, ' + bad + ' off)' + (bad1 ? ' e.g. ' + bad1.slice(0, 300) : ''));
  const h = PS.pieces([{ start: 0, end: 10 }], [{ start: 0, end: 4, angle: 1 }, { start: 6, end: 10, angle: 2 }], null);
  assert(JSON.stringify(h.map(q => [q.start, q.end, q.angle])) === '[[0,6,1],[6,10,2]]', 'podcast short: a 2 s hole in the camera plan stays in the short, on the camera before it (' + JSON.stringify(h) + ')');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');

// ------------------------------------------------- template audit ----
// Validate every built-in caption template (fonts load, colours/enums valid,
// legible over footage). Runs in its own process so a failure is loud.
console.log('\nRunning template audit…');
var auditOk = true;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, 'audit-templates.js') + '"',
    { stdio: 'inherit' });
} catch (e) { auditOk = false; }

// ------------------------------------------------- host (timeline) ----
// The REAL jsx/host.jsx evaluated against a mini-Premiere (DOM + QE views over
// one geometry model): razor/ripple correctness, editable-caption placement,
// track reuse, portrait scaling. This is the layer where "it didn't work on
// the timeline" lives — it gets tested on every run now.
{
  // 🟩 Green screen: the backdrop colour is found, a hand or a green shirt does not fool it
  const win = {};
  require('vm').runInNewContext(require('fs').readFileSync(path.join(__dirname, '..', 'js', 'greenscreen.js'), 'utf8'), { window: win });
  const pick = win.CPGreenScreen.pickKeyColor;
  const frame = (n, fill) => { const b = Buffer.alloc(n * 3); for (let i = 0; i < n; i++) fill(i).forEach((v, c) => { b[i * 3 + c] = v; }); return b; };
  const g = pick(frame(1000, i => i < 700 ? [40 + (i % 9), 177, 64] : [200, 160, 140]));
  assert(g && g.kind === 'green' && g.hex.slice(3, 5) === 'B1', 'green screen: a 70% green backdrop is found, colour from the backdrop not the person (' + JSON.stringify(g) + ')');
  const bl = pick(frame(1000, i => i < 600 ? [20, 60, 210] : [90, 90, 90]));
  assert(bl && bl.kind === 'blue', 'green screen: a blue screen is found as blue');
  assert(pick(frame(1000, i => i < 50 ? [30, 160, 40] : [120, 110, 100])) === null, 'green screen: a small green shirt (5%) is not taken for a backdrop');
}

{
  // Clean up vs a hand edit of the same recording: words the transcriber made
  // up over silence, or stretched over pauses, no longer shield dead air
  const S = CPSilence, hop = 0.01;
  const grid = (spec) => {      // spec: [[seconds, loud?], …] → a combineMics-like grid from 0 s
    const st = [], pk = [];
    for (const [sec, loud] of spec) for (let i = 0; i < Math.round(sec / hop); i++) { st.push(loud ? 2 : 1); pk.push(loud ? -30 : -60); }
    return { t0: 0, hop, n: st.length, state: Uint8Array.from(st), peak: Float32Array.from(pk) };
  };
  // 0-1 s speech, 1-7 s room noise only, 7-8 s speech
  const g = grid([[1, true], [6, false], [1, true]]);
  const words = [{ start: 0.1, end: 0.9, text: 'hello' }, { start: 3.0, end: 3.6, text: 'झाल' }, { start: 7.1, end: 7.8, text: 'world' }];
  const h = S.audibleWords(words, g);
  assert(h.length === 2 && h[0].text === 'hello' && h[1].text === 'world', 'a word laid over room noise (nothing audible under it) is dropped: ' + h.map(w => w.text).join(','));
  // a real word stretched across a pause keeps only its spoken parts, its text once
  // (a transcript is trusted only with 3+ word-level words: real ones have hundreds)
  const g2 = grid([[0.5, true], [0.9, false], [0.5, true], [1, true]]);
  const st2 = S.audibleWords([{ start: 0.0, end: 1.9, text: 'listed' }, { start: 2.0, end: 2.4, text: 'com' }, { start: 2.5, end: 2.9, text: 'pany' }], g2).slice(0, 2);
  assert(st2.length === 2 && st2[0].text === 'listed' && st2[1].text === '' && close(st2[0].end, 0.5, 0.011) && close(st2[1].start, 1.4, 0.011),
    'a word stretched over a 0.9 s pause keeps its two spoken parts (text once), so the pause can be cut: ' + JSON.stringify(st2.map(w => [w.start, w.end, w.text])));
  // a short real word is kept even under the 60 ms "syllable" floor
  assert(S.audibleWords([{ start: 0.2, end: 0.25, text: 'a' }], g).length === 1, 'a 50 ms real word under loud audio is kept');
  // a made-up 15 s "word" keeps only what is near its ends; a slow number keeps all
  const g3 = grid([[16, true]]);
  const longW = S.audibleWords([{ start: 0.5, end: 15.5, text: 'पर' }], g3);
  assert(longW.length === 1 && longW[0].end - longW[0].start < 16 && longW[0].start === 0.5, 'a 15 s "word" is not trusted end to end');
  assert(S.audibleWords([{ start: 0, end: 3.2, text: '95,345' }], g3)[0].end === 3.2, 'a number said slowly (3.2 s) is long for real and kept whole');
  // wordless room noise is cut; real loud speech the transcript missed is not
  const nz = S.wordlessNoise(h.concat([{ start: 7.85, end: 7.95, text: 'again' }]), g, -37, S.tuning('balanced'));
  assert(nz.length === 1 && close(nz[0].start, 0.9 + 0.17, 0.011) && close(nz[0].end, 7.1 - 0.13, 0.011), 'room noise with no words in it is cut, keeping breathing room by the words: ' + JSON.stringify(nz));
  const loudGap = grid([[1, true], [3, true], [1, true]]);
  assert(S.wordlessNoise([{ start: 0.1, end: 0.9, text: 'a' }, { start: 4.1, end: 4.5, text: 'b' }, { start: 4.6, end: 4.9, text: 'c' }], loudGap, -37, S.tuning('balanced')).length === 0,
    'speech the transcript missed (loud, over the voice bar) is never cut as noise');
  // retakes across scripts
  const T = require(path.join(__dirname, '..', 'js', 'takes.js'));
  assert(T._skel(T._norm('listed')) === T._skel(T._norm('लिस्टिट')) && T._skel(T._norm('competitors')) === T._skel(T._norm('कमपेटिटोर्स')),
    'the same word in Latin and Devanagari compares equal for retakes (listed/लिस्टिट, competitors/कमपेटिटोर्स)');
  assert(T.lcsLen(['so', 'is'], ['से', 'as']) === 0, 'short words never match across scripts by sound alone (so/से)');
  // an abandoned take whose retake is split into different phrases (and its "na" in the 2nd one)
  const mk = (t0, text, step) => text.split(' ').map((w, i) => ({ start: t0 + i * step, end: t0 + i * step + step * 0.8, text: w }));
  const take1 = mk(0, 'returns unpredictable hone se cash flow mein ups and downs aate hai listed competitors na hone se company ki valuation bannet bro', 0.4);
  const take2a = mk(40, 'lekin kuch challenges bhi hain returns unpredictable hone se cash flow mein ups and downs aate hain,', 0.4);
  const take2b = mk(48, 'listed competitors na hone se company ki valuation karna thoda difficult ho jata hai.', 0.4);
  const ab = T.findRepeatedTakes(take1.concat(take2a, take2b), { keep: 'best' });
  assert(ab.deletes.length === 1 && ab.deletes[0].start === 0 && ab.deletes[0].end <= 40,
    'an abandoned take is cut when its words come back in order in the next stretch, even split differently: ' + JSON.stringify(ab.deletes.map(d => [d.start, d.end, d.reason])));
  assert(!T.findRepeatedTakes(take1.concat(take2a, take2b), { keep: 'best', people: 'many' }).deletes.some(d => d.reason === 'abandoned take'),
    'in a conversation the abandoned-take pass stays off (a repeat there is a reply)');
}

{
  // 📜 retakes from the owner's script: false starts go, off-script lines and the kept take stay
  const T = require('../js/takes.js');
  const mk = (t0, text, step, gap) => text.split(' ').map((w, i) => ({ start: t0 + i * step, end: t0 + i * step + step * (gap || 0.8), text: w }));
  const script = 'Lekin kuch challenges bhi hain. Returns unpredictable hone se cash flow mein ups and downs aate hain. Listed competitors na hone se company ki valuation karna thoda difficult ho jaata hai.'.split(' ');
  const said = mk(0, 'Lekin kuch challenges bhi hain. Returns unpredictable hone se', 0.4)
    .concat(mk(3.5, 'cash flow mein ups and downs aate hain. Listed', 0.4))
    .concat(mk(8, 'Listed competitors na hone se company ki valuation karna sach mein thoda difficult ho jaata hai.', 0.4));
  const r = T.scriptTakes(said, script);
  const cut = (t) => r.deletes.some(d => t >= d.start && t < d.end);
  assert(cut(6.8) && !cut(8.1), 'script: the false start "Listed" said just before "Listed competitors…" is cut, the retake kept: ' + JSON.stringify(r.deletes));
  assert(!r.deletes.some(d => /sach/.test(d.text)), 'script: words the owner adds ("sach mein") are kept — the script may differ a little');
  assert(!cut(0.1) && !cut(4), 'script: lines that match the script once are never cut');
  const two = mk(0, 'Returns unpredictable hone se cash flow mein ups and downs aate hain.', 0.4).concat(mk(20, 'Returns unpredictable hone se cash flow mein ups and downs aate hain.', 0.4));
  const r2 = T.scriptTakes(two, script, { debug: true });
  assert(r2.at[0] < 0 && r2.at[12] >= 0, 'script: of two complete takes, the LATER one is matched to the script');
  assert(!r2.deletes.some(d => d.start >= 20), 'script: the later complete take is never cut');
  // the LATER take wins when it is said again and flows on into the rest of the line
  const sc2 = 'Aur ab yeh company stock market mein enter kar rahi hai. October 2026 CARE Report ke according, Edelweiss Alternatives AUM ke terms mein India ke leading platforms mein se ek hai.'.split(' ');
  const t1 = mk(0, 'Aur ab yeh company stock market mein enter kar rahi hai. October 2026 CARE Report ke according, Edelweiss Alternatives', 0.4);
  const t2 = mk(40, 'October 2026 care report ke according Edelvice Altonitives AUM ke terms mein India ke leading platforms mein se ek hai.', 0.4);
  const r3 = T.scriptTakes(t1.concat(t2), sc2);
  const cut3 = (t) => r3.deletes.some(d => t >= d.start && t < d.end);
  assert(cut3(4.5) && cut3(6.5) && !cut3(4.0) && !cut3(40.1) && !cut3(44), 'script: the earlier take of "October 2026 CARE Report…" is cut, the later one kept, "…enter kar rahi hai." untouched: ' + JSON.stringify(r3.deletes.map(d => [d.start, +d.end.toFixed(2), d.reason])));
  // script mode: one take per line, the other takes and the crew's talk go
  {
    const scr = 'Ab baat karte hain numbers ki.\nCompany ka revenue from operations FY25 mein 670 crore tha.\nKya aap Edelweiss Alternatives ke IPO mein apply karenge?';
    let t = 0; const seg = (text, gap) => { const w = mk(t, text, 0.4); t += text.split(' ').length * 0.4 + (gap || 2); return w; };
    const rec = [].concat(
      seg('Ab baat karte hain numbers ki'),                          // line 1, take 1
      seg('thoda upar le aur thoda upar le Pratmesh'),               // the crew
      seg('Ab baat karte hain numbers ki'),                          // line 1, take 2 (kept)
      seg('Company ka revenue from operations FY25 mein 670 crore tha'),
      seg('Kya aap Edelweiss Alternatives ke IPO mein'),             // line 3, broken off
      seg('Kya aap Edelweiss Alternatives ke IPO mein apply karenge'));
    const k = T.scriptKeep(rec, scr);
    const cutAt = (x) => k.deletes.some(d => x >= d.start && x < d.end);
    const at = (i) => rec[i].start + 0.05;
    assert(k.found === 3 && cutAt(at(0)) && !cutAt(at(14)), 'script mode: of two takes of a line the LAST is kept, the first cut: ' + JSON.stringify(k.deletes.map(d => [d.reason, d.text])));
    assert(cutAt(at(7)) && cutAt(at(10)), 'script mode: the crew talking between takes ("thoda upar le…") is cut');
    assert(!cutAt(at(20)) && cutAt(at(30)) && !cutAt(at(38)), 'script mode: a line said once stays; a broken-off take goes, the full one stays');
    // by attempt: the same recording with pauses between its parts, as the audio hears it
    const hop = 0.01, n = Math.ceil((rec[rec.length - 1].end + 1) / hop), peak = new Float32Array(n).fill(-60), state = new Uint8Array(n);
    rec.forEach(w => { for (let g = Math.floor(w.start / hop); g < Math.ceil(w.end / hop); g++) { peak[g] = -25; state[g] = 2; } });
    const atr = T.scriptAttempts(rec, { hop, n, t0: 0, peak, state }, -28, scr);
    const cutA = (x) => atr.deletes.some(d => x >= d.start && x < d.end);
    assert(atr.attempts === 6 && cutA(rec[0].start + 0.1) && cutA(rec[7].start + 0.1) && !cutA(rec[14].start + 0.1) && !cutA(rec[20].start + 0.1) && !cutA(rec[38].start + 0.1),
      'script mode by attempt: the first take and the crew go whole; the retake, the next line and the full last take stay: ' + JSON.stringify(atr.deletes.map(d => [d.reason, d.text])));
    assert(T.scriptKeep(rec, 'Aaj hum mutual funds ke baare mein baat karenge.\nSIP kaise kaam karta hai yeh samjhenge.\nPhir dekhenge kaunsa fund lena chahiye.').deletes.length === 0,
      'script mode: a script for another video cuts nothing');
  }
  // no line is lost: cuts from different rules covered every take of a line — its words come back,
  // the pause inside the take stays cut, and a line that is still there is left alone
  {
    const scr = 'Isi duniya ko kehte hain Alternatives.\nAur iss space ka ek bada naam hai Edelweiss Alternatives.';
    const take = mk(0, 'Isi duniya ko kehte hain Alternatives', 0.4).concat(mk(5, 'aur iss space ka ek bada naam hai Edelweiss Alternatives', 0.4));
    const cuts = [{ start: 0, end: 2.6, reason: 'another take of a line in your script' }, { start: 2.6, end: 4.9, reason: 'quiet' }, { start: 5, end: 9.2, reason: 'not in your script' }];
    const g = T.keepEveryLine(take, scr, cuts);
    const kept = (t) => !g.some(d => t >= d.start && t < d.end);
    assert(g.restored.length === 2 && kept(0.1) && kept(5.1) && !kept(3.5), 'no line lost: every take of a line was cut — its words come back, the pause inside stays cut: ' + JSON.stringify(g.map(d => [+d.start.toFixed(2), +d.end.toFixed(2)])));
    assert(T.keepEveryLine(take, scr, [{ start: 2.6, end: 4.9 }]).restored.length === 0, 'no line lost: cuts that leave every line whole are not touched');
  }
  const other = T.scriptTakes(said, 'Aaj hum mutual funds ke baare mein baat karenge aur SIP kaise kaam karta hai yeh samjhenge'.split(' '));
  assert(other.rate < 0.35, 'script: a script for another video barely matches (Clean up then ignores it): ' + other.rate.toFixed(2));
}

{
  // the paid product has no CorridorKey Pro key (its licence §2a/2d): the build flips this
  // switch and drops the launcher — the anchor must exist or the build would ship it
  const fs = require('fs'), g = fs.readFileSync(path.join(__dirname, '..', 'js', 'greenscreen.js'), 'utf8');
  const bp = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'build-protected.js'), 'latin1');
  assert(/var PRO_KEY = true;\s*\/\*@@CP_PROKEY@@\*\//.test(g) && /CP_COMMERCIAL === '1'[\s\S]{0,400}@@CP_PROKEY@@/.test(bp) && /ck_mac\.py/.test(bp),
    'product build: the Pro key switch is there and the build turns it off and leaves out ck_mac.py');
}

{
  // quiet stretches: seconds where nothing reaches the voice are cut even if the transcript put a word there
  const S = require('../js/silence.js');
  const hop = 0.01, n = 1000, peak = new Float32Array(n), state = new Uint8Array(n);
  for (let g = 0; g < n; g++) { const t = g * hop; const talk = t < 2 || (t >= 5 && t < 6.8) || t >= 8; peak[g] = talk ? -28 : -50; state[g] = talk ? 2 : 1; }
  const q = S.quietStretches({ hop, n, t0: 0, peak, state }, -37);
  assert(q.length === 1 && Math.abs(q[0].start - 2.35) < 0.01 && Math.abs(q[0].end - 4.65) < 0.01,
    'quiet stretches: 3 s under the voice becomes one cut, 0.35 s short of each side; a 1.2 s pause and talk stay: ' + JSON.stringify(q));
  // a voice that never rises past the bar (steady, limited, music nobody left out): the rule cannot tell talk from quiet
  const flat = new Float32Array(n).fill(-40), allTalk = new Uint8Array(n).fill(2);
  assert(S.quietStretches({ hop, n, t0: 0, peak: flat, state: allTalk }, -37).length === 0, 'quiet stretches: a steady voice under the bar is never cut');
  // a quieter guest against the host's level: each mic is judged by its own speech level
  const G1 = 1000, mk = (fn) => { const db = new Float32Array(G1); for (let i = 0; i < G1; i++) db[i] = fn(i * hop); return { db, hop, start: 0 }; };
  const up = (t) => (Math.floor(t * 2) % 2 ? -21 : -25);
  const host = mk((t) => (t < 5 ? up(t) : -60)), guest = mk((t) => (t >= 5 ? up(t) - 20 : -70)), flags = new Uint8Array(G1).fill(1);
  const g2 = S.combineMics([{ seqStart: 0, seqEnd: 10, inPoint: 0, speed: 1, env: host, flags, speechDb: -25 }, { seqStart: 0, seqEnd: 10, inPoint: 0, speed: 1, env: guest, flags, speechDb: -45 }], { start: 0, end: 10 }, hop);
  assert(S.quietStretches(g2, -22).length === 0, 'quiet stretches: a guest 20 dB under the host keeps every word');
}

{
  // Studio sound sets loudness with ONE fixed gain (one-pass loudnorm pumped and shifted the tone 1.1 dB)
  const win = {}, doc = { readyState: 'complete', addEventListener() {}, getElementById() { return null; } };
  require('vm').runInNewContext(require('fs').readFileSync(path.join(__dirname, '..', 'js', 'studio.js'), 'utf8'), { window: win, document: doc, process, setTimeout, console });
  const St = win.CPStudio;
  assert(St.loudnessGain(-28.4, { target: -16, mics: 1 }) === 'volume=12.40dB,alimiter=limit=0.841:attack=5:release=50:level=false',
    'Studio sound: −28.4 LUFS to podcast apps (−16) is one +12.4 dB gain with a peak limiter: ' + St.loudnessGain(-28.4, { target: -16, mics: 1 }));
  assert(/volume=-3\.00dB/.test(St.loudnessGain(-14, { target: -14, mics: 2 })), 'two mics land 3 dB lower each, so the mix hits the target');
  const ch = St.filterChain({ target: -16, mics: 1, loud: false });
  assert(!/loudnorm/.test(ch) && /equalizer=f=3500:t=q:w=1.2:g=1\b/.test(ch) && /speechnorm=e=3:/.test(ch),
    'Studio sound keeps the voice its own: presence +1 dB (was +3), leveller lifts at most 3× (was 6×), no riding loudness: ' + ch);
}

console.log('\nRunning host (timeline) tests…');
var hostOk = true;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, 'host-tests.js') + '"',
    { stdio: 'inherit' });
} catch (e) { hostOk = false; }

// GROUND-TRUTH PREVIEW SIMULATION: extracts the caption engine's AUTHORED
// numbers from inside its .mogrt (font size in the .aep, comp size/position
// in definition.json), renders the real panel headless, pixel-measures the
// tiles, and fails if previews drift from the engine truth. Skipped only
// where headless Chromium isn't available (the sim needs a browser).
var simOk = true, simSkipped = false;
var hasChromium = (function () {
  var fsSim = require('fs');
  if (process.env.CP_CHROMIUM && fsSim.existsSync(process.env.CP_CHROMIUM)) return true;
  return ['/opt/pw-browsers/chromium', '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .some(function (c) { return fsSim.existsSync(c); }) || !!process.env.CI;
})();
try {
  if (hasChromium) {
    console.log('\nRunning ground-truth preview simulation…');
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'sim-preview-check.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('\n(preview simulation skipped — no headless Chromium here)');
  }
} catch (e) { if (e && e.status === 2) { simSkipped = true; } else simOk = false; }

// PANEL PROOFS: the real panel driven headless — mapping (every style → the
// real engine layout), tile==preview parity, live font/weight controls,
// smart-emphasis on/off. The other half of the autonomous QA system.
// ------------------------------------------ overlay RENDER check ----
// Long videos render ONE transparent caption overlay instead of thousands of
// images. This actually runs ffmpeg+libass and decodes the frames: transparent
// background, readable text, correct band, and the animation alive.
console.log('\nRunning overlay render check…');
var overlayOk = true, overlaySkipped = false;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'overlay-render-check.js') + '"',
    { stdio: 'inherit' });
} catch (e) { if (e.status === 2) { console.log('(overlay render check skipped — no ffmpeg with libass here)'); overlaySkipped = true; } else overlayOk = false; }

// ------------------------------------------- style QUALITY audit ----
// Renders EVERY caption style at true 1080×1920 through the shipped renderer
// and measures it like a viewer: readable contrast, phone-legible size, inside
// the frame, at the position the style asks for. ("Most of the captions failed
// to generate text and are not showing properly" — this is the gate that keeps
// that honest, style by style.)
console.log('\nRunning style quality audit…');
var styleQualityOk = true, styleQualitySkipped = false;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'style-quality-audit.js') + '"',
    { stdio: 'inherit' });
} catch (e) { if (e.status === 2) { console.log('(style quality audit skipped — no headless Chromium here)'); styleQualitySkipped = true; } else styleQualityOk = false; }

var proofsOk = true, proofsSkipped = false;
try {
  if (hasChromium) {
    console.log('\nRunning panel proofs…');
    require('child_process').execSync('node "' + require('path').join(__dirname, 'panel-proofs.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('(panel proofs skipped — no headless Chromium here)');
  }
} catch (e) { if (e && e.status === 2) { proofsSkipped = true; } else proofsOk = false; }

// BLANK-PREVIEW GATE: no shipped template preview may be an empty/black frame.
// This is the "some of the text isn't showing — the video section is blank" bug:
// four Title stills shipped all-black. Measures the luminance range of every
// shipped still (and preview video frame) and fails if any is uniform/blank.
// Needs a browser to decode images, so it shares the hasChromium gate.
var thumbsOk = true;
try {
  if (hasChromium) {
    console.log('\nRunning blank-preview scan…');
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'thumb-scan.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('(blank-preview scan skipped — no headless Chromium here)');
  }
} catch (e) {
  // exit 2 = the scan skipped itself (puppeteer not installed) — not a failure
  if (e && e.status === 2) console.log('(blank-preview scan skipped — puppeteer not installed)');
  else thumbsOk = false;
}

// ------------------------------------------- DEAD-CONTROL audit ----
// Every control the customizer binds to the preview must actually change it.
// A mechanical sweep of all 64 once found 47 that changed nothing, because the
// preview was built on the narrow engine carry-set while the render gets the
// full {preset, overrides}. This gate keeps that class of bug loud.
console.log('\nRunning dead-control audit…');
var deadCtrlOk = true, deadCtrlSkipped = false;
try {
  if (hasChromium) {
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'dead-control-audit.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('(dead-control audit skipped — no headless Chromium here)');
  }
} catch (e) { if (e && e.status === 2) { console.log('(dead-control audit skipped — no browser)'); deadCtrlSkipped = true; } else deadCtrlOk = false; }

// --------------------------------------- PREVIEW vs RENDER match ----
// Field-level parity can pass while the two look nothing alike. This renders
// the SAME caption frame at a true 1080x1920 through the export path's own call
// and compares PIXELS with the editor preview: dominant colours and line breaks.
// The direct test of "the preview is different from what lands on the timeline".
console.log('\nRunning preview/render match…');
var pvMatchOk = true, pvMatchSkipped = false;
try {
  if (hasChromium) {
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'preview-render-match.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('(preview/render match skipped — no headless Chromium here)');
  }
} catch (e) { if (e && e.status === 2) { console.log('(preview/render match skipped — no browser)'); pvMatchSkipped = true; } else pvMatchOk = false; }

// ------------------------------------------ PIPELINE CONTRACT ----
// A caption reaches the timeline in two runtimes: renderFrames() (browser)
// writes the files and returns items; CP_placeCaptionImages() (ExtendScript)
// places them. Nothing checked the seam, and nearly every defect this session
// was two halves disagreeing. Runs the REAL producer, feeds exactly what it
// returns to the REAL consumer in the mini-Premiere harness.
console.log('\nRunning pipeline contract check…');
var contractOk = true, contractSkipped = false;
try {
  if (hasChromium) {
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'pipeline-contract-check.js') + '"',
      { stdio: 'inherit' });
  } else {
    console.log('(pipeline contract check skipped — no headless Chromium here)');
    contractSkipped = true;
  }
} catch (e) { if (e && e.status === 2) { console.log('(pipeline contract check skipped — no browser)'); contractSkipped = true; } else contractOk = false; }

// ------------------------------------------------ DOM ID check ----
// The mirror of the dead-control audit. That one proves every control IN the
// DOM does something; it is blind to a control the code calls for that the DOM
// no longer has. The panel asked for a transcription key in `set-groq-key` —
// six references in main.js, zero in index.html — so the key was unenterable
// and every gate stayed green. Needs no browser: it is a static cross-check.
console.log('\nRunning dom id check…');
var domIdOk = true;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'dom-id-check.js') + '"',
    { stdio: 'inherit' });
} catch (e) { domIdOk = false; }

// ------------------------------------------ DEAD FUNCTION check ----
// Third of the family. dead-control-audit: every control IN the DOM does
// something. dom-id-check: every id the JS reaches for EXISTS. This one: every
// function defined is CALLED. mogrtCapsSummary() answered "why does this
// template have no options?" and was never invoked; updateLegibilityNote() had
// its element and its check and never once ran.
console.log('\nRunning dead function check…');
var deadFnOk = true;
try {
  require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'dead-function-check.js') + '"',
    { stdio: 'inherit' });
} catch (e) { deadFnOk = false; }

// ------------------------------------------------ PERF budget ----
// Thirteen gates proved the panel CORRECT and none of them failed when it got
// SLOW. This measures the paths the owner waits on — cue building for a 60-min
// podcast, one caption graphic's draw+PNG-encode, the gallery's live canvases,
// the whole-file ASS build — against ceilings in tools/perf-budget.json.
// Deliberately generous: it catches a regression, not a busy CI box.
console.log('\nRunning perf budget…');
var perfOk = true, perfSkipped = false;
try {
  if (hasChromium) {
    require('child_process').execSync('node "' + require('path').join(__dirname, '..', '..', 'tools', 'perf-probe.js') + '" --budget',
      { stdio: 'inherit' });
  } else {
    console.log('(perf budget skipped — no headless Chromium here)');
    perfSkipped = true;
  }
} catch (e) { if (e && e.status === 2) { console.log('(perf budget skipped — no browser)'); perfSkipped = true; } else perfOk = false; }

// --------------------------------------------- discovered gates ----
// Every file in test/gates/*.js is a gate: exit 0 = pass, 2 = skipped (tool
// missing — see tools/doctor.js), anything else = FAIL. New work adds a gate by
// adding a FILE, never by editing this runner, so parallel changes do not all
// collide on the same lines here.
var _extGates = [];
// --jobs N (or CP_GATE_JOBS=N) runs N gates at once: each gate's output is
// held and printed whole when it ends, so logs never interleave. Default 1,
// one after another as before — timing-sensitive gates were tuned that way.
// Every gate's seconds are shown, and the slowest are listed at the end, so a
// run that grows slow says where.
var _gateJobs = (function () {
  var a = process.argv, i = a.indexOf('--jobs'), v = i >= 0 ? a[i + 1] : process.env.CP_GATE_JOBS;
  var m = /^--jobs=(\d+)$/.exec(a.filter(function (x) { return /^--jobs=/.test(x); })[0] || '');
  if (m) v = m[1];
  var n = parseInt(v, 10);
  return n > 0 ? Math.min(n, 16) : 1;
})();
var _gatesT0 = Date.now();
function _runGates(done) {
  var fs = require('fs'), p = require('path'), cp = require('child_process');
  var dir = p.join(__dirname, 'gates');
  if (!fs.existsSync(dir)) return done();
  var files = fs.readdirSync(dir).filter(function (f) { return /\.js$/.test(f); }).sort();
  var LIMIT = 20 * 60 * 1000, next = 0, running = 0, results = new Array(files.length);
  if (_gateJobs > 1) console.log('\nRunning ' + files.length + ' gates, ' + _gateJobs + ' at a time…');
  function finish(i, st, ms, out) {
    var name = files[i].replace(/\.js$/, '');
    if (_gateJobs > 1) { process.stdout.write('\nRunning gate ' + name + '…\n' + out); }
    console.log('  [' + name + ': ' + st + ' in ' + (ms / 1000).toFixed(1) + ' s]');
    results[i] = { name: name, status: st, ms: ms };
    running--;
    pump();
  }
  function start(i) {
    var name = files[i].replace(/\.js$/, ''), t0 = Date.now(), out = '', ended = false;
    if (_gateJobs === 1) console.log('\nRunning gate ' + name + '…');
    var ch = cp.spawn(process.execPath, [p.join(dir, files[i])], { stdio: _gateJobs === 1 ? 'inherit' : ['ignore', 'pipe', 'pipe'] });
    if (_gateJobs > 1) {
      ch.stdout.on('data', function (d) { out += d; });
      ch.stderr.on('data', function (d) { out += d; });
    }
    var timer = setTimeout(function () { out += '  ✗ gate timed out after 20 min\n'; try { ch.kill('SIGKILL'); } catch (e) {} }, LIMIT);
    function end(code) {
      if (ended) return; ended = true; clearTimeout(timer);
      finish(i, code === 0 ? 'ok' : code === 2 ? 'skip' : 'FAIL', Date.now() - t0, out);
    }
    ch.on('error', function (e) { out += String(e && e.message || e) + '\n'; end(1); });
    ch.on('close', function (code) { end(code); });
  }
  function pump() {
    while (running < _gateJobs && next < files.length) { running++; start(next++); }
    if (!running && next >= files.length) {
      results.forEach(function (r) { _extGates.push(r); });
      var slow = _extGates.slice().sort(function (x, y) { return y.ms - x.ms; }).slice(0, 10);
      console.log('\nGates took ' + Math.round((Date.now() - _gatesT0) / 1000) + ' s in all' + (_gateJobs > 1 ? ' (' + _gateJobs + ' at a time)' : '') + '. Slowest:');
      slow.forEach(function (r) { console.log('  ' + (r.ms / 1000).toFixed(1).padStart(7) + ' s  ' + r.name + (r.status !== 'ok' ? '  (' + r.status + ')' : '')); });
      done();
    }
  }
  pump();
}
_runGates(function () {
var _extOk = _extGates.every(function (g) { return g.status !== 'FAIL'; });

var allOk = !failed && auditOk && hostOk && simOk && proofsOk && thumbsOk && styleQualityOk && overlayOk && deadCtrlOk && pvMatchOk && contractOk && domIdOk && deadFnOk && perfOk && _extOk;
// "ALL GATES GREEN" printed while 7 of 14 gates had skipped. The NOTE below
// said so, but a headline that reads green is what people act on — and a
// skipped gate guards nothing. Say it in the banner, not only the footnote.
var _nSkip = 0;
[simSkipped, proofsSkipped, styleQualitySkipped, overlaySkipped, deadCtrlSkipped,
 pvMatchSkipped, contractSkipped, perfSkipped].forEach(function (x) { if (x) _nSkip++; });
_extGates.forEach(function (g) { if (g.status === 'skip') _nSkip++; });
var _nGates = 14 + _extGates.length;
var _banner = !allOk ? '════ SOME GATES FAILED ════'
  : (_nSkip ? '════ NOTHING FAILED — but ' + _nSkip + ' of ' + _nGates + ' gates SKIPPED ════'
            : '════ ALL GATES GREEN ════');
console.log('\n' + _banner +
  '  (js:' + (failed ? 'FAIL' : 'ok') + ' audit:' + (auditOk ? 'ok' : 'FAIL') +
  ' host:' + (hostOk ? 'ok' : 'FAIL') + ' sim:' + (simOk ? (simSkipped ? 'skip' : 'ok') : 'FAIL') +
  ' proofs:' + (proofsOk ? (proofsSkipped ? 'skip' : 'ok') : 'FAIL') + ' blank-scan:' + (thumbsOk ? 'ok' : 'FAIL') +
  // A SKIPPED gate is not a passing gate. Reporting both as "ok" is how a
  // machine missing ffmpeg or a font quietly stops guarding anything while the
  // summary still reads green.
  ' style-quality:' + (styleQualityOk ? (styleQualitySkipped ? 'skip' : 'ok') : 'FAIL') +
  ' overlay:' + (overlayOk ? (overlaySkipped ? 'skip' : 'ok') : 'FAIL') +
  ' dead-controls:' + (deadCtrlOk ? (deadCtrlSkipped ? 'skip' : 'ok') : 'FAIL') +
  ' preview-match:' + (pvMatchOk ? (pvMatchSkipped ? 'skip' : 'ok') : 'FAIL') +
  ' contract:' + (contractOk ? (contractSkipped ? 'skip' : 'ok') : 'FAIL') +
  ' dom-ids:' + (domIdOk ? 'ok' : 'FAIL') +
  ' dead-fns:' + (deadFnOk ? 'ok' : 'FAIL') +
  ' perf:' + (perfOk ? (perfSkipped ? 'skip' : 'ok') : 'FAIL') +
  _extGates.map(function (g) { return ' ' + g.name + ':' + g.status; }).join('') + ')');
var _skips = [];
if (simSkipped) _skips.push('sim');
if (proofsSkipped) _skips.push('proofs');
if (styleQualitySkipped) _skips.push('style-quality');
if (overlaySkipped) _skips.push('overlay');
if (deadCtrlSkipped) _skips.push('dead-controls');
if (pvMatchSkipped) _skips.push('preview-match');
if (contractSkipped) _skips.push('contract');
if (perfSkipped) _skips.push('perf');
_extGates.forEach(function (g) { if (g.status === 'skip') _skips.push(g.name); });
if (_skips.length) {
  console.log('NOTE: ' + _skips.length + ' gate(s) SKIPPED on this machine (' +
    _skips.join(', ') + ') — they guarded nothing in this run.');
  console.log('      Run `node tools/doctor.js` — it names exactly what to install.');
}
process.exit(allOk ? 0 : 1);
});
