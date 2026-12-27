// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// "Use my computer's models" from the phone. The Najwa AI desktop app can
// answer chat requests from the user's phone over the local network (see
// remote-server.js); this file has the protocol both sides share and the
// phone's side of it.
//
// Both devices already share a secret: the sync key. A separate key for this
// link is derived from it, and every request and every piece of the reply is
// encrypted with AES-GCM, so nothing on the Wi-Fi can read or fake it, and a
// computer only answers devices set up with the same sync passphrase. The
// computer publishes its network addresses through sync (settings.computers),
// so the phone finds it without typing anything.

'use strict';

const { toBase64, fromBase64 } = require('./sync');

const PORT = 47811;
// Where requests go. PATH carries the app's old name (Balimda); computers
// also answer at NAJWA_PATH, which phones use through a public HTTPS address
// (falling back to PATH for an older computer, see locate). Both stay.
const PATH = '/balimda/v1';
const NAJWA_PATH = '/najwa/v1';
const MAX_SKEW_MS = 5 * 60 * 1000;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

class RemoteError extends Error {}

// A computer's public HTTPS address (a tunnel or reverse proxy that forwards
// to PORT), as typed in the computer's settings. Returns the clean address
// ('' when empty), or throws a RemoteError saying what's wrong. Only HTTPS:
// the requests are encrypted anyway, but plain HTTP on the internet would show
// which computer the phone talks to and when.
function publicAddress(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new RemoteError('The public address isn\'t a web address. Use one like https://najwa.example.com.');
  }
  if (u.protocol !== 'https:') throw new RemoteError('The public address must start with https://.');
  if (u.username || u.password) throw new RemoteError('The public address can\'t include a user name or password.');
  if (u.search || u.hash || /[?#]/.test(raw)) throw new RemoteError('The public address can\'t include ? or #. Use just the address, like https://najwa.example.com.');
  if (u.pathname !== '/') throw new RemoteError('The public address can\'t include a path. Use just the address, like https://najwa.example.com.');
  return u.origin;
}

// Where the phone can try a computer: its public addresses as they are, then
// its network addresses on its port. Older computers have no `urls`.
function computerUrls(c) {
  const urls = (Array.isArray(c && c.urls) ? c.urls : []).flatMap((u) => {
    try {
      return publicAddress(u) || [];
    } catch {
      return [];
    }
  });
  const lan = (Array.isArray(c && c.addrs) ? c.addrs : []).map((a) => `http://${a.includes(':') ? `[${a}]` : a}:${c.port || PORT}`);
  return [...new Set([...urls, ...lan])];
}

// A computer's entry in settings.computers (main.js publishes it). While it
// shares: its network addresses, and its public address (when set and valid)
// in `urls`, apart, because older phones would make a broken address of it in
// `addrs`. Stopped: turned off, without the public address.
function computerEntry(info, publicUrl, sharing = true) {
  const { urls: _urls, enabled: _on, ...rest } = info;
  return sharing ? { ...rest, ...(publicUrl ? { urls: [publicUrl] } : {}), enabled: true } : { ...rest, enabled: false };
}

// A system's name for people and models ("Linux", not "linux"): a computer
// says which it runs (computerEntry os), so a model on it doesn't guess.
function osName(platform) {
  return { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[platform] || '';
}

// What to check when a computer can't be reached.
function reachHint(c) {
  return Array.isArray(c.urls) && c.urls.length
    ? 'Check that it\'s on with Najwa AI Plus open, and that the tunnel to its public address is running.'
    : 'Check that it\'s on with Najwa AI Plus open, and that your phone is on the same Wi-Fi (or both are on Tailscale).';
}

// AES-GCM key for this link, derived from the sync key (base64).
async function linkKey(syncKey) {
  const base = await subtle().importKey('raw', fromBase64(syncKey), 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('balimda-remote'), info: utf8.encode('v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function lock(key, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, utf8.encode(JSON.stringify(value))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toBase64(out);
}

async function unlock(key, text) {
  const bytes = fromBase64(text);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(fromUtf8.decode(plain));
}

// ---- pairing: a key for each phone ------------------------------------------
// A paired phone has its own random key, which the computer can remove
// without touching the others or sync. Its requests are `d1.<device id>.`
// and then the request encrypted with that key; requests with the key
// derived from the sync key (unpaired phones, older apps) have no prefix.
const DEVICE_PREFIX = 'd1.';
const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/;

// A phone's key (base64, 32 bytes) as an AES-GCM key. Throws for anything else.
async function deviceKey(b64) {
  const raw = fromBase64(String(b64 || ''));
  if (raw.length !== 32) throw new RemoteError('Not a device key.');
  return subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// The key itself is agreed by ECDH (P-256): each side sends only a public
// key, so someone who has the sync passphrase and records the pairing still
// can't work out the phone's key. The six digits both screens show come from
// both public keys. The phone first sends only a hash of its key (pairStart)
// and the key itself after it has the computer's (pair), so someone in
// between must pick their keys before seeing the phone's, and can't try key
// after key until the two codes happen to match.
function pairingKeys() {
  return subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

async function publicKey(keys) {
  return toBase64(new Uint8Array(await subtle().exportKey('raw', keys.publicKey)));
}

// The phone's key (base64, 32 bytes) from this side's private key and the other side's public one.
async function sharedKey(privateKey, peerB64) {
  let peer;
  try {
    peer = await subtle().importKey('raw', fromBase64(String(peerB64 || '')), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch {
    throw new RemoteError('Not a pairing request.');
  }
  const secret = await subtle().deriveBits({ name: 'ECDH', public: peer }, privateKey, 256);
  const base = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('najwa-pair'), info: utf8.encode('v1') }, base, 256);
  return toBase64(new Uint8Array(bits));
}

// What the phone commits to in pairStart (see above).
async function pairingCommit(pub) {
  return toBase64(new Uint8Array(await subtle().digest('SHA-256', utf8.encode(`najwa-pair-commit.${pub}`))));
}

async function pairingCode(phonePub, computerPub) {
  const d = new Uint8Array(await subtle().digest('SHA-256', utf8.encode(`${phonePub}.${computerPub}`)));
  return String(((d[0] << 16) | (d[1] << 8) | d[2]) % 1000000).padStart(6, '0');
}

// A request's device id (null without one) and its encrypted part.
function splitRequest(body) {
  if (!body.startsWith(DEVICE_PREFIX)) return { deviceId: null, text: body };
  const end = body.indexOf('.', DEVICE_PREFIX.length);
  const deviceId = end < 0 ? '' : body.slice(DEVICE_PREFIX.length, end);
  if (!DEVICE_ID.test(deviceId)) throw new RemoteError('Not a request.');
  return { deviceId, text: body.slice(end + 1) };
}

const newNonce = () => toBase64(globalThis.crypto.getRandomValues(new Uint8Array(16)));

// Waits `ms`, or until `signal` aborts (then throws AbortError).
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    }, ms);
    if (signal) {
      if (signal.aborted) done();
      else signal.addEventListener('abort', done, { once: true });
    }
  });
}

// Splits a streamed body into lines.
async function* lines(body) {
  const reader = body.getReader();
  let buf = '';
  // Where the search for the next line break goes on from: a long line (a
  // file from the computer is one line of up to about 35 MB) isn't searched
  // again from its start with every piece that arrives.
  let from = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += fromUtf8.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n', from)) >= 0) {
      yield buf.slice(0, i);
      buf = buf.slice(i + 1);
      from = 0;
    }
    from = buf.length;
  }
  if (buf) yield buf;
}

