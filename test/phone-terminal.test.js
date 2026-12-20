// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The phone's terminal for models (src/phone-terminal.js): nothing runs
// before the user allows it, and ADB commands are read like the adb program's.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { phoneTerminal, terminalNote, parseDevice, parseAdb } = require('../src/phone-terminal');

test('device addresses and adb commands', () => {
  assert.deepStrictEqual(parseDevice('192.168.8.149'), { host: '192.168.8.149', port: 5555 });
  assert.deepStrictEqual(parseDevice(' 192.168.8.149:37000 '), { host: '192.168.8.149', port: 37000 });
  assert.deepStrictEqual(parseDevice('sony-tv.local'), { host: 'sony-tv.local', port: 5555 });
  assert.strictEqual(parseDevice('192.168.8.149:99999'), null);
  assert.strictEqual(parseDevice('a b; rm -rf /'), null);
  assert.deepStrictEqual(parseAdb('shell getprop ro.product.model'), { op: 'shell', args: ['getprop ro.product.model'] });
  assert.deepStrictEqual(parseAdb('adb -s 192.168.8.149:5555 shell pm list packages | grep netflix'), { op: 'shell', args: ['pm list packages | grep netflix'] });
  assert.deepStrictEqual(parseAdb('install https://example.com/app.apk -r'), { op: 'install', args: ['https://example.com/app.apk', '-r'] });
  assert.deepStrictEqual(parseAdb('connect'), { op: 'connect', args: [] });
  assert.strictEqual(parseAdb('shell'), null);
  assert.strictEqual(parseAdb('forward tcp:1 tcp:2'), null);
});

function rig(answers) {
  const asked = [];
  const ran = [];
  const native = {
    run: async (o) => { ran.push(['run', o]); return { code: 0, output: '3 packets transmitted, 3 received', cut: false, timedOut: false }; },
    adb: async (o) => { ran.push(['adb', o]); return o.op === 'shell' ? { code: 0, output: 'BRAVIA 4K', cut: false, timedOut: false } : { code: -1, output: '', timedOut: true }; }
  };
  const approve = async (q) => { asked.push(q); return answers.shift(); };
  return { asked, ran, tools: phoneTerminal({ native, approve, allowed: new Set() }) };
}

test('nothing runs until the user allows it; "for this chat" stops the asking', async () => {
  const { asked, ran, tools } = rig(['deny', 'session']);
  const no = await tools.run('run_command', { command: 'ping -c 3 192.168.8.149' });
  assert.ok(no.error && /said no/.test(no.text));
  assert.strictEqual(ran.length, 0);
  assert.strictEqual(asked[0].title, 'Run on this phone');
  assert.strictEqual(asked[0].command, '$ ping -c 3 192.168.8.149');
  assert.deepStrictEqual(asked[0].choices, ['once', 'session', 'deny']);   // never "Always allow"
  const yes = await tools.run('run_command', { command: 'ping -c 3 192.168.8.149', timeout_seconds: 5 });
  assert.match(yes.text, /3 received\n\[exit code 0\]$/);
  assert.deepStrictEqual(ran[0], ['run', { command: 'ping -c 3 192.168.8.149', timeoutMs: 5000 }]);
  await tools.run('run_command', { command: 'ip route' });
  assert.strictEqual(asked.length, 2);
  assert.strictEqual(ran.length, 2);
});

test('adb: asked per device, the command as adb would show it, and a timeout said so', async () => {
  const { asked, ran, tools } = rig(['once', 'once']);
  const r = await tools.run('adb', { device: '192.168.8.149', command: 'shell getprop ro.product.model' });
  assert.match(r.text, /BRAVIA 4K/);
  assert.strictEqual(asked[0].title, 'ADB on 192.168.8.149:5555');
  assert.strictEqual(asked[0].command, 'adb -s 192.168.8.149:5555 shell getprop ro.product.model');
  assert.deepStrictEqual(ran[0][1], { host: '192.168.8.149', port: 5555, op: 'shell', args: ['getprop ro.product.model'], timeoutMs: 120000 });
  const slow = await tools.run('adb', { device: '192.168.8.149', command: 'install https://example.com/a.apk', timeout_seconds: 9999 });
  assert.match(slow.text, /Stopped after 600 s/);
  // Not asked for something it can't do.
  const bad = await tools.run('adb', { device: '192.168.8.149', command: 'sideload x.zip' });
  assert.ok(bad.error);
  assert.strictEqual(asked.length, 2);
  assert.strictEqual(tools.emoji({ name: 'adb' }), '📺');
  assert.strictEqual(tools.describe({ name: 'run_command', args: { command: 'ls' } }), '$ ls');
  assert.match(terminalNote('Be kind.', '/data/x/terminal'), /^Be kind\.\n\n.*run_command, working in \/data\/x\/terminal/);
});

test('wired up: the Android plugin, its ADB library and the phone\'s replies', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('android/app/src/main/java/com/bandaraltariqi/najwa/MainActivity.java'), /registerPlugin\(TerminalPlugin\.class\)/);
  assert.match(read('android/app/build.gradle'), /implementation "dev\.mobile:dadb:/);
  assert.match(read('android/app/src/main/java/com/bandaraltariqi/najwa/TerminalPlugin.java'), /@CapacitorPlugin\(name = "Terminal"\)/);
  const bridge = read('mobile/src/bridge.js');
  assert.match(bridge, /registerPlugin\('Terminal'\)/);
  assert.match(bridge, /sets\.push\(phoneTerminal\(/);
  assert.match(read('THIRD-PARTY-NOTICES.md'), /\[dadb\]/);
});
