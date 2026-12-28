// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Files an agent made on the computer and named in its reply (Hermes can't
// send the file itself): the paths found in the reply, and which of them the
// computer opens, saves or sends to the phone.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AgentFiles = require('../renderer/agent-files');
const { checkFile, readFile, readPicture, FileRefused } = require('../src/agent-files-desktop');
const { linkKey, remoteComputers } = require('../src/remote');
const { startRemoteServer } = require('../src/remote-server');
const { toBase64 } = require('../src/sync');

test('the file paths in a reply: Hermes\'s Word file, in Arabic text too, once each', () => {
  const reply = 'الملف موجود بصيغة Word هنا:\n\n/home/bandar/deem_guides_rewritten/Deem_Data_Rights_Management_Guide_AR.docx\n\n' +
    'تم. نسخت ملف وورد إلى مجلد التسليم النهائي: `/home/bandar/deem_final_delivery/Deem_Guide_AR.docx`.\n' +
    'Again: /home/bandar/deem_final_delivery/Deem_Guide_AR.docx, and ~/reports/q4.xlsx and /home/bandar/a%20b.pdf.';
  assert.deepStrictEqual(AgentFiles.filePaths(reply), [
    '/home/bandar/deem_guides_rewritten/Deem_Data_Rights_Management_Guide_AR.docx',
    '/home/bandar/deem_final_delivery/Deem_Guide_AR.docx',
    '~/reports/q4.xlsx',
    '/home/bandar/a%20b.pdf'
  ]);
});

test('not files: links, other kinds, climbing up, and the model\'s thinking', () => {
  assert.deepStrictEqual(AgentFiles.filePaths('See https://example.com/files/guide.pdf and www.x.com/a.docx'), []);
  assert.deepStrictEqual(AgentFiles.filePaths('Run /home/me/install.sh or /home/me/.ssh/id_rsa'), []);
  assert.deepStrictEqual(AgentFiles.filePaths('/home/me/../../etc/passwd.txt'), []);
  assert.deepStrictEqual(AgentFiles.filePaths('<think>maybe /home/me/draft.docx</think>The final one is /home/me/final.docx'), ['/home/me/final.docx']);
  assert.ok(AgentFiles.filePaths(`/${'a'.repeat(100000)} x`).length === 0);
});

test('a shell pattern for several files is each of them; a wildcard names no file', () => {
  assert.deepStrictEqual(AgentFiles.filePaths('Updated `~/.openclaw/workspace-{partnerships,sales,support}/SOUL.md` as asked.'),
    ['~/.openclaw/workspace-partnerships/SOUL.md', '~/.openclaw/workspace-sales/SOUL.md', '~/.openclaw/workspace-support/SOUL.md']);
  assert.deepStrictEqual(AgentFiles.filePaths('See /home/me/{a,b}/{x,y}.md'), ['/home/me/a/x.md', '/home/me/a/y.md', '/home/me/b/x.md', '/home/me/b/y.md']);
  assert.deepStrictEqual(AgentFiles.filePaths('All of ~/notes/*.md and ~/notes/day?.txt and ~/x/{only}.md'), []);
});

test('a path inside a command in a code block is an instruction, not a file; one alone on its line counts', () => {
  assert.deepStrictEqual(AgentFiles.filePaths("Run:\n```bash\nprintf '%s' 'PASS' > ~/hp_psk.txt\nchmod 600 ~/hp_psk.txt\n```\nThen tell me."), []);
  assert.deepStrictEqual(AgentFiles.filePaths('Saved:\n```\n/home/me/report.pdf\n```'), ['/home/me/report.pdf']);
});

test('a file Hermes names with MEDIA: counts too', () => {
  assert.deepStrictEqual(AgentFiles.filePaths('MEDIA:/home/me/.hermes/cache/images/tv.png\n\nHere: MEDIA:~/out/report.pdf'),
    ['/home/me/.hermes/cache/images/tv.png', '~/out/report.pdf']);
});

