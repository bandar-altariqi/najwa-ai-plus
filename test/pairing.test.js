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
const { linkKey, lock, unlock, remoteComputers, PATH } = require('../src/remote');
const { startRemoteServer } = require('../src/remote-server');
const { pairedPhones, pairingHandlers } = require('../src/paired-phones');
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
    isPaired: (id) => phones.has(id),
    allowUnpaired: () => state.unpaired,
    onDevice: (id) => phones.seen(id),
    handlers: {
      hello: async () => ({ app: 'balimda', name: 'Desk' }),
      models: async (msg) => {
        state.seenBy.push(msg.pairedDevice);
        return [{ provider: 'ollama', label: 'Ollama (local)', short: 'Ollama', models: ['qwen3:8b'] }];
      },
      // The app's own pairing (main.js uses the same).
      ...pairingHandlers({
        getPhones: () => phones,
        computerName: () => 'Desk',
        ask: async (name, code) => {
          state.asked.push({ name, code });
          return allow(name, code);
        }
      })
    }
  });
  return { server, phones, storage, state, entry: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } };
}

// A phone with its own pairings (kept in memory here, in a file on the phone),
// noting what it sends and what comes back.
function phone(key, entry, others = {}) {
  const kept = new Map();
  const sent = [];
  const received = [];
  const client = remoteComputers({
    getKey: async () => key,
    getComputers: async () => ({ desk: entry, ...others }),
    pairings: { get: async (id) => kept.get(id) || null, set: async (id, v) => (v ? kept.set(id, v) : kept.delete(id)) },
    fetch: async (url, opts) => {
      sent.push(String(opts.body));
      const res = await fetch(url, opts);
      received.push(res.clone().text());
      return res;
    }
  });
  return { client, kept, sent, received };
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

test('someone with the sync passphrase who records a whole pairing still can\'t work out the phone\'s key', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    const mine = p.kept.get('desk');
    // Everything sent with the sync key's encryption, both ways, read with that key.
    const link = await linkKey(key);
    const seen = [];
    for (const body of p.sent) if (!body.startsWith('d1.')) seen.push(await unlock(link, body));
    for (const text of await Promise.all(p.received)) {
      for (const line of text.split('\n').filter(Boolean)) seen.push(await unlock(link, line).catch(() => null));
    }
    const all = JSON.stringify(seen);
    assert.ok(all.includes('pairStart') && all.includes('"ticket"'), 'the pairing was recorded');
    assert.ok(!all.includes(mine.key), 'the key itself never crosses');
    // And the computer worked out the same key: the phone gets in with it.
    assert.deepStrictEqual(await p.client.listModels(), ['qwen3:8b (Desk)']);
  } finally {
    await pc.server.close();
  }
});

test('a pairing ticket works once, the phone\'s key must match what it committed to, and only a few can wait', async () => {
  let asked = 0;
  const added = [];
  const handlers = pairingHandlers({ getPhones: () => ({ add: async (id) => added.push(id) }), ask: async () => { asked++; return true; } });
  const { pairingKeys, publicKey, pairingCommit } = require('../src/remote');
  const pub = await publicKey(await pairingKeys());
  const other = await publicKey(await pairingKeys());
  const commit = await pairingCommit(pub);
  // A key other than the one committed to (someone in between swapping it) is refused, before anyone is asked.
  const swapped = await handlers.pairStart({ commit, name: 'A' });
  await assert.rejects(handlers.pair({ ticket: swapped.ticket, pub: other }), /Not a pairing request/);
  const start = await handlers.pairStart({ commit, name: 'A' });
  assert.match(start.deviceId, /^[0-9a-f-]{36}$/);   // chosen by the computer
  assert.deepStrictEqual(await handlers.pair({ ticket: start.ticket, pub }), { ok: true });
  assert.deepStrictEqual(added, [start.deviceId]);
  await assert.rejects(handlers.pair({ ticket: start.ticket, pub }), /expired/);
  await assert.rejects(handlers.pair({ ticket: 'made-up', pub }), /expired/);
  await assert.rejects(handlers.pairStart({ commit: 'short', name: 'B' }), /Not a pairing request/);
  for (let i = 0; i < 4; i++) await handlers.pairStart({ commit, name: 'C' });
  await assert.rejects(handlers.pairStart({ commit, name: 'D' }), /Too many/);
  assert.strictEqual(asked, 1);
});

test('a phone can\'t take over another phone\'s pairing by reusing its id', async () => {
  const phones = pairedPhones({ storage: await tmpStorage() });
  await phones.add('abcdefgh-1234', 'Pixel', toBase64(new Uint8Array(32)));
  await assert.rejects(phones.add('abcdefgh-1234', 'Someone else', toBase64(new Uint8Array(32).fill(1))), /already paired/);
});

