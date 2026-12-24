// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Pairing phones with the computer: a key for each phone, removable one at a
// time (src/remote.js pair, src/remote-server.js, src/paired-phones.js).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { linkKey, lock, remoteComputers, pairingCode, PATH } = require('../src/remote');
const { startRemoteServer } = require('../src/remote-server');
const { pairedPhones } = require('../src/paired-phones');
const { toBase64 } = require('../src/sync');
const { Storage } = require('../src/storage');
const { nodeFsBackend } = require('../src/backends/node-fs');

const syncKey = () => toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
const tmpStorage = () => Storage.open(nodeFsBackend(fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-pair-'))));

// A computer like main.js: pairing asks `allow(name, code)`; `unpaired` says whether phones with only the sync key get in.
async function computer(key, { allow = async () => true, unpaired = true } = {}) {
  const storage = await tmpStorage();
  // Stands in for the keychain, so the test can see the stored key isn't the plain one.
  const phones = pairedPhones({ storage, secrets: { encrypt: (s) => `enc:${Buffer.from(s).toString('hex')}`, decrypt: (s) => Buffer.from(s.slice(4), 'hex').toString() } });
  const state = { unpaired, asked: [], seenBy: [] };
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    getKey: async () => linkKey(key),
    deviceKey: (id) => phones.key(id),
    allowUnpaired: () => state.unpaired,
    onDevice: (id) => phones.seen(id),
    handlers: {
      hello: async () => ({ app: 'balimda', name: 'Desk' }),
      models: async (msg) => {
        state.seenBy.push(msg.pairedDevice);
        return [{ provider: 'ollama', label: 'Ollama (local)', short: 'Ollama', models: ['qwen3:8b'] }];
      },
      pair: async (msg) => {
        if (msg.pairedDevice) throw new Error('This phone is already paired.');
        const code = await pairingCode(msg.key);
        state.asked.push({ name: msg.name, code });
        if (!(await allow(msg.name, code))) throw new Error('Pairing wasn\'t allowed on Desk.');
        await phones.add(msg.deviceId, msg.name, msg.key);
        return { ok: true };
      },
      unpair: async (msg) => {
        if (msg.pairedDevice) await phones.remove(msg.pairedDevice);
        return true;
      }
    }
  });
  return { server, phones, storage, state, entry: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } };
}

// A phone with its own pairings (kept in memory here, in a file on the phone), noting what it sends.
function phone(key, entry) {
  const kept = new Map();
  const sent = [];
  const client = remoteComputers({
    getKey: async () => key,
    getComputers: async () => ({ desk: entry }),
    pairings: { get: async (id) => kept.get(id) || null, set: async (id, v) => (v ? kept.set(id, v) : kept.delete(id)) },
    fetch: async (url, opts) => {
      sent.push(String(opts.body));
      return fetch(url, opts);
    }
  });
  return { client, kept, sent };
}

test('a phone pairs after it\'s allowed on the computer, with the same code on both, and then uses its own key', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const p = phone(key, pc.entry);
    let shown = null;
    assert.strictEqual(await p.client.pair('desk', 'Pixel', (code) => { shown = code; }), true);
    assert.match(shown, /^\d{6}$/);
    assert.deepStrictEqual(pc.state.asked, [{ name: 'Pixel', code: shown }]);
    const mine = p.kept.get('desk');
    assert.ok(mine && mine.deviceId && mine.key);

    p.sent.length = 0;
    assert.deepStrictEqual(await p.client.listModels(), ['qwen3:8b (Desk)']);
    assert.ok(p.sent.every((b) => b.startsWith(`d1.${mine.deviceId}.`)), 'every request carries its device id');
    assert.deepStrictEqual(pc.state.seenBy, [mine.deviceId]);

    // The computer keeps the key encrypted, and notes the last connection.
    const file = JSON.stringify(await pc.storage.readFile('paired-phones.json'));
    assert.ok(!file.includes(mine.key));
    const [listed] = await pc.phones.list();
    assert.strictEqual(listed.name, 'Pixel');
    assert.ok(listed.lastSeen > 0);
  } finally {
    await pc.server.close();
  }
});

