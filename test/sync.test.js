// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Storage } = require('../src/storage');
const { nodeFsBackend } = require('../src/backends/node-fs');
const { Sync, mergeChats, mergeMemory, parseRepo } = require('../src/sync');

const TOKEN = 'github_pat_test';
const PASS = 'correct horse battery';

// A small in-memory stand-in for the parts of the GitHub API that sync uses.
function fakeGitHub({ isPrivate = true } = {}) {
  const blobs = new Map();
  const trees = new Map();
  const commits = new Map();
  const gh = { ref: null, requests: 0, writes: 0, blobs };
  const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x) + Math.random()).digest('hex');
  const putBlob = (content) => {
    const id = sha(content);
    blobs.set(id, content);
    return id;
  };
  const putTree = (files) => {
    const id = sha([...files]);
    trees.set(id, files);
    return id;
  };
  const putCommit = (tree, parents) => {
    const id = sha({ tree, parents });
    commits.set(id, { tree, parents });
    return id;
  };
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });

  gh.fetch = async (url, opts = {}) => {
    gh.requests++;
    await new Promise((r) => setImmediate(r));
    if (opts.headers.Authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'Bad credentials' });
    const u = new URL(url);
    const m = u.pathname.match(/^\/repos\/me\/chats(.*)$/);
    if (!m) return reply(404, { message: 'Not Found' });
    const route = `${opts.method} ${m[1]}`;
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (opts.method !== 'GET') gh.writes++;
    let r;
    if (route === 'GET ') return reply(200, { private: isPrivate, default_branch: 'main' });
    if (route === 'GET /git/ref/heads/main') return gh.ref ? reply(200, { object: { sha: gh.ref } }) : reply(409, { message: 'Git Repository is empty.' });
    if ((r = route.match(/^GET \/git\/commits\/(\w+)$/))) return reply(200, { tree: { sha: commits.get(r[1]).tree } });
    if ((r = route.match(/^GET \/git\/trees\/(\w+)$/))) {
      return reply(200, { truncated: false, tree: [...trees.get(r[1])].map(([p, s]) => ({ path: p, type: 'blob', sha: s })) });
    }
    if ((r = route.match(/^GET \/git\/blobs\/(\w+)$/))) return reply(200, { content: Buffer.from(blobs.get(r[1])).toString('base64') });
    if (route === 'PUT /contents/README.md') {
      if (gh.ref) return reply(422, { message: 'exists' });
      gh.ref = putCommit(putTree(new Map([['README.md', putBlob(Buffer.from(body.content, 'base64').toString())]])), []);
      return reply(201, { commit: { sha: gh.ref } });
    }
    if (route === 'POST /git/trees') {
      const files = new Map(trees.get(body.base_tree));
      for (const e of body.tree) {
        if (e.sha === null) {
          if (!files.has(e.path)) return reply(422, { message: `path ${e.path} not found` });
          files.delete(e.path);
        } else files.set(e.path, e.content != null ? putBlob(e.content) : e.sha);
      }
      return reply(201, { sha: putTree(files) });
    }
    if (route === 'POST /git/commits') return reply(201, { sha: putCommit(body.tree, body.parents) });
    if (route === 'PATCH /git/refs/heads/main') {
      if (!commits.get(body.sha).parents.includes(gh.ref)) {
        gh.rejected++;
        return reply(422, { message: 'Update is not a fast forward' });
      }
      gh.ref = body.sha;
      return reply(200, {});
    }
    return reply(404, { message: `no route ${route}` });
  };
  gh.rejected = 0;
  gh.files = () => new Set(trees.get(commits.get(gh.ref).tree).keys());
  return gh;
}

