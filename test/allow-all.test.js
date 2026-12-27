// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// "Allow all for this chat": after one tap (and its warning), the agent's
// file changes and commands in that chat, risky ones too, stop asking.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { allowAll } = require('../src/local-approvals');

test('offered on file changes and commands, last before Deny, and remembered for the chat', async () => {
  const gate = allowAll();
  const shown = [];
  const answers = ['all'];
  const ask = async (card) => { shown.push(card); return answers.shift() || 'deny'; };
  const approve = gate.wrap(ask, 'chat-1', 'ask');
  assert.strictEqual(await approve({ title: 'Run a command', kind: 'command', choices: ['once', 'deny'] }), 'all');
  assert.deepStrictEqual(shown[0].choices, ['once', 'all', 'deny']);
  // Risky or not, edits and commands no longer ask in this chat.
  assert.strictEqual(await approve({ title: 'sudo nmcli …', kind: 'command', choices: ['once', 'deny'] }), 'all');
  assert.strictEqual(await gate.wrap(ask, 'chat-1', 'ask')({ title: 'Edit a.js', kind: 'edit', choices: ['once', 'session', 'deny'] }), 'all');
  assert.strictEqual(shown.length, 1);
  // Another chat still asks.
  assert.strictEqual(await gate.wrap(ask, 'chat-2', 'ask')({ title: 'x', kind: 'command' }), 'deny');
  assert.strictEqual(shown.length, 2);
});

test('the budget, adding a connector and a password still ask; changing the mode ends it', async () => {
  const gate = allowAll();
  const shown = [];
  const ask = async (card) => { shown.push(card); return card.kind === 'command' ? 'all' : 'once'; };
  await gate.wrap(ask, 'c', 'auto')({ kind: 'command', choices: ['once', 'deny'] });
  for (const kind of ['budget', 'install', 'secret']) {
    await gate.wrap(ask, 'c', 'auto')({ kind, choices: ['once', 'deny'] });
    assert.deepStrictEqual(shown[shown.length - 1].choices, ['once', 'deny'], kind);
  }
  assert.strictEqual(shown.length, 4);
  assert.ok(gate.has('c'));
  gate.wrap(ask, 'c', 'ask');
  assert.ok(!gate.has('c'), 'a different mode for the chat ends it');
  // No chat id: nothing to remember it for, so it isn't offered.
  await gate.wrap(ask, null, 'ask')({ kind: 'command', choices: ['once', 'deny'] });
  assert.deepStrictEqual(shown[shown.length - 1].choices, ['once', 'deny']);
});

test('wired in: the agent\'s approvals go through it, "all" is an Allow to the tools, and the window warns first', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /allowedAll\.wrap\(approvals\.asker\(onInfo, signal, origin\), req\.chatId \? String\(req\.chatId\) : null, mode\)/);
  assert.match(main, /return choice === 'all' \? 'once' : choice;/);
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(app, /if \(c !== 'all' \|\| await allowAllWarning\(\)\) answerApproval\(chat, msg, a, c\);/);
});

test('it ends after 12 hours: the agent asks again', async () => {
  const { ALLOW_ALL_MS } = require('../src/local-approvals');
  assert.strictEqual(ALLOW_ALL_MS, 12 * 60 * 60 * 1000);
  let t = 1000;
  const gate = allowAll({ now: () => t });
  const shown = [];
  const ask = async (card) => { shown.push(card); return 'all'; };
  const approve = gate.wrap(ask, 'c', 'ask');
  await approve({ kind: 'command' });
  t += ALLOW_ALL_MS - 1;
  assert.strictEqual(await approve({ kind: 'command' }), 'all');
  assert.strictEqual(shown.length, 1, 'still allowed just before 12 hours');
  t += 1;
  assert.ok(!gate.has('c'));
  await approve({ kind: 'command' });
  assert.strictEqual(shown.length, 2, 'asked again at 12 hours, even in the same reply');
});