test('removing one phone stops it at once; another paired phone, and unpaired phones while allowed, carry on', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const a = phone(key, pc.entry);
    const b = phone(key, pc.entry);
    await a.client.pair('desk', 'Phone A');
    await b.client.pair('desk', 'Phone B');
    await a.client.listModels();
    assert.strictEqual(await pc.phones.remove(a.kept.get('desk').deviceId), true);

    await assert.rejects(a.client.listModels(), /doesn't accept this phone's pairing any more/);
    assert.deepStrictEqual(await b.client.listModels(), ['qwen3:8b (Desk)']);
    // A phone that never paired uses the sync key, as before.
    const old = phone(key, pc.entry);
    assert.deepStrictEqual(await old.client.listModels(), ['qwen3:8b (Desk)']);
    assert.ok(old.sent.every((x) => !x.startsWith('d1.')));
  } finally {
    await pc.server.close();
  }
});

test('with only paired phones allowed, the sync key alone finds the computer and asks to pair, nothing more', async () => {
  const key = syncKey();
  const pc = await computer(key, { unpaired: false });
  try {
    const p = phone(key, pc.entry);
    await assert.rejects(p.client.listModels(), /only lets in paired phones/);
    await p.client.pair('desk', 'Pixel');
    assert.deepStrictEqual(await p.client.listModels(), ['qwen3:8b (Desk)']);
    // Unpairing from the phone removes it on the computer too.
    await p.client.unpair('desk');
    assert.deepStrictEqual(await pc.phones.list(), []);
    await assert.rejects(p.client.listModels(), /only lets in paired phones/);
  } finally {
    await pc.server.close();
  }
});

test('a pairing that isn\'t allowed leaves the phone as it was', async () => {
  const key = syncKey();
  const pc = await computer(key, { allow: async () => false });
  try {
    const p = phone(key, pc.entry);
    await assert.rejects(p.client.pair('desk', 'Pixel'), /wasn't allowed/);
    assert.strictEqual(p.kept.size, 0);
    assert.deepStrictEqual(await pc.phones.list(), []);
  } finally {
    await pc.server.close();
  }
});

test('a phone can\'t claim a device id it doesn\'t have the key for, or pass one inside the request', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const url = `http://127.0.0.1:${pc.server.port}${PATH}`;
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    const { deviceId } = p.kept.get('desk');
    const link = await linkKey(key);
    const req = (fields) => lock(link, { op: 'models', ts: Date.now(), nonce: `n${Math.random()}`, ...fields });
    // That phone's id with the sync key's encryption: refused.
    assert.strictEqual((await fetch(url, { method: 'POST', body: `d1.${deviceId}.${await req({})}` })).status, 403);
    // An id that isn't paired, or isn't an id at all: refused.
    assert.strictEqual((await fetch(url, { method: 'POST', body: `d1.0000000000.${await req({})}` })).status, 403);
    assert.strictEqual((await fetch(url, { method: 'POST', body: `d1.not/an/id.${await req({})}` })).status, 403);
    // With the sync key, a pairedDevice inside the request is overwritten.
    pc.state.seenBy.length = 0;
    assert.strictEqual((await fetch(url, { method: 'POST', body: await req({ pairedDevice: deviceId }) })).status, 200);
    assert.deepStrictEqual(pc.state.seenBy, [null]);
  } finally {
    await pc.server.close();
  }
});

test('the paired phones list checks what it keeps', async () => {
  const phones = pairedPhones({ storage: await tmpStorage() });
  await assert.rejects(phones.add('x', 'Too short an id', toBase64(new Uint8Array(32))));
  await assert.rejects(phones.add('abcdefgh-1234', 'Bad key', toBase64(new Uint8Array(16))));
  await phones.add('abcdefgh-1234', 'A'.repeat(100), toBase64(new Uint8Array(32)));
  const [p] = await phones.list();
  assert.strictEqual(p.name.length, 60);
  assert.ok(await phones.key('abcdefgh-1234'));
  assert.strictEqual(await phones.key('nobody-123456'), null);
  assert.strictEqual(await phones.remove('nobody-123456'), false);
});