// A small in-memory stand-in for the Google Drive API (appDataFolder only).
// With `lag`, new files are left out of file listings until settle() is
// called, like Drive's list, which can trail new files by a few seconds.
function fakeDrive({ expireFirstToken = false } = {}) {
  const files = new Map();
  let clock = Date.parse('2026-01-01T00:00:00Z');
  let n = 0;
  const drive = { requests: 0, files, email: 'bandar@example.com', expired: expireFirstToken, lag: false };
  drive.settle = () => {
    for (const f of files.values()) f.hidden = false;
  };
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body)) });
  const stamp = () => new Date(clock++).toISOString();
  const parseMultipart = (contentType, body) => {
    const b = contentType.match(/boundary=(.+)$/)[1];
    const parts = body.split(`--${b}`).slice(1, -1).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''));
    return { meta: JSON.parse(parts[0]), content: parts[1] };
  };
  const view = (f) => ({ id: f.id, name: f.name, appProperties: f.appProperties, createdTime: f.createdTime, modifiedTime: f.modifiedTime });

  drive.fetch = async (url, opts = {}) => {
    drive.requests++;
    await new Promise((r) => setImmediate(r));
    const auth = opts.headers.Authorization;
    if (auth === 'Bearer token' && drive.expired) return reply(401, { error: { message: 'Invalid Credentials' } });
    if (auth !== 'Bearer token' && auth !== 'Bearer fresh') return reply(401, { error: { message: 'Invalid Credentials' } });
    const u = new URL(url);
    const method = opts.method || 'GET';
    let m;
    if (method === 'GET' && u.pathname === '/drive/v3/about') return reply(200, { user: { emailAddress: drive.email } });
    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      assert.strictEqual(u.searchParams.get('spaces'), 'appDataFolder');
      let list = [...files.values()].filter((f) => !f.hidden);
      const q = u.searchParams.get('q');
      // The two kinds of query the app makes: by name, and by app label.
      const name = q && q.match(/name = '([^']+)'/);
      if (name) list = list.filter((f) => f.name === name[1]);
      const label = q && q.match(/appProperties has \{ key='(\w+)' and value='(\w+)' \}/);
      if (label) list = list.filter((f) => f.appProperties[label[1]] === label[2]);
      if (q && !name && !label) throw new Error(`unexpected query ${q}`);
      if (u.searchParams.get('orderBy') === 'modifiedTime desc') list.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
      return reply(200, { files: list.slice(0, Number(u.searchParams.get('pageSize')) || 1000).map(view) });
    }
    if ((m = u.pathname.match(/^\/drive\/v3\/files\/(\w+)$/))) {
      const f = files.get(m[1]);
      if (!f) return reply(404, { error: { message: 'File not found' } });
      if (method === 'DELETE') {
        files.delete(f.id);
        return reply(204, null);
      }
      if (u.searchParams.get('alt') === 'media') return reply(200, f.content);
      return reply(200, { id: f.id, trashed: false });
    }
    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const { meta, content } = parseMultipart(opts.headers['Content-Type'], opts.body);
      assert.deepStrictEqual(meta.parents, ['appDataFolder']);
      const id = `f${++n}`;
      const t = stamp();
      files.set(id, { id, name: meta.name, content, appProperties: meta.appProperties || {}, createdTime: t, modifiedTime: t, hidden: drive.lag });
      return reply(200, { id });
    }
    if (method === 'PATCH' && (m = u.pathname.match(/^\/upload\/drive\/v3\/files\/(\w+)$/))) {
      const f = files.get(m[1]);
      if (!f) return reply(404, { error: { message: 'File not found' } });
      const { meta, content } = parseMultipart(opts.headers['Content-Type'], opts.body);
      f.content = content;
      f.appProperties = { ...f.appProperties, ...(meta.appProperties || {}) };
      f.modifiedTime = stamp();
      return reply(200, { id: f.id });
    }
    return reply(404, { error: { message: `no route ${method} ${u.pathname}` } });
  };
  drive.names = () => new Set([...files.values()].map((f) => f.name));
  drive.contents = () => [...files.values()].map((f) => f.content);
  return drive;
}

function fakeGoogleAuth(drive) {
  const auth = { signedOut: false };
  auth.signIns = 0;
  auth.signIn = async () => {
    auth.signIns++;
    return { account: null, secret: 'refresh-token' };
  };
  auth.accessToken = async (secret, { force } = {}) => {
    assert.strictEqual(secret, 'refresh-token');
    if (force) drive.expired = false;
    return force ? 'fresh' : 'token';
  };
  auth.signOut = async () => {
    auth.signedOut = true;
  };
  return auth;
}

// The same tests run against both sync destinations.
const BACKENDS = {
  github: () => {
    const gh = fakeGitHub();
    return {
      server: gh,
      fetch: gh.fetch,
      connect: { provider: 'github', repo: 'me/chats', token: TOKEN },
      has: (name) => gh.files().has(name),
      stored: () => [...gh.blobs.values()],
      requests: () => gh.requests
    };
  },
  gdrive: () => {
    const drive = fakeDrive();
    return {
      server: drive,
      fetch: drive.fetch,
      googleAuth: fakeGoogleAuth(drive),
      connect: { provider: 'gdrive' },
      // Plus's own space in the folder (see DriveRemote).
      has: (name) => [...drive.files.values()].some((f) => f.name === `plus/${name}` && f.appProperties.app === 'plus' && f.appProperties.d !== '1'),
      stored: () => drive.contents(),
      requests: () => drive.requests
    };
  }
};

async function device(backend, name) {
  const storage = await Storage.open(nodeFsBackend(fs.mkdtempSync(path.join(os.tmpdir(), `balimda-sync-${name}-`))));
  const events = [];
  const sync = new Sync({
    storage,
    device: name,
    fetch: backend.fetch,
    googleAuth: backend.googleAuth,
    auto: false,
    onEvent: (e) => e.type === 'changed' && events.push(e)
  });
  await sync.load();
  const connect = (passphrase = PASS, extra = {}) => sync.connect({ ...backend.connect, passphrase, ...extra });
  return { storage, sync, events, connect };
}

async function addMessage(storage, id, content, createdAt = Date.now()) {
  const chat = await storage.getChat(id);
  chat.messages.push({ id: crypto.randomUUID(), role: 'user', content, createdAt });
  chat.updatedAt = Date.now();
  await storage.saveChat(chat);
  return chat;
}

