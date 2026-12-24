// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The log of the phones' requests (src/connection-log.js) and what the server
// reports to it (src/remote-server.js onRequest).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { connectionLog, BURST } = require('../src/connection-log');
const { linkKey, lock, PATH } = require('../src/remote');
const { startRemoteServer } = require('../src/remote-server');
const { toBase64 } = require('../src/sync');
const { Storage } = require('../src/storage');
const { nodeFsBackend } = require('../src/backends/node-fs');

const tmpStorage = () => Storage.open(nodeFsBackend(fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-log-'))));

test('repeats fold into one entry, the log stays bounded, and it keeps only what it\'s told to keep', async () => {
  const storage = await tmpStorage();
  let t = 1000;
  const log = connectionLog({ storage, now: () => t });
  for (let i = 0; i < 3; i++) await log.add({ from: 'tunnel 203.0.113.7', op: 'hello', ok: true });
  await log.add({ from: 'tunnel 203.0.113.7', op: 'models', ok: true, text: 'a chat', key: 'secret' });
  let list = await log.list();
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[1].count, 3);
  assert.deepStrictEqual(Object.keys(list[0]).sort(), ['at', 'count', 'device', 'from', 'name', 'ok', 'op', 'phone', 'why']);
  for (let i = 0; i < 400; i++) {
    t += 1;
    await log.add({ from: `192.168.1.${i % 2}`, op: 'hello', ok: true });
  }
  list = await log.list(1000);
  assert.strictEqual(list.length, 300);
  await log.flush();
  assert.ok(!JSON.stringify(await storage.readFile('connection-log.json')).includes('secret'));
  await log.clear();
  assert.deepStrictEqual(await log.list(), []);
});

test('it warns about a run of refused requests (once), and about a device\'s first connection', async () => {
  const alerts = [];
  let t = 1000;
  const log = connectionLog({ storage: await tmpStorage(), onAlert: (a) => alerts.push(a), now: () => t });
  for (let i = 0; i < BURST + 3; i++) {
    t += 1000;
    await log.add({ from: `tunnel 198.51.100.${i}`, ok: false, why: 'wrong key' });
  }
  assert.deepStrictEqual(alerts, [{ kind: 'refused', count: BURST }]);
  assert.strictEqual((await log.summary()).refused, BURST + 3);

  await log.add({ from: 'tunnel 203.0.113.7', device: 'abcdefgh-1', name: 'Pixel', op: 'models', ok: true });
  await log.add({ from: 'tunnel 203.0.113.9', device: 'abcdefgh-1', name: 'Pixel', op: 'chat', ok: true });
  await log.add({ from: '192.168.1.5', phone: 'phone-2', name: 'iPhone', op: 'watch', ok: true });
  assert.deepStrictEqual(alerts.slice(1), [{ kind: 'new', name: 'Pixel', from: 'tunnel 203.0.113.7' }, { kind: 'new', name: 'iPhone', from: '192.168.1.5' }]);
  assert.strictEqual((await log.summary()).last.name, 'iPhone');
  // Clearing the log doesn't make known devices new again.
  await log.clear();
  await log.add({ from: 'tunnel 203.0.113.7', device: 'abcdefgh-1', name: 'Pixel', op: 'models', ok: true });
  assert.strictEqual(alerts.length, 3);
});

test('the server reports each request, let in or refused, without what was in it', async () => {
  const key = toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const seen = [];
  let unpaired = true;
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    getKey: async () => linkKey(key),
    allowUnpaired: () => unpaired,
    onRequest: (e) => seen.push(e),
    limits: { maxFailures: 2, failWindowMs: 60000 },
    handlers: { models: async () => [] }
  });
  const url = `http://127.0.0.1:${server.port}${PATH}`;
  const req = async (fields = {}) => lock(await linkKey(key), { op: 'models', ts: Date.now(), nonce: `n${Math.random()}`, deviceId: 'phone-1', deviceName: 'Pixel', secret: 'chat text', ...fields });
  try {
    assert.strictEqual((await fetch(url, { method: 'POST', body: await req() })).status, 200);
    unpaired = false;
    await fetch(url, { method: 'POST', body: await req() });
    unpaired = true;
    assert.strictEqual((await fetch(url, { method: 'POST', body: 'not encrypted' })).status, 403);
    assert.strictEqual((await fetch(url, { method: 'POST', body: await req({ ts: 1 }) })).status, 403);
    assert.strictEqual((await fetch(url, { method: 'POST', body: await req() })).status, 429);
    assert.deepStrictEqual(seen.map((e) => [e.ok, e.why || e.op]), [[true, 'models'], [false, 'not paired'], [false, 'wrong key'], [false, 'replay or clock'], [false, 'too many']]);
    assert.deepStrictEqual(seen[0], { from: '127.0.0.1', device: null, phone: 'phone-1', name: 'Pixel', op: 'models', ok: true });
    assert.ok(!JSON.stringify(seen).includes('chat text'));
  } finally {
    await server.close();
  }
});
