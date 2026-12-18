// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The chat header floats over the chat on every screen (round buttons, the
// title with its assistant and model in a pill), and the layout uses logical
// properties so RTL works.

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

test('the title is centred in its pill, on one line, and can shrink', () => {
  const b = block('#chatTitle {');
  assert.match(b, /max-width:\s*100%/);
  assert.match(b, /text-align:\s*center/);
  assert.match(b, /text-overflow:\s*ellipsis/);
  assert.match(block('.title-pill {'), /min-width:\s*0/);
});

test('the header floats over the chat on every screen: a round menu button, a pill with the title, assistant and model, and the actions', () => {
  const top = block('#topbar {');
  assert.match(top, /position:\s*absolute/);
  assert.match(top, /inset-inline:\s*0/);
  assert.match(top, /grid-template-columns:\s*minmax\(max-content, 1fr\) minmax\(0, auto\) minmax\(max-content, 1fr\)/);
  assert.match(css, /#toggleSidebarBtn, \.title-pill, \.topbar-controls \{[^}]*backdrop-filter/);
  assert.match(block('.title-pill {'), /border-radius:\s*999px/);
  assert.match(block('#toggleSidebarBtn {'), /width:\s*46px/);
  assert.match(block('#messages {'), /padding:\s*92px/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /<div class="title-pill">\s*<h1 id="chatTitle"[^>]*>New chat<\/h1>\s*<div class="pill-sub">\s*<select id="assistantSelect"[^>]*><\/select>\s*<select id="modelSelect"/);
  // Phones: the model alone, as a button opening the app's own list.
  const phones = css.indexOf('@media (max-width: 700px)');
  assert.match(block('#modelSelect {', phones), /display:\s*none/);
  assert.match(block('.model-btn {', phones), /display:\s*inline-flex/);
  assert.match(block('#messages {', phones), /padding:\s*84px/);
  assert.match(app, /el\.modelBtn\.addEventListener\('click', \(\) => openSelectSheet\(el\.modelSelect/);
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
  // The name's card is only as wide as the logo and the name.
  assert.match(block('.brand {'), /width:\s*max-content/);
});

test('Najwa AI Plus: the project folder is first in the actions\' pill, its name hidden on phones', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /<div class="topbar-controls">\s*<button id="projectBtn"[^>]*>[\s\S]*?<\/button>\s*<button id="refreshModelsBtn"/);
  assert.match(block('#topbar .topbar-controls .project-btn {'), /border-radius:\s*999px/);
  const phones = css.indexOf('@media (max-width: 700px)');
  assert.match(block('#topbar .topbar-controls .project-btn {', phones), /width:\s*38px/);
  assert.match(block('#topbar .project-label {', phones), /display:\s*none/);
});
