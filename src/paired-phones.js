// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// The phones paired with this computer (see src/remote.js "pairing"): each
// with its own key, its name and when it last connected. Kept on this
// computer only (never synced), keys encrypted with the system keychain when
// there is one, like API keys. Removing a phone stops it at its next request.

'use strict';

const { deviceKey, DEVICE_ID } = require('./remote');

const FILE = 'paired-phones.json';
const SEEN_WRITE_MS = 60 * 1000;   // "last connection" is written at most this often

/**
 * @param storage  src/storage.js Storage (readFile / writeFile)
 * @param secrets  { encrypt(s), decrypt(s) }
 */
function pairedPhones({ storage, secrets = { encrypt: (s) => s, decrypt: (s) => s } }) {
  let phones = null;            // id -> { name, key (encrypted), addedAt, lastSeen }
  const keys = new Map();       // id -> CryptoKey
  let seenWritten = 0;

  async function load() {
    if (!phones) phones = (await storage.readFile(FILE, null) || {}).phones || {};
    return phones;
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

module.exports = { pairedPhones };
