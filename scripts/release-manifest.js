// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Writes a release's version.json, which the app reads to offer an update
// (src/updates.js): the version, each file's SHA-256 and size, and what's new
// (the commits since the release's previous version.json).
//
//   node scripts/release-manifest.js --version 1.0.57 --dir out [--prev old.json] [--merge]
//
// With --merge (the desktop release, where each platform publishes as soon as
// it's built): the previous files are kept, each file has its own version,
// and the top `version` is the oldest of them, so an app that only reads
// that one (before per-file versions) is offered an update only once every
// platform has it; `latest` is the newest.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
});

// Its output, or null when it fails.
const git = (...args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

// The commits a commit undoes: "This reverts commit <sha>" (git revert), or
// "Reverts <sha> and <sha>" in its message.
const revertedBy = (body) => String(body || '').split('\n')
  .filter((line) => /\brevert(s|ed|ing)?\b/i.test(line))
  .flatMap((line) => line.match(/\b[0-9a-f]{7,40}\b/g) || []);

/**
 * What's new from commits, newest first: [{ sha, subject, body }]. A change
 * that was undone in the same release isn't news: both it and the commit
 * that undid it are left out.
 */
function notesOf(commits) {
  const shas = commits.map((c) => c.sha);
  const inRange = (short) => shas.some((sha) => sha.startsWith(short));
  const undone = new Set();
  for (const c of commits) {
    const targets = revertedBy(c.body);
    if (!targets.length || !targets.every(inRange)) continue;
    undone.add(c.sha);
    for (const t of targets) for (const sha of shas) if (sha.startsWith(t)) undone.add(sha);
  }
  return commits.filter((c) => !undone.has(c.sha)).map((c) => c.subject.trim()).filter(Boolean).slice(0, 12);
}

// What's new: commit subjects since the previous release (newest first), or
// the last commit's when there isn't one to compare with.
function notesSince(prevSha) {
  const ok = /^[0-9a-f]{7,40}$/.test(prevSha || '') && git('cat-file', '-e', `${prevSha}^{commit}`) === '' && git('merge-base', '--is-ancestor', prevSha, 'HEAD') === '';
  if (!ok) return (git('log', '-1', '--format=%s') || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const out = git('log', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', `${prevSha}..HEAD`) || '';
  const commits = out.split('\x1e').map((r) => r.replace(/^\n+/, '')).filter(Boolean).map((r) => {
    const [sha, subject, body] = r.split('\x1f');
    return { sha, subject: subject || '', body: body || '' };
  });
  return notesOf(commits);
}

// Whether version a is newer than b ("1.0.62" > "1.0.61").
function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

module.exports = { notesOf, newer };

async function main() {
  const version = arg('version');
  const dir = arg('dir');
  if (!/^\d+(\.\d+){1,3}$/.test(version || '') || !dir) {
    console.error('Usage: node scripts/release-manifest.js --version 1.0.57 --dir out [--prev old.json]');
    process.exit(2);
  }
  let prev = null;
  try {
    prev = arg('prev') ? JSON.parse(fs.readFileSync(arg('prev'), 'utf8')) : null;
  } catch {
    prev = null;
  }
  const merge = process.argv.includes('--merge');
  const files = {};
  if (merge && prev && prev.files && typeof prev.files === 'object') {
    for (const [name, f] of Object.entries(prev.files)) files[name] = { ...f, version: f.version || prev.version };
  }
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (name === 'version.json' || !fs.statSync(full).isFile()) continue;
    files[name] = { sha256: await sha256(full), size: fs.statSync(full).size, ...(merge ? { version } : {}) };
  }
  const sha = git('rev-parse', 'HEAD') || process.env.GITHUB_SHA || '';
  // Another platform of the same build published first: same what's new.
  const notes = merge && prev && prev.sha === sha && Array.isArray(prev.notes) ? prev.notes : notesSince(prev && prev.sha);
  const versions = Object.entries(files).filter(([name]) => !name.endsWith('.sh')).map(([, f]) => f.version).filter(Boolean);
  const top = merge && versions.length ? versions.reduce((a, b) => (newer(a, b) ? b : a)) : version;
  const latest = merge && versions.length ? versions.reduce((a, b) => (newer(b, a) ? b : a)) : version;
  const manifest = { version: top, ...(merge ? { latest } : {}), sha, date: new Date().toISOString(), notes, files };
  fs.writeFileSync(path.join(dir, 'version.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify(manifest, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
