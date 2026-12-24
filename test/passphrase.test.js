// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// How strong a sync passphrase looks (renderer/passphrase.js).

const test = require('node:test');
const assert = require('node:assert');
const Passphrase = require('../renderer/passphrase');

test('common, short and repeated passphrases are weak; long random words or characters are strong', () => {
  for (const p of ['password1234', 'Password123!', 'aaaaaaaaaaaa', '12345678abcd', 'najwa2026', 'qwertyqwerty', 'i love my cat', 'Tiger-Maple-42', 'summer-beach-2024', 'Monkey.Banana.1']) {
    assert.strictEqual(Passphrase.strength(p).level, 'weak', p);
  }
  assert.strictEqual(Passphrase.strength('correct horse battery staple').level, 'fair');
  for (const p of ['tiger-maple-orbit-quilt-sunday', 'tiger maple orbit quilt sunday bridge', 'Xk9#mQ2!vL7p', 'كلمة سر طويلة جدا للمزامنة']) {
    assert.strictEqual(Passphrase.strength(p).level, 'strong', p);
  }
  assert.strictEqual(Passphrase.bits(''), 0);
  assert.strictEqual(Passphrase.NEW_MIN, 12);
});

test('a random password with a separator in it is still strong (only real words are capped as words)', () => {
  for (const p of ['Xk9#mQ2$-pL7&vR4wZ', 'h7Gq.2Lm9xVt4pRz', 'x9#Lq2-QmZvTrWpKjH']) assert.strictEqual(Passphrase.strength(p).level, 'strong', p);
  // Words joined any way, or run together in camelCase, are still words.
  for (const p of ['Tiger+Maple+42', 'Tiger/Maple/42', 'TigerMaple42!']) assert.strictEqual(Passphrase.strength(p).level, 'weak', p);
});

test('a long run of letters: random letters are strong, words run together are not', () => {
  for (const p of ['kqzvxjmwplrtbnhdgf', 'QMZVTRWPKJHXBNFDLS']) assert.strictEqual(Passphrase.strength(p).level, 'strong', p);
  for (const p of ['Congratulations2024', 'Internationalization', 'correcthorsebatterystaple', 'كلمةسرطويلةجداجدا']) assert.notStrictEqual(Passphrase.strength(p).level, 'strong', p);
});
