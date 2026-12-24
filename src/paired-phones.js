// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The phones paired with this computer (see src/remote.js "pairing"): each
// with its own key, its name and when it last connected. Kept on this
// computer only (never synced), keys encrypted with the system keychain when
// there is one, like API keys. Removing a phone stops it at its next request.

'use strict';

const { deviceKey, DEVICE_ID, pairingKeys, publicKey, sharedKey, pairingCommit, pairingCode } = require('./remote');

const FILE = 'paired-phones.json';
const SEEN_WRITE_MS = 60 * 1000;   // "last connection" is written at most this often
const PAIR_TTL_MS = 3 * 60 * 1000; // a pairing started must be finished within this
const MAX_PENDING = 4;             // pairings started and not finished, at most
const MAX_STARTS = 6;              // pairings started (finished or not) per START_WINDOW_MS, from all phones:
const START_WINDOW_MS = 10 * 60 * 1000;   // each one is a try at matching the six digits

/**
 * @param storage  src/storage.js Storage (readFile / writeFile)
 * @param secrets  { encrypt(s), decrypt(s) }
 */
function pairedPhones({ storage, secrets = { encrypt: (s) => s, decrypt: (s) => s } }) {
  let phones = null;            // id -> { name, key (encrypted), addedAt, lastSeen }
  const keys = new Map();       // id -> CryptoKey
  let seenWritten = 0;

  let loading = null;   // one read, however many ask at once
  async function load() {
    if (!loading) loading = storage.readFile(FILE, null).then((saved) => { phones = (saved || {}).phones || {}; return phones; });
    return loading;
  }
  const save = () => storage.writeFile(FILE, { phones });

  return {
    async list() {
      const all = await load();
      return Object.entries(all).map(([id, p]) => ({ id, name: p.name, addedAt: p.addedAt, lastSeen: p.lastSeen || null }))
        .sort((a, b) => b.addedAt - a.addedAt);
    },

    // Checks what a phone sent before keeping it.
    async add(id, name, key) {
      if (!DEVICE_ID.test(String(id || ''))) throw new Error('Not a device id.');
      await deviceKey(key);
      const all = await load();
      if (all[id]) throw new Error('That phone is already paired.');
      all[id] = { name: String(name || 'Phone').slice(0, 60), key: secrets.encrypt(key), addedAt: Date.now(), lastSeen: null };
      keys.delete(id);
      await save();
    },

    async remove(id) {
      const all = await load();
      if (!all[id]) return false;
      delete all[id];
      keys.delete(id);
      await save();
      return true;
    },

    // The AES-GCM key of a paired phone, or null.
    async key(id) {
      const p = (await load())[id];
      if (!p) return null;
      if (!keys.has(id)) {
        try {
          keys.set(id, await deviceKey(secrets.decrypt(p.key)));
        } catch {
          return null;   // the keychain can't read it any more: the phone pairs again
        }
      }
      return keys.get(id);
    },

    // Whether `id` is paired, without waiting (false until the list is loaded: see load()).
    has(id) {
      return !!(phones && phones[id]);
    },

    load,

    async name(id) {
      const p = (await load())[id];
      return p ? p.name : null;
    },

    async seen(id) {
      const p = (await load())[id];
      if (!p) return;
      p.lastSeen = Date.now();
      if (p.lastSeen - seenWritten > SEEN_WRITE_MS) {
        seenWritten = p.lastSeen;
        await save();
      }
    }
  };
}

// The computer's side of pairing (src/remote.js pair), as request handlers.
//   pairStart: a hash of the phone's public key in; this computer's public
//              key, a ticket and the phone's new id (chosen here) out.
//   pair:      the phone's public key, checked against the hash; asks the
//              person (ask(name, code)), and keeps the phone's key if allowed.
//   unpair:    a paired phone forgets itself here too.
// `getPhones` returns the pairedPhones list; `onChange` runs after it changes.
function pairingHandlers({ getPhones, ask, computerName = () => 'this computer', onChange = () => {}, now = () => Date.now() }) {
  const pending = new Map();   // ticket -> { keys, pub, commit, deviceId, name, at }
  const starts = [];           // when pairings were started, for MAX_STARTS
  const prune = () => {
    for (const [t, p] of pending) if (now() - p.at > PAIR_TTL_MS) pending.delete(t);
  };
  return {
    async pairStart(msg) {
      if (msg.pairedDevice) throw new Error('This phone is already paired.');
      if (typeof msg.commit !== 'string' || msg.commit.length !== 44) throw new Error('Not a pairing request.');
      prune();
      while (starts.length && now() - starts[0] > START_WINDOW_MS) starts.shift();
      if (pending.size >= MAX_PENDING || starts.length >= MAX_STARTS) throw new Error('Too many phones are asking to pair. Try again in a few minutes.');
      starts.push(now());
      const keys = await pairingKeys();
      const pub = await publicKey(keys);
      const ticket = globalThis.crypto.randomUUID();
      const deviceId = globalThis.crypto.randomUUID();
      pending.set(ticket, { keys, pub, commit: msg.commit, deviceId, name: String(msg.name || 'Phone').slice(0, 60), at: now() });
      return { pub, ticket, deviceId };
    },
    async pair(msg) {
      if (msg.pairedDevice) throw new Error('This phone is already paired.');
      prune();
      const p = pending.get(String(msg.ticket || ''));
      pending.delete(String(msg.ticket || ''));
      if (!p) throw new Error('That pairing request expired. Try again from the phone.');
      // The key must be the one the phone committed to before it saw this computer's.
      if (typeof msg.pub !== 'string' || (await pairingCommit(msg.pub)) !== p.commit) throw new Error('Not a pairing request.');
      const key = await sharedKey(p.keys.privateKey, msg.pub);
      if (!(await ask(p.name, await pairingCode(msg.pub, p.pub)))) throw new Error(`Pairing wasn't allowed on ${computerName()}.`);
      await getPhones().add(p.deviceId, p.name, key);
      onChange();
      return { ok: true };
    },
    async unpair(msg) {
      if (msg.pairedDevice) await getPhones().remove(msg.pairedDevice);
      onChange();
      return true;
    }
  };
}

module.exports = { pairedPhones, pairingHandlers };