const contents = async (storage, id) => (await storage.getChat(id)).messages.map((m) => m.content);

test('parses repository names and links', () => {
  assert.strictEqual(parseRepo('me/chats'), 'me/chats');
  assert.strictEqual(parseRepo('https://github.com/me/chats.git'), 'me/chats');
  assert.throws(() => parseRepo('chats'));
});

for (const [kind, makeBackend] of Object.entries(BACKENDS)) {
  test(`${kind}: continue a chat from the PC on the phone and back`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const chat = await pc.storage.createChat({ title: 'Trip' });
    await addMessage(pc.storage, chat.id, 'Plan a trip to Riyadh');
    await pc.connect();
    assert.strictEqual(pc.sync.status().error, null);
    assert.ok(backend.has(`chats/${chat.id}.enc`));

    // Nothing readable is stored.
    for (const text of backend.stored()) {
      assert.ok(!text.includes('Riyadh'), 'chat text must be encrypted');
      assert.ok(!text.includes('Trip'), 'titles must be encrypted');
    }

    const phone = await device(backend, 'phone');
    await phone.connect(PASS, kind === 'github' ? { repo: 'https://github.com/me/chats' } : {});
    assert.deepStrictEqual(await contents(phone.storage, chat.id), ['Plan a trip to Riyadh']);
    assert.strictEqual((await phone.storage.listChats())[0].title, 'Trip');

    await addMessage(phone.storage, chat.id, 'Add a day in AlUla');
    await phone.sync.run();
    await pc.sync.run();
    assert.deepStrictEqual(await contents(pc.storage, chat.id), ['Plan a trip to Riyadh', 'Add a day in AlUla']);
    assert.deepStrictEqual(pc.events.at(-1).chats, [chat.id]);

    // An idle check is a single request.
    const before = backend.requests();
    await pc.sync.run();
    assert.strictEqual(backend.requests() - before, 1);
    assert.strictEqual(pc.sync.status().error, null);
  });

  test(`${kind}: deleting a chat removes it on the other device`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const keep = await pc.storage.createChat({ title: 'Keep' });
    const drop = await pc.storage.createChat({ title: 'Drop' });
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();
    assert.strictEqual(phone.storage.index.length, 2);

    await pc.storage.deleteChat(drop.id);
    await pc.sync.run();
    assert.ok(!backend.has(`chats/${drop.id}.enc`));
    assert.deepStrictEqual(await pc.storage.getTombstones(), {});
    await phone.sync.run();
    assert.deepStrictEqual(phone.storage.index.map((c) => c.id), [keep.id]);
    assert.deepStrictEqual(phone.events.at(-1).deleted, [drop.id]);
  });

  test(`${kind}: changes to the same chat on both devices are merged`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const chat = await pc.storage.createChat({ title: 'Notes' });
    await addMessage(pc.storage, chat.id, 'one', 1000);
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();

    await addMessage(pc.storage, chat.id, 'from pc', 2000);
    await addMessage(phone.storage, chat.id, 'from phone', 3000);
    await pc.sync.run();
    await phone.sync.run();
    await pc.sync.run();
    const expected = ['one', 'from pc', 'from phone'];
    assert.deepStrictEqual(await contents(phone.storage, chat.id), expected);
    assert.deepStrictEqual(await contents(pc.storage, chat.id), expected);
  });

  test(`${kind}: edits saved in the same millisecond on two devices are both kept`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const chat = await pc.storage.createChat({ title: 'Same time' });
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();

    const realNow = Date.now;
    const frozen = realNow() + 1000;
    Date.now = () => frozen;
    try {
      await addMessage(pc.storage, chat.id, 'from pc', 1);
      await addMessage(phone.storage, chat.id, 'from phone', 2);
    } finally {
      Date.now = realNow;
    }
    await pc.sync.run();
    await phone.sync.run();
    await pc.sync.run();
    assert.deepStrictEqual(await contents(phone.storage, chat.id), ['from pc', 'from phone']);
    assert.deepStrictEqual(await contents(pc.storage, chat.id), ['from pc', 'from phone']);
  });

  test(`${kind}: two devices syncing at the same moment both get through`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();
    const a = await pc.storage.createChat({ title: 'A' });
    const b = await phone.storage.createChat({ title: 'B' });
    await Promise.all([pc.sync.run(), phone.sync.run()]);
    if (kind === 'github') assert.ok(backend.server.rejected >= 1, 'one push should have been rejected and retried');
    await pc.sync.run();
    await phone.sync.run();
    assert.strictEqual(pc.sync.status().error, null);
    assert.strictEqual(phone.sync.status().error, null);
    const ids = (s) => s.storage.index.map((c) => c.id).sort();
    assert.deepStrictEqual(ids(pc), [a.id, b.id].sort());
    assert.deepStrictEqual(ids(phone), [a.id, b.id].sort());
  });

  test(`${kind}: assistants and memory follow you, API keys do not`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const settings = await pc.storage.getSettings();
    settings.memory = '- Prefers short answers';
    settings.providers.anthropic.apiKey = 'sk-secret';
    settings.assistants.push({ id: 'chef', name: 'Chef', emoji: '🍳', systemPrompt: 'Cook.' });
    await pc.storage.saveSettings(settings);
    await pc.connect();

    const phone = await device(backend, 'phone');
    await phone.connect();
    const got = await phone.storage.getSettings();
    assert.strictEqual(got.memory, '- Prefers short answers');
    assert.ok(got.assistants.some((a) => a.id === 'chef'));
    assert.strictEqual(got.providers.anthropic.apiKey, '');
    assert.ok(phone.events.at(-1).settings);
  });

  test(`${kind}: memory changed on both devices before syncing keeps both changes`, async () => {
    const backend = makeBackend();
    const setMemory = async (storage, memory) => {
      const settings = await storage.getSettings();
      settings.memory = memory;
      await storage.saveSettings(settings);
    };
    const memory = async (storage) => (await storage.getSettings()).memory;
    const pc = await device(backend, 'pc');
    await setMemory(pc.storage, '- Lives in Riyadh\n- Prefers short answers\n- Has a cat');
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();

    // The PC learns something new and updates a fact; the phone, offline,
    // learns something else and forgets one.
    await setMemory(pc.storage, '- Lives in Jeddah\n- Prefers short answers\n- Has a cat\n- Works as a nurse');
    await new Promise((r) => setTimeout(r, 5));
    await setMemory(phone.storage, '- Lives in Riyadh\n- Prefers short answers\n- Likes kabsa');
    const phoneSettings = await phone.storage.getSettings();
    phoneSettings.autoMemory = false;
    await phone.storage.saveSettings(phoneSettings);

    await pc.sync.run();
    await phone.sync.run();
    await pc.sync.run();
    const expected = '- Prefers short answers\n- Likes kabsa\n- Lives in Jeddah\n- Works as a nurse';
    assert.strictEqual(await memory(phone.storage), expected);
    assert.strictEqual(await memory(pc.storage), expected);
    // Other settings: the newer change wins.
    assert.strictEqual((await pc.storage.getSettings()).autoMemory, false);
    assert.ok(pc.events.at(-1).settings);

    // Settled: another round changes nothing and costs one request.
    await phone.sync.run();
    const before = backend.requests();
    await phone.sync.run();
    await pc.sync.run();
    assert.strictEqual(backend.requests() - before, 2);
    assert.strictEqual(await memory(phone.storage), expected);
  });

  test(`${kind}: a computer sharing its models reaches the phone, even while memory changes there`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();

    await pc.storage.publishComputer('desk', { id: 'desk', name: 'Desk', addrs: ['192.168.1.23'], port: 47811, enabled: true, tag: await pc.sync.computerTag() });
    await new Promise((r) => setTimeout(r, 5));
    const settings = await phone.storage.getSettings();
    settings.memory = '- Likes kabsa';
    await phone.storage.saveSettings(settings);

    await pc.sync.run();
    await phone.sync.run();
    await pc.sync.run();
    for (const d of [pc, phone]) {
      const got = await d.storage.getSettings();
      assert.strictEqual(got.computers.desk.addrs[0], '192.168.1.23');
      assert.strictEqual(got.memory, '- Likes kabsa');
    }
    assert.strictEqual(pc.sync.linkKey(), phone.sync.linkKey(), 'both devices derive the same link key');
  });

  test(`${kind}: a computer from before sync was set up again with a new passphrase is forgotten`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();
    await pc.storage.publishComputer('old', { id: 'old', name: 'BandarPC', addrs: ['192.168.1.9'], port: 47811, enabled: true, tag: await pc.sync.computerTag() });
    // And one from a version that didn't tag its computers.
    await pc.storage.publishComputer('untagged', { id: 'untagged', name: 'Older', addrs: ['192.168.1.8'], port: 47811, enabled: true });
    await pc.sync.run();
    await phone.sync.run();
    assert.deepStrictEqual(Object.keys((await phone.storage.getSettings()).computers), ['old']);

    // The phone starts sync over with a new passphrase: the old computer
    // can't be reached with it, so it's gone, and stays gone.
    await phone.sync.disconnect();
    const held = phone.connect('a brand new passphrase');
    await assert.rejects(held, /passphrase/i);
    await phone.connect('a brand new passphrase', { startOver: true });
    assert.deepStrictEqual((await phone.storage.getSettings()).computers, {});
    // The computer, set up again with the new passphrase, announces itself again.
    await pc.sync.disconnect();
    await pc.connect('a brand new passphrase');
    await pc.storage.publishComputer('old', { id: 'old', name: 'BandarPC', addrs: ['192.168.1.9'], port: 47811, enabled: true, tag: await pc.sync.computerTag() });
    await pc.sync.run();
    await phone.sync.run();
    assert.deepStrictEqual(Object.keys((await phone.storage.getSettings()).computers), ['old']);
    assert.notStrictEqual((await phone.storage.getSettings()).computers.old.tag, undefined);
  });

  test(`${kind}: a settings change made while a sync is running goes up in the next one`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    await pc.storage.createChat({ title: 'Busy' });
    const running = pc.sync.run();
    await new Promise((r) => setTimeout(r, 1));
    await pc.storage.publishComputer('desk', { id: 'desk', name: 'Desk', addrs: ['192.168.1.23'], port: 47811, enabled: true, tag: await pc.sync.computerTag() });
    await running;
    await pc.sync.run();
    const phone = await device(backend, 'phone');
    await phone.connect();
    assert.strictEqual((await phone.storage.getSettings()).computers.desk?.name, 'Desk');
  });

  test(`${kind}: a reply that finishes while its chat is uploading is not lost`, async () => {
    const backend = makeBackend();
    const phone = await device(backend, 'phone');
    const chat = await phone.storage.createChat({ title: 'Ticket' });
    await phone.connect();

    // The question and an empty reply that is still being written.
    const reply = { id: crypto.randomUUID(), role: 'assistant', content: '', createdAt: Date.now(), pending: true };
    const c1 = await phone.storage.getChat(chat.id);
    c1.messages.push({ id: crypto.randomUUID(), role: 'user', content: 'Cheapest ticket?', createdAt: Date.now() - 1 }, reply);
    await phone.storage.saveChat(c1);

    // The reply finishes while sync is uploading the half-written chat.
    const remote = phone.sync.remote;
    const save = remote.save.bind(remote);
    let finished = false;
    remote.save = async (...args) => {
      if (!finished) {
        finished = true;
        const c2 = await phone.storage.getChat(chat.id);
        Object.assign(c2.messages[1], { content: 'Book early.', pending: false });
        await phone.storage.saveChat(c2);
      }
      return save(...args);
    };
    await phone.sync.run();
    await phone.sync.run();
    await phone.sync.run();
    assert.deepStrictEqual(await contents(phone.storage, chat.id), ['Cheapest ticket?', 'Book early.']);
    assert.strictEqual((await phone.storage.getChat(chat.id)).messages[1].pending, false);

    const pc = await device(backend, 'pc');
    await pc.connect();
    assert.deepStrictEqual(await contents(pc.storage, chat.id), ['Cheapest ticket?', 'Book early.']);
  });

  test(`${kind}: a message saved while sync downloads the same chat is kept`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const chat = await pc.storage.createChat({ title: 'Plans' });
    await pc.connect();
    const phone = await device(backend, 'phone');
    await phone.connect();

    await addMessage(pc.storage, chat.id, 'from pc', 1000);
    await pc.sync.run();

    // While the phone is downloading the PC's version, it saves its own message.
    const remote = phone.sync.remote;
    const load = remote.load.bind(remote);
    let saved = false;
    remote.load = async (...args) => {
      const snap = await load(...args);
      const readChat = snap.readChat.bind(snap);
      snap.readChat = async (id) => {
        const text = await readChat(id);
        if (!saved && id === chat.id) {
          saved = true;
          await addMessage(phone.storage, chat.id, 'from phone', 2000);
        }
        return text;
      };
      return snap;
    };
    await phone.sync.run();
    await phone.sync.run();
    await pc.sync.run();
    assert.deepStrictEqual(await contents(phone.storage, chat.id), ['from pc', 'from phone']);
    assert.deepStrictEqual(await contents(pc.storage, chat.id), ['from pc', 'from phone']);
  });

  test(`${kind}: refuses a wrong passphrase`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    const phone = await device(backend, 'phone');
    await assert.rejects(phone.connect('not the same one'), /Wrong sync passphrase/);
    assert.strictEqual(phone.sync.status().configured, false);
  });

  test(`${kind}: starts over with a new passphrase, and the old one stops syncing`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    const pcChat = await pc.storage.createChat({ title: 'From the PC' });
    await addMessage(pc.storage, pcChat.id, 'old passphrase');
    await pc.connect();

    const phone = await device(backend, 'phone');
    const phoneChat = await phone.storage.createChat({ title: 'From the phone' });
    await addMessage(phone.storage, phoneChat.id, 'new passphrase');
    await assert.rejects(phone.connect('a new passphrase'), /Wrong sync passphrase/);
    assert.ok(phone.sync.status().startOver);
    if (kind === 'github') await assert.rejects(phone.connect('a new passphrase', { startOver: true, repo: 'me/other' }), /again first/);
    const signIns = backend.googleAuth ? backend.googleAuth.signIns : 0;
    const status = await phone.connect('a new passphrase', { startOver: true });
    assert.strictEqual(status.error, null);
    assert.strictEqual(status.startOver, null);
    // The refused sign-in is reused rather than asking Google again.
    if (backend.googleAuth) assert.strictEqual(backend.googleAuth.signIns, signIns);
    assert.ok(backend.has(`chats/${phoneChat.id}.enc`));
    assert.ok(!backend.has(`chats/${pcChat.id}.enc`));

    // The PC still has the old key: it stops instead of mixing it in.
    await addMessage(pc.storage, pcChat.id, 'more');
    const pcStatus = await pc.sync.run();
    assert.match(pcStatus.error, /started over/);
    assert.strictEqual(pcStatus.needsSetup, true);
    assert.ok(!backend.has(`chats/${pcChat.id}.enc`));

    // Set up again with the new passphrase: both sides have everything.
    await pc.sync.disconnect();
    assert.strictEqual((await pc.connect('a new passphrase')).error, null);
    assert.deepStrictEqual(await contents(pc.storage, phoneChat.id), ['new passphrase']);
    await phone.sync.run();
    assert.deepStrictEqual(await contents(phone.storage, pcChat.id), ['old passphrase', 'more']);
  });

  test(`${kind}: sync settings survive a restart and disconnect forgets them`, async () => {
    const backend = makeBackend();
    const pc = await device(backend, 'pc');
    await pc.connect();
    const again = new Sync({ storage: pc.storage, fetch: backend.fetch, googleAuth: backend.googleAuth, auto: false });
    const status = await again.load();
    assert.strictEqual(status.configured, true);
    assert.strictEqual(status.provider, kind);
    assert.strictEqual((await again.run()).error, null);
    await again.disconnect();
    assert.strictEqual((await new Sync({ storage: pc.storage, auto: false }).load()).configured, false);
  });
}

