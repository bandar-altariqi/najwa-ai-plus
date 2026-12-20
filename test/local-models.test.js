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

test('what the tools find in one reply is kept to what a local model\'s context holds', async () => {
  const { compactResults, fitToContext, estimateTokens } = require('../src/tool-chat');
  const tools = { defs: [{ name: 'search', description: 'Search the web', parameters: {} }], contextBudget: 300000 };
  const impl = { contextSize: async () => 8192 };
  const room = await fitToContext(tools, { providerId: 'openaiCompatible', impl, cfg: {}, model: 'qwen', messages: [{ role: 'user', content: 'Give things to do in LA.' }], system: 'You are helpful.' });
  // In estimated tokens: what's left of 8,192 after 3,000 for the answer and the chat.
  assert.ok(room > 4000 && room < 5192, room);
  assert.strictEqual(tools.contextMeasure, estimateTokens);
  // Cloud models keep their own room.
  const cloud = { defs: tools.defs, contextBudget: 300000 };
  assert.strictEqual(await fitToContext(cloud, { providerId: 'anthropic', impl, cfg: {}, model: 'c', messages: [], system: '' }), null);
  assert.strictEqual(cloud.contextBudget, 300000);
  // Unknown context: 8,192 assumed.
  const quiet = { defs: tools.defs };
  assert.ok(await fitToContext(quiet, { providerId: 'ollama', impl: { contextSize: async () => null }, cfg: {}, model: 'q', messages: [], system: '' }) > 0);

  // Four big results (pages from the web): all fit in the budget afterwards,
  // the older ones shortened and the newest cut to the room left.
  const page = (n) => `page ${n} `.repeat(1200);
  const extra = [1, 2, 3, 4].map((n) => ({ role: 'tool', tool_call_id: `c${n}`, content: page(n) }));
  compactResults(extra, room, 6, estimateTokens);
  const total = estimateTokens(JSON.stringify(extra));
  assert.ok(total <= room + 200, `${total} > ${room}`);
  assert.match(extra[0].content, /^\[Older result, shortened/);
  assert.match(extra[3].content, /^page 4 /);
  // Big budgets (cloud) leave the newest few whole, as before.
  const big = [1, 2, 3].map((n) => ({ role: 'tool', content: page(n) }));
  compactResults(big, 300000);
  assert.ok(big.every((m, i) => m.content === page(i + 1)));
  // Both the computer and the phone use it.
  assert.match(read('main.js'), /await fitToContext\(tools, \{ providerId, impl: provider\.impl/);
  assert.match(read('mobile/src/bridge.js'), /await fitToContext\(tools, \{ providerId: req\.provider/);
});

test('a server\'s "longer than the context" error is said plainly', async () => {
  const { httpErrorFrom } = require('../src/providers');
  const err = httpErrorFrom(400, JSON.stringify({ error: { code: 400, message: 'request (12196 tokens) exceeds the available context size (8192 tokens), try increasing it', type: 'exceed_context_size_error' } }));
  assert.strictEqual(err.contextFull, true);
  assert.match(err.message, /^The model ran out of room: .* \(12,196 tokens, and it holds 8,192\)\. Start a new chat/);
  assert.doesNotMatch(err.message, /tool|function/i, 'not taken for "this model can\'t use tools"');
  assert.match(httpErrorFrom(400, '{"error":{"message":"This model\'s maximum context length is 128000 tokens."}}').message, /ran out of room/);
  assert.match(httpErrorFrom(400, '{"error":{"message":"bad tool schema"}}').message, /^HTTP 400: bad tool schema/);
});

test('the report\'s run (16,384 tokens, 2 searches, 2 pages, thinking between) leaves room to answer', async () => {
  const { compactResults, fitToContext } = require('../src/tool-chat');
  const ctx = 16384;
  const messages = [{ role: 'user', content: 'Give things to do in LA. I will be there from 11 to 16 Dec.' }];
  const system = 'You are Najwa AI Plus. '.repeat(40);
  const tools = { defs: [{ name: 'web_search', description: 'Search the web', parameters: { type: 'object' } }, { name: 'open_page', description: 'Open a page', parameters: { type: 'object' } }] };
  await fitToContext(tools, { providerId: 'openaiCompatible', impl: { contextSize: async () => ctx }, cfg: {}, model: 'qwen', messages, system });
  const extra = [];
  const steps = [['web_search', 4000], ['web_search', 4000], ['open_page', 20000], ['open_page', 20000]];
  steps.forEach(([name, size], i) => {
    compactResults(extra, tools.contextBudget, 6, tools.contextMeasure);
    extra.push({ role: 'assistant', content: null, reasoning_content: 'thinking about LA… '.repeat(100), tool_calls: [{ id: `c${i}`, type: 'function', function: { name, arguments: '{"q":"LA events December"}' } }] });
    extra.push({ role: 'tool', tool_call_id: `c${i}`, content: 'x'.repeat(size) });
  });
  compactResults(extra, tools.contextBudget, 6, tools.contextMeasure);
  const { estimateTokens } = require('../src/tool-chat');
  const request = estimateTokens(JSON.stringify(messages)) + estimateTokens(system) + estimateTokens(JSON.stringify(tools.defs)) + estimateTokens(JSON.stringify(extra));
  // At least 30% of the context is left to think and answer.
  assert.ok(request <= ctx * 0.7 + 50, `request ≈ ${request} tokens of ${ctx}`);
  // Only the newest turn keeps its thinking, and the newest page is still there (cut).
  assert.strictEqual(extra.filter((m) => m.reasoning_content).length, 1);
  assert.match(extra[extra.length - 1].content, /^x+/);
});

test('tokens are counted for the script: Arabic pages are denser, and a full chat gets no room', async () => {
  const { compactResults, fitToContext, estimateTokens } = require('../src/tool-chat');
  // Latin about 3 characters a token, Arabic 2, Chinese 1.
  assert.strictEqual(estimateTokens('a'.repeat(300)), 100);
  assert.strictEqual(estimateTokens('م'.repeat(300)), 150);
  assert.strictEqual(estimateTokens('你'.repeat(300)), 300);

  // Arabic search results and pages, 8,192 tokens: they still fit, with room to answer.
  const ctx = 8192;
  const messages = [{ role: 'user', content: 'ما هي أفضل الأماكن في لوس أنجلوس؟' }];
  const tools = { defs: [{ name: 'web_search', description: 'Search the web', parameters: {} }] };
  await fitToContext(tools, { providerId: 'ollama', impl: { contextSize: async () => ctx }, cfg: {}, model: 'qwen', messages, system: 'أنت نجوى.' });
  const extra = [];
  for (let i = 0; i < 4; i++) {
    compactResults(extra, tools.contextBudget, 6, tools.contextMeasure);
    extra.push({ role: 'assistant', content: null, tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'web_search', arguments: '{}' } }] });
    extra.push({ role: 'tool', tool_call_id: `c${i}`, content: 'نص عربي من الصفحة '.repeat(800) });
  }
  compactResults(extra, tools.contextBudget, 6, tools.contextMeasure);
  const request = estimateTokens(JSON.stringify(messages)) + estimateTokens('أنت نجوى.') + estimateTokens(JSON.stringify(tools.defs)) + estimateTokens(JSON.stringify(extra));
  assert.ok(request <= ctx - 3000 + 400, `request ≈ ${request} tokens of ${ctx}`);

  // A chat that already fills the context: no room is made up for tool results.
  const long = { defs: tools.defs };
  const room = await fitToContext(long, { providerId: 'ollama', impl: { contextSize: async () => ctx }, cfg: {}, model: 'qwen', messages: [{ role: 'user', content: 'word '.repeat(20000) }], system: '' });
  assert.strictEqual(room, 0);
  const one = [{ role: 'tool', content: 'y'.repeat(30000) }];
  compactResults(one, room, 6, estimateTokens);
  assert.ok(one[0].content.length < 1100, 'only its start is kept');
});

test('the browser note says the browser runs on the user\'s own device and network', () => {
  const { browsingNote } = require('../src/browser-tools');
  for (const full of [true, false]) assert.match(browsingNote('Be kind.', full), /^Be kind\.\n\n[\s\S]*runs on the user's own device, on their network: local addresses/);
});
