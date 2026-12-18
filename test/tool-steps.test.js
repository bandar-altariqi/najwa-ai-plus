// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Hermes 1.0.3 sends some tool steps without their tool_call_id: a step's
// finish then closes the oldest running step of that tool, so finished steps
// show ✓ instead of "working…" until the whole reply ends.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { toolStepFor } = require('../src/reply-hub');

test('a finish with its id closes that step', () => {
  const tools = [{ id: 'a', tool: 'terminal', status: 'running' }, { id: 'b', tool: 'terminal', status: 'running' }];
  assert.strictEqual(toolStepFor(tools, { id: 'b', status: 'completed' }), tools[1]);
});

test('a finish without an id closes the oldest running step of that tool, else the oldest running step', () => {
  const tools = [
    { id: '1', tool: 'terminal', status: 'completed' },
    { id: '2', tool: 'browser_navigate', status: 'running' },
    { id: '3', tool: 'terminal', status: 'running' },
    { id: '4', tool: 'terminal', status: 'running' }
  ];
  assert.strictEqual(toolStepFor(tools, { tool: 'terminal', status: 'completed' }), tools[2]);
  assert.strictEqual(toolStepFor(tools, { tool: 'skill_view', status: 'completed' }), tools[1]);
  // An id Hermes never started is treated the same way.
  assert.strictEqual(toolStepFor(tools, { id: 'zz', tool: 'terminal', status: 'completed' }), tools[2]);
  // A start is never matched to an older step.
  assert.strictEqual(toolStepFor(tools, { tool: 'terminal', status: 'running' }), null);
  // Nothing running: nothing to close.
  assert.strictEqual(toolStepFor([{ id: '1', tool: 'terminal', status: 'completed' }], { tool: 'terminal', status: 'completed' }), null);
});

test('the chat uses the same matching as the reply hub', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const hub = fs.readFileSync(path.join(__dirname, '..', 'src', 'reply-hub.js'), 'utf8');
  const body = (s) => s.slice(s.indexOf('function toolStepFor'), s.indexOf('\n}\n', s.indexOf('function toolStepFor')));
  assert.strictEqual(body(app), body(hub));
  assert.match(app, /const known = toolStepFor\(msg\.tools, evt\);/);
  assert.match(hub, /const known = toolStepFor\(tools, evt\);/);
});

test('long links and paths wrap inside your message', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  const rule = css.slice(css.indexOf('.msg.user .content {'), css.indexOf('}', css.indexOf('.msg.user .content {')));
  assert.match(rule, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(rule, /word-wrap:\s*break-word/);
  assert.match(css, /\.msg\.user \.body \{[^}]*min-width:\s*0/);
});
