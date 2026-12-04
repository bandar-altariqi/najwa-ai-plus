// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Attaching a PDF: its text is read on the device with pdf.js
// (src/pdf-text.mjs, bundled into vendor/pdf-text.js) and attached like a
// text file (renderer/attach-files.js). The in-browser check
// (scripts/ui-check/run.js) attaches one in the real app.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AttachFiles = require('../renderer/attach-files.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// A small PDF written by hand: one page per string, in Helvetica.
function makePdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const font = 3 + pages.length * 2;
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((lines, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    const s = `BT /F1 12 Tf 14 TL 20 250 Td ${[].concat(lines).map((l) => `(${l}) Tj T*`).join(' ')} ET`;
    objs.push(`<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n';
  const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const loadReader = async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const { pdfText } = await import('../src/pdf-text.mjs');
  return (bytes, opts) => pdfText(pdfjs, bytes, opts);
};

test('a PDF\'s text is read, page by page, and reading stops when there\'s enough', async () => {
  const readPdf = await loadReader();
  const one = await readPdf(makePdf([['Supplier Compliance Statement', 'CloudPick agrees to the terms.']]));
  assert.deepStrictEqual(one, { text: 'Supplier Compliance Statement\nCloudPick agrees to the terms.', pages: 1, read: 1 });
  const three = await readPdf(makePdf(['First page', 'Second page', 'Third page']));
  assert.strictEqual(three.text, '--- Page 1 ---\nFirst page\n\n--- Page 2 ---\nSecond page\n\n--- Page 3 ---\nThird page');
  const some = await readPdf(makePdf(['First page', 'Second page', 'Third page']), { maxChars: 10 });
  assert.ok(some.read < some.pages, JSON.stringify(some));
  await assert.rejects(readPdf(new Uint8Array([1, 2, 3, 4])), (err) => err.code === 'damaged');
});

test('attaching: a PDF goes to the reader; its errors say what to do', async () => {
  const file = (name, bytes, type = '') => new File([bytes], name, { type });
  const pdf = makePdf(['Hello']);
  assert.ok(AttachFiles.isPdf(file('a.pdf', pdf)));
  assert.ok(AttachFiles.isPdf(file('scan', pdf), pdf.subarray(0, 5)));   // no name or type, but %PDF-
  assert.ok(!AttachFiles.isPdf(file('a.txt', 'hi'), new TextEncoder().encode('hi')));

  const readPdf = await loadReader();
  const ok = await AttachFiles.readFile(file('Attachment6-Supplier-Compliance-Statement-CloudPick.pdf', makePdf(['Hello', 'World']), 'application/pdf'), { readPdf });
  assert.deepStrictEqual(ok.file, { name: 'Attachment6-Supplier-Compliance-Statement-CloudPick.pdf', size: ok.file.size, text: '--- Page 1 ---\nHello\n\n--- Page 2 ---\nWorld', pages: 2 });
  // Text files still go the old way.
  assert.strictEqual((await AttachFiles.readFile(file('n.md', '# hi'), { readPdf })).file.text, '# hi');

  const failing = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  assert.match((await AttachFiles.readFile(file('x.pdf', pdf), { readPdf: failing('password') })).error, /x\.pdf is password-protected/);
  assert.match((await AttachFiles.readFile(file('x.pdf', pdf), { readPdf: failing('damaged') })).error, /Couldn't read x\.pdf: it may be damaged/);
  assert.match((await AttachFiles.readFile(file('scan.pdf', pdf), { readPdf: async () => ({ text: '  ', pages: 3, read: 3 }) })).error, /no text to read: it may be a scanned document/);
  // Only part of a long PDF: marked as cut, like a long text file.
  const part = await AttachFiles.readFile(file('long.pdf', pdf), { readPdf: async () => ({ text: 'x', pages: 500, read: 40 }) });
  assert.strictEqual(part.file.cut, true);
  assert.match((await AttachFiles.readFile({ name: 'huge.pdf', type: 'application/pdf', size: AttachFiles.MAX_PDF_BYTES + 1, slice: () => new Blob([pdf]) }, { readPdf })).error, /too big to attach/);
});

test('the reader is built into vendor/pdf-text.js, with pdf.js\'s notice, for the computer and the phones', async () => {
  const { buildPdfText } = await import('../scripts/build-pdf-text.mjs');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-pdf-')), 'pdf-text.js');
  await buildPdfText(out);
  const js = fs.readFileSync(out, 'utf8');
  assert.match(js, /^\/\*! Najwa AI — PDF text reader[\s\S]*Copyright 2024 Mozilla Foundation[\s\S]*Apache License, Version 2\.0/);
  assert.match(js, /globalThis\.PdfText=/);
  assert.match(js, /isEvalSupported:!1/);   // nothing in a PDF becomes code

  assert.match(read('scripts/build-web.mjs'), /await buildPdfText\(path\.join\(out, 'vendor', 'pdf-text\.js'\)\);/);
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.devDependencies['pdfjs-dist'] && !(pkg.dependencies || {})['pdfjs-dist'], 'pdf.js is only needed to build');
  assert.strictEqual(pkg.scripts.prestart, 'node scripts/build-pdf-text.mjs');
  const yml = read('.github/workflows/build.yml');
  assert.ok(yml.indexOf('node scripts/build-pdf-text.mjs') > 0 && yml.indexOf('node scripts/build-pdf-text.mjs') < yml.indexOf('npx electron-builder'));
  assert.match(read('.gitignore'), /^renderer\/vendor\/$/m);
  assert.match(read('renderer/attach-files.js'), /s\.src = 'vendor\/pdf-text\.js';/);
  assert.match(read('renderer/app.js'), /await AttachFiles\.readFile\(file\)/);
  assert.match(read('THIRD-PARTY-NOTICES.md'), /\[PDF\.js\]\(https:\/\/github\.com\/mozilla\/pdf\.js\)/);
});

test('a long message pops up as a rounded box, not a circle', () => {
  const css = read('renderer/styles.css');
  const toast = css.slice(css.indexOf('#toast {'), css.indexOf('}', css.indexOf('#toast {')));
  assert.doesNotMatch(toast, /border-radius: 999px/);
  assert.match(toast, /border-radius: 14px/);
  assert.match(toast, /max-width: min\(560px, calc\(100vw - 32px\)\)/);
});
