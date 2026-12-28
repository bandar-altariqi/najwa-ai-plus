// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Files an agent made on the computer, named in its reply (Hermes writes
// "/home/you/report.docx": its API can't send the file itself). The chat
// shows each as a file with Open and Save; the computer app reads it
// (src/agent-files-desktop.js), and the phone gets it through the computer
// (src/remote.js, op "file").
//
// Loaded by the page (window.AgentFiles) and by the computer app and tests (require).

(function (root) {
  'use strict';

  // The kinds of file offered: documents, spreadsheets, slides, PDFs, text
  // and pictures. Nothing that runs (scripts, programs) and no keys.
  const KINDS = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    odt: 'application/vnd.oasis.opendocument.text',
    rtf: 'application/rtf',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    csv: 'text/csv',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ppt: 'application/vnd.ms-powerpoint',
    odp: 'application/vnd.oasis.opendocument.presentation',
    pdf: 'application/pdf',
    txt: 'text/plain',
    md: 'text/markdown',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    zip: 'application/zip'
  };
  const MAX_BYTES = 25 * 1024 * 1024;
  const MAX_SHOWN = 8;

  const extOf = (p) => (/\.([A-Za-z0-9]+)$/.exec(String(p)) || [])[1]?.toLowerCase() || '';
  const nameOf = (p) => String(p).split('/').pop();
  // The folder a file is in, short: "~/reports" for /home/<you>/reports, and
  // only the last two folders of a deep one ("…/guides/rewritten").
  const folderOf = (p) => {
    const parts = String(p).replace(/^\/home\/[^/]+(?=\/)|^\/Users\/[^/]+(?=\/)/, '~').split('/').slice(0, -1);
    if (parts.length <= 1) return parts[0] === '~' ? '~' : '/';
    const shown = parts.length > 3 ? ['…', ...parts.slice(-2)] : parts;
    let text = shown.join('/');
    try { text = decodeURIComponent(text); } catch { /* not encoded */ }
    return text;
  };

  // An absolute path (or one in the home folder, ~/) ending in one of KINDS,
  // standing on its own: after a space, a quote, a backtick or a bracket, and
  // before one, the end, or a closing punctuation mark. Percent-encoded
  // spaces stay as they are (that's how they appear in the reply).
  const PATH = new RegExp(String.raw`(?:^|[\s\`'"(\[<«]|MEDIA:)((?:~/|/)[^\s\`'"<>()\[\]«»]*\.(?:` + Object.keys(KINDS).join('|') + String.raw`))(?=$|[\s\`'"<>)\]»,;:!?،.])`, 'gi');

  /** The file paths named in a reply's text, in order, without repeats. */
  function filePaths(text) {
    const out = [];
    // In a code block, only a path alone on its line: one inside a command
    // ("chmod 600 ~/key.txt") is an instruction, not a file that was made.
    const s = String(text || '').replace(/^\s*<think>[\s\S]*?(<\/think>|$)/, '')
      .replace(/```[^\n]*\n([\s\S]*?)(```|$)/g, (all, body) => body.split('\n').filter((l) => /^\s*\S+\s*$/.test(l)).join('\n'));
    for (const m of s.matchAll(PATH)) {
      // A shell pattern for several files ("~/ws-{sales,support}/SOUL.md") is
      // each of them; one with a wildcard (*, ?) names no file of its own.
      for (const p of expandBraces(m[1])) {
        if (/[*?{}]/.test(p) || !p.includes('/') || /\/\.\.?(\/|$)/.test(p) || p.startsWith('//')) continue;
        if (!out.includes(p)) out.push(p);
        if (out.length >= MAX_SHOWN) return out;
      }
    }
    return out;
  }

  // "a-{x,y}/b" -> ["a-x/b", "a-y/b"], nested ones too, at most MAX_SHOWN.
  function expandBraces(p) {
    const m = /^([^{}]*)\{([^{}]*,[^{}]*)\}(.*)$/.exec(p);
    if (!m) return [p];
    return m[2].split(',').filter(Boolean).slice(0, MAX_SHOWN).flatMap((x) => expandBraces(m[1] + x + m[3])).slice(0, MAX_SHOWN);
  }

  const api = { KINDS, MAX_BYTES, filePaths, extOf, nameOf, folderOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AgentFiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
