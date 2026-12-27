// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The agent asking for a password in a private box (ask_secret): the model
// only ever gets a placeholder, and the real value is used on the computer.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { agentTools, DEFS } = require('../src/agent/tools');
const { createFirewall } = require('../src/agent/firewall');
const { createCheckpoints } = require('../src/agent/checkpoints');
const { backgroundJobs } = require('../src/agent/shell');
const { agentPrompt } = require('../src/agent/instructions');
const { localApprovals } = require('../src/local-approvals');

const SECRET = "Tr0ub4dor&3 it's-wifi";

function setup({ answer, cloud = true, secrets = new Map() } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-secret-test-')));
  const asked = [];
  const firewall = createFirewall({ cloud });
  const t = agentTools({
    root,
    chatId: 'c1',
    mode: 'auto',
    options: { dryRun: 'off', secrets },
    firewall,
    approve: async (a) => { asked.push(a); return a.kind === 'secret' ? answer : 'once'; },
    checkpoints: createCheckpoints(path.join(root, '..', `${path.basename(root)}-cps`)),
    jobs: backgroundJobs()
  });
  return { root, t, asked, firewall, secrets };
}

test('the firewall uses a given secret by name and hides it everywhere, from local models too', () => {
  for (const cloud of [true, false]) {
    const f = createFirewall({ cloud });
    f.give('WIFI_PASSWORD', SECRET);
    assert.strictEqual(f.restore("nmcli --ask no password '«secret:WIFI_PASSWORD»'"), `nmcli --ask no password '${SECRET}'`);
    assert.strictEqual(f.scrub(`Wrong key ${SECRET} for hp`).text, 'Wrong key «secret:WIFI_PASSWORD» for hp');
    assert.strictEqual(f.restore('«secret:OTHER»'), '«secret:OTHER»');
    assert.strictEqual(f.restore("x '«secret:WIFI_PASSWORD»'", { shell: true }), `x '${SECRET.replace(/'/g, "'\\''")}'`);
  }
});

test('ask_secret: the model gets a placeholder, and a command with it runs with the real value', async () => {
  const { root, t, asked, secrets } = setup({ answer: { choice: 'once', value: SECRET } });
  const r = await t.run('ask_secret', { name: 'wifi password', label: 'Wi-Fi password for hp_najwa', why: 'To add the network' });
  assert.strictEqual(asked[0].kind, 'secret');
  assert.strictEqual(asked[0].title, 'Wi-Fi password for hp_najwa');
  assert.ok(!r.error);
  assert.match(r.text, /«secret:WIFI_PASSWORD»/);
  assert.ok(!r.text.includes(SECRET) && !r.label.includes(SECRET));
  assert.strictEqual(secrets.get('WIFI_PASSWORD'), SECRET);

  const run = await t.run('run_command', { command: `node -e "require('fs').writeFileSync('got.txt', process.argv[1]); console.log(process.argv[1])" '«secret:WIFI_PASSWORD»'` });
  assert.strictEqual(fs.readFileSync(path.join(root, 'got.txt'), 'utf8'), SECRET);
  assert.ok(!run.text.includes(SECRET), 'the output it reads back is hidden');
  assert.ok(!run.label.includes(SECRET), 'the step shown in the chat keeps the placeholder');

  // Asked again in the same chat: not asked twice.
  const again = await t.run('ask_secret', { name: 'WIFI_PASSWORD', label: 'x' });
  assert.strictEqual(asked.filter((a) => a.kind === 'secret').length, 1);
  assert.match(again.text, /already gave/);
});

test('ask_secret: refused or empty, nothing is kept', async () => {
  for (const answer of [{ choice: 'deny', value: '' }, { choice: 'once', value: '' }, 'deny']) {
    const { t, firewall, secrets } = setup({ answer });
    const r = await t.run('ask_secret', { name: 'TOKEN', label: 'GitHub token' });
    assert.ok(r.error);
    assert.ok(!firewall.hasGiven('TOKEN'));
    assert.strictEqual(secrets.size, 0);
  }
});

test('the agent is told to use the box, never the chat or a file', () => {
  assert.ok(DEFS.ask_secret);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-secret-prompt-'));
  assert.match(agentPrompt({ root, mode: 'ask' }), /ask_secret[^\n]*Never ask the user to type a secret in the chat or save it in a file/);
});

test('local approvals: a private box answers with the value; other questions stay as they were', async () => {
  const ap = localApprovals();
  const cards = [];
  const ask = ap.asker((e) => cards.push(e));
  const secret = ask({ title: 'Wi-Fi password', kind: 'secret', choices: ['once', 'deny'] });
  const plain = ask({ title: 'Run ls', kind: 'command' });
  assert.strictEqual(cards[0].askKind, 'secret');
  assert.ok(!('secret' in cards[0]) && !JSON.stringify(cards).includes(SECRET));
  assert.ok(ap.answer({ runId: cards[0].runId, choice: 'once', secret: SECRET }));
  assert.ok(ap.answer({ runId: cards[1].runId, choice: 'session', secret: 'ignored' }));
  assert.deepStrictEqual(await secret, { choice: 'once', value: SECRET });
  assert.strictEqual(await plain, 'session');

  const denied = ask({ title: 'Token', kind: 'secret' });
  ap.answer({ runId: cards[2].runId, choice: 'deny', secret: SECRET });
  assert.deepStrictEqual(await denied, { choice: 'deny', value: '' });
});

test('the desktop app keeps given secrets per chat in memory, and out of the run replay', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /const chatSecrets = new Map\(\)/);
  assert.match(main, /for \(const \[name, value\] of secrets\) firewall\.give\(name, value\)/);
  assert.match(main, /choice: typeof choice === 'string' \? choice : choice\.choice/);
});

test('a given secret goes into a command on one of the user\'s machines (SSH), and its output hides it', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-secret-ssh-')));
  const ran = [];
  const t = agentTools({
    root,
    chatId: 'c1',
    mode: 'auto',
    options: { dryRun: 'off', machines: 'hp = bandar@hp : auto', sshRun: async (host, command) => { ran.push(command); return { code: 0, output: `connected with ${SECRET}` }; } },
    firewall: createFirewall({ cloud: true }),
    approve: async (a) => (a.kind === 'secret' ? { choice: 'once', value: SECRET } : 'once'),
    checkpoints: createCheckpoints(path.join(root, '..', `${path.basename(root)}-cps`)),
    jobs: backgroundJobs()
  });
  await t.run('ask_secret', { name: 'WIFI_PASSWORD', label: 'Wi-Fi password' });
  const r = await t.run('run_on_machine', { machine: 'hp', command: "nmcli dev wifi connect hp_najwa password '«secret:WIFI_PASSWORD»'" });
  assert.strictEqual(ran[0], `nmcli dev wifi connect hp_najwa password '${SECRET.replace(/'/g, "'\\''")}'`);
  assert.ok(!r.text.includes(SECRET) && !r.label.includes(SECRET));
});
