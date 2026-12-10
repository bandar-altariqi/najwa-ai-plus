// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Draws the Najwa AI Plus icon and writes the desktop icon, the website logos, and
// the Android and iOS launcher icons and splash screens.
//
// The mark (Najwa AI's, from 10 December 2026): a rose chat bubble, Najwa
// answering, with the N of Najwa cut out of it so the background shows
// through, and the word PLUS under it in the same rose. Plus is on deep
// violet where Najwa AI is on navy, so the two apps look apart side by side;
// the violet runs from a lighter top left to a deeper bottom right, with a
// soft light in the top corner and a fine edge, like Najwa AI's navy.
// build/icon.svg is the same artwork as a vector, for print and the web.
//
//   node scripts/make-icons.js      (needs the dev dependency @resvg/resvg-js)

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Resvg } = require('@resvg/resvg-js');

const root = path.resolve(__dirname, '..');
const VIOLET = ['#58449a', '#36296a', '#211846'];   // top left, middle, bottom right (Najwa AI: navy #34507f → #172540)
const VIOLET_FLAT = '#36296a';   // Android's adaptive icon background (one colour)
const ROSE = ['#f7b7a8', '#e07f86'];   // the bubble and PLUS (Najwa AI's rose)

// PLUS is drawn in round strokes (cap height 44), so no font is needed.
const PLUS_LETTERS = [
  ['M0 44V0H16a13 13 0 0 1 0 26H0', 29],
  ['M0 0V44H26', 26],
  ['M0 0V29a14 14 0 0 0 28 0V0', 28],
  ['M27 7C24 2 19 0 14 0C7 0 1 4 1 11C1 25 28 19 28 33C28 40 22 44 14 44C8 44 3 42 0 37', 28]
];
const plusWord = (top) => {
  const gap = 17;
  let x = 256 - (PLUS_LETTERS.reduce((n, [, w]) => n + w, 0) + gap * (PLUS_LETTERS.length - 1)) / 2;
  const letters = PLUS_LETTERS.map(([d, w]) => {
    const p = `<path transform="translate(${x} 0)" d="${d}"/>`;
    x += w + gap;
    return p;
  }).join('');
  return `<g transform="translate(0 ${top})" fill="none" stroke="url(#rose)" stroke-width="13" stroke-linecap="round" stroke-linejoin="round">${letters}</g>`;
};

// The mark in a 512×512 design space: Najwa AI's bubble with the N cut out
// (made a little smaller and moved up), then PLUS under it.
const N_PATH = 'M192 312V172L320 312V172';
const BUBBLE = 'M176 104H336A84 84 0 0 1 420 188V296A84 84 0 0 1 336 380H300L226 432V380H176A84 84 0 0 1 92 296V188A84 84 0 0 1 176 104Z';
const mark = () => `
  <defs>
    <linearGradient id="rose" gradientUnits="userSpaceOnUse" x1="92" y1="104" x2="420" y2="432"><stop offset="0" stop-color="${ROSE[0]}"/><stop offset="1" stop-color="${ROSE[1]}"/></linearGradient>
    <mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="#fff"/>
      <path fill="none" stroke="#000" stroke-width="44" stroke-linecap="round" stroke-linejoin="round" d="${N_PATH}"/></mask>
  </defs>
  <g transform="translate(256 206) scale(0.74) translate(-256 -268)"><path mask="url(#cut)" fill="url(#rose)" d="${BUBBLE}"/></g>
  ${plusWord(362)}`;
const MARK_DARK = mark();

const gradient = `<linearGradient id="navy" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="${VIOLET[0]}"/><stop offset="0.55" stop-color="${VIOLET[1]}"/><stop offset="1" stop-color="${VIOLET[2]}"/></linearGradient>
  <radialGradient id="shine" cx="0.25" cy="0.15" r="0.75"><stop offset="0" stop-color="#ffffff" stop-opacity="0.14"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>`;

/**
 * Render an image.
 * @param {number} w, h        output size in pixels
 * @param {object} o
 *   o.iconSize   pixel size of the 512-unit design space (centred)
 *   o.background 'rounded' | 'circle' | 'fill' | 'none'
 *   o.opaque     no alpha channel (the App Store rejects icons that have one)
 */
