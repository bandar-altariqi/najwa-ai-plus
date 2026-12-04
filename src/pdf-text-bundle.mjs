// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// What goes into vendor/pdf-text.js (scripts/build-pdf-text.mjs): pdf.js and
// its worker, run on the page itself (no worker file to load, which the
// desktop app's file:// page and the phone's page would both have to allow),
// and window.PdfText.read(bytes, { maxChars }) for renderer/attach-files.js.

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { pdfText } from './pdf-text.mjs';

globalThis.pdfjsWorker = worker;
globalThis.PdfText = { read: (bytes, opts) => pdfText(pdfjs, bytes, opts) };
