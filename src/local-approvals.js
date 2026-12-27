// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Questions to the user from the app's own tools (a connector wanting to change
// something): shown in the chat as an approval card, like Hermes Agent's, and
// answered with Allow once, Allow for this chat, Always allow (the app then
// stops asking for that connector) or Deny. Unanswered ones are denied after
// 10 minutes, or when the reply is stopped.

'use strict';

const WAIT_MS = 10 * 60 * 1000;

function localApprovals() {
  const pending = new Map();       // id -> done(choice)
  const byChat = new Map();        // chat id -> Set of tools allowed for that chat
  let n = 0;
  return {
    // Tools the user allowed for this chat ("Allow for this chat").
    allowedFor(chatId) {
      if (!chatId) return new Set();
      if (!byChat.has(chatId)) byChat.set(chatId, new Set());
      return byChat.get(chatId);
    },
    // An approve() for src/connectors.js, asking through onInfo. `origin`
    // ({ id, name, computer }) says which device asked, so a chat synced to
    // another device shows where to answer (or answers through the computer).
    asker(onInfo, signal, origin = null) {
      return (a) => new Promise((resolve) => {
        const id = `local:${Date.now().toString(36)}-${++n}`;
        // A private box (kind 'secret') answers { choice, value }; the value
        // is handed over here only, never put in the chat or the run's replay.
        const secret = a.kind === 'secret';
        const done = (choice, value = '') => {
          if (!pending.has(id)) return;
          pending.delete(id);
          clearTimeout(timer);
          resolve(secret ? { choice: value ? choice : 'deny', value: choice === 'deny' ? '' : value } : choice);
        };
        done.secret = secret;
        const timer = setTimeout(() => done('deny'), WAIT_MS);
        pending.set(id, done);
        if (signal) signal.addEventListener('abort', () => done('deny'), { once: true });
        onInfo({
          kind: 'approval', runId: id, approvalId: null, connectorId: a.connectorId || null, title: a.title, command: a.command, description: a.description,
          choices: Array.isArray(a.choices) && a.choices.length ? a.choices : ['once', 'session', 'always', 'deny'], origin,
          // The agent's questions (src/agent/tools.js): 'edit' (a diff) or 'command'.
          ...(a.kind ? { askKind: a.kind } : {})
        });
      });
    },
    owns: (payload) => !!payload && typeof payload.runId === 'string' && payload.runId.startsWith('local:'),
    // The user's answer; false if that question isn't waiting any more.
    answer(payload) {
      const done = pending.get(payload.runId);
      if (!done) return false;
      const choice = ['once', 'session', 'always', 'all'].includes(payload.choice) ? payload.choice : 'deny';
      done(done.secret ? (choice === 'deny' ? 'deny' : 'once') : choice, done.secret && typeof payload.secret === 'string' ? payload.secret.slice(0, 4096) : '');
      return true;
    }
  };
}

// "Allow all for this chat" on the agent's questions: every file change and
// command in the chat goes ahead without asking, risky ones too, for 12
// hours, or until the app closes or the chat's mode is changed. Other
// questions (the budget, adding a connector, a password) still ask.
const COVERED = new Set(['edit', 'command']);
const ALLOW_ALL_MS = 12 * 60 * 60 * 1000;
function allowAll({ now = Date.now, lastsMs = ALLOW_ALL_MS } = {}) {
  const given = new Map(); // chat id -> { mode it was given in, until }
  const live = (chatId, mode) => {
    const g = given.get(chatId);
    if (g && (g.until <= now() || (mode !== undefined && g.mode !== mode))) given.delete(chatId);
    return given.has(chatId);
  };
  return {
    // approve() for one reply: answers 'all' by itself while allowed, and
    // offers "Allow all for this chat" on the questions it covers.
    wrap(approve, chatId, mode) {
      live(chatId, mode);
      return async (card) => {
        const covered = !!chatId && COVERED.has(card.kind);
        if (covered && live(chatId)) return 'all';
        const choices = Array.isArray(card.choices) && card.choices.length ? card.choices : ['once', 'deny'];
        const choice = await approve(covered ? { ...card, choices: [...choices.filter((c) => c !== 'deny' && c !== 'all'), 'all', 'deny'] } : card);
        if (choice === 'all' && covered) given.set(chatId, { mode, until: now() + lastsMs });
        return choice;
      };
    },
    has: (chatId) => live(chatId),
    stop: (chatId) => given.delete(chatId)
  };
}

module.exports = { localApprovals, allowAll, ALLOW_ALL_MS };
