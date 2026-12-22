#!/usr/bin/env node
/*
 * ffmpeg-pins.js — the SHA-256 fingerprints of the ffmpeg engine files Pulse
 * installs (ffmpeg-static on GitHub).
 *
 *   node tools/ffmpeg-pins.js            check the pinned list against GitHub
 *   node tools/ffmpeg-pins.js b6.1.1     print a fresh FFMPEG_PINS block for
 *                                        that release, to paste into
 *                                        CutPilot/js/main.js when moving to it
 *
 * The one list lives in CutPilot/js/main.js (FFMPEG_PINS); the installers
 * read it from there through readPins(), so the build, both installers and
 * the in-app set-up always trust the same files.
 */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os'), crypto = require('crypto');

const NAMES = ['ffmpeg-darwin-arm64', 'ffmpeg-darwin-x64', 'ffmpeg-win32-x64', 'ffmpeg-linux-x64', 'ffmpeg-linux-arm64'];

/* { name: { size, sha256 } } from main.js's FFMPEG_PINS block, plus the
   release tag the panel downloads from. */
function readPins(mainJs) {
  const src = fs.readFileSync(mainJs, 'utf8');
  const block = /var FFMPEG_PINS = \{([\s\S]*?)\n\s*\};/.exec(src);
  if (!block) throw new Error('FFMPEG_PINS not found in ' + mainJs);
  const pins = {};
  const re = /'(ffmpeg-[a-z0-9-]+)':\s*\{\s*size:\s*(\d+),\s*sha256:\s*'([0-9a-f]{64})'\s*\}/g;
  let m;
  while ((m = re.exec(block[1]))) pins[m[1]] = { size: +m[2], sha256: m[3] };
  const tag = /ffmpeg-static\/releases\/download\/([^/']+)\//.exec(src);
  Object.defineProperty(pins, 'tag', { value: tag ? tag[1] : null, enumerable: false });
  return pins;
}

function fetchPin(tag, name, dir) {
  const f = path.join(dir, name);
  cp.execSync('curl -sSL --fail -o ' + JSON.stringify(f) + ' ' +
    JSON.stringify('https://github.com/eugeneware/ffmpeg-static/releases/download/' + tag + '/' + name), { stdio: 'inherit' });
  const pin = { size: fs.statSync(f).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') };
  fs.unlinkSync(f);
  return pin;
}

if (require.main === module) {
  const main = path.join(__dirname, '..', 'CutPilot', 'js', 'main.js');
  const pinned = readPins(main);
  const tag = process.argv[2] || pinned.tag;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffpins-'));
  let bad = 0;
  const lines = [];
  for (const n of NAMES) {
    process.stdout.write('  ' + n + ' … ');
    const p = fetchPin(tag, n, dir);
    const same = pinned[n] && pinned[n].sha256 === p.sha256 && pinned[n].size === p.size;
    if (!process.argv[2] && !same) bad++;
    console.log(p.size + ' ' + p.sha256 + (process.argv[2] ? '' : same ? '  ✓ matches the pin' : '  ✗ differs from the pin'));
    lines.push("    '" + n + "':" + ' '.repeat(Math.max(1, 21 - n.length)) + '{ size: ' + p.size + ", sha256: '" + p.sha256 + "' }");
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (process.argv[2]) {
    console.log('\nPaste into CutPilot/js/main.js (and move the download URL to ' + tag + '):\n  var FFMPEG_PINS = {\n' + lines.join(',\n') + '\n  };');
  } else if (bad) {
    console.log('FFMPEG PINS: ' + bad + ' file(s) on GitHub differ from the pinned fingerprints — do NOT ship until this is understood');
    process.exit(1);
  } else console.log('FFMPEG PINS: all ' + NAMES.length + ' engine files on GitHub (' + tag + ') match ✓');
}

module.exports = { readPins, NAMES };
