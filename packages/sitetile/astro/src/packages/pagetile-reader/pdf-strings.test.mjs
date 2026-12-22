// The PDF reader's strings: which language a site gets, and that no state is missing one.
//   run: node --test packages/sitetile/astro/src/packages/pagetile-reader/pdf-strings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_STRINGS, pdfStrings } from './pdf-strings.js';

const zh = PDF_STRINGS['zh-TW'];
const { en } = PDF_STRINGS;

test('a zh-TW site gets Chinese, however its language is spelled', () => {
  for (const lang of ['zh-TW', 'zh-tw', ' zh-TW ', 'zh', 'zh-Hant', 'zh-Hant-TW']) assert.equal(pdfStrings(lang), zh, lang);
  assert.equal(pdfStrings('zh-TW').states.missing.title, '找不到這份 PDF');
});

test('every other language gets English, German included', () => {
  for (const lang of ['de', 'de-DE', 'en', 'en-US', 'ja', 'ko', 'zh-CN', 'zh-Hans', 'zh-HK', '', undefined, null]) {
    assert.equal(pdfStrings(lang), en, String(lang));
  }
  assert.equal(pdfStrings('de').states.missing.title, "This PDF can't be found");
});

test('every state and every label is written in both languages, with the same parts', () => {
  const shape = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? shape(v) : typeof v]));
  assert.deepEqual(shape(zh), shape(en));
  assert.deepEqual(Object.keys(en.states), ['opening', 'drawing', 'missing', 'locked', 'invalid', 'network', 'generic', 'nojs']);
  for (const [lang, table] of Object.entries(PDF_STRINGS)) {
    (function walk(o, path) {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'object') walk(v, `${path}.${k}`);
        else if (k !== 'action') assert.ok(v.trim(), `${path}.${k} is empty`);
      }
    })(table, lang);
  }
  for (const state of Object.keys(en.states)) {
    assert.notEqual(zh.states[state].text, en.states[state].text, `${state} is translated`);
    assert.equal(zh.states[state].action, en.states[state].action, `${state} offers the same button`);
  }
});

test('the failure states: what each says and offers', () => {
  const said = (t) => Object.fromEntries(['missing', 'locked', 'invalid', 'network', 'generic'].map((s) => [s, Object.values(t.states[s])]));
  assert.deepEqual(said(en), {
    missing: ["This PDF can't be found", 'The file may have been moved.', ''],
    locked: ["This PDF can't be shown here", 'This file has a password. Open it in your browser to enter it.', 'file'],
    invalid: ["This PDF can't be shown here", 'You can try opening it in your browser.', 'file'],
    network: ['The connection was lost', 'The file did not finish downloading.', 'retry'],
    generic: ["This PDF can't be shown here", 'You can try opening it in your browser.', 'file'],
  });
  assert.deepEqual(said(zh), {
    missing: ['找不到這份 PDF', '檔案可能已經移走了。', ''],
    locked: ['這份 PDF 在這裡打不開', '這份檔案有密碼。直接用瀏覽器打開，就可以輸入密碼。', 'file'],
    invalid: ['這份 PDF 在這裡打不開', '可以試試直接用瀏覽器打開。', 'file'],
    network: ['連線中斷了', '檔案還沒下載完。', 'retry'],
    generic: ['這份 PDF 在這裡打不開', '可以試試直接用瀏覽器打開。', 'file'],
  });
});