test('github: refuses a public repository and a bad token', async () => {
  const gh = fakeGitHub();
  const backend = { fetch: gh.fetch, connect: { provider: 'github', repo: 'me/chats', token: 'nope' } };
  const phone = await device(backend, 'phone');
  await assert.rejects(phone.connect(), /token/);

  const pub = fakeGitHub({ isPrivate: false });
  const other = await device({ fetch: pub.fetch, connect: { provider: 'github', repo: 'me/chats', token: TOKEN } }, 'other');
  await assert.rejects(other.connect(), /public/);
});

test('gdrive: shows the Google account, renews an expired sign-in and signs out', async () => {
  const backend = BACKENDS.gdrive();
  const pc = await device(backend, 'pc');
  const status = await pc.connect();
  assert.strictEqual(status.label, 'Google Drive (bandar@example.com)');
  assert.strictEqual(status.provider, 'gdrive');

  backend.server.expired = true;
  await pc.storage.createChat({ title: 'After expiry' });
  assert.strictEqual((await pc.sync.run()).error, null);
  assert.strictEqual(pc.storage.index.length, 1);

  await pc.sync.disconnect();
  assert.ok(backend.googleAuth.signedOut);
});

test('gdrive: works while Drive\'s file list is still catching up', async () => {
  const backend = BACKENDS.gdrive();
  backend.server.lag = true;
  const pc = await device(backend, 'pc');
  const chat = await pc.storage.createChat({ title: 'Fresh' });
  await addMessage(pc.storage, chat.id, 'first message');
  const status = await pc.connect();
  assert.strictEqual(status.error, null);
  assert.strictEqual((await pc.sync.run()).error, null);

  // Once the list catches up, another device sees everything.
  backend.server.lag = false;
  backend.server.settle();
  const phone = await device(backend, 'phone');
  assert.strictEqual((await phone.connect()).error, null);
  assert.deepStrictEqual(await contents(phone.storage, chat.id), ['first message']);

  // Removing the setup file really is reported.
  const meta = [...backend.server.files.values()].find((f) => f.name === 'plus/balimda-sync.json');
  backend.server.files.delete(meta.id);
  const after = await phone.sync.run();
  assert.match(after.error, /removed|gone/);
  assert.strictEqual(after.needsSetup, true);
});

