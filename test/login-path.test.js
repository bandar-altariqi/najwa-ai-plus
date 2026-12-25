// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { loadLoginPath, mergePaths } = require('../src/login-path');

test('the login shell PATH comes first, without repeats', () => {
  assert.strictEqual(mergePaths('/home/u/.nvm/bin:/usr/bin', '/usr/bin:/bin'), '/home/u/.nvm/bin:/usr/bin:/bin');
});

test('reads the PATH from the login shell, ignoring what .bashrc prints', async () => {
  const env = { SHELL: '/bin/bash', PATH: '/usr/bin:/bin' };
  let asked;
  const run = (cmd, args, opts, cb) => { asked = [cmd, args[0]]; cb(null, 'Welcome!\n__NAJWA_PATH__/home/u/.nvm/versions/node/v22/bin:/usr/bin__NAJWA_PATH__'); };
  assert.strictEqual(await loadLoginPath({ env, platform: 'linux', run }), true);
  assert.deepStrictEqual(asked, ['/bin/bash', '-ilc']);
  assert.strictEqual(env.PATH, '/home/u/.nvm/versions/node/v22/bin:/usr/bin:/bin');
});

test('leaves PATH alone when the shell fails, and on Windows', async () => {
  const env = { SHELL: '/bin/zsh', PATH: '/usr/bin' };
  assert.strictEqual(await loadLoginPath({ env, platform: 'linux', run: (c, a, o, cb) => cb(new Error('timeout'), '') }), false);
  assert.strictEqual(await loadLoginPath({ env, platform: 'win32', run: () => assert.fail('no shell on Windows') }), false);
  assert.strictEqual(env.PATH, '/usr/bin');
});

test('the desktop app loads it at start', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /loadLoginPath\(\)/);
  assert.match(main, /waitForPath\(stdioTransport/);
});

test('works with a real shell', { skip: process.platform === 'win32' }, async () => {
  const env = { SHELL: '/bin/sh', PATH: '/nonexistent-najwa' };
  await loadLoginPath({ env });
  assert.match(env.PATH, /\/nonexistent-najwa/);
});
