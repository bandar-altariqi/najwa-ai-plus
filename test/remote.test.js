// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { linkKey, lock, remoteComputers, PATH, NAJWA_PATH, publicAddress, computerUrls, computerEntry, osName } = require('../src/remote');
const { startRemoteServer, localAddresses } = require('../src/remote-server');
const { toBase64 } = require('../src/sync');
const { Storage } = require('../src/storage');
const { nodeFsBackend } = require('../src/backends/node-fs');

const syncKey = () => toBase64(globalThis.crypto.getRandomValues(new Uint8Array(32)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A computer with one Ollama model that "types" its reply slowly.
async function computer(key, { words = ['Hello', ' from', ' your', ' PC'], delay = 5 } = {}) {
  const seen = { chats: [], aborted: 0 };
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    getKey: async () => linkKey(key),
    handlers: {
      hello: async () => ({ app: 'balimda', name: 'Desk' }),
      models: async () => [
        { provider: 'ollama', label: 'Ollama (local)', short: 'Ollama', models: ['qwen3.5:9b'] },
        { provider: 'anthropic', label: 'Anthropic Claude', short: 'Anthropic Claude', models: ['claude-opus-5'] }
      ],
      chat: async (msg, { emit, signal }) => {
        seen.chats.push(msg);
        let text = '';
        for (const w of words) {
          if (signal.aborted) {
            seen.aborted++;
            throw new Error('aborted');
          }
          await sleep(delay);
          text += w;
          emit({ t: 'delta', text: w });
        }
        if (msg.req.model === 'broken') throw new Error('model "broken" not found');
        return { text, stopReason: 'end_turn', stats: { engine: 'Ollama', device: 'Ollama', tokens: 4, ms: 20 } };
      }
    }
  });
  return { server, seen, addr: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } };
}

// The app's own probe time (3 s): a busy test machine can take longer than a
// fraction of a second to answer, even on 127.0.0.1.
const client = (key, computers, opts = {}) => remoteComputers({
  getKey: async () => key,
  getComputers: async () => computers,
  ...opts
});

test('the phone lists the computer\'s models and streams a reply', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const phone = client(key, { desk: pc.addr });
    assert.deepStrictEqual(await phone.listModels(), ['claude-opus-5 (Desk, Anthropic Claude)', 'qwen3.5:9b (Desk)']);
    const pieces = [];
    const result = await phone.streamChat({}, { model: 'qwen3.5:9b (Desk)', messages: [{ role: 'user', content: 'hi' }], think: false }, (t) => pieces.push(t));
    assert.strictEqual(pieces.join(''), 'Hello from your PC');
    assert.strictEqual(result.text, 'Hello from your PC');
    assert.strictEqual(result.stats.engine, 'Ollama on Desk');
    // The computer got the real model name and provider.
    assert.strictEqual(pc.seen.chats[0].provider, 'ollama');
    assert.strictEqual(pc.seen.chats[0].req.model, 'qwen3.5:9b');
    assert.strictEqual(pc.seen.chats[0].req.think, false);
  } finally {
    await pc.server.close();
  }
});

test('nothing readable crosses the network, and other keys and replays are refused', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    const url = `http://127.0.0.1:${pc.server.port}${PATH}`;
    const body = await lock(await linkKey(key), { op: 'models', ts: Date.now(), nonce: 'n1' });
    const first = await fetch(url, { method: 'POST', body });
    const text = await first.text();
    assert.strictEqual(first.status, 200);
    assert.ok(!text.includes('qwen'), 'replies must be encrypted');
    assert.strictEqual(first.headers.get('access-control-allow-origin'), null, 'no web page involved, so no CORS header');
    // The same request again (a replay) is refused.
    assert.strictEqual((await fetch(url, { method: 'POST', body })).status, 403);
    // So is an old one.
    const old = await lock(await linkKey(key), { op: 'models', ts: Date.now() - 60 * 60 * 1000, nonce: 'n2' });
    assert.strictEqual((await fetch(url, { method: 'POST', body: old })).status, 403);

    // A device with another sync passphrase gets a clear message.
    const stranger = client(syncKey(), { desk: pc.addr });
    await assert.rejects(stranger.listModels(), /didn't accept this phone/);
  } finally {
    await pc.server.close();
  }
});