test('gdrive: cleans up a chat file created twice at the same moment', async () => {
  const backend = BACKENDS.gdrive();
  const pc = await device(backend, 'pc');
  const chat = await pc.storage.createChat({ title: 'Twice' });
  await addMessage(pc.storage, chat.id, 'hello');
  await pc.connect();
  // Simulate a second, older copy of the same chat file.
  const [orig] = [...backend.server.files.values()].filter((f) => f.name === `plus/chats/${chat.id}.enc`);
  backend.server.files.set('dup', { ...orig, id: 'dup', appProperties: { m: '1', d: '0', app: 'plus' } });
  const phone = await device(backend, 'phone');
  await phone.connect();
  assert.deepStrictEqual(await contents(phone.storage, chat.id), ['hello']);
  assert.ok(!backend.server.files.has('dup'));
});

test('gdrive: not offered without Google sign-in', async () => {
  const backend = BACKENDS.gdrive();
  const pc = await device({ ...backend, googleAuth: null }, 'pc');
  assert.strictEqual(pc.sync.status().providers.gdrive, false);
  await assert.rejects(pc.connect(), /not available/);
});

test('mergeChats keeps every message once, in time order', () => {
  const a = { modifiedAt: 2, updatedAt: 2, messages: [{ id: '1', createdAt: 1 }, { id: '3', createdAt: 3 }] };
  const b = { modifiedAt: 1, updatedAt: 1, messages: [{ id: '1', createdAt: 1 }, { id: '2', createdAt: 2 }] };
  assert.deepStrictEqual(mergeChats(a, b).messages.map((m) => m.id), ['1', '2', '3']);
});

