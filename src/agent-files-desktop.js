// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The computer's side of files an agent named in its reply (see
// renderer/agent-files.js): which paths may be opened, saved or sent to the
// phone, and reading them.
//
// A reply is written by a model, so a path in it is never trusted as it is.
// Only a regular file is served, in the home folder or the temporary folder,
// not in a hidden folder (like ~/.ssh or ~/.hermes, where keys live) or
// through a link out of them (except Hermes' own cache of what it made,
// ~/.hermes/cache/… and a profile's ~/.hermes/profiles/<name>/cache/…), of a
// kind in AgentFiles.KINDS (documents, spreadsheets, slides, PDFs, text,
// pictures), up to AgentFiles.MAX_BYTES.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { KINDS, MAX_BYTES, extOf } = require('../renderer/agent-files');

class FileRefused extends Error {
  constructor(message, code) {
    super(message);
    if (code) this.code = code;
  }
}

const ALLOWED_TEXT = 'Najwa AI only opens documents, spreadsheets, slides, PDFs, text files and pictures, up to 25 MB, in your home folder (not in hidden folders).';

// Hermes saves the pictures and documents it makes in its cache:
// ~/.hermes/cache/images/…, or a profile's ~/.hermes/profiles/<name>/cache/….
function hermesCache(parts) {
  if (parts[0] !== '.hermes') return 0;
  if (parts[1] === 'cache') return 2;
  if (parts[1] === 'profiles' && parts[2] && !parts[2].startsWith('.') && parts[3] === 'cache') return 4;
  return 0;
}

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * The file a reply named, checked: { path (the real one), name, size, mime }.
 * Throws FileRefused (with a message for the person) otherwise.
 * @param asked  the path as the reply wrote it ("/home/…", "~/…")
 */
function checkFile(asked, { home = os.homedir(), tmp = os.tmpdir() } = {}) {
  let p = String(asked || '').trim();
  if (p.startsWith('~/')) p = path.join(home, p.slice(2));
  if (!path.isAbsolute(p)) throw new FileRefused(ALLOWED_TEXT);
  // A path the reply wrote with %20 for spaces is the file with spaces.
  const candidates = [path.resolve(p)];
  if (/%[0-9A-Fa-f]{2}/.test(p)) {
    try { candidates.push(path.resolve(decodeURIComponent(p))); } catch { /* not encoded */ }
  }
  let real = null;
  for (const c of candidates) {
    try { real = fs.realpathSync(c); break; } catch { /* try the next */ }
  }
  if (!real) throw new FileRefused(`That file isn't on this computer anymore: ${path.basename(candidates[0])}`, 'missing');
  const roots = [home, tmp].map((r) => { try { return fs.realpathSync(r); } catch { return r; } });
  const base = roots.find((r) => inside(real, r));
  if (!base) throw new FileRefused(ALLOWED_TEXT);
  const parts = path.relative(base, real).split(path.sep);
  const skip = base === roots[0] ? hermesCache(parts) : 0;
  if (parts.slice(skip).some((part) => part.startsWith('.'))) throw new FileRefused(ALLOWED_TEXT);
  const ext = extOf(real);
  if (!KINDS[ext]) throw new FileRefused(ALLOWED_TEXT);
  const st = fs.statSync(real);
  if (!st.isFile()) throw new FileRefused(ALLOWED_TEXT);
  if (st.size > MAX_BYTES) throw new FileRefused(`${path.basename(real)} is bigger than 25 MB. Open it on the computer instead.`);
  return { path: real, name: path.basename(real), size: st.size, mime: KINDS[ext] };
}

/** A picture the reply named, to show in the chat: a data: URL. */
function readPicture(asked, opts) {
  const f = checkFile(asked, opts);
  if (!f.mime.startsWith('image/')) throw new FileRefused(ALLOWED_TEXT);
  return `data:${f.mime};base64,${fs.readFileSync(f.path).toString('base64')}`;
}

/** The checked file with its contents, for the phone: { name, size, mime, data (base64) }. */
function readFile(asked, opts) {
  const f = checkFile(asked, opts);
  return { name: f.name, size: f.size, mime: f.mime, data: fs.readFileSync(f.path).toString('base64') };
}

module.exports = { checkFile, readFile, readPicture, FileRefused, ALLOWED_TEXT };
