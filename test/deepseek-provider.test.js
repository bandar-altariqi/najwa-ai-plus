// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// DeepSeek has its own provider (it used to be set up in the OpenAI slot):
// settings saved that way move over by themselves, with the key, prices and
// the model choices; chats that used it follow; the phone reaches DeepSeek
// with its own network code. And the model is told which model it is.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Storage, DEFAULT_SETTINGS, moveDeepseek } = require('../src/storage');
const { nodeFsBackend } = require('../src/backends/node-fs');
const { PROVIDERS } = require('../src/providers');
const { TOOL_KINDS } = require('../src/tool-chat');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a DeepSeek set up in the OpenAI slot moves to its own provider', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-ds-'));
  const storage = await Storage.open(nodeFsBackend(dir));
  const s = await storage.getSettings();
  s.providers.openai = { enabled: true, baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test-deepseek', price: { input: 0.003, cached: 0.15 } };
  s.defaultModel = { provider: 'openai', model: 'deepseek-flash' };
  s.assistants[0].model = { provider: 'openai', model: 'deepseek-flash' };
  s.agent = { helperModel: { provider: 'openai', model: 'deepseek-flash' }, reviewer: { provider: 'ollama', model: 'qwen3' } };
  await storage.saveSettings(s);

  const after = await storage.getSettings();
  assert.deepStrictEqual(after.providers.deepseek, { enabled: true, baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test-deepseek', price: { input: 0.003, cached: 0.15 } });
  assert.deepStrictEqual(after.providers.openai, DEFAULT_SETTINGS.providers.openai);
  assert.deepStrictEqual(after.defaultModel, { provider: 'deepseek', model: 'deepseek-flash' });
  assert.strictEqual(after.assistants[0].model.provider, 'deepseek');
  assert.strictEqual(after.agent.helperModel.provider, 'deepseek');
  assert.strictEqual(after.agent.reviewer.provider, 'ollama');
  // Saved, it stays moved (and the key stays encrypted on disk like the others).
  await storage.saveSettings(after);
  assert.strictEqual((await storage.getSettings()).providers.deepseek.apiKey, 'sk-test-deepseek');
});

test('a real OpenAI setup, or one already moved, is left alone', () => {
  const real = structuredClone(DEFAULT_SETTINGS);
  real.providers.openai.apiKey = 'sk-openai';
  real.defaultModel = { provider: 'openai', model: 'gpt-5' };
  assert.deepStrictEqual(moveDeepseek(structuredClone(real), DEFAULT_SETTINGS), real);
  const both = structuredClone(DEFAULT_SETTINGS);
  both.providers.openai = { enabled: true, baseUrl: 'https://api.deepseek.com', apiKey: 'a' };
  both.providers.deepseek.apiKey = 'already';
  assert.deepStrictEqual(moveDeepseek(structuredClone(both), DEFAULT_SETTINGS), both);
});

test('DeepSeek: a provider of its own everywhere it\'s needed', () => {
  assert.strictEqual(PROVIDERS.deepseek.label, 'DeepSeek');
  assert.strictEqual(DEFAULT_SETTINGS.providers.deepseek.baseUrl, 'https://api.deepseek.com');
  assert.strictEqual(TOOL_KINDS.deepseek, 'openai');
  assert.match(read('main.js'), /\['anthropic', 'openai', 'deepseek'\]\.includes\(id\) \|\| p\.apiKey/);
  const app = read('renderer/app.js');
  assert.match(app, /const NEEDS_KEY = new Set\(\['anthropic', 'openai', 'deepseek'\]\)/);
  assert.match(app, /deepseek: 'DeepSeek models\. Create an API key at platform\.deepseek\.com\.'/);
  assert.match(app, /\['anthropic', 'openai', 'deepseek', 'openaiCompatible'\]\.includes\(id\) \? priceFields\(p\)/);
  // Chats from before follow it.
  assert.match(app, /const latest = upgradeRef\(chat\.model\);/);
  // The phone reaches DeepSeek with its own network code, for chats and tools.
  const bridge = read('mobile/src/bridge.js');
  assert.match(bridge, /openaiLike\(\{ sendSampling: false, doFetch: nativeFetch \}\)/);
  assert.match(bridge, /req\.provider === 'deepseek' && nativeFetch \? \{ \.\.\.cfg, fetch: nativeFetch \}/);
  assert.match(read('src/tool-chat.js'), /await \(cfg\.fetch \|\| fetch\)\(/);
});

test('the model is told which model it is', () => {
  const app = read('renderer/app.js');
  assert.match(app, /const identity = modelIdentity\(model\);\n\s+if \(identity\) parts\.push\(identity\);/);
  assert.match(app, /don't claim to be another model or from another company/);
});
