// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The text of a PDF, read on the device with pdf.js (Mozilla), so it can be
// attached to a message like a text file and every model can read it. Only
// the text is read: no scripts in the PDF run, and nothing is drawn.
// Bundled into vendor/pdf-text.js (scripts/build-pdf-text.mjs), which the app
// loads only when a PDF is attached (renderer/attach-files.js).

/**
 * @param pdfjs   the pdf.js module
 * @param data    the PDF's bytes (Uint8Array)
 * @returns { text, pages, read }: the text (with "--- Page N ---" before each
 *          page of a longer PDF), how many pages it has, and how many were read
 *          (reading stops once there's more than maxChars of text).
 * Throws an Error whose code is 'password' (it needs one) or 'damaged'.
 */
export async function pdfText(pdfjs, data, { maxChars = 150000, maxPages = 2000 } = {}) {
  const task = pdfjs.getDocument({
    data: data.slice(),   // pdf.js may take over the buffer: give it a copy
    isEvalSupported: false,   // never turn anything in the PDF into code
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy();
    const password = err && err.name === 'PasswordException';
    throw Object.assign(new Error(password ? 'The PDF needs a password.' : 'The PDF couldn\'t be read.'), { code: password ? 'password' : 'damaged' });
  }
  try {
    const parts = [];
    let length = 0;
    let read = 0;
    const last = Math.min(doc.numPages, maxPages);
    for (let p = 1; p <= last && length <= maxChars; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let s = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        s += item.str;
        if (item.hasEOL) s += '\n';
      }
      page.cleanup();
      read = p;
      s = s.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (!s) continue;
      const block = doc.numPages > 1 ? `--- Page ${p} ---\n${s}` : s;
      parts.push(block);
      length += block.length + 2;
    }
    return { text: parts.join('\n\n'), pages: doc.numPages, read };
  } finally {
    await task.destroy();
  }
}