test('a paired phone still gets in while strangers fill the tunnel-wide limit', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const url = `http://127.0.0.1:${pc.server.port}${PATH}`;
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    // 100 refused tries through the tunnel, each from a different made-up address.
    for (let i = 0; i < 100; i++) await fetch(url, { method: 'POST', headers: { 'CF-Connecting-IP': `198.51.100.${i}` }, body: 'not encrypted' });
    const stranger = await fetch(url, { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.5' }, body: await lock(await linkKey(key), { op: 'hello', ts: Date.now(), nonce: `s${Math.random()}` }) });
    assert.strictEqual(stranger.status, 429);
    // The paired phone, through the same tunnel: let in.
    const tunnelPhone = remoteComputers({
      getKey: async () => key,
      getComputers: async () => ({ desk: pc.entry }),
      pairings: { get: async () => p.kept.get('desk'), set: async () => {} },
      fetch: (u, opts) => fetch(u, { ...opts, headers: { ...(opts.headers || {}), 'CF-Connecting-IP': '203.0.113.7' } })
    });
    assert.deepStrictEqual(await tunnelPhone.listModels(), ['qwen3:8b (Desk)']);
  } finally {
    await pc.server.close();
  }
});

test('two computers listed at the same address each get the right key', async () => {
  const key = syncKey();
  const pc = await computer(key, { unpaired: true });
  try {
    // "laptop" is paired (its key is no good here), and listed at desk's address, as after the address moved.
    const laptop = { ...pc.entry, id: 'laptop', name: 'Laptop' };
    const p = phone(key, pc.entry, { laptop });
    p.kept.set('laptop', { deviceId: 'laptop-phone-1', key: toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32))) });
    // Both looked for at once: desk (not paired) is asked with the sync key and answers;
    // laptop's key is used only for laptop, which refuses it.
    const [desk, lap] = await Promise.allSettled([p.client.locate(pc.entry, { fresh: true }), p.client.locate(laptop, { fresh: true })]);
    assert.strictEqual(desk.status, 'fulfilled');
    assert.strictEqual(lap.status, 'rejected');
    assert.match(lap.reason.message, /Laptop doesn't accept this phone's pairing/);
    assert.strictEqual(p.sent.filter((x) => x.startsWith('d1.')).length, 1);
  } finally {
    await pc.server.close();
  }
});

test('only a few pairings can be started in 10 minutes, finished or not (each is a try at the six digits)', async () => {
  let t = 0;
  const handlers = pairingHandlers({ getPhones: () => ({ add: async () => {} }), ask: async () => true, now: () => t });
  const { pairingKeys, publicKey, pairingCommit } = require('../src/remote');
  const pub = await publicKey(await pairingKeys());
  const commit = await pairingCommit(pub);
  for (let i = 0; i < 6; i++) {
    const s = await handlers.pairStart({ commit, name: 'A' });
    await handlers.pair({ ticket: s.ticket, pub });
  }
  await assert.rejects(handlers.pairStart({ commit, name: 'A' }), /Too many/);
  t += 11 * 60 * 1000;
  assert.ok(await handlers.pairStart({ commit, name: 'A' }));
});

test('pairing again replaces this phone\'s old pairing on the computer, and the list loads once', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    await p.client.pair('desk', 'Pixel');
    assert.strictEqual((await pc.phones.list()).length, 1);
    assert.deepStrictEqual(await p.client.listModels(), ['qwen3:8b (Desk)']);
  } finally {
    await pc.server.close();
  }
  const phones = pairedPhones({ storage: await tmpStorage() });
  const [a, b] = await Promise.all([phones.load(), phones.load()]);
  assert.strictEqual(a, b);
});

test('past the limits, a made-up claim to be a paired phone gets only its own few tries', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const url = `http://127.0.0.1:${pc.server.port}${PATH}`;
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    const { deviceId } = p.kept.get('desk');
    for (let i = 0; i < 100; i++) await fetch(url, { method: 'POST', headers: { 'CF-Connecting-IP': `198.51.100.${i}` }, body: 'not encrypted' });
    // Junk that claims the paired phone's id: read and refused (403) until that id's own limit, then 429.
    const statuses = [];
    for (let i = 0; i < 101; i++) {
      statuses.push((await fetch(url, { method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${i}` }, body: `d1.${deviceId}.${'A'.repeat(200)}` })).status);
    }
    assert.ok(statuses.slice(0, 100).every((x) => x === 403), statuses.join());
    assert.strictEqual(statuses[100], 429);
  } finally {
    await pc.server.close();
  }
});

test('a pairing again that isn\'t allowed keeps the phone\'s working pairing', async () => {
  const key = syncKey();
  let allow = true;
  const pc = await computer(key, { unpaired: false, allow: async () => allow });
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    allow = false;
    await assert.rejects(p.client.pair('desk', 'Pixel'), /wasn't allowed/);
    assert.strictEqual((await pc.phones.list()).length, 1);
    assert.deepStrictEqual(await p.client.listModels(), ['qwen3:8b (Desk)']);
  } finally {
    await pc.server.close();
  }
});

test('replays from a paired phone count under its id too, so they can\'t go on past the limits', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const url = `http://127.0.0.1:${pc.server.port}${PATH}`;
  try {
    const p = phone(key, pc.entry);
    await p.client.pair('desk', 'Pixel');
    await p.client.listModels();
    const captured = p.sent.filter((b) => b.startsWith('d1.')).at(-1);
    const statuses = [];
    for (let i = 0; i < 112; i++) statuses.push((await fetch(url, { method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${i % 200}` }, body: captured })).status);
    assert.ok(statuses.includes(429), 'replays are stopped in the end');
  } finally {
    await pc.server.close();
  }
});