test('Hermes\' cache of what it made is open (pictures and documents), the rest of ~/.hermes is not', () => {
  const { root, home, tmp } = homeWith();
  const put = (rel, body) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return p; };
  const refused = (p) => assert.throws(() => checkFile(p, { home, tmp }), FileRefused, p);
  try {
    const shot = put('.hermes/cache/images/tv.png', 'png');
    put('.hermes/profiles/work/cache/documents/notes.pdf', 'pdf');
    assert.strictEqual(checkFile(shot, { home, tmp }).mime, 'image/png');
    assert.strictEqual(checkFile('~/.hermes/profiles/work/cache/documents/notes.pdf', { home, tmp }).name, 'notes.pdf');
    assert.strictEqual(readPicture('~/.hermes/cache/images/tv.png', { home, tmp }), `data:image/png;base64,${Buffer.from('png').toString('base64')}`);
    // Only pictures are shown as pictures.
    assert.throws(() => readPicture('~/.hermes/profiles/work/cache/documents/notes.pdf', { home, tmp }), FileRefused);
    refused(put('.hermes/.env.txt', 'KEY=1'));
    refused(put('.hermes/auth/token.txt', 'secret'));
    refused(put('.hermes/cache/.hidden/x.png', 'png'));
    refused(put('.hermes/profiles/.x/cache/y.png', 'png'));
    refused(put('.config/cache/z.png', 'png'));
    // A link in the cache to a key file is still refused.
    fs.symlinkSync(path.join(home, '.hermes', 'auth', 'token.txt'), path.join(home, '.hermes', 'cache', 'images', 'token.txt'));
    refused(path.join(home, '.hermes', 'cache', 'images', 'token.txt'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function homeWith() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-agent-files-'));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const outside = path.join(root, 'outside');
  for (const d of [home, tmp, outside, path.join(home, 'docs'), path.join(home, '.ssh'), path.join(home, '.hermes', 'out')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, 'docs', 'Guide AR.docx'), 'word');
  fs.writeFileSync(path.join(home, '.ssh', 'notes.txt'), 'secret');
  fs.writeFileSync(path.join(home, '.hermes', 'out', 'report.pdf'), 'pdf');
  fs.writeFileSync(path.join(home, 'docs', 'run.sh'), 'echo');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(home, 'docs', 'link.txt'));
  fs.symlinkSync(path.join(home, '.ssh', 'notes.txt'), path.join(home, 'docs', 'notes.txt'));
  const big = fs.openSync(path.join(home, 'docs', 'big.pdf'), 'w');
  fs.ftruncateSync(big, 26 * 1024 * 1024);
  fs.closeSync(big);
  fs.writeFileSync(path.join(tmp, 'chart.png'), 'png');
  return { root, home, tmp, outside };
}

test('the computer serves a document in the home folder (with ~/ and %20 too), and the temporary folder', () => {
  const { root, home, tmp } = homeWith();
  try {
    const f = checkFile(path.join(home, 'docs', 'Guide AR.docx'), { home, tmp });
    assert.strictEqual(f.name, 'Guide AR.docx');
    assert.strictEqual(f.mime, AgentFiles.KINDS.docx);
    assert.strictEqual(checkFile('~/docs/Guide AR.docx', { home, tmp }).size, 4);
    assert.strictEqual(checkFile(`${home}/docs/Guide%20AR.docx`, { home, tmp }).name, 'Guide AR.docx');
    assert.strictEqual(checkFile(path.join(tmp, 'chart.png'), { home, tmp }).mime, 'image/png');
    const r = readFile('~/docs/Guide AR.docx', { home, tmp });
    assert.strictEqual(Buffer.from(r.data, 'base64').toString(), 'word');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('and refuses hidden folders, links out of them or out of home, other kinds, big files and missing ones', () => {
  const { root, home, tmp, outside } = homeWith();
  const refused = (p, re) => assert.throws(() => checkFile(p, { home, tmp }), (e) => e instanceof FileRefused && (!re || re.test(e.message)), p);
  try {
    refused(path.join(home, '.ssh', 'notes.txt'), /home folder/);
    refused(path.join(home, '.hermes', 'out', 'report.pdf'), /home folder/);
    refused(path.join(home, 'docs', 'notes.txt'), /home folder/);   // a link into ~/.ssh
    refused(path.join(home, 'docs', 'link.txt'), /home folder/);    // a link out of home
    refused(path.join(outside, 'secret.txt'), /home folder/);
    refused(path.join(home, 'docs', 'run.sh'), /home folder/);
    refused(path.join(home, 'docs'), /home folder/);
    refused(path.join(home, 'docs', 'big.pdf'), /25 MB/);
    refused(path.join(home, 'docs', 'gone.docx'), /isn't on this computer anymore/);
    refused('docs/Guide AR.docx', /home folder/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('each file shows the folder it is in, short, so two of the same name can be told apart', () => {
  assert.strictEqual(AgentFiles.folderOf('/home/bandar/deem_guides_rewritten/Guide_AR.docx'), '~/deem_guides_rewritten');
  assert.strictEqual(AgentFiles.folderOf('/home/bandar/Guide_AR.docx'), '~');
  assert.strictEqual(AgentFiles.folderOf('~/work/a/b/c/Guide.docx'), '…/b/c');
  assert.strictEqual(AgentFiles.folderOf('/Users/sam/My%20Docs/x.pdf'), '~/My Docs');
  assert.strictEqual(AgentFiles.folderOf('/tmp/chart.png'), '/tmp');
  assert.notStrictEqual(AgentFiles.folderOf('/home/b/deem_guides/G.docx'), AgentFiles.folderOf('/home/b/deem_guides_rewritten/G.docx'));
});

test('the phone gets the file from the linked computer that has it, else says where it must be', async () => {
  const { root, home, tmp } = homeWith();
  const key = toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    getKey: async () => linkKey(key),
    handlers: { hello: async () => ({ app: 'balimda', name: 'Desk' }), file: async (msg) => readFile(msg.path, { home, tmp }) }
  });
  const desk = { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true };
  // A port nothing listens on: a computer that's off.
  const off = { id: 'off', name: 'BandarPC', addrs: ['127.0.0.1'], port: 9, enabled: true };
  const phone = (computers) => remoteComputers({ getKey: async () => key, getComputers: async () => computers });
  try {
    const got = await phone({ off, desk }).file(path.join(home, 'docs', 'Guide AR.docx'));
    assert.strictEqual(got.name, 'Guide AR.docx');
    assert.strictEqual(Buffer.from(got.data, 'base64').toString(), 'word');
    // Made on a computer that isn't linked (the phone talks to Hermes there directly).
    await assert.rejects(phone({ desk }).file('/home/other/made/Report.docx'),
      (err) => /^Report\.docx isn't on Desk\. It may not have been made yet/.test(err.message));
    await assert.rejects(phone({ desk, off }).file('/home/other/made/Report.docx'),
      (err) => /^Couldn't reach BandarPC to get Report\.docx\..*another computer/.test(err.message));
    // A real refusal from the computer is said as it is.
    await assert.rejects(phone({ desk }).file(path.join(home, '.ssh', 'notes.txt')), (err) => /only opens documents/.test(err.message));
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the computer app, the phone and the chat are wired up', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const main = read('main.js');
  assert.match(main, /file: async \(msg\) => agentFiles\.readFile\(msg\.path\)/);
  for (const ch of ['files:open', 'files:show', 'files:save']) assert.ok(main.includes(`ipcMain.handle('${ch}'`), ch);
  assert.match(read('preload.js'), /files: \{\s*open: invoke\('files:open'\)/);
  assert.match(read('mobile/src/bridge.js'), /const f = await computers\.file\(path\);\s*await shareBinary\(f\.name, f\.data, f\.mime\);/);
  assert.match(read('src/remote.js'), /call\(await locate\(computer\), 'file', \{ path \}/);
  assert.match(read('renderer/app.js'), /!isUser && !msg\.pending \? agentFileList\(msg\) : null/);
  assert.match(read('renderer/index.html'), /<script src="agent-files\.js"><\/script>/);
  assert.match(read('scripts/build-web.mjs'), /renderer\/agent-files\.js/);
});
