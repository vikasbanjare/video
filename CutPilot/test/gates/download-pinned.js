/*
 * download-pinned.js — a program Pulse downloads and then runs is kept only
 * if it is exactly the file Pulse expects.
 *
 *   A. resumableDownload with a sha256 keeps the right file;
 *   B. a file with other bytes (same size) is thrown away, nothing is left
 *      behind, and the reason names the SHA-256;
 *   C. the uv installer (Studio restore, Pro key) comes from one fixed
 *      release, never "latest", and every archive it can pick has a
 *      well-formed SHA-256.
 *   D. code Pulse fetches from GitHub and runs (CorridorKey, SAM 2) is one
 *      fixed commit, never a moving branch — CorridorKey's was "main", a
 *      branch that does not exist, so every new Pro key set-up hit a 404.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const L = require('./overlay-lib.cjs');

let failed = 0;
const ok = (m) => console.log('  ✓ ' + m);
const bad = (m, d) => { failed++; console.log('  ✗ ' + m + (d ? '\n      ' + d : '')); };
const BYTES = 1500000;

(async () => {
  console.log('🔒 Pinned downloads');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-pin-'));
  const env = { tmpdir: path.join(root, 'tmp'), homedir: path.join(root, 'home'), platform: 'darwin' };
  fs.mkdirSync(env.tmpdir, { recursive: true }); fs.mkdirSync(env.homedir, { recursive: true });
  const good = path.join(root, 'good.bin'), evil = path.join(root, 'evil.bin');
  const G = Buffer.alloc(BYTES, 7), E = Buffer.from(G); E[E.length - 1] = 8;
  fs.writeFileSync(good, G); fs.writeFileSync(evil, E);
  const SHA = crypto.createHash('sha256').update(G).digest('hex');
  const src = path.join(root, 'src');
  // the fake GitHub: serves whichever file `src` names
  const curl = path.join(root, 'curl');
  fs.writeFileSync(curl, '#!/bin/sh\nout=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; *) shift;; esac; done\ncat "$(cat ' + JSON.stringify(src) + ')" > "$out"\n');
  fs.chmodSync(curl, 0o755);
  const open = path.join(root, 'open');
  fs.writeFileSync(open, '#!/bin/sh\nexit 0\n'); fs.chmodSync(open, 0o755);

  const P = await L.launchPanel({ env });
  if (P.skip) { console.log('  ? ' + P.skip + ' — skipped'); process.exit(2); }
  P.bridge.state.alias = { curl: curl, open: open };
  P.bridge.state.crypto = true;
  const dest = path.join(env.homedir, '.cutpilot', 'thing.bin');
  async function get(file) {
    fs.writeFileSync(src, file);
    try { fs.unlinkSync(dest); } catch (e) {}
    return P.page.evaluate(async ([d, sha]) => {
      window.__asrWaitScale = 0.01;
      try { const f = await window.CPKit.resumableDownload('https://github.com/x/y/releases/download/1.0/thing', d, { what: 'the thing', minBytes: 1e6, sha256: sha }); return { ok: f }; }
      catch (e) { return { error: e.message }; }
    }, [dest, SHA]);
  }
  try {
    let r = await get(good);
    (r.ok && fs.existsSync(dest) && fs.readFileSync(dest).equals(G) ? ok : bad)('A. the expected file is kept', JSON.stringify(r));
    r = await get(evil);
    (r.error && /SHA-256/.test(r.error) && !fs.existsSync(dest) && !fs.existsSync(dest + '.part') ? ok : bad)(
      'B. a file with other bytes is thrown away, nothing left behind (' + String(r.error || '').slice(0, 80) + '…)', JSON.stringify(r));
    const uv = await P.page.evaluate(() => ({ pins: window.CPStudioRestore && window.CPStudioRestore.UV_PINS, base: window.CPStudioRestore && window.CPStudioRestore.UV_BASE }));
    const names = ['uv-aarch64-apple-darwin.tar.gz', 'uv-x86_64-apple-darwin.tar.gz', 'uv-x86_64-pc-windows-msvc.zip'];
    (uv.base && /\/releases\/download\/\d+\.\d+\.\d+\/$/.test(uv.base) && !/latest/.test(uv.base) &&
     names.every(n => uv.pins && /^[0-9a-f]{64}$/.test(uv.pins[n])) ? ok : bad)('C. uv comes from one fixed release (' + uv.base + ') with a SHA-256 for every archive', JSON.stringify(uv));
    const studio = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'studio.js'), 'utf8');
    (!/astral-sh\/uv\/releases\/latest/.test(studio) ? ok : bad)('C. no "latest" uv download is left in Studio sound');
    const js = fs.readdirSync(path.join(__dirname, '..', '..', 'js')).filter(f => /\.js$/.test(f))
      .map(f => [f, fs.readFileSync(path.join(__dirname, '..', '..', 'js', f), 'utf8')]);
    const moving = [];
    js.forEach(([f, t]) => { (t.match(/https:\/\/github\.com\/[^'"\s]*(?:refs\/heads\/|releases\/latest\/)[^'"\s]*/g) || []).forEach(u => moving.push(f + ': ' + u)); });
    (!moving.length ? ok : bad)('D. nothing is fetched from a moving GitHub branch or "latest" release', moving.join('\n      '));
    const gs = js.find(([f]) => f === 'greenscreen.js')[1];
    (/CK_COMMIT = '[0-9a-f]{40}'/.test(gs) && /CorridorKey2\.0-' \+ CK_COMMIT/.test(gs) ? ok : bad)('D. CorridorKey is one commit, and its unpacked folder is looked for under that commit\'s name');
  } finally { await P.close(); }
  if (failed) { console.log('PINNED DOWNLOADS: ' + failed + ' failed'); process.exit(1); }
  console.log('PINNED DOWNLOADS: only the expected programs are kept ✓');
})().catch(e => { console.log('  ✗ harness ran without throwing\n      ' + (e && e.stack)); process.exit(1); });
