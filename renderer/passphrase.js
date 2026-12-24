// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// How hard a sync passphrase is to guess. The encrypted sync copy can be
// tried offline, and the same passphrase guards the phone's access to the
// computer, so the setup form shows this while it's typed.
// Loaded before app.js (window.Passphrase) and by the tests (require).

(function (root) {
  'use strict';

  // A new sync needs this many characters; joining one still takes 8
  // (src/sync.js), so older setups keep working.
  const NEW_MIN = 12;

  const COMMON = ['password', 'passw0rd', '123456', 'qwerty', 'azerty', 'abc123', 'iloveyou', 'letmein', 'welcome', 'admin', 'najwa', 'balimda', '111111', '000000'];

  // Bits of guessing work, roughly: the characters it's made of, capped by
  // its words (12.9 bits a word, as for words picked at random), less for
  // common passwords, runs (aaaa, 1234) and repeats.
  // shortcut: no dictionary of names and phrases, so a well-known sentence scores
  // as random words; use zxcvbn if it must be exact.
  function bits(text) {
    const p = String(text || '').normalize('NFC');
    if (!p) return 0;
    const whole = charBits(p);
    // Passphrases mostly made of words count each word as a word:
    // "Tiger-Maple-42" or "TigerMaple42" is two guesses from a word list and a
    // number, not 13 random characters. A word is 3 to 10 letters in one
    // case pattern (tiger, Tiger, TIGER, or Arabic); camelCase is split. Random
    // characters (QmZvTr) aren't words, so a random password stays strong.
    // A longer run of letters is several words run together when it reads like
    // language (Arabic, or about a third vowels, as words have): about one
    // word per 7 letters (5 in Arabic). Random letters have few vowels and
    // count as characters.
    // shortcut: a vowel count, not a dictionary; a random run with many vowels scores low (the safe side).
    let plain = p;
    for (const c of COMMON) plain = plain.replace(new RegExp(c, 'gi'), '#');
    const runs = plain.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/\p{L}+|[^\p{L}]+/gu) || [];
    const isWord = (w) => w.length >= 3 && w.length <= 10 && /^(\p{Ll}+|\p{Lu}\p{Ll}+|\p{Lu}+|\p{Lo}+)$/u.test(w);
    const longWords = (w) => (w.length <= 10 || !/^\p{L}+$/u.test(w) ? 0
      : /^\p{Lo}+$/u.test(w) ? Math.ceil(w.length / 5)
        : (w.match(/[aeiouy]/gi) || []).length >= w.length * 0.3 ? Math.ceil(w.length / 7) : 0);
    const words = runs.filter((w) => isWord(w) || longWords(w));
    const wordChars = words.join('').length;
    if (!words.length || wordChars < plain.replace(/\s/g, '').length / 2) return Math.max(0, Math.round(whole));
    const rest = runs.filter((w) => !isWord(w) && !longWords(w)).join('').replace(/[\s\-_.,+/|:;]+/g, '');
    const byWords = words.reduce((sum, w) => sum + Math.min(12.9 * (longWords(w) || 1), charBits(w)), 0) + (rest ? charBits(rest) : 0);
    return Math.max(0, Math.round(Math.min(whole, byWords)));
  }

  // Bits from the kinds of characters and the length, after runs, repeats
  // and common passwords are squeezed to one character.
  function charBits(p) {
    let pool = 0;
    if (/[a-z]/.test(p)) pool += 26;
    if (/[A-Z]/.test(p)) pool += 26;
    if (/[0-9]/.test(p)) pool += 10;
    if (/[^A-Za-z0-9\s]/.test(p)) pool += 33;
    if (/\s/.test(p)) pool += 1;
    if (/[^\x00-\x7F]/.test(p)) pool += 60;   // Arabic and other letters
    // Runs, repeats and common passwords count as one character: "aaaa",
    // "1234" or "password" is barely more than "a".
    let plain = p;
    for (const c of COMMON) plain = plain.replace(new RegExp(c, 'gi'), '#');
    const squeezed = plain.replace(/(.)\1+/g, '$1').replace(/(?:0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|asdf)/gi, '#');
    return squeezed.length * Math.log2(Math.max(pool, 2));
  }

  // 'weak', 'fair' or 'strong', with what to tell the person.
  function strength(text) {
    const b = bits(text);
    const level = b < 45 ? 'weak' : b < 60 ? 'fair' : 'strong';
    return { bits: b, level };
  }

  const api = { NEW_MIN, bits, strength };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Passphrase = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
