// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

const test = require('node:test');
const assert = require('node:assert');
const { languageOf, speakable, nextChunk, shownWhileWriting, mediaNotes, mediaPictures } = require('../renderer/speech-text.js');

test('languageOf picks the script most letters are in', () => {
  assert.strictEqual(languageOf('مرحبا، كيف حالك؟'), 'ar');
  assert.strictEqual(languageOf('Hello there'), 'en');
  assert.strictEqual(languageOf('استخدم Python لهذا المشروع'), 'ar');
  assert.strictEqual(languageOf('12345', 'ar'), 'ar');
});

test('speakable drops Markdown, links, code and emoji', () => {
  const md = [
    '# Trip plan',
    '',
    'Here is **the best** way, see [this guide](https://example.com/x) 🙂',
    '',
    '- Book *early*',
    '- Compare prices at https://flights.example.com',
    '',
    '```python',
    'print("hi")',
    '```',
    '',
    '| City | Price |',
    '|------|------:|',
    '| NYC | 400 |',
    '> Have fun'
  ].join('\n');
  assert.strictEqual(speakable(md),
    'Trip plan. Here is the best way, see this guide. Book early. Compare prices at. City, Price. NYC, 400. Have fun.');
});

test('speakable keeps Arabic punctuation and adds pauses between lines', () => {
  assert.strictEqual(speakable('أهلاً بك؟\nهذه قائمة\n1. الأول'), 'أهلاً بك؟ هذه قائمة. الأول.');
  assert.strictEqual(speakable('snake_case and 2 * 3 * 4'), 'snake_case and 2 * 3 * 4.');
});

test('nextChunk reads finished sentences while the reply is written', () => {
  let text = 'The capital of France is Paris';
  assert.strictEqual(nextChunk(text, 0, false), null); // no sentence end yet
  text += '. It is known for the Eiffel Tower. It';
  const c = nextChunk(text, 0, false);
  assert.strictEqual(c.chunk, 'The capital of France is Paris. It is known for the Eiffel Tower.');
  assert.strictEqual(nextChunk(text, c.next, false), null);
  const last = nextChunk(text + ' has great food', c.next, true);
  assert.strictEqual(last.chunk.trim(), 'It has great food');
  assert.strictEqual(nextChunk('3.5 kg', 0, false), null); // a decimal point isn't a sentence end
});

test('nextChunk waits for short pieces and unfinished code blocks', () => {
  assert.strictEqual(nextChunk('Yes. ', 0, false), null);
  assert.strictEqual(nextChunk('Yes. ', 0, true).chunk, 'Yes. ');
  const text = 'Run this command in your terminal first.\n```bash\nls -la. more';
  const c = nextChunk(text, 0, false);
  assert.strictEqual(c.chunk, 'Run this command in your terminal first.\n');
  assert.strictEqual(nextChunk(text, c.next, false), null);
});

test('nextChunk doesn\'t end a sentence at a list number', () => {
  const text = 'Here is a plan for your trip:\n\n1. Book your flight early.\n2. ';
  const c = nextChunk(text, 0, false);
  assert.strictEqual(c.chunk, 'Here is a plan for your trip:\n\n1. Book your flight early.\n');
  assert.strictEqual(nextChunk(text, c.next, false), null);
});

test('nextChunk handles Arabic sentence ends', () => {
  const text = 'مرحباً! كيف يمكنني مساعدتك اليوم في رحلتك؟ ';
  assert.strictEqual(nextChunk(text, 0, false).chunk, 'مرحباً! كيف يمكنني مساعدتك اليوم في رحلتك؟');
});

test('nextChunk splits a long reply into pieces a voice can take', () => {
  const sentence = 'This is a sentence of about sixty characters for the test. ';
  const text = sentence.repeat(40); // 2400 characters, finished
  const pieces = [];
  let at = 0;
  let c;
  while ((c = nextChunk(text, at, true))) {
    pieces.push(c.chunk);
    at = c.next;
  }
  assert.strictEqual(pieces.join(''), text, 'nothing lost');
  assert.ok(pieces.length >= 6, `split into ${pieces.length} pieces`);
  assert.ok(pieces.every((p) => p.length <= 460), 'each about 400 characters or less');
  assert.ok(pieces.slice(0, -1).every((p) => /\.\s*$/.test(p)), 'each ends at a sentence end');
});