test('finds the computer on whichever address answers, and explains when none does', async () => {
  const key = syncKey();
  const pc = await computer(key);
  try {
    // 192.0.2.1 is a documentation address that never answers.
    // (A short probe time, so the one to 192.0.2.1 doesn't outlive the test for long.)
    const phone = client(key, { desk: { ...pc.addr, addrs: ['192.0.2.1', '127.0.0.1'] } }, { probeMs: 500 });
    assert.strictEqual((await phone.listModels()).length, 2);
  } finally {
    await pc.server.close();
  }
  const phone = client(key, { desk: pc.addr });
  await assert.rejects(phone.listModels(), /Couldn't reach Desk/);
  await assert.rejects(client(key, {}).listModels(), /No computer is sharing/);
  await assert.rejects(client(null, { desk: pc.addr }).listModels(), /Set up sync on this phone first/);
});

test('stopping a reply on the phone stops it on the computer; errors come through', async () => {
  const key = syncKey();
  const pc = await computer(key, { words: Array(40).fill(' word'), delay: 20 });
  try {
    const phone = client(key, { desk: pc.addr });
    await phone.listModels();
    const controller = new AbortController();
    const pieces = [];
    const run = phone.streamChat({}, { model: 'qwen3.5:9b (Desk)', messages: [] }, (t) => {
      pieces.push(t);
      if (pieces.length === 2) controller.abort();
    }, controller.signal);
    await assert.rejects(run);
    await sleep(100);
    assert.strictEqual(pc.seen.aborted, 1);

    await assert.rejects(phone.streamChat({}, { model: 'nope (Desk)', messages: [] }, () => {}), /isn't available/);
  } finally {
    await pc.server.close();
  }
  const pc2 = await computer(key, { words: ['x'] });
  try {
    const phone = client(key, { desk: pc2.addr });
    const models = await phone.listModels();
    assert.ok(models.length);
    // An error from the model on the computer is shown as is.
    const broken = remoteComputers({ getKey: async () => key, getComputers: async () => ({ desk: pc2.addr }) });
    await broken.listModels();
    const call = await broken.locate(pc2.addr);
    await assert.rejects(broken.call(call, 'chat', { provider: 'ollama', req: { model: 'broken' } }), /model "broken" not found/);
  } finally {
    await pc2.server.close();
  }
});

test('lists the computer\'s network addresses, LAN first', () => {
  const addrs = localAddresses({
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    tailscale0: [{ family: 'IPv4', address: '100.101.102.103', internal: false }],
    en0: [
      { family: 'IPv6', address: 'fe80::1', internal: false },
      { family: 'IPv4', address: '192.168.1.23', internal: false }
    ],
    bad: [{ family: 'IPv4', address: '169.254.3.4', internal: false }]
  });
  assert.deepStrictEqual(addrs, ['192.168.1.23', '100.101.102.103']);
});

test('a computer publishes itself through synced settings; the app window can\'t overwrite it', async () => {
  const storage = await Storage.open(nodeFsBackend(fs.mkdtempSync(path.join(os.tmpdir(), 'balimda-remote-'))));
  const stale = await storage.getSettings();
  let changes = 0;
  storage.onChange(() => changes++);
  assert.strictEqual(await storage.publishComputer('desk', { id: 'desk', name: 'Desk', addrs: ['192.168.1.23'], port: 47811, enabled: true }), true);
  assert.strictEqual(changes, 1);
  // Same again: nothing to sync.
  assert.strictEqual(await storage.publishComputer('desk', { id: 'desk', name: 'Desk', addrs: ['192.168.1.23'], port: 47811, enabled: true }), false);
  const shared = await storage.getSharedSettings();
  assert.strictEqual(shared.data.computers.desk.name, 'Desk');

  // The window saves settings it loaded before the computer was published.
  stale.theme = 'dark';
  await storage.saveSettings(stale);
  const after = await storage.getSettings();
  assert.strictEqual(after.theme, 'dark');
  assert.strictEqual(after.computers.desk.addrs[0], '192.168.1.23');
  assert.strictEqual((await storage.getSharedSettings()).modifiedAt, shared.modifiedAt, 'a local-only change is not a shared change');
});

test('a phone that drops the connection mid-request doesn\'t upset the computer', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const failures = [];
  const onFailure = (err) => failures.push(err);
  process.on('unhandledRejection', onFailure);
  process.on('uncaughtException', onFailure);
  try {
    const net = require('net');
    await new Promise((resolve) => {
      const sock = net.connect(pc.server.port, '127.0.0.1', () => {
        sock.write(`POST ${PATH} HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: 1000\r\n\r\nhalf a request`);
        setTimeout(() => { sock.destroy(); resolve(); }, 50);
      });
    });
    await sleep(100);
    assert.deepStrictEqual(failures, []);
    // Still answers the next request.
    assert.deepStrictEqual(await client(key, { desk: pc.addr }).listModels(), ['claude-opus-5 (Desk, Anthropic Claude)', 'qwen3.5:9b (Desk)']);
  } finally {
    process.off('unhandledRejection', onFailure);
    process.off('uncaughtException', onFailure);
    await pc.server.close();
  }
});

// A connection between the phone and the computer that can be cut, like a
// Wi-Fi drop: the computer's server keeps running.
function cuttable(port) {
  const net = require('net');
  const socks = new Set();
  const srv = net.createServer((c) => {
    const u = net.connect(port, '127.0.0.1');
    socks.add(c);
    socks.add(u);
    const kill = () => {
      c.destroy();
      u.destroy();
    };
    c.pipe(u);
    u.pipe(c);
    for (const s of [c, u]) {
      s.on('error', kill);
      s.on('close', kill);
    }
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({
    port: srv.address().port,
    cut: () => {
      for (const s of socks) s.destroy();
      socks.clear();
    },
    close: () => {
      for (const s of socks) s.destroy();
      srv.close();
    }
  })));
}

// A computer whose model writes `words`, one every `delay` ms.
async function writer(key, words, { delay = 20, port = 0 } = {}) {
  const runs = { count: 0, aborted: 0 };
  const server = await startRemoteServer({
    port,
    host: '127.0.0.1',
    getKey: async () => linkKey(key),
    handlers: {
      hello: async () => ({}),
      models: async () => [{ provider: 'ollama', label: 'Ollama', short: 'Ollama', models: ['m'] }],
      chat: async (_msg, { emit, signal }) => {
        runs.count++;
        let text = '';
        for (const w of words) {
          if (signal.aborted) {
            runs.aborted++;
            throw new Error('aborted');
          }
          await sleep(delay);
          text += w;
          emit({ t: 'delta', text: w });
        }
        return { text, stopReason: 'end_turn' };
      }
    }
  });
  return { server, runs };
}

const words = Array.from({ length: 40 }, (_, i) => `w${i} `);

test('a reply picks up where it stopped when the connection comes back', async () => {
  const key = syncKey();
  const { server, runs } = await writer(key, words);
  const link = await cuttable(server.port);
  try {
    const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: link.port, enabled: true } }, { resumeMs: 10000 });
    await phone.listModels();
    const pieces = [];
    const statuses = [];
    let cut = false;
    const r = await phone.streamChat({}, { model: 'm (Desk)', messages: [] }, (t) => {
      pieces.push(t);
      if (!cut && pieces.join('').length > 30) {
        cut = true;
        link.cut(); // the Wi-Fi drops mid-reply
      }
    }, undefined, (info) => statuses.push(info.text));
    assert.ok(cut);
    assert.strictEqual(pieces.join(''), words.join(''), 'nothing lost or repeated');
    assert.strictEqual(r.text, words.join(''));
    assert.strictEqual(runs.count, 1, 'the model wrote the reply once');
    assert.deepStrictEqual(statuses, ['Connection to Desk lost. Reconnecting…', '']);
  } finally {
    link.close();
    await server.close();
  }
});

