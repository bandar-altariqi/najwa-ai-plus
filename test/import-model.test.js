// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// A model file already on the phone, added from Settings → Models (issue
// #102): picked in the phone's file picker, checked to be a GGUF file and
// copied into Najwa AI's models (LlamaPlugin.java / LlamaPlugin.swift
// importModel), with its progress shown like a download's.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// mobile/src/native-engine.js with a stand-in for the native plugin.
async function loadEngine() {
  const { build } = require('esbuild');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'najwa-import-'));
  const fake = path.join(dir, 'capacitor-core.mjs');
  fs.writeFileSync(fake, `
    export function registerPlugin() {
      const plugin = globalThis.__llama;
      return new Proxy({}, { get: (_, k) => k === 'addListener'
        ? (ev, fn) => { (plugin.listeners[ev] ||= []).push(fn); return { remove() {} }; }
        : (...a) => plugin[k](...a) });
    }`);
  const out = path.join(dir, 'engine.mjs');
  await build({ entryPoints: [path.join(ROOT, 'mobile/src/native-engine.js')], outfile: out, bundle: true, format: 'esm', platform: 'node', alias: { '@capacitor/core': fake }, logLevel: 'error' });
  const plugin = { listeners: {}, info: async () => ({ available: true, devices: [] }), cancelDownload: async () => {} };
  plugin.emit = (evt) => (plugin.listeners.download || []).forEach((fn) => fn(evt));
  globalThis.__llama = plugin;
  const engine = await import(out);
  await engine.probe();   // starts listening for progress
  return { engine, plugin };
}

test('picking a file copies it in with progress; nothing picked is nothing', async () => {
  const { engine, plugin } = await loadEngine();
  const asked = [];
  plugin.importModel = async (opts) => { asked.push(opts); return { name: 'Mistral-7B-Q4_0.gguf', url: 'import:Mistral-7B-Q4_0.gguf', size: 4e9 }; };
  assert.strictEqual(await engine.importModel(), 'Mistral-7B-Q4_0.gguf');
  assert.deepStrictEqual(asked[0], {});
  assert.deepStrictEqual(engine.downloadState()['import:Mistral-7B-Q4_0.gguf'], { loaded: 0, total: 4e9, error: null, vision: null });
  plugin.emit({ url: 'import:Mistral-7B-Q4_0.gguf', loaded: 1e9, total: 4e9, done: false });
  assert.strictEqual(engine.downloadState()['import:Mistral-7B-Q4_0.gguf'].loaded, 1e9);
  plugin.emit({ url: 'import:Mistral-7B-Q4_0.gguf', loaded: 4e9, total: 4e9, done: true });
  assert.deepStrictEqual(engine.downloadState(), {});

  // A copy that finished before the call came back doesn't stay "starting".
  plugin.importModel = async () => {
    plugin.emit({ url: 'import:tiny.gguf', loaded: 9, total: 9, done: true });
    return { name: 'tiny.gguf', url: 'import:tiny.gguf', size: 9 };
  };
  await engine.importModel();
  assert.deepStrictEqual(engine.downloadState(), {});

  plugin.importModel = async () => ({ cancelled: true });
  assert.strictEqual(await engine.importModel(), null);
  assert.deepStrictEqual(engine.downloadState(), {});

  // A model's vision file is saved as <model>.mmproj and shows on the model's row.
  plugin.importModel = async (opts) => { asked.push(opts); return { name: opts.saveAs, url: `import:${opts.saveAs}`, size: 8e8 }; };
  await engine.importModel({ visionFor: 'gemma-3-4b-it-Q4_0.gguf' });
  assert.deepStrictEqual(asked.at(-1), { saveAs: 'gemma-3-4b-it-Q4_0.mmproj' });
  assert.strictEqual(engine.downloadState()['import:gemma-3-4b-it-Q4_0.mmproj'].vision, 'gemma-3-4b-it-Q4_0.gguf');

  // A failed copy says why, and can be dismissed.
  plugin.emit({ url: 'import:gemma-3-4b-it-Q4_0.mmproj', loaded: 1, total: 8e8, done: true, error: 'Not enough free space on the phone for this model.' });
  assert.match(engine.downloadState()['import:gemma-3-4b-it-Q4_0.mmproj'].error, /Not enough free space/);
  await engine.cancelDownload('import:gemma-3-4b-it-Q4_0.mmproj');
  assert.deepStrictEqual(engine.downloadState(), {});
});

test('Android: the picker, a GGUF check, a copy that can be stopped, kept on the record', () => {
  const java = read('android/app/src/main/java/com/bandaraltariqi/najwa/LlamaPlugin.java');
  assert.match(java, /@PluginMethod\s+public void importModel\(PluginCall call\)/);
  assert.match(java, /new Intent\(Intent\.ACTION_OPEN_DOCUMENT\)/);
  assert.match(java, /startActivityForResult\(call, intent, "modelPicked"\)/);
  assert.match(java, /@ActivityCallback\s+private void modelPicked\(PluginCall call, ActivityResult result\)/);
  assert.match(java, /"GGUF"\.equals\(new String\(magic, "US-ASCII"\)\)/);
  assert.match(java, /String key = "import:" \+ target\.getName\(\);/);
  assert.match(java, /cancelledDownloads\.put\(key, cancelled\);/);
  assert.match(java, /if \(!isVision\) noteDownloaded\(target\.getName\(\), null, target\.length\(\)\);/);
  assert.match(java, /is already in Najwa AI's models\./);
});

test('iPhone: the Files picker, the same checks, and Cancel stops the copy', () => {
  const swift = read('native/llama/ios/Sources/LlamaPlugin/LlamaPlugin.swift');
  assert.match(swift, /CAPPluginMethod\(name: "importModel", returnType: CAPPluginReturnPromise\)/);
  assert.match(swift, /public class LlamaPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate/);
  assert.match(swift, /UIDocumentPickerViewController\(forOpeningContentTypes: \[UTType\.item\], asCopy: false\)/);
  assert.match(swift, /startAccessingSecurityScopedResource\(\)/);
  assert.match(swift, /magic == Data\("GGUF"\.utf8\)/);
  assert.match(swift, /let key = "import:" \+ target\.lastPathComponent/);
  assert.match(swift, /copying\?\.value = true/);
  assert.match(swift, /public func documentPickerWasCancelled/);
});

test('Settings → Models: "Choose a model file…", and a vision file from the phone', () => {
  const app = read('renderer/app.js');
  assert.match(app, /field\('Add a model file from this phone',/);
  assert.match(app, /fromPhone\.hidden = !nativeEngine \|\| !od\.importModel;/);
  assert.match(app, /text: 'Or choose the vision file on this phone…'/);
  assert.match(app, /note: copying \? 'Copying from this phone' : 'Custom model'/);
  assert.match(read('mobile/src/bridge.js'), /importModel: async \(\{ visionFor = null \} = \{\}\) =>/);
});