test('mergeChats keeps a finished reply over a newer half-written copy of it', () => {
  const q = { id: 'q', role: 'user', content: 'Cheapest ticket?', createdAt: 1 };
  const done = { id: 'r', role: 'assistant', content: 'Book early.', createdAt: 2 };
  const phone = { modifiedAt: 10, messages: [q, done] };
  const pc = { modifiedAt: 20, messages: [q, { id: 'r', role: 'assistant', content: '', createdAt: 2, error: 'This reply was interrupted.' }] };
  assert.deepStrictEqual(mergeChats(phone, pc).messages.map((m) => m.content), ['Cheapest ticket?', 'Book early.']);
  const pending = { modifiedAt: 30, messages: [q, { ...done, content: '', pending: true }] };
  assert.strictEqual(mergeChats(phone, pending).messages[1].content, 'Book early.');
  // An edit of a finished message still goes to the newer copy.
  const edited = { modifiedAt: 40, messages: [q, { ...done, content: 'Book 3 months early.' }] };
  assert.strictEqual(mergeChats(phone, edited).messages[1].content, 'Book 3 months early.');
});

test('mergeMemory keeps additions and applies removals from both sides', () => {
  const base = '- A\n- B\n- C';
  assert.strictEqual(mergeMemory(base, '- A\n- B\n- C\n- D', '- A\n- C\n- E'), '- A\n- C\n- D\n- E');
  // Same fact added on both devices, spelled a little differently, is kept once.
  assert.strictEqual(mergeMemory('', '- Likes tea', '* likes tea.'), '- Likes tea');
  // No shared history yet: nothing is dropped.
  assert.strictEqual(mergeMemory(undefined, '- A', '- B'), '- A\n- B');
  // Arabic and free text.
  assert.strictEqual(mergeMemory('يسكن في الرياض', 'يسكن في جدة', 'يسكن في الرياض\nيحب القهوة'), 'يسكن في جدة\nيحب القهوة');
});