test('stopping on the phone stops the reply on the computer, even though it keeps replies for the phone', async () => {
  const key = syncKey();
  const { server, runs } = await writer(key, words);
  try {
    const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } });
    await phone.listModels();
    const controller = new AbortController();
    const pieces = [];
    const run = phone.streamChat({}, { model: 'm (Desk)', messages: [] }, (t) => {
      pieces.push(t);
      if (pieces.length === 3) controller.abort();
    }, controller.signal);
    await assert.rejects(run);
    await sleep(200);
    assert.strictEqual(runs.aborted, 1);
  } finally {
    await server.close();
  }
});

test('if the computer restarted, the phone says the reply is gone instead of starting over', async () => {
  const key = syncKey();
  let { server, runs } = await writer(key, words);
  const port = server.port;
  const link = await cuttable(port);
  try {
    const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: link.port, enabled: true } }, { resumeMs: 10000 });
    await phone.listModels();
    const pieces = [];
    let restarted = false;
    const run = phone.streamChat({}, { model: 'm (Desk)', messages: [] }, (t) => {
      pieces.push(t);
      if (!restarted && pieces.length >= 3) {
        restarted = true;
        (async () => {
          await server.close();
          ({ server, runs } = await writer(key, words, { port }));
        })();
      }
    });
    await assert.rejects(run, /Desk no longer has this reply/);
    assert.strictEqual(runs.count, 0, 'the restarted computer didn\'t start the reply again');
    assert.ok(pieces.length >= 3);
  } finally {
    link.close();
    await server.close();
  }
});