function render(w, h, o) {
  const k = o.iconSize / 512;
  const x = (w - o.iconSize) / 2;
  const y = (h - o.iconSize) / 2;
  // Each shape twice: the violet, then the soft light over it.
  const shape = {
    fill: (f) => `<rect width="${w}" height="${h}" fill="${f}"/>`,
    rounded: (f) => `<rect x="${x + 16 * k}" y="${y + 16 * k}" width="${480 * k}" height="${480 * k}" rx="${110 * k}" fill="${f}"/>`,
    circle: (f) => `<circle cx="${w / 2}" cy="${h / 2}" r="${250 * k}" fill="${f}"/>`,
    none: () => ''
  }[o.background];
  const edge = o.background === 'rounded'
    ? `<rect x="${x + 17 * k}" y="${y + 17 * k}" width="${478 * k}" height="${478 * k}" rx="${109 * k}" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="${2 * k}"/>`
    : '';
  const bg = shape('url(#navy)') + shape('url(#shine)') + edge;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>${gradient}</defs>${bg}
  <svg x="${x}" y="${y}" width="${o.iconSize}" height="${o.iconSize}" viewBox="0 0 512 512">${MARK_DARK}</svg></svg>`;
  const img = new Resvg(svg).render();
  return o.opaque ? encodePng(w, h, img.pixels, { opaque: true }) : img.asPng();
}

// ---- minimal PNG encoder / size reader --------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

// RGBA, or RGB with `opaque` (the App Store rejects app icons that have an
// alpha channel).
function encodePng(w, h, px, { opaque = false } = {}) {
  const ch = opaque ? 3 : 4;
  const raw = Buffer.alloc(h * (w * ch + 1));
  for (let y = 0; y < h; y++) {
    if (!opaque) {
      px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
      continue;
    }
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const i = (y * w + x) * 4;
      raw[o] = px[i];
      raw[o + 1] = px[i + 1];
      raw[o + 2] = px[i + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log('wrote', path.relative(root, file));
}

// ---- outputs ---------------------------------------------------------------

write(path.join(root, 'build/icon.png'), render(512, 512, { iconSize: 512, background: 'rounded' }));
write(path.join(root, 'build/icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>${gradient}</defs>
  <rect x="16" y="16" width="480" height="480" rx="110" fill="url(#navy)"/>
  <rect x="16" y="16" width="480" height="480" rx="110" fill="url(#shine)"/>
  <rect x="17" y="17" width="478" height="478" rx="109" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="2"/>${MARK_DARK}
</svg>
`);

// The sidebar's logo (renderer/index.html): the same artwork inline, its ids
// prefixed so they can't clash with the page's, at the tile's edges.
{
  const icon = fs.readFileSync(path.join(root, 'build/icon.svg'), 'utf8');
  const inner = icon.slice(icon.indexOf('>') + 1, icon.lastIndexOf('</svg>'))
    .replace(/\bid="(\w+)"/g, 'id="bm-$1"').replace(/url\(#(\w+)\)/g, 'url(#bm-$1)')
    .replace(/\n\s*/g, '');
  const brand = `<svg class="brand-mark" viewBox="16 16 480 480" width="24" height="24" aria-hidden="true">${inner}</svg>`;
  const page = path.join(root, 'renderer/index.html');
  const html = fs.readFileSync(page, 'utf8');
  const next = html.replace(/<svg class="brand-mark"[\s\S]*?<\/svg>/, () => brand);
  if (next !== html) write(page, next);
}

// Website: the logo for Google's sign-in screen (square, 120×120, full
// background so it looks right when Google rounds it) and the page icon.
write(path.join(root, 'site/logo-120.png'), render(120, 120, { iconSize: 120, background: 'fill' }));
write(path.join(root, 'site/icon.png'), render(192, 192, { iconSize: 192, background: 'rounded' }));

const res = path.join(root, 'android/app/src/main/res');
if (fs.existsSync(res)) {
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(densities)) {
    const legacy = Math.round(48 * k);
    write(`${res}/mipmap-${d}/ic_launcher.png`, render(legacy, legacy, { iconSize: legacy, background: 'rounded' }));
    write(`${res}/mipmap-${d}/ic_launcher_round.png`, render(legacy, legacy, { iconSize: legacy, background: 'circle' }));
    // Adaptive icon foreground: 108dp canvas, artwork inside the 66dp safe zone
    // (88dp: the bubble's corners and PLUS stay inside the circle launchers crop to).
    const fg = Math.round(108 * k);
    write(`${res}/mipmap-${d}/ic_launcher_foreground.png`, render(fg, fg, { iconSize: Math.round(88 * k), background: 'none' }));
  }
  // Splash screens: navy with the mark in the middle.
  for (const dir of fs.readdirSync(res)) {
    const file = path.join(res, dir, 'splash.png');
    if (!fs.existsSync(file)) continue;
    const [w, h] = pngSize(file);
    write(file, render(w, h, { iconSize: Math.round(Math.min(w, h) * 0.45), background: 'fill' }));
  }
  write(`${res}/values/ic_launcher_background.xml`,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${VIOLET_FLAT}</color>\n</resources>\n`);
}

// iOS: one 1024×1024 app icon (iOS rounds the corners itself, so the
// background fills the square) and the launch screen images.
const ios = path.join(root, 'ios/App/App/Assets.xcassets');
if (fs.existsSync(ios)) {
  write(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`, render(1024, 1024, { iconSize: 1024, background: 'fill', opaque: true }));
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    const file = `${ios}/Splash.imageset/${name}`;
    if (fs.existsSync(file)) write(file, render(2732, 2732, { iconSize: 900, background: 'fill', opaque: true }));
  }
}
