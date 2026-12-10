// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The chat header: on phones it floats over the chat (round buttons, the
// title and model in a pill), and the layout uses logical properties so RTL works.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

function block(selector, from = 0) {
  const i = css.indexOf(selector, from);
  assert.ok(i >= 0, `${selector} not found`);
  return css.slice(i, css.indexOf('}', i));
}

test('the title can shrink (min-width 0) and is start-aligned', () => {
  const b = block('#chatTitle {');
  assert.match(b, /min-width:\s*0/);
  assert.match(b, /flex:\s*1 1 auto/);
  assert.match(b, /text-align:\s*start/);
});

test('on phones the header floats over the chat: round buttons and a pill with the title and model', () => {
  const phones = css.indexOf('@media (max-width: 700px)');
  const top = block('#topbar {', phones);
  assert.match(top, /position:\s*absolute/);
  assert.match(top, /inset-inline:\s*0/);
  // Najwa AI Plus: menu | space | the pill | space | project folder | options.
  assert.match(top, /grid-template-columns:\s*46px 1fr minmax\(0, max-content\) 1fr 46px 46px/);
  const folder = block('#topbar .project-btn {', phones);
  assert.match(folder, /grid-column:\s*5/);
  assert.match(folder, /border-radius:\s*50%/);
  assert.match(block('#topbar .project-label {', phones), /display:\s*none/);
  // The pill spans the title's row and the model's row, behind them.
  const pill = block('#topbar::before {', phones);
  assert.match(pill, /grid-row:\s*1 \/ 3/);
  assert.match(pill, /border-radius:\s*999px/);
  assert.match(pill, /backdrop-filter/);
  assert.match(block('#chatTitle {', phones), /grid-row:\s*1[;\s]/);
  // The model under it is a button opening the app's own list, not the system's <select> box.
  assert.match(block('#modelSelect {', phones), /display:\s*none/);
  assert.match(block('.model-btn {', phones), /grid-row:\s*2/);
  assert.match(app, /el\.modelBtn\.addEventListener\('click', \(\) => openSelectSheet\(el\.modelSelect/);
  assert.match(block('#toggleSidebarBtn, #chatMenuBtn {', phones), /width:\s*46px/);
  // The chat starts below it.
  assert.match(block('#messages {', phones), /padding:\s*84px/);
  // One layout for every phone width: no separate narrow-phone header.
  assert.doesNotMatch(css, /@media \(max-width: 480px\)/);
});

test('the message box is a capsule with round buttons', () => {
  assert.match(block('.composer-box {'), /border-radius:\s*28px/);
  assert.match(block('#sendBtn {'), /border-radius:\s*50%/);
  assert.match(block('.composer-box .icon-btn {'), /border-radius:\s*50%/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /id="toggleSidebarBtn"[^>]*aria-label="Chats"><svg/);
  assert.match(html, /id="chatMenuBtn"[^>]*aria-label="Chat options"><svg/);
});

test('the header and its menu use logical properties, not left/right', () => {
  const topbar = css.slice(css.indexOf('#topbar {'), css.indexOf('#assistantSelect { max-width'));
  assert.doesNotMatch(topbar, /\b(margin|padding)-(left|right)\b|\b(left|right):/);
  assert.match(block('.menu {'), /inset-inline-end:\s*0/);
  assert.doesNotMatch(css, /\.menu \{ right: 0; \}/);
});

test('the full model name stays reachable through the select title', () => {
  assert.match(app, /el\.modelSelect\.title = el\.modelSelect\.selectedOptions\[0\]/);
});

test('the app name shows "AI" in a pill of its own, read left to right', () => {
  assert.match(app, /h\('span', \{ class: 'brand-ai', text: 'AI' \}\)/);
  assert.match(block('#brandName {'), /direction:\s*ltr/);
  assert.match(block('.brand-ai {'), /border-radius:\s*999px/);
  // Najwa AI Plus: the pill in the logo's violet, and "Plus" after it in its rose.
  assert.match(block('.brand-ai {'), /#58449a/);
  // "Plus" under the pill, as wide as it.
  assert.match(app, /h\('span', \{ class: 'brand-tag' \}, ai, h\('span', \{ class: 'brand-plus', text: m\[2\] \}\)\)/);
  assert.match(block('.brand-tag {'), /grid-template-columns:\s*max-content/);
  // "Plus" in a rose pill of its own.
  assert.match(block('.brand-plus {'), /border-radius:\s*999px/);
  assert.match(block('.brand-plus {'), /#f7b7a8/);
});