test('a reply cut off for good says so after trying to reconnect, and keeps what came', async () => {
  const key = syncKey();
  const { server } = await writer(key, words, { delay: 50 });
  const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } }, { resumeMs: 1500 });
  await phone.listModels();
  const pieces = [];
  let closed = false;
  const run = phone.streamChat({}, { model: 'm (Desk)', messages: [] }, (t) => {
    pieces.push(t);
    if (!closed && pieces.length >= 2) {
      closed = true;
      server.close(); // e.g. the computer went to sleep and didn't come back
    }
  });
  await assert.rejects(run, /Couldn't reconnect to Desk to finish the reply/);
  assert.ok(pieces.join('').startsWith('w0 w1 '));
});

test('a computer that goes quiet after its heartbeat is reported, not waited on for ever', async () => {
  const key = syncKey();
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    heartbeatMs: 60 * 60 * 1000,
    getKey: async () => linkKey(key),
    handlers: {
      hello: async () => ({}),
      models: async () => [{ provider: 'ollama', label: 'Ollama', short: 'Ollama', models: ['m'] }],
      chat: async (_msg, { emit, signal }) => {
        emit({ t: 'ping' });
        await new Promise((r) => signal.addEventListener('abort', r));
        throw new Error('aborted');
      }
    }
  });
  try {
    const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } }, { quietMs: 300, resumeMs: 1000 });
    await phone.listModels();
    await assert.rejects(phone.streamChat({}, { model: 'm (Desk)', messages: [] }, () => {}), /Couldn't reconnect to Desk.*stopped answering/);
  } finally {
    await server.close();
  }
});