// A computer's model as shown in the phone's model list.
function modelName(computer, entry, model) {
  const where = entry.provider === 'ollama' ? computer.name : `${computer.name}, ${entry.short || entry.label}`;
  return `${model} (${where})`;
}

/**
 * The phone's side.
 * @param getKey        async () => sync key (base64) or null when sync isn't set up
 * @param getComputers  async () => settings.computers
 * @param fetch         fetch implementation
 * @param pairings      { get(computerId), set(computerId, { deviceId, key } | null) }:
 *                      this phone's keys for the computers it's paired with (kept on the phone, not synced)
 */
function remoteComputers({ getKey, getComputers, fetch = globalThis.fetch, pairings = null, probeMs = 3000, quietMs = 60000, resumeMs = 5 * 60 * 1000 }) {
  const found = new Map();   // computer id -> { url, at }
  const models = new Map();  // shown model name -> { computer, provider, model }
  let keyCache = null;       // { syncKey, key }
  const oldPath = new Set(); // public addresses of computers from before NAJWA_PATH
  const pathFor = (url) => (url.startsWith('https://') && !oldPath.has(url) ? NAJWA_PATH : PATH);
  const deviceKeys = new Map(); // a pairing's key (base64) -> CryptoKey

  async function key() {
    const syncKey = await getKey();
    if (!syncKey) throw new RemoteError('Set up sync on this phone first. It\'s how Najwa AI Plus finds your computer and keeps the connection private.');
    if (!keyCache || keyCache.syncKey !== syncKey) keyCache = { syncKey, key: await linkKey(syncKey) };
    return keyCache.key;
  }

  // The key for a request to computer `id`: this phone's own key when it's
  // paired with that computer, else the one from the sync key.
  async function keyFor(id, given = null) {
    if (!given && (!pairings || !id)) return { k: await key(), prefix: '' };
    const p = given || await pairings.get(id);
    if (!p) return { k: await key(), prefix: '' };
    if (!deviceKeys.has(p.key)) deviceKeys.set(p.key, await deviceKey(p.key));
    return { k: deviceKeys.get(p.key), prefix: `${DEVICE_PREFIX}${p.deviceId}.` };
  }

  async function computers() {
    const list = Object.values((await getComputers()) || {}).filter((c) => c && c.enabled && computerUrls(c).length);
    if (!list.length) {
      throw new RemoteError('No computer is sharing its models yet. In Najwa AI Plus on your computer, open Settings → Models & providers and turn on "Let my phone use this computer\'s models".');
    }
    return list;
  }

  // One request; calls onEvent for each event and returns the final result.
  // A lost connection throws a RemoteError with `lost` set.
  // `computer`: the id of the computer it goes to, for its pairing (none: the sync key's).
  // `pairing`: a pairing to use instead of the one kept (see pair).
  async function call(url, op, payload, { onEvent, signal, timeoutMs, computer = null, pairing = null } = {}) {
    const { k, prefix } = await keyFor(computer, pairing);
    const nonce = newNonce();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal) {
      if (signal.aborted) abort();
      signal.addEventListener('abort', abort);
    }
    const timer = timeoutMs ? setTimeout(abort, timeoutMs) : null;
    // The computer sends a heartbeat while its model is busy. Once one has
    // come, a long silence means the connection is gone (e.g. the computer
    // went to sleep), rather than waiting for ever. (Older versions of the
    // desktop app send none, so this never starts for them.)
    let watchdog = null;
    let stalled = false;
    const watch = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        stalled = true;
        abort();
      }, quietMs);
    };
    const lost = (why) => {
      const e = new RemoteError(why);
      e.lost = true;
      return e;
    };
    try {
      const res = await fetch(`${url}${pathFor(url)}`, {
        method: 'POST',
        // text/plain keeps this a "simple" request (no CORS preflight).
        headers: { 'Content-Type': 'text/plain' },
        body: prefix + await lock(k, { op, ts: Date.now(), nonce, ...payload }),
        signal: controller.signal
      });
      if (res.status === 403) throw new RemoteError('forbidden');
      if (res.status === 413) throw new RemoteError('This chat is too big to send to your computer (it has a lot of pictures). Start a new chat to carry on.');
      if (!res.ok) throw new RemoteError(`error ${res.status}`);
      if (timer) clearTimeout(timer);
      for await (const line of lines(res.body)) {
        if (!line.trim()) continue;
        const evt = await unlock(k, line.trim());
        if (evt.re !== nonce) throw new RemoteError('mismatched reply');
        if (evt.t === 'ping' || watchdog) watch();
        if (evt.t === 'ping') continue;
        if (evt.t === 'done') return evt.result;
        if (evt.t === 'error') {
          const e = new RemoteError(evt.message);
          e.fromComputer = true;
          e.code = evt.code;
          throw e;
        }
        if (onEvent) onEvent(evt);
      }
      throw lost('The connection to your computer closed before the reply finished.');
    } catch (err) {
      if (stalled) throw lost('Your computer stopped answering.');
      if (signal && signal.aborted) throw err;
      // fetch's own "network error" / "Failed to fetch": the connection broke.
      if (err instanceof TypeError) throw lost(`The connection to your computer was lost (${err.message}).`);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      clearTimeout(watchdog);
      if (signal) signal.removeEventListener('abort', abort);
    }
  }

  // Finds an address of the computer that answers, trying them all at once.
  async function locate(computer, { fresh = false, sync = false } = {}) {
    await key();
    const known = found.get(computer.id);
    if (!fresh && known && Date.now() - known.at < 5 * 60 * 1000) return known.url;
    const urls = computerUrls(computer);
    let forbidden = false;
    // An older computer doesn't know NAJWA_PATH (404): it's asked at PATH from then on.
    const as = sync ? null : computer.id;
    const hello = (url) => call(url, 'hello', {}, { timeoutMs: probeMs, computer: as }).catch((err) => {
      if (err.message !== 'error 404' || pathFor(url) !== NAJWA_PATH) throw err;
      oldPath.add(url);
      return call(url, 'hello', {}, { timeoutMs: probeMs, computer: as });
    });
    const attempts = urls.map((url) => hello(url).then(() => url, (err) => {
      if (err.message === 'forbidden') forbidden = true;
      throw err;
    }));
    try {
      const url = await Promise.any(attempts);
      found.set(computer.id, { url, at: Date.now() });
      return url;
    } catch {
      found.delete(computer.id);
      if (forbidden && !sync && pairings && await pairings.get(computer.id)) {
        throw new RemoteError(`${computer.name} doesn't accept this phone's pairing any more. Pair it again in Settings → Models & providers.`);
      }
      if (forbidden) throw new RemoteError(`${computer.name} didn't accept this phone. Make sure both use the same sync account and passphrase.`);
      throw new RemoteError(`Couldn't reach ${computer.name}. ${reachHint(computer)}`);
    }
  }

  async function listModels() {
    const list = await computers();
    const out = [];
    const errors = [];
    models.clear();
    await Promise.all(list.map(async (computer) => {
      try {
        const url = await locate(computer, { fresh: true });
        for (const entry of await call(url, 'models', {}, { timeoutMs: 15000, computer: computer.id })) {
          for (const model of entry.models) {
            const name = modelName(computer, entry, model);
            models.set(name, { computer, provider: entry.provider, model });
            out.push(name);
          }
        }
      } catch (err) {
        errors.push(err);
      }
    }));
    if (!out.length && errors.length) throw errors[0];
    return out.sort();
  }

  async function streamChat(_cfg, req, onDelta, signal, onInfo = () => {}) {
    if (!models.has(req.model)) await listModels().catch(() => {});
    const target = models.get(req.model);
    if (!target) throw new RemoteError(`${req.model} isn't available right now. Check that the computer is on with Najwa AI Plus open.`);
    const name = target.computer.name;
    // The reply is a job on the computer: if the connection drops, it carries
    // on there, and the phone picks it up again from the part it got to.
    // (Older versions of the desktop app don't say "job": then a lost
    // connection ends the reply, as before.)
    const job = newNonce();
    let got = 0;             // parts of the reply received
    let resumable = false;   // the computer keeps the reply for us
    let started = false;     // text has arrived
    let url = null;
    const onEvent = (evt) => {
      if (evt.t === 'job') {
        resumable = true;
        return;
      }
      got++;
      if (evt.t === 'info') {
        onInfo(evt.info);
        return;
      }
      if (evt.t !== 'delta') return;
      started = true;
      onDelta(evt.text);
    };
    // Which chat, device and message this is for: the computer refuses a
    // second reply in the same chat, and keeps its own copy of this reply
    // (see reply-hub.js). Older computers ignore all of it.
    const { device, reply, steering, ...plain } = req;
    const about = {
      ...(req.chatId ? { chatId: String(req.chatId) } : {}),
      ...(device && device.id ? { deviceId: String(device.id), deviceName: String(device.name || '') } : {}),
      ...(reply && reply.id ? { reply } : {})
    };
    const send = (u) => call(u, 'chat', { provider: target.provider, req: { ...plain, model: target.model }, job, from: got, ...about }, { signal, onEvent, computer: target.computer.id });
    // The computer keeps this reply in its own copy of the chat and finishes it
    // without the phone (see reply-hub.js): if the phone can't get it back,
    // it's left to the computer and arrives by sync, instead of an error.
    const kept = !!(about.chatId && about.deviceId && about.reply);
    const leftThere = () => Object.assign(new RemoteError(`${name} is finishing this reply. It will show here when it's done.`), { code: 'elsewhere' });
    // Stop: the computer stops writing too (it would otherwise wait a few
    // minutes for the phone to come back).
    const cancel = () => {
      if (url && resumable) call(url, 'cancel', { job }, { timeoutMs: 5000, computer: target.computer.id }).catch(() => {});
    };
    if (signal) signal.addEventListener('abort', cancel);
    // Najwa AI Plus: a message sent mid-reply goes to the reply on the computer
    // (the agent reads it after its current step). False when it can't take
    // one (an older computer, or a reply not working with tools yet).
    if (steering) {
      steering.send = async (text, id) => {
        if (!url) return false;
        try {
          return (await call(url, 'steer', { of: job, text: String(text || ''), id: id ? String(id) : null }, { timeoutMs: 10000, computer: target.computer.id })) === true;
        } catch {
          return false;
        }
      };
    }
    try {
      url = await locate(target.computer);
      let result;
      try {
        result = await send(url);
      } catch (err) {
        if (signal && signal.aborted) throw err;
        if (resumable && err.lost) {
          result = await resume(err);
        } else if (err.lost && started) {
          throw new RemoteError(`The connection to ${name} was lost while it was replying. The computer may have gone to sleep, or the phone's Wi-Fi changed. The reply so far is kept: tap Regenerate to try again.`);
        } else if (err.fromComputer || started) {
          throw err;
        } else {
          // The computer may have a new address (or went to sleep): look again.
          url = await locate(target.computer, { fresh: true });
          result = await send(url);
        }
      }
      if (result && result.stats) result.stats = { ...result.stats, engine: `${result.stats.engine || 'Model'} on ${name}` };
      return result;
    } finally {
      if (signal) signal.removeEventListener('abort', cancel);
    }

    // Reconnects (the computer's address may have changed) and carries on
    // from the part the phone got to, for up to resumeMs.
    async function resume(first) {
      const until = Date.now() + resumeMs;
      let wait = 1000;
      let last = first;
      onInfo({ kind: 'status', text: `Connection to ${name} lost. Reconnecting…` });
      try {
        for (;;) {
          try {
            url = await locate(target.computer, { fresh: true });
            const result = await send(url);
            return result;
          } catch (err) {
            if (signal && signal.aborted) throw err;
            if (err.code === 'gone') {
              if (kept) throw leftThere();
              throw new RemoteError(`${name} no longer has this reply (Najwa AI Plus was restarted there, or the connection was lost for too long). The reply so far is kept: tap Regenerate to try again.`);
            }
            if (err.fromComputer) throw err;
            last = err;
          }
          if (Date.now() + wait > until) break;
          await pause(wait, signal);
          wait = Math.min(wait * 2, 10000);
        }
      } finally {
        onInfo({ kind: 'status', text: '' });
      }
      if (kept) throw leftThere();
      throw new RemoteError(`Couldn't reconnect to ${name} to finish the reply (${last.message}). ${reachHint(target.computer)} The reply so far is kept: tap Regenerate to try again.`);
    }
  }

  // Pass the user's answer to an agent's request for permission back to the
  // computer that is running the agent.
  async function approve(modelName, payload) {
    if (!models.has(modelName)) await listModels().catch(() => {});
    const target = models.get(modelName);
    if (!target) throw new RemoteError(`${modelName} isn't available right now.`);
    return call(await locate(target.computer), 'approve', { provider: target.provider, payload }, { timeoutMs: 15000, computer: target.computer.id });
  }

  // A file an agent named in its reply, from the computer that has it (see
  // src/agent-files-desktop.js): { name, size, mime, data (base64) }. Each
  // sharing computer is asked in turn; its own answer ("isn't on this
  // computer", "only documents…") wins over a connection problem.
  // A file an agent named in its reply, from whichever linked computer has it.
  // The agent may run on a computer that isn't linked to this phone (the phone
  // can talk to Hermes directly), so when none has it, say where it must be.
  async function file(path) {
    let name = String(path).split('/').pop();
    try { name = decodeURIComponent(name); } catch { /* not encoded */ }
    const missing = [];
    const unreachable = [];
    let said = null;
    let old = null;
    for (const computer of await computers()) {
      const label = computer.name || 'your computer';
      try {
        return await call(await locate(computer), 'file', { path }, { timeoutMs: 120000, computer: computer.id });
      } catch (err) {
        if (err.message === 'error 400') old = old || new RemoteError(`Najwa AI on ${label} is too old to send files. Update it there first.`);
        // (Najwa AI 1.0.276 says so without the code.)
        else if (err.fromComputer && (err.code === 'missing' || /^That file isn't on this computer/.test(err.message))) missing.push(label);
        else if (err.fromComputer) said = said || err;
        else unreachable.push(label);
      }
    }
    if (said) throw said;
    if (old) throw old;
    if (unreachable.length) {
      throw new RemoteError(`Couldn't reach ${unreachable.join(', ')} to get ${name}. Check that it's on with Najwa AI open. If the file was made on another computer, open Najwa AI there, set up sync with this phone's passphrase, and turn on "Let my phone use this computer's models" in Settings → Models & providers.`);
    }
    // It may never have been made (an agent naming a file for the user to
    // create), or was moved: the computers asked are the ones that matter.
    throw new RemoteError(`${name} isn't on ${missing.join(', ')}. It may not have been made yet, or it was moved or deleted. If it was made on another computer, open Najwa AI there and share it with this phone.`);
  }

  // Answers a question a computer's connector asked, from a chat synced from
  // it (or a reply written there for this phone).
  async function answerOn(computerId, payload) {
    const computer = ((await getComputers()) || {})[computerId];
    if (!computer || !computer.enabled || !computerUrls(computer).length) {
      throw new RemoteError('That computer isn\'t sharing its models right now, so answer there.');
    }
    return call(await locate(computer), 'approve', { provider: null, payload }, { timeoutMs: 15000, computer: computer.id });
  }

  // Najwa AI Plus: the agent on a computer (its project folders, undo).
  async function agentOn(computerId, op, payload = {}) {
    if (!['agentProjects', 'agentCheckpoints', 'agentUndo'].includes(op)) throw new RemoteError('Unknown request.');
    const computer = ((await getComputers()) || {})[computerId];
    if (!computer || !computer.enabled || !computerUrls(computer).length) {
      throw new RemoteError('That computer isn\'t sharing with this phone right now.');
    }
    return call(await locate(computer), op, payload, { timeoutMs: 15000, computer: computer.id });
  }

  // Stays connected to every computer that shares its models and calls
  // onChanged({ chats, deleted, settings }) whenever one has put new data in
  // the synced copy, so the phone can sync right away. Runs until `signal`
  // aborts; reconnects by itself (slowing down while a computer can't be
  // reached) and leaves a computer alone that doesn't know "watch" (older
  // versions of the desktop app). The list of computers is read again every
  // `refreshMs`, so one linked meanwhile is watched too, and one unlinked is let go.
  async function watch({ onChanged, signal, deviceId, pauseMs = 2000, maxPauseMs = 60000, refreshMs = 60000 }) {
    let list;
    try {
      list = await computers();
    } catch {
      return;
    }
    const current = new Map(list.map((c) => [c.id, c]));
    const running = new Map();   // computer id -> its loop
    const older = new Set();     // computers that don't know "watch"
    const one = async (id) => {
      let wait = pauseMs;
      while (!signal.aborted && current.has(id)) {
        const computer = current.get(id);
        let up = false;
        try {
          const url = await locate(computer);
          await call(url, 'watch', { deviceId }, {
            signal,
            computer: computer.id,
            onEvent: (evt) => {
              up = true;
              if (evt.t === 'changed') onChanged({ chats: evt.chats || [], deleted: evt.deleted || [], settings: !!evt.settings, computer: computer.id });
            }
          });
        } catch (err) {
          if (signal.aborted) return;
          if (err.message === 'error 400') {   // an older computer: no push, the phone polls
            older.add(id);
            return;
          }
        }
        wait = up ? pauseMs : Math.min(wait * 2, maxPauseMs);
        try {
          await pause(wait, signal);
        } catch {
          return;
        }
      }
    };
    const start = () => {
      for (const id of current.keys()) {
        if (!running.has(id) && !older.has(id)) running.set(id, one(id).finally(() => running.delete(id)));
      }
    };
    start();
    // Until stopped, or nothing is left to watch (all older or unlinked).
    while (!signal.aborted && running.size) {
      const tick = new AbortController();
      const stop = () => tick.abort();
      signal.addEventListener('abort', stop, { once: true });
      const ended = await Promise.race([
        Promise.all([...running.values()]).then(() => true),
        pause(refreshMs, tick.signal).then(() => false, () => true)
      ]);
      tick.abort();
      signal.removeEventListener('abort', stop);
      if (ended || signal.aborted) break;
      let fresh = [];
      try {
        fresh = await computers();
      } catch {
        // none any more
      }
      current.clear();
      for (const c of fresh) current.set(c.id, c);
      start();
    }
    await Promise.all([...running.values()]);
  }

  // This phone has just put new data in the synced copy: tell the computers,
  // so they sync now instead of at their next look (up to 20 s later). The
  // other way round, computers tell a watching phone (watch). Older computers
  // don't know "pushed" and simply look as before.
  async function pushed() {
    let list;
    try {
      list = await computers();
    } catch {
      return 0;
    }
    const told = await Promise.all(list.map(async (c) => {
      try {
        await call(await locate(c), 'pushed', {}, { timeoutMs: 5000, computer: c.id });
        return 1;
      } catch {
        return 0;
      }
    }));
    return told.reduce((a, b) => a + b, 0);
  }

  // Pairs this phone with a computer: both sides make ECDH keys and swap the
  // public halves (pairStart), the computer asks there and shows the code
  // that onCode(code) gets too, for the person to compare (pair), and each
  // side works out the same key. Resolves once it's allowed.
  async function pair(computerId, name, onCode = () => {}) {
    if (!pairings) throw new RemoteError('Pairing isn\'t available here.');
    const computer = ((await getComputers()) || {})[computerId];
    if (!computer || !computer.enabled || !computerUrls(computer).length) {
      throw new RemoteError('That computer isn\'t sharing with this phone right now.');
    }
    const old = await pairings.get(computerId);
    const keys = await pairingKeys();
    const pub = await publicKey(keys);
    const url = await locate(computer, { fresh: true, sync: true });
    const tooOld = () => new RemoteError(`Najwa AI Plus on ${computer.name} is too old to pair phones. Update it there first.`);
    const start = await call(url, 'pairStart', { commit: await pairingCommit(pub), name: String(name || 'Phone').slice(0, 60) }, { timeoutMs: 15000 }).catch((err) => {
      throw err.message === 'error 400' ? tooOld() : err;
    });
    if (!start || typeof start.pub !== 'string' || typeof start.ticket !== 'string' || !DEVICE_ID.test(String(start.deviceId || ''))) throw tooOld();
    const key = await sharedKey(keys.privateKey, start.pub);
    onCode(await pairingCode(pub, start.pub));
    await call(url, 'pair', { ticket: start.ticket, pub }, { timeoutMs: 150000 });
    await pairings.set(computerId, { deviceId: start.deviceId, key });
    // Paired before: now the new pairing works and is kept, the old one is
    // removed there (signed with the old key), so the computer doesn't keep it.
    if (old) await call(url, 'unpair', {}, { timeoutMs: 10000, pairing: old }).catch(() => {});
    return true;
  }

  // Forgets this phone's key for a computer, and tells the computer when it can.
  async function unpair(computerId) {
    if (!pairings || !(await pairings.get(computerId))) return;
    const computer = ((await getComputers()) || {})[computerId];
    try {
      if (computer && computer.enabled) await call(await locate(computer), 'unpair', {}, { timeoutMs: 10000, computer: computer.id });
    } catch {
      // Off or unreachable: it can be removed there too.
    }
    await pairings.set(computerId, null);
  }

  return { listModels, streamChat, approve, answerOn, agentOn, locate, call, watch, pushed, file, pair, unpair };
}

module.exports = { PORT, PATH, NAJWA_PATH, MAX_SKEW_MS, osName, DEVICE_ID, deviceKey, pairingKeys, publicKey, sharedKey, pairingCommit, pairingCode, splitRequest, RemoteError, publicAddress, computerUrls, computerEntry, linkKey, lock, unlock, lines, remoteComputers, modelName };
