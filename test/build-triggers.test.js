// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Najwa AI Plus: only the Android app builds by itself on a push to main, and
// only when the app changed (from Najwa AI 4f03cab): pushes that change only
// the website, docs, store pictures or the README build nothing, nor ones
// only for the iPhone or the computer. The computer and iPhone apps build
// when started by hand (or for a version tag), as Plus releases them.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const wf = (name) => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name), 'utf8');
// The paths-ignore list under the push trigger.
function ignored(text) {
  const at = text.indexOf('\n  push:\n');
  assert.ok(at >= 0, 'push trigger');
  const rest = text.slice(at + 9);
  const block = rest.slice(0, rest.search(/\n  [a-z_]+:\n|\njobs:/));
  return [...block.matchAll(/^\s+- '([^']+)'$/gm)].map((m) => m[1]);
}

test('android.yml: no build when only files outside the Android app changed', () => {
  const list = ignored(wf('android.yml'));
  for (const p of ['site/**', 'docs/**', 'fastlane/**', 'README.md', 'PRIVACY.md', 'ios/**', 'main.js', 'preload.js']) assert.ok(list.includes(p), `skips ${p}`);
  // The notices ship inside the app, so changing them is a change to the app.
  assert.ok(!list.some((p) => p.includes('*.md') || p === 'THIRD-PARTY-NOTICES.md'));
  assert.ok(!list.some((p) => /^(src|renderer|mobile|native|android)\//.test(p)), 'builds for the app\'s code');
});

test('the computer and iPhone apps build only when started (or for a version tag)', () => {
  for (const file of ['build.yml', 'ios.yml']) {
    const on = wf(file).split('\njobs:')[0];
    assert.match(on, /workflow_dispatch:/, file);
    assert.doesNotMatch(on, /branches:/, `${file} doesn't build on every push`);
  }
});
