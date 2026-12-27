// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The interface in a real browser (Chromium, with Playwright): windows are
// native modal dialogs, the ⋯ menu is a popover menu, settings tabs are tabs,
// toasts show over windows, the message box grows with its text, on a phone
// a window is a sheet from the bottom and the header floats over the chat. Follows Modern Web Guidance.
//
//   npm run build:web && node scripts/ui-check/run.js
//
// Needs Playwright with Chromium (not a dependency of the app).

const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..', 'www');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
const os = require('os');
const SHOTS = process.env.UI_CHECK_DIR || path.join(os.tmpdir(), 'najwa-ui-check');
fs.mkdirSync(SHOTS, { recursive: true });
let failed = 0;
const out = (k, v) => { if (!v) failed++; console.log(`${v ? '✓' : '✗'} ${k}`); };
const srv = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, b) => { if (e) { res.statusCode = 404; return res.end(); } res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream'); res.end(b); });
}).listen(0, async () => {
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
  const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(url); await page.waitForTimeout(1500);

  // --- Settings: a native modal dialog
  await page.click('#settingsBtn'); await page.waitForTimeout(300);
  out('settings opens as a modal <dialog>', await page.evaluate(() => { const d = document.querySelector('#modalRoot > dialog.modal'); return !!d && d.open && d.matches(':modal'); }));
  out('no role/aria-modal on it', await page.evaluate(() => { const d = document.querySelector('dialog.modal'); return !d.hasAttribute('role') && !d.hasAttribute('aria-modal'); }));
  let inside = true;
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); inside = inside && await page.evaluate(() => document.querySelector('dialog.modal').contains(document.activeElement) || document.activeElement === document.body); }
  out('Tab never reaches the page behind (40 presses: the window, or the browser\'s own toolbar)', inside);
  out('the page behind is inert (press on the New chat button hits the backdrop)', await page.evaluate(() => { const b = document.querySelector('#newChatBtn') || document.querySelector('.new-chat') ; const r = (b || document.querySelector('#settingsBtn')).getBoundingClientRect(); const hit = document.elementFromPoint(r.x + 5, r.y + 5); return hit && hit.tagName === 'DIALOG' || hit === document.documentElement; }));
  // tabs
  const tabs = await page.evaluate(() => { const t = document.querySelector('[role=tablist]'); return t && [...t.children].map((b) => [b.getAttribute('role'), b.getAttribute('aria-selected'), b.tabIndex]); });
  out('settings tabs: role=tab, one selected, one Tab stop', !!tabs && tabs.every(([r]) => r === 'tab') && tabs.filter(([, s]) => s === 'true').length === 1 && tabs.filter(([, , i]) => i === 0).length === 1);
  await page.focus('[role=tab][aria-selected=true]');
  const before = await page.evaluate(() => document.querySelector('[role=tab][aria-selected=true]').id);
  await page.keyboard.press('ArrowDown');
  const after = await page.evaluate(() => ({ sel: document.querySelector('[role=tab][aria-selected=true]').id, focus: document.activeElement.id, panel: document.querySelector('[role=tabpanel]').getAttribute('aria-labelledby') }));
  out(`ArrowDown selects the next tab (${before} → ${after.sel}) and the panel follows`, after.sel !== before && after.focus === after.sel && after.panel === after.sel);
  await page.keyboard.press('End');
  out('End goes to the last tab', await page.evaluate(() => { const l = [...document.querySelector('[role=tablist]').children]; return l[l.length - 1].getAttribute('aria-selected') === 'true'; }));
  // toast above the window, announced
  await page.evaluate(() => toast('Saved'));
  await page.waitForTimeout(250);
  out('a toast shows while the window is open (top layer, after it: see the screenshot)', await page.evaluate(() => document.getElementById('toast').matches(':popover-open')));
  out('…and is announced inside the window (not the inert page)', await page.evaluate(() => { const a = document.querySelector('dialog.modal > .announcer'); return !!a && a.getAttribute('role') === 'status' && a.textContent === 'Saved'; }));
  await page.screenshot({ path: path.join(SHOTS, 'settings-desktop.png') });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  out('Esc closes it and it is removed', await page.evaluate(() => !document.querySelector('#modalRoot').children.length));
  out('focus goes back to the Settings button', await page.evaluate(() => document.activeElement.id === 'settingsBtn'));
  // backdrop press closes
  await page.click('#settingsBtn'); await page.waitForTimeout(200);
  await page.mouse.click(15, 740); await page.waitForTimeout(200);
  out('a press on the dimmed page closes it', await page.evaluate(() => !document.querySelector('#modalRoot').children.length));
  // stacked windows
  await page.evaluate(() => { openModal({ title: 'One', body: h('p', { text: 'first' }) }); openModal({ title: 'Two', body: h('p', { text: 'second' }) }); });
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  out('stacked windows: Esc closes only the top one', await page.evaluate(() => { const c = document.querySelector('#modalRoot').children; return c.length === 1 && c[0].textContent.includes('One') && c[0].matches(':modal'); }));
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);

  // --- the ⋯ menu
  await page.click('#chatMenuBtn'); await page.waitForTimeout(150);
  out('no chat yet: the menu stays shut and a toast explains', await page.evaluate(() => !document.getElementById('chatMenu').matches(':popover-open') && document.getElementById('toast').textContent.includes('Send a message first')));
  await page.evaluate(() => { S.current = { id: 'test', title: 't', pinned: false, messages: [] }; });
  await page.click('#chatMenuBtn'); await page.waitForTimeout(150);
  const m = await page.evaluate(() => { const menu = document.getElementById('chatMenu'); const b = document.getElementById('chatMenuBtn').getBoundingClientRect(); const r = menu.getBoundingClientRect(); return { open: menu.matches(':popover-open'), focus: document.activeElement.dataset.action, expanded: document.getElementById('chatMenuBtn').getAttribute('aria-expanded'), below: r.top >= b.bottom && r.top - b.bottom < 10, rightAligned: Math.abs(r.right - b.right) < 2, role: menu.getAttribute('role') }; });
  out(`menu opens under its button, right edges lined up (${JSON.stringify(m)})`, m.open && m.below && m.rightAligned && m.role === 'menu');
  out('first item focused, aria-expanded=true', m.focus === 'rename' && m.expanded === 'true');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  out('arrow keys move through the items', await page.evaluate(() => document.activeElement.dataset.action === 'system'));
  await page.keyboard.press('End');
  out('End goes to the last item', await page.evaluate(() => document.activeElement.dataset.action === 'delete'));
  await page.screenshot({ path: path.join(SHOTS, 'menu-desktop.png') });
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  out('Esc closes it, focus back on ⋯, aria-expanded=false', await page.evaluate(() => !document.getElementById('chatMenu').matches(':popover-open') && document.activeElement.id === 'chatMenuBtn' && document.getElementById('chatMenuBtn').getAttribute('aria-expanded') === 'false'));
  await page.click('#chatMenuBtn'); await page.waitForTimeout(100);
  await page.mouse.click(600, 400); await page.waitForTimeout(100);
  out('a press outside closes it', await page.evaluate(() => !document.getElementById('chatMenu').matches(':popover-open')));
  // without anchor positioning: placed by script
  await page.evaluate(() => { for (const sh of document.styleSheets) { try { [...sh.cssRules].forEach((r, i) => { if (r.cssText.startsWith('@supports (position-area')) sh.deleteRule(i); }); } catch {} } const real = CSS.supports.bind(CSS); CSS.supports = (p, v) => (p === 'position-area' ? false : real(p, v)); });
  await page.click('#chatMenuBtn'); await page.waitForTimeout(150);
  const f = await page.evaluate(() => { const r = document.getElementById('chatMenu').getBoundingClientRect(); const b = document.getElementById('chatMenuBtn').getBoundingClientRect(); return { below: r.top >= b.bottom && r.top - b.bottom < 10, rightAligned: Math.abs(r.right - b.right) < 2 }; });
  out(`without anchor positioning it's still under its button (${JSON.stringify(f)})`, f.below && f.rightAligned);
  await page.keyboard.press('Escape');

  // --- message box grows
  await page.click('#input');
  const h1 = await page.evaluate(() => document.getElementById('input').getBoundingClientRect().height);
  await page.keyboard.type('one'); for (let i = 0; i < 4; i++) { await page.keyboard.press('Shift+Enter'); await page.keyboard.type('more'); }
  const h2 = await page.evaluate(() => document.getElementById('input').getBoundingClientRect().height);
  for (let i = 0; i < 20; i++) { await page.keyboard.press('Shift+Enter'); await page.keyboard.type('x'); }
  const h3 = await page.evaluate(() => document.getElementById('input').getBoundingClientRect().height);
  out(`the message box grows with its text, up to 240px (${Math.round(h1)} → ${Math.round(h2)} → ${Math.round(h3)}), no inline height`, h2 > h1 + 40 && h3 <= 241 && h3 > h2 && await page.evaluate(() => !document.getElementById('input').style.height));
  out('the chat says aria-busy=false when nothing is streaming', await page.evaluate(() => document.getElementById('messages').getAttribute('aria-busy') === 'false'));

  // --- Western digits only: typed, pasted, and in what's shown (models' replies too)
  await page.evaluate(() => { document.getElementById('input').value = ''; });
  await page.click('#input');
  await page.keyboard.type('عندي ٣ أسئلة و ۴ ملفات، ٢٫٥٪');
  const typed = await page.evaluate(() => { const i = document.getElementById('input'); return { v: i.value, at: i.selectionStart }; });
  out(`Arabic digits typed in the message box become 0-9, cursor kept (${JSON.stringify(typed)})`, typed.v === 'عندي 3 أسئلة و 4 ملفات، 2.5%' && typed.at === typed.v.length);
  const shown = await page.evaluate(async () => {
    const p = h('p', { text: 'الرد: ١٢٣ و ۷۸' });
    const code = h('pre', {}, h('code', { text: 'x = ٤٢' }));
    el.messages.append(p, code);
    await new Promise((r) => setTimeout(r, 50));
    p.firstChild.nodeValue += ' ثم ٩';   // a reply still being written
    await new Promise((r) => setTimeout(r, 50));
    const out = [p.textContent, code.textContent];
    p.remove(); code.remove();
    return out;
  });
  out(`…and on screen, in replies and code too (${JSON.stringify(shown)})`, shown[0] === 'الرد: 123 و 78 ثم 9' && shown[1] === 'x = 42');
  await page.evaluate(() => { document.getElementById('input').value = ''; });

  // --- a reply's direction: by most of its letters, not its first one
  const dirs = await page.evaluate(() => {
    const w = renderMarkdown('| الرحلة | المدة |\n|---|---|\n| RUH→JFK ذهاب | ٢٩ س |\n\n- **HPN** مطار يتطلب تغيير IAD↔DCA تجاهله تماماً\n- **LGA** مطار محدود الرحلات\n\n**Turkish Airlines** بـ 1,154$ ذهاب من الرياض إلى نيويورك\n\n`kayak.com/flights/RUH-NYC` من الزر أعلى الصفحة\n\nAn English paragraph stays left to right.\n\n1. First step');
    const d = (sel) => [...w.querySelectorAll(sel)].map((e) => e.getAttribute('dir')).join(',');
    return { reply: w.getAttribute('dir'), table: d('table'), cells: d('th, td'), list: d('ul'), items: d('ul > li'), paras: d('p'), ol: d('ol, ol > li') };
  });
  out(`an Arabic reply reads right to left, mixed lines and all; English parts left to right (${JSON.stringify(dirs)})`,
    dirs.reply === 'rtl' && dirs.table === 'rtl' && dirs.cells === 'rtl,rtl,rtl,rtl' && dirs.list === 'rtl' && dirs.items === 'rtl,rtl' && dirs.paras === 'rtl,rtl,ltr' && dirs.ol === 'ltr,ltr');
  const en = await page.evaluate(() => { const w = renderMarkdown('Flights from **الرياض** to New York, with a short note in Arabic: مرحبا.\n\n- one\n- two'); return [w.getAttribute('dir'), w.querySelector('p').getAttribute('dir'), w.querySelector('ul').getAttribute('dir')].join(','); });
  out(`an English reply with an Arabic word stays left to right (${en})`, en === 'ltr,ltr,ltr');

  // --- the model is told which model it is
  const who = await page.evaluate(() => buildSystemPrompt({ assistantId: S.settings.assistants[0].id, messages: [] }, [], { provider: 'deepseek', model: 'deepseek-flash' }));
  out('the system prompt names the model answering, and its maker', /"deepseek-flash", from DeepSeek/.test(who) && /don't claim to be another model/.test(who));
  // From the phone, a computer's model: told its tools run on the computer, not the phone,
  // and that other AI programs it may see running (Hermes…) aren't it.
  const fromPhone = await page.evaluate(() => {
    const was = S.info.mobile; S.info.mobile = true;
    try { return buildSystemPrompt({ assistantId: S.settings.assistants[0].id, messages: [] }, [], { provider: 'computer', model: 'deepseek-flash (BandarPC, DeepSeek)' }); } finally { S.info.mobile = was; }
  });
  out('from the phone, a computer\'s model knows it runs on the computer and isn\'t Hermes', /used through the user's computer "BandarPC" \(DeepSeek\)/.test(fromPhone) && /writing on their phone; anything you run \(tools, commands\) runs on that computer, not on the phone\./.test(fromPhone) && !/say that what you can check/.test(fromPhone) && /\(such as Hermes, Ollama or LM Studio\) are not you/.test(fromPhone));

  // --- ⋯: Undo and Replay only in a chat with a project folder
  await page.evaluate(() => { S.current = { id: 'plain', title: 't', pinned: false, messages: [] }; });
  await page.click('#chatMenuBtn'); await page.waitForTimeout(150);
  const plainMenu = await page.evaluate(() => ['agent-undo', 'agent-replay'].map((a) => document.querySelector(`#chatMenu [data-action="${a}"]`).hidden));
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  await page.evaluate(() => { S.current = { id: 'proj', title: 't', pinned: false, messages: [], project: { computerId: 'x', path: '/p' } }; });
  await page.click('#chatMenuBtn'); await page.waitForTimeout(150);
  const projMenu = await page.evaluate(() => ['agent-undo', 'agent-replay'].map((a) => document.querySelector(`#chatMenu [data-action="${a}"]`).hidden));
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  out(`⋯ shows Undo and Replay only with a project folder (${JSON.stringify({ plainMenu, projMenu })})`, plainMenu.every(Boolean) && projMenu.every((x) => !x));
  await page.evaluate(() => { S.current = null; });

  // --- a file an agent named in its reply gets its own row with an action
  await page.setViewportSize({ width: 390, height: 844 });
  const agentFile = await page.evaluate(() => {
    window.keptChat = S.current;
    S.current = { id: 'af', title: 'Word file', assistantId: S.settings.assistants[0].id, messages: [
      { id: 'u', role: 'user', content: 'Give it to me as Word', createdAt: Date.now() },
      { id: 'a', role: 'assistant', content: 'Here it is:\n\n/home/me/deem_final_delivery/Deem_Data_Rights_Management_Guide_AR.docx\n\nOr the original:\n\n/home/me/deem_guides_rewritten/Deem_Data_Rights_Management_Guide_AR.docx', model: { provider: 'hermes', model: 'hermes-agent' }, createdAt: Date.now() }] };
    renderChat();
    const rows = [...document.querySelectorAll('.agent-file')];
    const r = rows.length && { name: rows[0].querySelector('.agent-file-name').textContent, folders: rows.map((x) => x.querySelector('.agent-file-folder').textContent), buttons: [...rows[0].querySelectorAll('.agent-file-btn')].map((b) => b.textContent) };
    rows[0].scrollIntoView({ block: 'center' });
    return r;
  });
  await page.screenshot({ path: path.join(SHOTS, 'agent-files.png') });
  await page.evaluate(() => { S.current = window.keptChat; renderChat(); });
  await page.setViewportSize({ width: 1100, height: 750 });
  out(`a file named in a reply shows with its actions and its folder (${JSON.stringify(agentFile)})`, !!agentFile && agentFile.name === 'Deem_Data_Rights_Management_Guide_AR.docx' && agentFile.buttons.length >= 1
    && agentFile.folders.join('|') === '~/deem_final_delivery|~/deem_guides_rewritten');

  // --- a picture Hermes made (MEDIA: path) is fetched and shown; one it can't get says why
  await page.setViewportSize({ width: 390, height: 844 });
  const media = await page.evaluate(async () => {
    window.keptChat = S.current;
    const keepPicture = api.files.picture;
    const c = document.createElement('canvas'); c.width = 320; c.height = 200;
    const g = c.getContext('2d'); g.fillStyle = '#2b4c7e'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#e8a0a8'; g.fillRect(40, 40, 240, 120);
    const png = c.toDataURL('image/png');
    const asked = [];
    api.files.picture = async (p) => { asked.push(p); return p.endsWith('tv.png') ? { ok: true, src: png } : { error: 'BandarPC couldn\'t be reached.' }; };
    S.current = { id: 'media', title: 'TV', assistantId: S.settings.assistants[0].id, messages: [
      { id: 'u', role: 'user', content: 'Take a picture of the TV', createdAt: Date.now() },
      { id: 'a', role: 'assistant', content: 'MEDIA:/home/me/.hermes/cache/images/tv.png\n\nTaken just now.\n\nMEDIA:/home/me/.hermes/cache/images/gone.png', model: { provider: 'hermes', model: 'hermes-agent' }, createdAt: Date.now() }] };
    renderChat();
    await new Promise((r) => setTimeout(r, 100));
    renderChat();   // a redraw keeps the picture (fetched once)
    const cards = [...document.querySelectorAll('.media-picture')];
    const r = { asked, cards: cards.map((x) => (x.querySelector('img') ? 'img' : x.classList.contains('failed') ? 'failed' : 'loading')),
      note: (document.querySelector('.media-picture.failed .media-picture-note') || {}).textContent,
      retry: !!document.querySelector('.media-picture.failed button'),
      text: document.querySelector('.msg.assistant .content').textContent.includes('On the Hermes computer') };
    (cards[0] || document.body).scrollIntoView({ block: 'start' });
    api.files.picture = keepPicture;
    return r;
  });
  await page.screenshot({ path: path.join(SHOTS, 'media-pictures.png') });
  await page.evaluate(() => { S.current = window.keptChat; renderChat(); });
  await page.setViewportSize({ width: 1100, height: 750 });
  out(`a picture Hermes made shows in the reply, one it can't get says why (${JSON.stringify(media)})`,
    media.cards.join() === 'img,failed' && media.asked.length === 2 && media.retry && /reached/.test(media.note || '') && !media.text);

  // --- Settings → Models: swapped prices are pointed out; Test's result is by its button
  await page.evaluate(() => {
    S.settings.providers.deepseek = { enabled: true, baseUrl: 'https://api.deepseek.com', apiKey: 'k', price: { input: 0.003, cached: 0.15 } };
    openSettings('providers');
  });
  await page.waitForTimeout(300);
  const warn = await page.evaluate(() => [...document.querySelectorAll('.price-warn')].filter((w) => !w.hidden).map((w) => w.textContent));
  out(`a cached-input price above the input price is pointed out (${warn.length})`, warn.length === 1 && /check these two aren't swapped/.test(warn[0]));
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.provider-card')].find((c) => c.querySelector('h4').textContent.startsWith('LM Studio'));
    card.querySelector('.test-row .btn').click();
  });
  await page.waitForTimeout(1500);
  const testShown = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.provider-card')].find((c) => c.querySelector('h4').textContent.startsWith('LM Studio'));
    return card.querySelector('.test-result').textContent;
  });
  out(`Test connection's result shows next to the button (${JSON.stringify(testShown.slice(0, 60))})`, testShown.length > 0 && testShown !== 'Testing…');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  // --- a PDF is attached as its text (pdf.js, loaded only then: vendor/pdf-text.js)
  const pdfBytes = (() => {
    const content = 'BT /F1 12 Tf 20 250 Td (Supplier Compliance Statement) Tj ET';
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let pdf = '%PDF-1.4\n';
    const at = objs.map((o, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
    const x = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
    return Buffer.from(pdf);
  })();
  await page.setInputFiles('#attachInput', { name: 'Attachment6-Supplier-Compliance-Statement-CloudPick.pdf', mimeType: 'application/pdf', buffer: pdfBytes });
  await page.waitForFunction(() => attached.length > 0 || /isn't|Couldn't/.test(document.getElementById('toast').textContent), null, { timeout: 15000 }).catch(() => {});
  const pdfAttached = await page.evaluate(() => ({ text: attached[0] && attached[0].text, chip: !!document.querySelector('.file-chip'), toast: document.getElementById('toast').textContent }));
  out(`a PDF is attached as its text (${JSON.stringify(pdfAttached)})`, pdfAttached.text === 'Supplier Compliance Statement' && pdfAttached.chip);
  // What's about to be sent lines up with the message box, inside the composer.
  const row = await page.evaluate(() => {
    const a = document.getElementById('attachments').getBoundingClientRect();
    const b = document.querySelector('.composer-box').getBoundingClientRect();
    return { rowLeft: Math.round(a.left), boxLeft: Math.round(b.left), rowRight: Math.round(a.right), boxRight: Math.round(b.right) };
  });
  out(`the attachments line up with the message box (${JSON.stringify(row)})`, row.rowLeft === row.boxLeft && row.rowRight === row.boxRight);
  await page.evaluate(() => { attached = []; drawPictures(); });
  // …and a long message pops up as a rounded box, not a circle
  const shape = await page.evaluate(async () => {
    toast('Attachment6-Supplier-Compliance-Statement-CloudPick.pdf isn\'t a text file. Najwa AI can attach pictures, PDFs and text or code files (.txt, .md, .js, .py, .json, .csv…).');
    await new Promise((r) => setTimeout(r, 50));
    const t = document.getElementById('toast');
    const b = t.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height), radius: getComputedStyle(t).borderTopLeftRadius };
  });
  await page.screenshot({ path: path.join(SHOTS, 'toast-long.png') });
  out(`a long message is a rounded box, not a circle (${JSON.stringify(shape)})`, shape.radius === '14px' && shape.w > shape.h * 2);
  await page.evaluate(() => hideToast());

  // --- a long link in your message wraps inside its bubble (phone width)
  await page.setViewportSize({ width: 390, height: 844 });
  const wrap = await page.evaluate(() => {
    const keep = S.current;
    S.current = { id: 'wrap', title: 'Links', assistantId: S.settings.assistants[0].id, messages: [{ id: 'u', role: 'user', content: 'These need updating:\nhttps://www.example.com/content/dam/portal/guides/SelfServicePortalUserGuideAR.pdf', createdAt: Date.now() }] };
    renderChat();
    const c = document.querySelector('.msg.user .content').getBoundingClientRect();
    const r = { left: Math.round(c.left), right: Math.round(c.right), page: document.documentElement.scrollWidth };
    S.current = keep; renderChat();
    return r;
  });
  out(`a long link in your message wraps inside the bubble (${JSON.stringify(wrap)})`, wrap.left >= 0 && wrap.right <= 390 && wrap.page <= 390);
  await page.setViewportSize({ width: 1100, height: 750 });

  // --- computer: the same floating header as the phone
  const desk = await page.evaluate(() => {
    const r = (q) => document.querySelector(q).getBoundingClientRect();
    const main = r('#main'); const pill = r('.title-pill'); const menu = r('#toggleSidebarBtn'); const acts = r('.topbar-controls');
    const shown = (q) => getComputedStyle(document.querySelector(q)).display !== 'none';
    return { centred: Math.abs((pill.left + pill.right) / 2 - (main.left + main.right) / 2) < 3, menu: Math.round(menu.width), round: getComputedStyle(document.querySelector('#toggleSidebarBtn')).borderRadius === '50%',
      pillsHeight: Math.round(acts.height), selects: shown('#assistantSelect') && shown('#modelSelect') && !shown('#modelBtn'), absolute: getComputedStyle(document.querySelector('#topbar')).position === 'absolute' };
  });
  out(`computer: a round menu button, the title pill centred with the assistant and model, the actions in a pill (${JSON.stringify(desk)})`,
    desk.centred && desk.menu === 46 && desk.round && desk.pillsHeight >= 44 && desk.selects && desk.absolute);
  await page.screenshot({ path: path.join(SHOTS, 'header-desktop.png') });

  // --- phone: windows are sheets from the bottom
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.getElementById('input').value = ''; });
  await page.evaluate(() => openSettings && openSettings());
  await page.waitForTimeout(300);
  const s = await page.evaluate(() => { const d = document.querySelector('dialog.modal'); const r = d.getBoundingClientRect(); return { bottom: Math.round(r.bottom), width: Math.round(r.width), top: Math.round(r.top) }; });
  out(`phone: a sheet along the bottom, full width (${JSON.stringify(s)})`, s.bottom === 844 && s.width === 390 && s.top > 0);
  await page.screenshot({ path: path.join(SHOTS, 'settings-phone.png') });

  // --- phone: the header floats over the chat
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  for (const dir of ['ltr', 'rtl']) {
    await page.evaluate((d) => { document.documentElement.dir = d; }, dir);
    await page.waitForTimeout(100);
    const hd = await page.evaluate(() => {
      const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
      const menu = r('#toggleSidebarBtn'); const more = r('.topbar-controls'); const title = r('#chatTitle'); const model = r('#modelBtn'); const folder = r('#projectBtn');
      const round = getComputedStyle(document.querySelector('#toggleSidebarBtn')).borderRadius === '50%';
      return { menu, more, title, model, folder, round, wide: document.documentElement.scrollWidth > innerWidth, msgTop: parseFloat(getComputedStyle(document.querySelector('#messages')).paddingTop) };
    });
    const menuStart = dir === 'ltr' ? hd.menu.r < hd.title.l : hd.menu.l > hd.title.r;
    out(`phone (${dir}): round menu and options buttons either side of the title, the model under the title, nothing wider than the screen (${JSON.stringify({ menu: hd.menu, title: hd.title, model: hd.model })})`,
      hd.round && hd.menu.w === 46 && hd.more.h >= 44 && menuStart && hd.model.t >= hd.title.b - 2 && Math.abs((hd.title.l + hd.title.r) / 2 - 195) < 3 && !hd.wide);
    // Najwa AI Plus: the project folder, a round button in the actions' pill.
    out(`phone (${dir}): the project folder is a round button in the actions' pill (${JSON.stringify(hd.folder)})`,
      hd.folder.w === 38 && hd.folder.h === 38 && hd.folder.l >= hd.more.l && hd.folder.r <= hd.more.r);
    out(`phone (${dir}): the chat starts below the header (${hd.msgTop}px ≥ ${hd.model.b}px)`, hd.msgTop >= hd.model.b);
    await page.screenshot({ path: path.join(SHOTS, `header-phone-${dir}.png`) });
  }
  await page.evaluate(() => { document.documentElement.dir = 'ltr'; });

  // --- phone: the model is picked from the app's own sheet, not the system's box
  // (After the app's own model refresh has finished, so it can't replace these.)
  await page.waitForTimeout(1000);
  await page.evaluate(() => { S.settings.providers.ollama = { ...(S.settings.providers.ollama || {}), enabled: true }; delete S.modelErrors.ollama; S.models = { ollama: ['qwen3:8b', 'llama3.2'] }; renderSelectors(); });
  await page.click('#modelBtn'); await page.waitForTimeout(300);
  const sheet = await page.evaluate(() => {
    const d = document.querySelector('dialog.modal'); if (!d) return null;
    const r = d.getBoundingClientRect();
    return { modal: d.matches(':modal'), bottom: Math.round(r.bottom), rows: [...d.querySelectorAll('.pick-row')].map((b) => b.textContent.trim()), groups: [...d.querySelectorAll('.pick-group-label')].map((g) => g.textContent) };
  });
  out(`phone: the model button opens a sheet with the models, grouped, and "Enter a model name" (${JSON.stringify(sheet)})`, !!sheet && sheet.modal && sheet.bottom === 844 && sheet.rows.includes('llama3.2') && sheet.rows.some((t) => /Enter a model name/.test(t)) && sheet.groups.length === 1);
  await page.screenshot({ path: path.join(SHOTS, 'model-sheet-phone.png') });
  await page.evaluate(() => [...document.querySelectorAll('dialog.modal .pick-row')].find((b) => b.textContent.trim() === 'llama3.2').click());
  await page.waitForTimeout(300);
  const chosen = await page.evaluate(() => ({ value: el.modelSelect.value, button: document.querySelector('#modelBtn .model-btn-name').textContent, open: !!document.querySelector('dialog.modal') }));
  out(`phone: choosing one closes the sheet and uses it (${JSON.stringify(chosen)})`, chosen.value === 'ollama::llama3.2' && chosen.button === 'llama3.2' && !chosen.open);
  // A message waiting while this device runs a reply: "Send now" moves it first and stops the reply.
  const sendNow = await page.evaluate(() => {
    document.querySelectorAll('dialog.modal').forEach((d) => d.close());
    const before = S.current;
    const chat = { id: 'ui-check-queue', title: 'Queue', messages: [] };
    S.current = chat;
    const aborted = [];
    const abort = api.ai.abort;
    api.ai.abort = (id) => { aborted.push(id); };
    S.requests.set('ui-check-req', { chat, msg: { model: 'computer::x', tools: [] } });
    queued.set(chat, [queueEntry('first', []), queueEntry('This Linux I meant', [])]);
    drawQueued();
    const buttons = [...el.queued.querySelectorAll('.queued-now')];
    buttons[1].click();
    const order = queued.get(chat).map((q) => q.text);
    const r = S.requests.get('ui-check-req');
    S.requests.delete('ui-check-req');
    queued.delete(chat);
    drawQueued();
    api.ai.abort = abort;
    S.current = before;
    return { buttons: buttons.length, order, aborted, interrupted: !!r.interrupted, label: buttons[0].textContent };
  });
  out(`queue: "Send now" on a waiting message sends it first and stops the reply (${JSON.stringify(sendNow)})`, !!sendNow && sendNow.buttons === 2 && sendNow.order[0] === 'This Linux I meant' && sendNow.aborted[0] === 'ui-check-req' && sendNow.interrupted && sendNow.label === 'Send now');
  // Phone: the model sheet's "Refresh the list" asks for the models again (as Test connection does) and opens the sheet again.
  const refreshed = await page.evaluate(async () => {
    document.querySelectorAll('dialog.modal').forEach((d) => d.close());
    let asked = 0;
    const models = api.ai.models;
    api.ai.models = async (id) => { asked++; return models(id); };
    el.modelBtn.click();
    await new Promise((r) => setTimeout(r, 200));
    const row = document.querySelector('dialog.modal .pick-refresh');
    if (!row) { api.ai.models = models; return null; }
    const first = row.textContent.trim();
    row.click();
    await new Promise((r) => setTimeout(r, 600));
    const open = document.querySelectorAll('dialog.modal .pick-refresh').length;
    document.querySelectorAll('dialog.modal').forEach((d) => d.close());
    api.ai.models = models;
    return { first, asked, open };
  });
  out(`phone: "Refresh the list" in the model sheet loads the models again (${JSON.stringify(refreshed)})`, !!refreshed && /Refresh the list/.test(refreshed.first) && refreshed.asked > 0 && refreshed.open === 1);
  // A computer's model is told which system that computer runs (published through sync), so it doesn't guess Windows.
  const osNote = await page.evaluate(() => {
    const before = S.settings.computers;
    S.settings.computers = { hp: { id: 'hp', name: 'bandar9994-HP-EliteDesk', os: 'Linux', enabled: true } };
    const text = modelIdentity({ provider: 'computer', model: 'deepseek-flash (bandar9994-HP-EliteDesk, DeepSeek)' });
    S.settings.computers = before;
    return text;
  });
  out(`identity: a computer's model is told that computer runs Linux (${JSON.stringify(osNote.slice(-120))})`, /That computer runs Linux\./.test(osNote) && /"deepseek-flash"/.test(osNote));
  // A message sent while the agent works stays in view: past the last five steps, and after the reply (not folded away).
  const steerSeen = await page.evaluate(() => {
    const steer = { id: 's1', emoji: '💬', label: 'You: use the 5G one', text: 'use the 5G one', steer: true, status: 'read' };
    const steps = Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, emoji: '🖥️', label: `Ran step ${i}`, status: 'completed' }));
    const working = agentSteps({ pending: true, tools: [steps[0], steer, ...steps.slice(1)] });
    const done = agentSteps({ pending: false, tools: [steps[0], steer, ...steps.slice(1)] });
    const outside = [...done.children].some((c) => c.classList.contains('steer'));
    return { working: working.textContent.includes('use the 5G one'), doneVisible: outside, summary: done.querySelector('summary').textContent };
  });
  out(`agent: a message sent mid-reply stays visible while working and after (${JSON.stringify(steerSeen)})`, steerSeen.working && steerSeen.doneVisible && steerSeen.summary === 'Used 7 tools');
  // The agent asking for a password: a private box; the value goes with the answer only, never into the chat.
  const secretAsk = async (lang) => page.evaluate(async (lang) => {
    I18n.setLanguage(lang);
    const before = S.current;
    const msg = { id: 'ui-secret-m', role: 'assistant', content: 'I need the Wi-Fi password.', model: { provider: 'ollama', model: 'llama3.2' }, pending: true, tools: [],
      approvals: [{ runId: 'local:ui-secret', approvalId: null, title: 'Wi-Fi password for hp_najwa', description: 'To add the network on the HP', command: '', choices: ['once', 'deny'], askKind: 'secret', state: 'pending' }] };
    const chat = { id: 'ui-secret', title: 'Secret', messages: [{ id: 'u1', role: 'user', content: 'Add the hp_najwa Wi-Fi' }, msg] };
    S.cache.set(chat.id, chat);
    S.current = chat;
    renderChat();
    await new Promise((r) => setTimeout(r, 200));
    const box = document.querySelector('.secret-ask');
    if (!box) return null;
    const input = box.querySelector('input');
    const asks = box.closest('.asks');
    const shot = { type: input.type, title: box.querySelector('.approval-title').textContent, give: box.querySelector('button[type=submit]').textContent,
      afterText: !!asks && !!asks.previousElementSibling && asks.previousElementSibling.textContent.includes('I need the Wi-Fi password') };
    if (lang !== 'en') { return { ...shot, keep: true }; }
    let sent = null;
    const approve = api.ai.approve;
    api.ai.approve = async (provider, model, payload) => { sent = payload; return true; };
    input.value = "Tr0ub4dor&3 it's١٢";
    input.dispatchEvent(new Event('input'));
    const typed = input.value;
    box.requestSubmit();
    await new Promise((r) => setTimeout(r, 300));
    api.ai.approve = approve;
    const kept = JSON.stringify(chat).includes('Tr0ub4dor');
    const after = document.querySelector('.approval-done') ? document.querySelector('.approval-done').textContent : '';
    S.cache.delete(chat.id);
    S.current = before;
    renderChat();
    return { ...shot, typed, secret: sent && sent.secret, choice: sent && sent.choice, kept, state: msg.approvals[0].state, after };
  }, lang);
  const secretAr = await secretAsk('ar');
  await page.screenshot({ path: path.join(SHOTS, 'secret-box-ar.png') });
  const secretEn = await secretAsk('en');
  out(`agent: a password request shows a private box at the end of the reply; the value goes with the answer and isn't kept in the chat (${JSON.stringify({ secretEn, secretAr })})`, !!secretEn && secretEn.type === 'password' && secretEn.afterText && secretEn.typed === "Tr0ub4dor&3 it's12" && secretEn.secret === "Tr0ub4dor&3 it's12" && secretEn.choice === 'once' && !secretEn.kept && secretEn.state === 'once' && /given/.test(secretEn.after) && !!secretAr && /إرسال إلى الوكيل/.test(secretAr.give));
  // "Allow all for this chat": a warning first; Cancel sends nothing, confirming sends "all".
  const allowAllUi = async (confirm, shot) => page.evaluate(async ({ confirm, shot }) => {
    const before = S.current;
    const msg = { id: 'ui-all-m', role: 'assistant', content: 'Turning it off on the connection:', model: { provider: 'ollama', model: 'llama3.2' }, pending: true, tools: [],
      approvals: [{ runId: 'local:ui-all', approvalId: null, title: 'Run a command', description: '⚠️ This command runs as administrator.', command: '$ sudo nmcli connection modify hp_najwa ipv6.method disabled', choices: ['once', 'all', 'deny'], askKind: 'command', state: 'pending' }] };
    const chat = { id: 'ui-all', title: 'All', messages: [{ id: 'u1', role: 'user', content: 'Turn off IPv6' }, msg] };
    S.cache.set(chat.id, chat);
    S.current = chat;
    renderChat();
    await new Promise((r) => setTimeout(r, 200));
    let sent = null;
    const approve = api.ai.approve;
    api.ai.approve = async (provider, model, payload) => { sent = payload; return true; };
    const btn = [...document.querySelectorAll('.asks .approval-buttons button')].find((b) => /Allow all/.test(b.textContent));
    const labels = [...document.querySelectorAll('.asks .approval-buttons button')].map((b) => b.textContent);
    btn.click();
    await new Promise((r) => setTimeout(r, 300));
    const dialog = document.querySelector('dialog.modal');
    const warning = dialog ? dialog.textContent : '';
    if (shot) return { labels, warning, keep: true };
    [...dialog.querySelectorAll('button')].find((b) => b.textContent === (confirm ? 'Allow all' : 'Cancel')).click();
    await new Promise((r) => setTimeout(r, 300));
    api.ai.approve = approve;
    S.cache.delete(chat.id);
    S.current = before;
    renderChat();
    return { labels, warning: warning.slice(0, 80), sent: sent && sent.choice, state: msg.approvals[0].state };
  }, { confirm, shot });
  const allShot = await allowAllUi(false, true);
  await page.screenshot({ path: path.join(SHOTS, 'allow-all-warning.png') });
  await page.evaluate(() => document.querySelectorAll('dialog.modal').forEach((d) => d.close()));
  const allCancel = await allowAllUi(false);
  const allYes = await allowAllUi(true);
  out(`agent: "Allow all for this chat" warns first; Cancel sends nothing, confirming sends it (${JSON.stringify({ allCancel, allYes })})`, allShot.labels.includes('Allow all for this chat') && /sudo/.test(allShot.warning) && /12 hours/.test(allShot.warning) && allCancel.sent === null && allCancel.state === 'pending' && allYes.sent === 'all' && allYes.state === 'all');
  if (errs.length) { failed++; console.log('page errors:', errs); }
  console.log(failed ? `${failed} failed` : `All passed. Screenshots in ${SHOTS}`);
  await browser.close(); srv.close();
  process.exit(failed ? 1 : 0);
});
