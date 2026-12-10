// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Najwa AI Plus is its own app on every platform: it must never take Najwa
// AI's app ID, or a build would install over Najwa AI (or reach its store
// listings).
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PLUS = 'com.bandaraltariqi.najwa.plus';

test('Plus has its own app ID and name everywhere', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.strictEqual(pkg.build.appId, PLUS);
  const cap = JSON.parse(read('capacitor.config.json'));
  assert.strictEqual(cap.appId, PLUS);
  assert.strictEqual(cap.appName, 'Najwa AI Plus');
  assert.match(read('android/app/build.gradle'), new RegExp(`applicationId "${PLUS.replace(/\./g, '\\.')}"`));
  const strings = read('android/app/src/main/res/values/strings.xml');
  assert.match(strings, /name="app_name">Najwa AI Plus</);
  assert.match(strings, new RegExp(`name="package_name">${PLUS}<`));
  const ids = [...read('ios/App/App.xcodeproj/project.pbxproj').matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.strictEqual(id, PLUS);
  assert.match(read('ios/App/App/Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>Najwa AI Plus<\/string>/);
});

test('no workflow uploads to an app store', () => {
  const dir = path.join(ROOT, '.github/workflows');
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(text, /play-upload|androidpublisher|PLAY_SERVICE_ACCOUNT|altool|upload-app|testflight/i, `${f} must not upload to Google Play or the App Store`);
  }
});

test('the phone build finds what it changes in the page', () => {
  // scripts/build-web.mjs edits renderer/index.html by exact text; a renamed
  // title once broke the phone build.
  const page = read('renderer/index.html');
  for (const m of read('scripts/build-web.mjs').matchAll(/^replace\('([^']+)'/gm)) {
    assert.ok(page.includes(m[1].replace(/\\n/g, '\n')), `renderer/index.html has no ${m[1]}`);
  }
});

test('the README links to Plus\'s own downloads, never Najwa AI\'s', () => {
  const readme = read('README.md');
  const downloads = [...readme.matchAll(/https:\/\/github\.com\/[^/\s)]+\/[^/\s)]+\/releases\/download\/[^\s)]+/g)].map((m) => m[0]);
  assert.ok(downloads.length >= 6);
  for (const url of downloads) {
    assert.match(url, /^https:\/\/github\.com\/bandar-altariqi\/najwa-ai-plus\/releases\/download\//, url);
    assert.match(url, /Najwa-AI-Plus-/, url);
  }
  // The workflows publish the files those links name.
  const workflows = ['build.yml', 'android.yml', 'ios.yml'].map((f) => read(`.github/workflows/${f}`)).join('\n');
  for (const url of downloads) assert.ok(workflows.includes(url.split('/').pop()), `no workflow publishes ${url.split('/').pop()}`);
});

test('the icon: Najwa AI\'s bubble with the N cut out, on Plus\'s violet, with PLUS under it', () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), 'utf8');
  assert.match(svg, /<mask id="cut"[\s\S]*d="M192 312V172L320 312V172"/, 'the N is cut out of the bubble');
  assert.match(svg, /stop-color="#58449a"/, 'on violet, not Najwa AI\'s navy');
  assert.doesNotMatch(svg, /#34507f|#22355c|#172540/);
  assert.match(svg, /stroke="url\(#rose\)" stroke-width="13"/, 'PLUS under the bubble');
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  // The sidebar shows the same logo, PLUS and all (scripts/make-icons.js writes it).
  const brand = html.match(/<svg class="brand-mark"[^]*?<\/svg>/)[0];
  assert.match(brand, /stop-color="#58449a"[^]*mask="url\(#bm-cut\)"[^]*stroke="url\(#bm-rose\)" stroke-width="13"/);
  assert.doesNotMatch(brand, /url\(#(?!bm-)/, 'its ids are its own');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'values', 'ic_launcher_background.xml'), 'utf8'), /#36296a/);
});
