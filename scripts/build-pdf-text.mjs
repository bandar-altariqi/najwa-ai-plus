// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Builds vendor/pdf-text.js: pdf.js (Mozilla, Apache-2.0) and src/pdf-text.mjs
// in one file the app loads only when a PDF is attached. pdf.js is only needed
// here, at build time, so the desktop app doesn't carry the whole package.
//
//   node scripts/build-pdf-text.mjs            (renderer/vendor/, for the desktop app)
//   imported by build-web.mjs                   (www/vendor/, for the phones)

import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildPdfText(outfile = path.join(root, 'renderer', 'vendor', 'pdf-text.js')) {
  await build({
    entryPoints: [path.join(root, 'src', 'pdf-text-bundle.mjs')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome100', 'safari16'],
    minify: true,
    sourcemap: false,
    legalComments: 'eof',
    // pdf.js's own notice (its header isn't kept by the minifier).
    banner: {
      js: [
        '/*! Najwa AI — PDF text reader (src/pdf-text.mjs). See THIRD-PARTY-NOTICES.md.',
        ' * Includes PDF.js (pdfjs-dist): Copyright 2024 Mozilla Foundation.',
        ' * Licensed under the Apache License, Version 2.0 (the "License"); you may not use',
        ' * this file except in compliance with the License. You may obtain a copy of the',
        ' * License at http://www.apache.org/licenses/LICENSE-2.0',
        ' * Unless required by applicable law or agreed to in writing, software distributed',
        ' * under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR',
        ' * CONDITIONS OF ANY KIND, either express or implied. See the License for the',
        ' * specific language governing permissions and limitations under the License. */'
      ].join('\n')
    },
    // pdf.js checks for Node.js and for a worker file; neither applies here.
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error'
  });
  return outfile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await buildPdfText(process.argv[2]);
  console.log(`Built ${path.relative(root, out)}`);
}
