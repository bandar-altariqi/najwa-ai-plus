// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Mac builds signed with Plus's own certificate (scripts/mac-sign.js), so the
// keychain sees each update as the same app and stops asking for the password.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const afterSign = require('../scripts/mac-sign');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const ctx = (platform) => ({
  electronPlatformName: platform,
  appOutDir: '/out/mac-arm64',
  packager: { appInfo: { productFilename: 'Najwa AI Plus' } }
});

test('with the certificate: the app is signed with it, then checked', async () => {
  const calls = [];
  const done = await afterSign(ctx('darwin'), {
    env: { MAC_SIGN_IDENTITY: 'ABC123', MAC_SIGN_KEYCHAIN: '/tmp/k.keychain-db' },
    run: (cmd, args) => calls.push([cmd, ...args]),
    log: () => {}
  });
  assert.strictEqual(done, true);
  assert.deepStrictEqual(calls, [
    ['codesign', '--force', '--sign', 'ABC123', '--timestamp=none', '--keychain', '/tmp/k.keychain-db', '/out/mac-arm64/Najwa AI Plus.app'],
    ['codesign', '--verify', '--deep', '--strict', '/out/mac-arm64/Najwa AI Plus.app']
  ]);
});

test('without it, or not on a Mac: nothing changes (signed ad hoc, as before)', async () => {
  const calls = [];
  const run = (cmd, args) => calls.push([cmd, ...args]);
  assert.strictEqual(await afterSign(ctx('darwin'), { env: {}, run, log: () => {} }), false);
  assert.strictEqual(await afterSign(ctx('win32'), { env: { MAC_SIGN_IDENTITY: 'ABC123' }, run, log: () => {} }), false);
  assert.strictEqual(calls.length, 0);
});

test('the build uses it: hook in package.json, certificate step before electron-builder', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(pkg.build.afterSign, 'scripts/mac-sign.js');
  assert.strictEqual(pkg.build.mac.identity, '-');
  const wf = read('.github/workflows/build.yml');
  const step = wf.indexOf('- name: Mac signing certificate');
  assert.ok(step > 0 && step < wf.indexOf('npx electron-builder --publish never'));
  assert.match(wf, /MAC_SIGN_P12: \$\{\{ secrets\.MAC_SIGN_P12 \}\}/);
  assert.match(wf, /MAC_SIGN_IDENTITY=\$ID" >> "\$GITHUB_ENV"/);
  // The .p12 is removed once imported.
  assert.match(wf, /rm -f "\$RUNNER_TEMP\/plus-sign\.p12"/);
  assert.match(read('docs/MAC-SIGNING.md'), /CN = Najwa AI Plus Signing/);
});
