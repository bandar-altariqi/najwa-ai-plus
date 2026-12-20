// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// A terminal for models on an Android phone (the Terminal plugin,
// android/…/TerminalPlugin.java): run_command runs a shell command on the
// phone, and adb speaks ADB to a device on the network (a TV, another phone),
// since a phone has no adb program. Nothing runs before the user allows it on
// the card in the chat (once, or for the rest of this chat).

'use strict';

const ADB_OPS = ['connect', 'shell', 'install', 'uninstall', 'push', 'pull', 'reboot', 'root', 'unroot'];
const MAX_SECONDS = 600;

const DEFS = [
  {
    name: 'run_command',
    description: 'Run a shell command on this Android phone (sh, as the Najwa AI app: no root, in its own folder). It has the phone\'s built-in tools (ping -c 3, ip addr, ip route, cat /proc/net/arp, getprop, ls, toybox…), but no adb program: for ADB use the adb tool. The user approves each command. Output is cut at 20,000 characters; a command that doesn\'t end stops after timeout_seconds (30 by default), so use ping -c.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command, e.g. "ping -c 3 192.168.8.149"' },
        timeout_seconds: { type: 'number', description: 'Stop it after this many seconds (default 30, at most 600)' }
      },
      required: ['command']
    }
  },
  {
    name: 'adb',
    description: 'ADB to an Android device on the network (an Android TV, a phone, a box) with network debugging on, from this phone. command is what follows "adb" on a computer: connect (check it\'s reachable and allowed; the first time, someone must tap Allow on the device), shell <command>, install <APK: a path on this phone or an https link>, uninstall <package>, push <file on this phone or https link> <path on the device>, pull <path on the device> [name on this phone], reboot [bootloader|recovery], root, unroot. The usual port is 5555. Android 11+ "Wireless debugging" (with a pairing code) isn\'t supported: the device needs ADB over network on a fixed port. The user approves each command.',
    parameters: {
      type: 'object',
      properties: {
        device: { type: 'string', description: 'The device\'s address, e.g. "192.168.8.149" or "192.168.8.149:5555"' },
        command: { type: 'string', description: 'e.g. "shell getprop ro.product.model" or "install https://example.com/app.apk"' },
        timeout_seconds: { type: 'number', description: 'Stop after this many seconds (default 120, at most 600)' }
      },
      required: ['device', 'command']
    }
  }
];

/** "192.168.8.149:5555" → { host, port }; null if it isn't an address. */
function parseDevice(device) {
  const m = /^\s*\[?([A-Za-z0-9.-]+|[0-9A-Fa-f:]+)\]?(?::(\d{1,5}))?\s*$/.exec(String(device || ''));
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : 5555;
  return port > 0 && port < 65536 ? { host: m[1], port } : null;
}

/** "shell getprop x" → { op: 'shell', args: ['getprop x'] }; null if it isn't one we know. */
function parseAdb(command) {
  const text = String(command || '').trim().replace(/^adb\s+(-s\s+\S+\s+)?/, '');
  const m = /^(\S+)\s*([\s\S]*)$/.exec(text);
  if (!m || !ADB_OPS.includes(m[1])) return null;
  const rest = m[2].trim();
  if (m[1] === 'shell') return rest ? { op: 'shell', args: [rest] } : null;
  return { op: m[1], args: rest ? rest.split(/\s+/) : [] };
}

const seconds = (s, fallback) => Math.min(MAX_SECONDS, Math.max(1, Number(s) || fallback));

function resultText(r, limit) {
  let text = String(r.output || '').trimEnd() || '(no output)';
  if (r.cut) text += '\n[The output was cut at 20,000 characters.]';
  if (r.timedOut) text += `\n[Stopped after ${limit} s: it hadn't finished.]`;
  else text += `\n[exit code ${r.code}]`;
  return text;
}

/**
 * The toolset (see combineTools in src/tool-chat.js).
 * @param native   the Terminal plugin: run({command, timeoutMs}), adb({host, port, op, args, timeoutMs})
 * @param approve  asks the user (src/local-approvals.js): resolves 'once' | 'session' | 'deny'
 * @param allowed  a Set of what the user allowed for this chat (filled in here)
 */
function phoneTerminal({ native, approve, allowed = new Set() }) {
  const ask = async (key, question) => {
    if (allowed.has(key)) return true;
    const choice = await approve({ ...question, choices: ['once', 'session', 'deny'] });
    if (choice === 'session') allowed.add(key);
    return choice === 'once' || choice === 'session';
  };
  const NO = { text: 'The user said no to this. Don\'t run it unless they ask for it again.', error: true };
  const failed = (err) => ({ text: `It didn't run: ${(err && err.message) || err}`, error: true });

  async function run(name, args = {}) {
    if (name === 'run_command') {
      const command = String(args.command || '').trim();
      if (!command) return { text: 'command is needed.', error: true };
      const limit = seconds(args.timeout_seconds, 30);
      if (!await ask('terminal:phone', { title: 'Run on this phone', command: `$ ${command}`, description: 'A command in this phone\'s terminal.' })) return NO;
      try {
        return { text: resultText(await native.run({ command, timeoutMs: limit * 1000 }), limit) };
      } catch (err) {
        return failed(err);
      }
    }
    if (name === 'adb') {
      const device = parseDevice(args.device);
      if (!device) return { text: `"${args.device}" isn't a device address. Give its IP, like 192.168.8.149 or 192.168.8.149:5555.`, error: true };
      const cmd = parseAdb(args.command);
      if (!cmd) return { text: `"${args.command}" isn't an adb command this phone can do. Use one of: ${ADB_OPS.join(', ')} (shell needs a command).`, error: true };
      const where = `${device.host}:${device.port}`;
      const limit = seconds(args.timeout_seconds, 120);
      const shown = `adb -s ${where} ${cmd.op}${cmd.args.length ? ` ${cmd.args.join(' ')}` : ''}`;
      if (!await ask(`terminal:adb:${where}`, { title: `ADB on ${where}`, command: shown, description: 'A command sent from this phone to that device.' })) return NO;
      try {
        return { text: resultText(await native.adb({ ...device, op: cmd.op, args: cmd.args, timeoutMs: limit * 1000 }), limit) };
      } catch (err) {
        return failed(err);
      }
    }
    return { text: `There's no tool called ${name}.`, error: true };
  }

  return {
    defs: DEFS,
    owns: (name) => name === 'run_command' || name === 'adb',
    describe: (call) => {
      const a = call.args || call.arguments || {};
      const text = call.name === 'adb' ? `adb ${a.device || ''} ${a.command || ''}` : `$ ${a.command || ''}`;
      return text.length > 90 ? `${text.slice(0, 89)}…` : text;
    },
    emoji: (call) => (call.name === 'adb' ? '📺' : '💻'),
    run
  };
}

// What the model is told about it.
function terminalNote(system, home) {
  const note = `You have a terminal on this Android phone (run_command${home ? `, working in ${home}` : ''}) and an ADB client for devices on the network (adb). Use them when the user asks you to check or control something on their network (ping a device, run adb commands on a TV): don't say you can't. Each command waits for the user to allow it.`;
  return system ? `${system}\n\n${note}` : note;
}

module.exports = { phoneTerminal, terminalNote, parseDevice, parseAdb, ADB_OPS };