test('heartbeats keep a slow model\'s reply going', async () => {
  const key = syncKey();
  const server = await startRemoteServer({
    port: 0,
    host: '127.0.0.1',
    heartbeatMs: 50,
    getKey: async () => linkKey(key),
    handlers: {
      hello: async () => ({}),
      models: async () => [{ provider: 'ollama', label: 'Ollama', short: 'Ollama', models: ['m'] }],
      chat: async (_msg, { emit }) => {
        await sleep(500); // thinking, with heartbeats and no text
        emit({ t: 'delta', text: 'Done' });
        return { text: 'Done', stopReason: 'end_turn' };
      }
    }
  });
  try {
    const phone = client(key, { desk: { id: 'desk', name: 'Desk', addrs: ['127.0.0.1'], port: server.port, enabled: true } }, { quietMs: 300 });
    await phone.listModels();
    const pieces = [];
    const r = await phone.streamChat({}, { model: 'm (Desk)', messages: [] }, (t) => pieces.push(t));
    assert.strictEqual(r.text, 'Done');
    assert.strictEqual(pieces.join(''), 'Done');
  } finally {
    await server.close();
  }
});

// ---- a public HTTPS address (a tunnel to the computer), besides its network addresses

test('a public address is HTTPS only, without user, path, query or fragment', () => {
  assert.strictEqual(publicAddress('  https://Najwa.Bandar.Store/ '), 'https://najwa.bandar.store');
  assert.strictEqual(publicAddress('https://najwa.example.com:8443'), 'https://najwa.example.com:8443');
  assert.strictEqual(publicAddress(''), '');
  assert.strictEqual(publicAddress('   '), '');
  for (const [bad, why] of [
    ['http://najwa.example.com', /https:\/\//],
    ['https://me:secret@najwa.example.com', /user name or password/],
    ['https://me@najwa.example.com', /user name or password/],
    ['https://najwa.example.com/balimda/v1', /path/],
    ['https://najwa.example.com/?x=1', /\? or #/],
    ['https://najwa.example.com/?', /\? or #/],
    ['https://najwa.example.com#top', /\? or #/],
    ['najwa.example.com', /isn't a web address/],
    ['my computer', /isn't a web address/],
    ['ftp://najwa.example.com', /https:\/\//]
  ]) assert.throws(() => publicAddress(bad), why, bad);
});

test('the phone tries public addresses as they are, network addresses on the port, each once', () => {
  assert.deepStrictEqual(computerUrls({ addrs: ['192.168.1.5', 'fd7a::1'], port: 47811 }), ['http://192.168.1.5:47811', 'http://[fd7a::1]:47811']);
  assert.deepStrictEqual(
    computerUrls({ urls: ['https://najwa.example.com', 'https://najwa.example.com/', 'http://plain.example.com', 'junk'], addrs: ['192.168.1.5', '192.168.1.5'], port: 47811 }),
    ['https://najwa.example.com', 'http://192.168.1.5:47811']);
  assert.deepStrictEqual(computerUrls({ urls: ['https://najwa.example.com'], port: 47811 }), ['https://najwa.example.com']);
  assert.deepStrictEqual(computerUrls({}), []);
});

test('a computer publishes its public address apart from its network addresses, and only while sharing', () => {
  const info = { id: 'desk', name: 'Desk', addrs: ['192.168.1.5'], port: 47811, tag: 't' };
  assert.deepStrictEqual(computerEntry(info, 'https://najwa.example.com'), { ...info, urls: ['https://najwa.example.com'], enabled: true });
  assert.deepStrictEqual(computerEntry(info, ''), { ...info, enabled: true });
  // Stopped: off, and the public address is no longer advertised.
  assert.deepStrictEqual(computerEntry({ ...info, urls: ['https://najwa.example.com'], enabled: true }, '', false), { ...info, enabled: false });
});

// A phone whose fetch sends the public address to the test computer (and
// nowhere else answers), noting the URLs it was asked for.
const tunnelFetch = (to, asked) => (url, opts) => {
  asked.push(url);
  return fetch(url.startsWith('https://najwa.example.com') ? url.replace('https://najwa.example.com', to) : url, opts);
};

test('the phone reaches a computer through its public address, with /najwa/v1 added', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const local = `http://127.0.0.1:${pc.server.port}`;
  try {
    // Only the public address answers (the network address is a dead port).
    let asked = [];
    let phone = client(key, { desk: { ...pc.addr, addrs: ['127.0.0.1'], port: 9, urls: ['https://najwa.example.com'] } }, { fetch: tunnelFetch(local, asked) });
    assert.strictEqual((await phone.listModels()).length, 2);
    assert.ok(asked.includes(`https://najwa.example.com${NAJWA_PATH}`));
    assert.strictEqual(await phone.locate({ ...pc.addr, urls: ['https://najwa.example.com'] }), 'https://najwa.example.com');
    const result = await phone.streamChat({}, { model: 'qwen3.5:9b (Desk)', messages: [{ role: 'user', content: 'hi' }] }, () => {});
    assert.strictEqual(result.text, 'Hello from your PC');

    // Both answer: whichever is first wins; repeated addresses are tried once.
    asked = [];
    phone = client(key, { desk: { ...pc.addr, addrs: ['127.0.0.1', '127.0.0.1'], urls: ['https://najwa.example.com', 'https://najwa.example.com/'] } }, { fetch: tunnelFetch(local, asked) });
    assert.match(await phone.locate({ ...pc.addr, addrs: ['127.0.0.1', '127.0.0.1'], urls: ['https://najwa.example.com', 'https://najwa.example.com/'] }), /^(https:\/\/najwa\.example\.com|http:\/\/127\.0\.0\.1:\d+)$/);
    assert.deepStrictEqual(asked.sort(), [`${local}${PATH}`, `https://najwa.example.com${NAJWA_PATH}`].sort());

    // An entry without urls (an older computer) works as before.
    asked = [];
    phone = client(key, { desk: pc.addr }, { fetch: tunnelFetch(local, asked) });
    assert.strictEqual(await phone.locate(pc.addr), local);
    assert.deepStrictEqual(asked, [`${local}${PATH}`]);
  } finally {
    await pc.server.close();
  }
  // Can't be reached: with a public address, the advice isn't about Wi-Fi.
  const phone = client(key, {}, { probeMs: 500, fetch: async () => { throw new TypeError('offline'); } });
  await assert.rejects(phone.locate({ ...pc.addr, urls: ['https://najwa.example.com'] }), /tunnel to its public address/);
  await assert.rejects(phone.locate(pc.addr), /same Wi-Fi/);
});

test('/najwa/v1 and /balimda/v1 are the same endpoint; other paths are not', async () => {
  assert.strictEqual(PATH, '/balimda/v1');
  assert.strictEqual(NAJWA_PATH, '/najwa/v1');
  const key = syncKey();
  const pc = await computer(key);
  const local = `http://127.0.0.1:${pc.server.port}`;
  const hello = async (nonce) => lock(await linkKey(key), { op: 'hello', ts: Date.now(), nonce });
  try {
    for (const p of [PATH, NAJWA_PATH]) {
      const res = await fetch(`${local}${p}`, { method: 'POST', body: await hello(`ok${p}`) });
      assert.strictEqual(res.status, 200, p);
      // Same authentication on both: another key is refused.
      const other = await lock(await linkKey(syncKey()), { op: 'hello', ts: Date.now(), nonce: `bad${p}` });
      assert.strictEqual((await fetch(`${local}${p}`, { method: 'POST', body: other })).status, 403, p);
    }
    for (const p of ['/najwa/v2', '/najwa', '/balimda/v1/', '/', `${NAJWA_PATH}?x=1`, '/NAJWA/v1']) {
      assert.strictEqual((await fetch(`${local}${p}`, { method: 'POST', body: await hello(`no${p}`) })).status, 404, p);
    }
    assert.strictEqual((await fetch(`${local}${NAJWA_PATH}`)).status, 404);   // only POST
  } finally {
    await pc.server.close();
  }
});

test('a phone uses /najwa/v1 through a public address, /balimda/v1 on the network, and falls back for an older computer', async () => {
  const key = syncKey();
  const pc = await computer(key);
  const local = `http://127.0.0.1:${pc.server.port}`;
  try {
    // An older computer behind a tunnel: it only knows /balimda/v1.
    const asked = [];
    const olderBehindTunnel = (url, opts) => {
      asked.push(url);
      if (url.endsWith(NAJWA_PATH)) return Promise.resolve(new Response(null, { status: 404 }));
      return fetch(url.replace('https://najwa.example.com', local), opts);
    };
    const entry = { ...pc.addr, addrs: [], urls: ['https://najwa.example.com'] };
    const phone = client(key, { desk: entry }, { fetch: olderBehindTunnel });
    assert.strictEqual((await phone.listModels()).length, 2);
    const result = await phone.streamChat({}, { model: 'qwen3.5:9b (Desk)', messages: [{ role: 'user', content: 'hi' }] }, () => {});
    assert.strictEqual(result.text, 'Hello from your PC');
    assert.deepStrictEqual(asked.slice(0, 2), [`https://najwa.example.com${NAJWA_PATH}`, `https://najwa.example.com${PATH}`]);
    assert.ok(asked.slice(2).every((u) => u === `https://najwa.example.com${PATH}`), asked.join(' '));

    // On the network it's /balimda/v1 from the start (older computers know only that).
    const lan = [];
    const onLan = client(key, { desk: pc.addr }, { fetch: (url, opts) => { lan.push(url); return fetch(url, opts); } });
    await onLan.listModels();
    assert.ok(lan.length && lan.every((u) => u === `${local}${PATH}`), lan.join(' '));
  } finally {
    await pc.server.close();
  }
  // A public address that never answers (not even an older computer) is still reported as unreachable.
  const phone = client(key, {}, { probeMs: 500, fetch: async (url) => (url.endsWith(NAJWA_PATH) ? new Response(null, { status: 404 }) : Promise.reject(new TypeError('offline'))) });
  await assert.rejects(phone.locate({ ...pc.addr, addrs: [], urls: ['https://najwa.example.com'] }), /Couldn't reach Desk/);
});

test('"Only through my public address": the server listens on 127.0.0.1 only, and no network address is published', async () => {
  const key = syncKey();
  const server = await startRemoteServer({ port: 0, host: '127.0.0.1', getKey: async () => linkKey(key), handlers: { hello: async () => ({ app: 'balimda' }) } });
  try {
    const body = async () => lock(await linkKey(key), { op: 'hello', ts: Date.now(), nonce: `o${Math.random()}` });
    assert.strictEqual((await fetch(`http://127.0.0.1:${server.port}${PATH}`, { method: 'POST', body: await body() })).status, 200);
    // From the network (this computer's own network address stands in for another device): nothing listens.
    for (const a of localAddresses().filter((x) => !x.includes(':'))) {
      await assert.rejects(fetch(`http://${a}:${server.port}${PATH}`, { method: 'POST', body: await body() }), a);
    }
  } finally {
    await server.close();
  }
  // main.js: the option picks the address it listens on, publishes no network addresses, and listens again when it changes.
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /const host = onlyPublic \? '127\.0\.0\.1' : '0\.0\.0\.0';/);
  assert.match(main, /addrs: onlyPublic \? \[\] : localAddresses\(\)/);
  assert.match(main, /remoteHost !== host/);
  assert.match(main, /!!saved\.shareOnlyPublic !== onlyPublic/);
});

test('a computer says which system it runs, by its name for people', () => {
  assert.strictEqual(osName('linux'), 'Linux');
  assert.strictEqual(osName('darwin'), 'macOS');
  assert.strictEqual(osName('win32'), 'Windows');
  assert.strictEqual(osName('aix'), '');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /computerEntry\(\{ id, name: computerName\(\), os: osName\(process\.platform\),/);
});