test('nextChunk breaks one huge sentence at a space', () => {
  const text = 'word '.repeat(300); // 1500 characters, no sentence end
  const c = nextChunk(text, 0, true);
  assert.ok(c.chunk.length <= 405 && c.chunk.endsWith(' '), `piece of ${c.chunk.length}`);
  assert.strictEqual(nextChunk(text, 0, false), null, 'while writing, wait for a sentence end');
});

test('nextChunk reads a finished mixed Arabic and English reply in pieces', () => {
  const text = 'مرحباً! هذه إجابة باللغة العربية عن سؤالك.\nHere is the English part of the answer.';
  const a = nextChunk(text, 0, true);
  assert.strictEqual(a.chunk, text, 'short: one piece');
  const long = `${'جملة عربية طويلة بما يكفي للاختبار هنا. '.repeat(12)}\n${'An English sentence for the test. '.repeat(12)}`;
  const pieces = [];
  let at = 0;
  let c;
  while ((c = nextChunk(long, at, true))) { pieces.push(c.chunk); at = c.next; }
  assert.strictEqual(pieces.join(''), long);
  assert.ok(pieces.length >= 3);
});

test('shownWhileWriting: a sentence at a time', () => {
  assert.equal(shownWhileWriting('Hello there. How are', 'sentences'), 'Hello there.');
  assert.equal(shownWhileWriting('Hello there', 'sentences'), '');
  assert.equal(shownWhileWriting('مرحبا بك؟ كيف', 'sentences'), 'مرحبا بك؟');
  assert.equal(shownWhileWriting('# Title\nFirst line', 'sentences'), '# Title\n');
  // "2." starting a list item isn't the end of a sentence.
  assert.equal(shownWhileWriting('Steps:\n1. Open it\n2. Click', 'sentences'), 'Steps:\n1. Open it\n');
  // 3.14 isn't a sentence end either (no space after the dot).
  assert.equal(shownWhileWriting('Pi is 3.14 or so', 'sentences'), '');
  // Inside a code block still being written: whole lines.
  assert.equal(shownWhileWriting('Code:\n```js\nconst a = 1;\nconst b', 'sentences'), 'Code:\n```js\nconst a = 1;\n');
});

test('shownWhileWriting: word by word and all at once', () => {
  assert.equal(shownWhileWriting('Hello there. How are', 'words'), 'Hello there. How are');
  assert.equal(shownWhileWriting('Hello there. How are', 'whole'), '');
  assert.equal(shownWhileWriting('Hello there. How are', undefined), 'Hello there.');
});

test('mediaNotes: Hermes MEDIA: paths become a note with the file name', () => {
  assert.equal(mediaNotes('MEDIA:/home/me/.hermes/cache/tv_home3.png\n\nTaken just now.'),
    '🖼 *On the Hermes computer:* `tv_home3.png`\n\nTaken just now.');
  assert.equal(mediaNotes('See `MEDIA:/tmp/a b.png` and **MEDIA:~/out/report.pdf**.'),
    'See 🖼 *On the Hermes computer:* `a b.png` and 📎 *On the Hermes computer:* `report.pdf`.');
  assert.equal(mediaNotes('No media here: MEDIA is a word.'), 'No media here: MEDIA is a word.');
  // Not read aloud.
  assert.equal(speakable('MEDIA:/home/me/shot.png\n\nTaken just now.'), 'Taken just now.');
});

test('mediaPictures: the pictures a reply names, shown instead of their note', () => {
  const reply = 'MEDIA:/home/me/.hermes/cache/images/tv.png\n\nAnd `MEDIA:/tmp/a b.jpg`, **MEDIA:~/out/report.pdf**, MEDIA:/home/me/.hermes/cache/images/tv.png again.';
  assert.deepStrictEqual(mediaPictures(reply), ['/home/me/.hermes/cache/images/tv.png', '/tmp/a b.jpg']);
  assert.equal(mediaNotes(reply, { pictures: false }),
    '\n\nAnd , 📎 *On the Hermes computer:* `report.pdf`,  again.');
  // A Windows path or another kind isn't fetched.
  assert.deepStrictEqual(mediaPictures('MEDIA:C:\\x\\a.png MEDIA:/home/me/a.svg'), []);
});