test('a device says what it pushed, and soon() keeps the wait it already has', async () => {
  const backend = BACKENDS.github();
  const pc = await device(backend, 'pc');
  const chat = await pc.storage.createChat({ title: 'Trip' });
  await addMessage(pc.storage, chat.id, 'Plan a trip');
  const pushed = [];
  const original = pc.sync.onEvent;
  pc.sync.onEvent = (e) => {
    if (e.type === 'pushed') pushed.push(e);
    original(e);
  };
  await pc.connect();
  assert.deepStrictEqual(pushed.at(-1).chats, [chat.id]);
  assert.deepStrictEqual(pushed.at(-1).deleted, []);
  const count = pushed.length;
  await pc.sync.run();
  assert.strictEqual(pushed.length, count, 'nothing pushed, nothing announced');

  // A reply being written changes the chat every few seconds: the wait must not start over each time.
  pc.sync.soon();
  const timer = pc.sync.timer;
  const due = pc.sync.timerDue;
  assert.ok(timer);
  await new Promise((r) => setTimeout(r, 20));
  pc.sync.soon();
  assert.strictEqual(pc.sync.timer, timer);
  assert.strictEqual(pc.sync.timerDue, due);
  // Even when the clock ticks while the wait is worked out (a slow machine).
  const realNow = Date.now;
  let reads = 0;
  const base = realNow();
  Date.now = () => base + (reads++ % 2);
  try {
    pc.sync.soon();
    assert.strictEqual(pc.sync.timer, timer);
    assert.strictEqual(pc.sync.timerDue, due);
  } finally {
    Date.now = realNow;
  }
  pc.sync.stop && pc.sync.stop();
  clearTimeout(pc.sync.timer);
  pc.sync.timer = null;
});

// ---- Plus's own space in Google Drive ---------------------------------------
// Najwa AI and Plus sign in with the same Google project, so they share one
// hidden Drive folder. Plus keeps its chats apart in it.

