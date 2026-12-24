// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// A log of the phones' requests to this computer (src/remote-server.js
// onRequest): when, which device, from which address, what kind of request,
// and whether it was let in. Never what was in it: no chats, keys or
// passphrases. Kept on this computer only, at most MAX entries, with the same
// request repeated folded into one. It warns (onAlert) about a run of refused
// requests, and about the first connection from a device it hasn't seen.

'use strict';

const FILE = 'connection-log.json';
const MAX = 300;
const FOLD_MS = 10 * 60 * 1000;      // the same request again within this is counted, not added
const SAVE_MS = 10 * 1000;
const BURST = 5;                     // refused requests...
const BURST_MS = 10 * 60 * 1000;     // ...within this make an alert (at most one per BURST_MS)

/**
 * @param storage  src/storage.js Storage (readFile / writeFile)
 * @param onAlert  ({ kind: 'refused', count } | { kind: 'new', name, from }) => void
 */
function connectionLog({ storage, onAlert = () => {}, now = () => Date.now() }) {
  let data = null;   // { entries: [newest last], known: [device keys] }
  let timer = null;
  let alerted = -Infinity;

  async function load() {
    if (!data) {
      const saved = await storage.readFile(FILE, null);
      data = { entries: Array.isArray(saved && saved.entries) ? saved.entries : [], known: Array.isArray(saved && saved.known) ? saved.known : [] };
    }
    return data;
  }
  const flush = async () => {
    clearTimeout(timer);
    timer = null;
    if (data) await storage.writeFile(FILE, data);
  };
  const saveSoon = () => {
    if (timer) return;
    timer = setTimeout(() => flush().catch(() => {}), SAVE_MS);
    if (timer.unref) timer.unref();
  };
  const clip = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null);

  return {
    // One request: { from, device (paired id), phone (the phone's own id, if it said), name, op, ok, why }.
    async add(e) {
      const d = await load();
      const at = now();
      const entry = {
        at,
        from: clip(e.from, 80) || '',
        device: clip(e.device, 64),
        phone: clip(e.phone, 64),
        name: clip(e.name, 60),
        op: clip(e.op, 24),
        ok: !!e.ok,
        why: clip(e.why, 24),
        count: 1
      };
      const last = d.entries[d.entries.length - 1];
      const same = last && at - last.at < FOLD_MS && ['from', 'device', 'phone', 'op', 'ok', 'why'].every((k) => last[k] === entry[k]);
      if (same) {
        last.at = at;
        last.count++;
      } else {
        d.entries.push(entry);
        if (d.entries.length > MAX) d.entries.splice(0, d.entries.length - MAX);
      }
      // A device let in for the first time (by its pairing, or the id it gave).
      const who = entry.ok && (entry.device ? `d:${entry.device}` : entry.phone ? `p:${entry.phone}` : null);
      if (who && !d.known.includes(who)) {
        d.known.push(who);
        if (d.known.length > MAX) d.known.splice(0, d.known.length - MAX);
        onAlert({ kind: 'new', name: entry.name, from: entry.from });
      }
      if (!entry.ok && at - alerted > BURST_MS) {
        const count = d.entries.filter((x) => !x.ok && at - x.at < BURST_MS).reduce((n, x) => n + x.count, 0);
        if (count >= BURST) {
          alerted = at;
          onAlert({ kind: 'refused', count });
        }
      }
      saveSoon();
    },

    // Newest first.
    async list(limit = 50) {
      return (await load()).entries.slice(-limit).reverse();
    },

    // The last request let in, and how many were refused lately.
    async summary() {
      const d = await load();
      const at = now();
      const last = [...d.entries].reverse().find((x) => x.ok) || null;
      const refused = d.entries.filter((x) => !x.ok && at - x.at < BURST_MS).reduce((n, x) => n + x.count, 0);
      return { last, refused };
    },

    async clear() {
      data = { entries: [], known: (await load()).known };
      await flush();
    },

    flush
  };
}

module.exports = { connectionLog, BURST, BURST_MS };
