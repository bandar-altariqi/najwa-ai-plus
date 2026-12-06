// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Models on the user's own server (llama.cpp, LM Studio, Ollama): "think
// first" off reaches the server, pages read from links fit the model's
// context, the chat isn't named (or searched again) in ways that throw away
// what the server keeps ready, and a full context is called that.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { PROVIDERS, openaiLike } = require('../src/providers');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sse = (...events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });

function server(routes) {
  const seen = [];
  const doFetch = async (url, opts = {}) => {
    seen.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    const route = Object.keys(routes).find((r) => url.endsWith(r));
    return route ? routes[route](opts) : new Response('not found', { status: 404 });
  };
  return { seen, doFetch };
}

test('"think first" off: an OpenAI-compatible server is asked not to think', async () => {
  const s = server({ '/chat/completions': () => sse({ choices: [{ delta: { content: 'Hi' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }) });
  const local = openaiLike({ sendSampling: true, doFetch: s.doFetch });
  const cfg = { baseUrl: 'http://127.0.0.1:8080/v1' };
  await local.streamChat({ ...cfg, think: false }, { model: 'qwen', messages: [{ role: 'user', content: 'hi' }] }, () => {});
  assert.deepStrictEqual(s.seen[0].body.chat_template_kwargs, { enable_thinking: false });
  // A background job (naming, memory) asks the same, whatever the setting.
  await local.streamChat(cfg, { model: 'qwen', think: false, messages: [{ role: 'user', content: 'hi' }] }, () => {});
  assert.deepStrictEqual(s.seen[1].body.chat_template_kwargs, { enable_thinking: false });
  // On (the default): nothing extra.
  await local.streamChat(cfg, { model: 'qwen', messages: [{ role: 'user', content: 'hi' }] }, () => {});
  assert.strictEqual(s.seen[2].body.chat_template_kwargs, undefined);
  // Cloud OpenAI never gets it.
  const cloud = openaiLike({ sendSampling: false, doFetch: s.doFetch });
  await cloud.streamChat({ baseUrl: 'https://api.openai.com/v1', apiKey: 'k', think: false }, { model: 'gpt', think: false, messages: [{ role: 'user', content: 'hi' }] }, () => {});
  assert.strictEqual(s.seen[3].body.chat_template_kwargs, undefined);
  // The agent's requests too.
  assert.match(read('src/tool-chat.js'), /if \(compatible\) \{[\s\S]*?Object\.assign\(body, thinkOff\(cfg, req\)\);/);
  // And the switch shows for that provider.
  assert.match(read('renderer/app.js'), /id === 'ollama' \|\| id === 'openaiCompatible' \? h\('label', \{ class: 'check' \},\s*bind\(h\('input', \{ type: 'checkbox', checked: p\.think !== false \}\), p, 'think'\)/);
});

test('the model\'s context, as llama.cpp, LM Studio or Ollama says', async () => {
  const cfg = { baseUrl: 'http://127.0.0.1:8080/v1' };
  const llama = server({ '/props': () => Response.json({ default_generation_settings: { n_ctx: 8192 }, total_slots: 1 }) });
  assert.strictEqual(await openaiLike({ sendSampling: true, doFetch: llama.doFetch }).contextSize(cfg, 'qwen'), 8192);
  assert.strictEqual(llama.seen[0].url, 'http://127.0.0.1:8080/props');
  const lm = server({ '/api/v0/models': () => Response.json({ data: [{ id: 'qwen', loaded_context_length: 4096, max_context_length: 32768 }] }) });
  assert.strictEqual(await openaiLike({ sendSampling: true, doFetch: lm.doFetch }).contextSize({ baseUrl: 'http://localhost:1234/v1' }, 'qwen'), 4096);
  const none = server({});
  assert.strictEqual(await openaiLike({ sendSampling: true, doFetch: none.doFetch }).contextSize(cfg, 'qwen'), null);
  // Cloud providers aren't asked.
  assert.strictEqual(await openaiLike({ sendSampling: false, doFetch: none.doFetch }).contextSize(cfg, 'gpt'), null);
  assert.strictEqual(none.seen.length, 2);

  const real = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('/api/ps') ? Response.json({ models: [{ name: 'qwen3:8b', model: 'qwen3:8b', context_length: 16384 }] }) : new Response('', { status: 404 }));
  try {
    assert.strictEqual(await PROVIDERS.ollama.impl.contextSize({ baseUrl: 'http://127.0.0.1:11434' }, 'qwen3:8b'), 16384);
    assert.strictEqual(await PROVIDERS.ollama.impl.contextSize({ baseUrl: 'http://127.0.0.1:11434' }, 'other'), null);
  } finally {
    globalThis.fetch = real;
  }
});

test('a page from a link takes about a quarter of a local model\'s context', () => {
  const app = read('renderer/app.js');
  const src = app.slice(app.indexOf('const OWN_MODEL_PROVIDERS'), app.indexOf('function linkContext'));
  // eslint-disable-next-line no-new-func
  const { linkCap, contextSizes } = new Function(`${src}; return { linkCap, contextSizes };`)();
  assert.strictEqual(linkCap({ provider: 'anthropic', model: 'claude' }), 20000);
  assert.strictEqual(linkCap({ provider: 'onDevice', model: 'gemma' }), 4000);
  // Unknown context: 8,192 tokens assumed (the report's Wikipedia page was 20,000 characters).
  assert.strictEqual(linkCap({ provider: 'openaiCompatible', model: 'qwen' }), 6144);
  contextSizes.set('openaiCompatible|big', 131072);
  assert.strictEqual(linkCap({ provider: 'openaiCompatible', model: 'big' }), 20000);
  contextSizes.set('ollama|tiny', 2048);
  assert.strictEqual(linkCap({ provider: 'ollama', model: 'tiny' }), 2000);
  assert.match(app, /await learnContextSize\(model\);\n  if \(!resume\) await readLinksFor/);
});

test('local models: no AI naming, earlier chats searched once, a full context said so', () => {
  const app = read('renderer/app.js');
  assert.match(app, /chat\.titleAuto && S\.settings\.autoTitle && !runsLocally\(model\)/);
  assert.match(app, /const once = runsLocally\(model\);\n  if \(once && phoneRecall\.has\(chat\.id\)\) return phoneRecall\.get\(chat\.id\);/);
  assert.match(app, /msg\.notice = runsLocally\(model\) && !\(Number\(S\.settings\.maxTokens\) > 0\)\s*\? 'The model ran out of room/);
  // The phone's replies through the computer say it the same way.
  const hub = read('src/reply-hub.js');
  assert.match(hub, /const contextFull = LOCAL_PROVIDERS\.includes\(msg\.provider\) && !\(msg\.req && Number\(msg\.req\.maxTokens\) > 0\);/);
  assert.match(hub, /contextFull \? 'The model ran out of room/);
  // The first name is cut at a word.
  const src = app.slice(app.indexOf('function firstWords'), app.indexOf('async function generateTitle'));
  // eslint-disable-next-line no-new-func
  const firstWords = new Function(`${src}; return firstWords;`)();
  assert.strictEqual(firstWords('Short one'), 'Short one');
  assert.strictEqual(firstWords('Summarize this Wikipedia article about the history of the Arabian Peninsula please'), 'Summarize this Wikipedia article about the history of the…');
});
