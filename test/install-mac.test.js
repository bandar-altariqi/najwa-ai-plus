// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The one-line Mac installer (scripts/install-mac.sh) and the app clearing
// the "downloaded from the internet" mark on itself (src/desktop-updater.js
// clearQuarantine). The installer runs here with stand-ins for the Mac's own
// commands (hdiutil, ditto, xattr, osascript…): it must check the download
// against the release, replace the app, take the mark off and open it, and
// keep the old app when anything goes wrong.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { clearQuarantine } = require('../src/desktop-updater');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'install-mac.sh');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-mac-'));

// A Mac, as far as the script can tell.
function fakeMac({ arch = 'arm64', dmg = 'new app', shaOf = dmg } = {}) {
  const dir = tmp();
  const bin = path.join(dir, 'bin');
  const release = path.join(dir, 'release');
  const apps = path.join(dir, 'Applications');
  const log = path.join(dir, 'log.txt');
  fs.mkdirSync(bin);
  fs.mkdirSync(release);
  fs.mkdirSync(apps);
  const file = arch === 'arm64' ? 'Najwa-AI-Plus-macOS-AppleSilicon.dmg' : 'Najwa-AI-Plus-macOS-Intel.dmg';
  fs.writeFileSync(path.join(release, file), dmg);
  fs.writeFileSync(path.join(release, 'version.json'), JSON.stringify({ version: '1.0.48', files: { [file]: { sha256: crypto.createHash('sha256').update(shaOf).digest('hex') } } }));
  const sh = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  sh('uname', `[ "$1" = "-s" ] && echo Darwin || echo ${arch}`);
  // curl URL -o FILE: from the release folder.
  sh('curl', `out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; http*) url="$1";; esac; shift; done
cp "${release}/$(basename "$url")" "$out"`);
  sh('osascript', `[ "$1" = "-l" ] || { echo "quit $*" >> "${log}"; exit 0; }
node -e 'const m = JSON.parse(process.argv[1]); const k = process.argv[2]; process.stdout.write(String(k === "version" ? m.version : ((m.files[k] || {}).sha256 || "")))' "$5" "$6"`);
  // (Not sha256sum: Macs don't have it, and the tests also run on one.)
  sh('shasum', `node -e 'const f = process.argv[1]; process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(f)).digest("hex") + "  " + f + "\\n")' "$3"`);
  sh('pgrep', 'exit 1');
  sh('hdiutil', `if [ "$1" = "attach" ]; then mnt=""; img=""; while [ $# -gt 0 ]; do case "$1" in -mountpoint) mnt="$2"; shift;; *.dmg) img="$1";; esac; shift; done
mkdir -p "$mnt/Najwa AI Plus.app/Contents"; cp "$img" "$mnt/Najwa AI Plus.app/Contents/what"; fi; exit 0`);
  sh('ditto', 'cp -R "$1" "$2"');
  sh('xattr', `echo "xattr $*" >> "${log}"`);
  sh('open', `echo "open $*" >> "${log}"`);
  const run = () => spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NAJWA_RELEASE: 'https://example.invalid/desktop-latest', NAJWA_APPS: apps }
  });
  const target = path.join(apps, 'Najwa AI Plus.app');
  return { run, target, log: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''), apps };
}

test('the Mac installer: checks the download, replaces the app, takes the mark off, opens it', () => {
  const mac = fakeMac({ arch: 'arm64', dmg: 'Apple Silicon build' });
  fs.mkdirSync(path.join(mac.target, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(mac.target, 'Contents', 'what'), 'old app');
  const r = mac.run();
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Najwa AI Plus 1\.0\.48 is installed/, r.stderr);
  assert.strictEqual(fs.readFileSync(path.join(mac.target, 'Contents', 'what'), 'utf8'), 'Apple Silicon build');
  assert.ok(!fs.existsSync(`${mac.target}.old`));
  assert.match(mac.log(), new RegExp(`xattr -dr com\\.apple\\.quarantine ${mac.target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(mac.log(), /open .*Najwa AI Plus\.app/);
  // An Intel Mac gets the Intel build.
  const intel = fakeMac({ arch: 'x86_64', dmg: 'Intel build' });
  assert.strictEqual(intel.run().status, 0);
  assert.strictEqual(fs.readFileSync(path.join(intel.target, 'Contents', 'what'), 'utf8'), 'Intel build');
});

test('a download that doesn\'t match the release isn\'t installed, and the old app stays', () => {
  const mac = fakeMac({ dmg: 'tampered', shaOf: 'the real build' });
  fs.mkdirSync(path.join(mac.target, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(mac.target, 'Contents', 'what'), 'old app');
  const r = mac.run();
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /doesn't match the release/);
  // The failure is reported as one (not hidden by the cleanup at exit).
  assert.notStrictEqual(r.status, 0);
  assert.strictEqual(fs.readFileSync(path.join(mac.target, 'Contents', 'what'), 'utf8'), 'old app');
  assert.doesNotMatch(mac.log(), /open /);
});

test('the app takes the mark off itself on a Mac (not from a disk image), and only there', () => {
  const calls = [];
  const execFileImpl = (cmd, args) => calls.push([cmd, ...args]);
  assert.strictEqual(clearQuarantine({ platform: 'darwin', execPath: '/Applications/Najwa AI Plus.app/Contents/MacOS/Najwa AI Plus', execFileImpl }), true);
  assert.deepStrictEqual(calls[0], ['/usr/bin/xattr', '-dr', 'com.apple.quarantine', '/Applications/Najwa AI Plus.app']);
  assert.strictEqual(clearQuarantine({ platform: 'darwin', execPath: '/Volumes/Najwa AI Plus/Najwa AI Plus.app/Contents/MacOS/Najwa AI Plus', execFileImpl }), false);
  assert.strictEqual(clearQuarantine({ platform: 'win32', execPath: 'C:\\x\\Najwa AI Plus.exe', execFileImpl }), false);
  assert.strictEqual(calls.length, 1);
  assert.match(read('main.js'), /if \(app\.isPackaged\) desktopUpdater\.clearQuarantine\(\);/);
  // The updater does it after an update too.
  assert.match(read('src/desktop-updater.js'), /xattr -dr com\.apple\.quarantine \$\{q\(target\)\}/);
});

test('published with every desktop release, and in the README', () => {
  assert.match(read('.github/workflows/build.yml'), /cp scripts\/install-mac\.sh out\/Najwa-AI-Plus-install-mac\.sh/);
  assert.match(read('README.md'), /curl -fsSL https:\/\/github\.com\/bandar-altariqi\/najwa-ai-plus\/releases\/download\/desktop-latest\/Najwa-AI-Plus-install-mac\.sh \| bash/);
  assert.ok(fs.statSync(SCRIPT).mode & 0o100, 'executable');
});

test('no $NAME right before a non-ASCII character (macOS bash 3.2 reads it as part of the name)', () => {
  // "Installing in $APPS…" stopped the install on a Mac: "APPS…: unbound variable".
  const bad = read('scripts/install-mac.sh').split('\n').filter((l) => /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/.test(l));
  assert.deepStrictEqual(bad, []);
});