// The folder as Najwa AI (and Plus before it had its own space) leaves it:
// files named "chats/…", "balimda-sync.json", with no app label.
function asNajwaAiFiles(drive) {
  for (const f of drive.files.values()) {
    if (f.appProperties.app !== 'plus') continue;
    f.name = f.name.replace(/^plus\//, '');
    const { app, ...rest } = f.appProperties;
    f.appProperties = rest;
  }
}
const snapshot = (drive) => JSON.stringify([...drive.files.values()].filter((f) => f.appProperties.app !== 'plus').map((f) => [f.id, f.name, f.content, f.appProperties]));

test('gdrive: Plus keeps its own chats, apart from Najwa AI\'s in the same folder', async () => {
  const backend = BACKENDS.gdrive();
  const najwa = await device(backend, 'najwa-ai');
  const theirs = await najwa.storage.createChat({ title: 'Najwa AI chat' });
  await addMessage(najwa.storage, theirs.id, 'from Najwa AI');
  await najwa.connect('najwa ai passphrase');
  asNajwaAiFiles(backend.server);
  const before = snapshot(backend.server);

  // Plus sets up its own sync, even with another passphrase.
  const plus = await device(backend, 'plus');
  const mine = await plus.storage.createChat({ title: 'Plus chat' });
  await addMessage(plus.storage, mine.id, 'from Plus');
  assert.strictEqual((await plus.connect()).error, null);
  assert.deepStrictEqual(plus.storage.index.map((c) => c.id), [mine.id]);
  assert.ok(backend.has(`chats/${mine.id}.enc`));
  assert.ok(!backend.has(`chats/${theirs.id}.enc`));
  assert.ok(backend.server.names().has('plus/balimda-sync.json'));
  // Every Plus file is labelled, and Najwa AI's files are as they were.
  for (const f of backend.server.files.values()) if (f.name.startsWith('plus/')) assert.strictEqual(f.appProperties.app, 'plus');
  assert.strictEqual(snapshot(backend.server), before);

  // Starting over removes only Plus's files.
  await plus.sync.remote.erase();
  assert.ok(![...backend.server.names()].some((n) => n.startsWith('plus/')));
  assert.strictEqual(snapshot(backend.server), before);
});

test('gdrive: a Plus set up before it had its own space moves there, same passphrase, nothing lost', async () => {
  const backend = BACKENDS.gdrive();
  const pc = await device(backend, 'pc');
  const old = await pc.storage.createChat({ title: 'Old chat' });
  await addMessage(pc.storage, old.id, 'before the move');
  await pc.connect();
  const phone = await device(backend, 'phone');
  await phone.connect();
  assert.deepStrictEqual(await contents(phone.storage, old.id), ['before the move']);

  // As older Plus versions left it: shared files, settings without a space.
  asNajwaAiFiles(backend.server);
  const legacyMeta = [...backend.server.files.values()].find((f) => f.name === 'balimda-sync.json').content;
  for (const d of [pc, phone]) {
    const { space, ...cfg } = await d.storage.readFile('sync.json', null);
    await d.storage.writeFile('sync.json', cfg);
    await d.sync.load();
    assert.strictEqual(d.sync.remote.space, null);
  }
  const before = snapshot(backend.server);

  assert.strictEqual((await pc.sync.run()).error, null);
  assert.strictEqual(pc.sync.remote.space, 'plus');
  assert.strictEqual((await pc.storage.readFile('sync.json', null)).space, 'plus');
  const plusMeta = [...backend.server.files.values()].filter((f) => f.name === 'plus/balimda-sync.json');
  assert.strictEqual(plusMeta.length, 1);
  assert.strictEqual(plusMeta[0].content, legacyMeta);
  assert.ok(backend.has(`chats/${old.id}.enc`));
  assert.strictEqual(snapshot(backend.server), before);

  // The phone moves too, into the same space, and they keep syncing.
  assert.strictEqual((await phone.sync.run()).error, null);
  assert.strictEqual(phone.sync.remote.space, 'plus');
  assert.strictEqual([...backend.server.files.values()].filter((f) => f.name === 'plus/balimda-sync.json').length, 1);
  await addMessage(pc.storage, old.id, 'after the move');
  await pc.sync.run();
  await phone.sync.run();
  assert.deepStrictEqual(await contents(phone.storage, old.id), ['before the move', 'after the move']);
  assert.strictEqual(snapshot(backend.server), before);
});

test('the computer tags its entry, and announces itself again when the sync key changes', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /publishComputer\(id, computerEntry\(\{[^}]*tag: await sync\.computerTag\(\) \}, publicUrl\)\)/);
  assert.match(main, /const keyChanged = sync\.linkKey\(\) !== publishedKey;/);
  assert.match(main, /if \(keyChanged \|\| /);
});

test('a new sync needs a 12-character passphrase; joining an existing one still takes 8', async () => {
  const backend = BACKENDS.github();
  const a = await device(backend, 'a');
  await assert.rejects(a.connect('elevenchars'), /at least 12 characters/);
  await assert.rejects(a.connect('short'), /at least 8 characters/);
  await a.connect();
  // The sync exists now: an 8-character passphrase is checked against it, not refused for its length.
  const b = await device(backend, 'b');
  await assert.rejects(b.connect('8letters'), (err) => !/at least 12/.test(err.message));
});

test('starting over with a too-short passphrase erases nothing', async () => {
  const backend = BACKENDS.github();
  const a = await device(backend, 'a');
  await a.connect();
  const b = await device(backend, 'b');
  await assert.rejects(b.connect('a wrong one'), /passphrase/i);
  const before = backend.stored().length;
  await assert.rejects(b.connect('short1234', { startOver: true }), /at least 12 characters/);
  assert.strictEqual(backend.stored().length, before);
  assert.ok(backend.has('balimda-sync.json') || backend.stored().length > 0);
});
