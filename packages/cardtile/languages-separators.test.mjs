// A language file and the two Unicode line separators (U+2028, U+2029).
// A regular expression's `^` and `$` (with the `m` flag) treat them as line ends, and that is how the
// Worker's frontmatter reader finds a `key:` line. So a language file is read line by line the same way:
// a whole-Card key after a separator is a whole-Card key, and a title ends at a separator, as a main
// file's does.
//   node --test packages/cardtile/languages-separators.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { languageFileRefusal, storedLanguageFile, composeLanguage, WHOLE_CARD_KEYS } from './languages.mjs';

const MAIN = [
  '---', 'card-page: t', 'title: Aster', 'lang: en-US', 'locales: [en-US, ja-JP]', '---', '', '## grid', '',
  '- [ ] %% card: text w=6 %% Hello.', '',
].join('\n');
const JA = [
  '---', 'title: アスター', 'lang: ja-JP', '---', '', '## grid', '',
  '- [ ] %% card: text w=6 %% こんにちは。', '',
].join('\n');
const SEPARATORS = [['U+2028', '\u2028'], ['U+2029', '\u2029']];
// the Worker's reader (serve/card-worker.mjs `frontmatter`), as it is written there
const workerReads = (md, k) => new RegExp('^' + k + ':\\s*(.+)$', 'm').exec(md)?.[1]?.trim() || '';

test('CONTROL: the fixture is a language file that is accepted, and one the Worker reads no whole-Card key from', () => {
  assert.equal(languageFileRefusal(JA, 'ja-JP'), null);
  for (const key of WHOLE_CARD_KEYS) assert.equal(workerReads(storedLanguageFile(JA), key), '', key);
});

test('a whole-Card key after a line separator is refused wherever the Worker’s reader would find it', () => {
  const places = {
    'in the prose before the first lane': (line) => JA.replace('\n## grid', `\n${line}\n\n## grid`),
    // (on a tile's FIRST line the text after a separator is not stored at all: nothing is there to read)
    'in a tile’s later line': (line) => JA.replace('こんにちは。', `こんにちは。\n\t${line}`),
    'in the fence': (line) => JA.replace('lang: ja-JP', `lang: ja-JP\n${line}`),
    'after the title': (line) => JA.replace('title: アスター', `title: ${line}`),
  };
  for (const [name, sep] of SEPARATORS) {
    for (const key of ['accent', 'theme', 'backdrop', 'powered-by', 'views', 'card-page', 'locales']) {
      for (const [where, put] of Object.entries(places)) {
        const md = put(`x${sep}${key}: red`);
        // the premise: the stored bytes do carry a line that reader takes for the key
        assert.equal(workerReads(storedLanguageFile(md), key), 'red', `premise, ${name} ${key} ${where}`);
        const r = languageFileRefusal(md, 'ja-JP');
        assert.equal(r && r.error, 'cards_language_key_refused', `${name} ${key} ${where}`);
        assert.equal(r.key, key, `${name} ${key} ${where}`);
      }
    }
  }
});

test('a line separator with no key after it refuses nothing', () => {
  for (const [name, sep] of SEPARATORS) {
    assert.equal(languageFileRefusal(JA.replace('こんにちは。', `こん${sep}にちは。`), 'ja-JP'), null, `${name} in a tile`);
    assert.equal(languageFileRefusal(JA.replace('こんにちは。', `こん\n\tにちは${sep}note: x`), 'ja-JP'), null, `${name} before a key nothing reads`);
    assert.equal(languageFileRefusal(JA.replace('title: アスター', `title: アス${sep}ター`), 'ja-JP'), null, `${name} in the title`);
  }
});

test('a title with a line separator is served up to the separator, as a main file’s is read', () => {
  for (const [name, sep] of SEPARATORS) {
    const served = composeLanguage(MAIN, storedLanguageFile(JA.replace('title: アスター', `title: アス${sep}ター`)), 'ja-JP');
    assert.ok(served.split('\n').includes('title: アス'), `${name}: the language file’s title is served`);
    assert.ok(!served.split('\n').includes('title: Aster'), `${name}: not the main file’s title`);
    // the same reading as a main file with that title line
    assert.equal(workerReads(MAIN.replace('title: Aster', `title: アス${sep}ター`), 'title'), 'アス', `${name}: CONTROL, a main file’s title`);
    assert.equal(workerReads(served, 'title'), 'アス', name);
  }
});

test('a `lang:` line after a separator is read: a mismatch is refused', () => {
  for (const [name, sep] of SEPARATORS) {
    const r = languageFileRefusal(JA.replace('title: アスター\nlang: ja-JP', `title: アスター${sep}lang: fr-FR`), 'ja-JP');
    assert.equal(r && r.error, 'cards_language_lang_mismatch', name);
  }
});
