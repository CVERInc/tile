// The PDF reader's strings: which language a site gets, and that no state is missing one.
//   run: node --test packages/sitetile/astro/src/packages/pagetile-reader/pdf-strings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_STRINGS, pdfStrings } from './pdf-strings.js';

const zh = PDF_STRINGS['zh-TW'];
const ja = PDF_STRINGS['ja-JP'];
const ko = PDF_STRINGS['ko-KR'];
const { en } = PDF_STRINGS;

test('a zh-TW site gets Chinese, however its language is spelled', () => {
  for (const lang of ['zh-TW', 'zh-tw', ' zh-TW ', 'zh', 'zh-Hant', 'zh-Hant-TW']) assert.equal(pdfStrings(lang), zh, lang);
  assert.equal(pdfStrings('zh-TW').states.missing.title, '找不到這份 PDF');
});

test('a ja-JP site gets Japanese and a ko-KR site Korean, with or without the region', () => {
  for (const lang of ['ja', 'ja-JP', 'ja-jp', 'JA', ' ja-JP ']) assert.equal(pdfStrings(lang), ja, lang);
  for (const lang of ['ko', 'ko-KR', 'ko-kr', 'KO', ' ko-KR ']) assert.equal(pdfStrings(lang), ko, lang);
  assert.equal(pdfStrings('ja').states.missing.title, 'この PDF は見つかりません');
  assert.equal(pdfStrings('ko-KR').states.missing.title, '이 PDF를 찾을 수 없어요');
});

test('every other language gets English, German included', () => {
  for (const lang of ['de', 'de-DE', 'en', 'en-US', 'fr', 'fr-FR', 'zh-CN', 'zh-Hans', 'zh-HK', '', undefined, null]) {
    assert.equal(pdfStrings(lang), en, String(lang));
  }
  assert.equal(pdfStrings('de').states.missing.title, "This PDF can't be found");
});

test('each spelling selects its own table, and there are four', () => {
  assert.deepEqual(Object.keys(PDF_STRINGS), ['zh-TW', 'ja-JP', 'ko-KR', 'en']);
  assert.equal(new Set(Object.values(PDF_STRINGS)).size, 4);
  const picks = { ja: 'ja-JP', 'ja-JP': 'ja-JP', 'ko-KR': 'ko-KR', 'zh-TW': 'zh-TW', en: 'en', fr: 'en' };
  for (const [lang, table] of Object.entries(picks)) assert.equal(pdfStrings(lang), PDF_STRINGS[table], lang);
});

test('all four tables have the same keys, nesting, placeholders and buttons', () => {
  // Every leaf as `path → value`, in the order the table is written.
  const leaves = (o, path = '') => Object.entries(o).flatMap(([k, v]) => (
    typeof v === 'object' ? leaves(v, `${path}${k}.`) : [[`${path}${k}`, v]]
  ));
  const want = leaves(zh);
  const marks = (v) => String(v).match(/\{[^}]*\}/g) ?? [];
  for (const [lang, table] of Object.entries(PDF_STRINGS)) {
    const got = leaves(table);
    assert.deepEqual(got.map(([k]) => k), want.map(([k]) => k), `${lang} has the same keys in the same places`);
    for (const [i, [key, value]] of got.entries()) {
      const [, zhValue] = want[i];
      assert.equal(typeof value, 'string', `${lang} ${key} is a string`);
      assert.deepEqual(marks(value), marks(zhValue), `${lang} ${key} has the same placeholders`);
      if (key.endsWith('.action')) assert.equal(value, zhValue, `${lang} ${key} offers the same button`);
      if (zhValue.trim()) assert.ok(value.trim(), `${lang} ${key} is empty where zh-TW has text`);
    }
  }
});

test('every state and every label is written in every language, with the same parts', () => {
  const shape = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? shape(v) : typeof v]));
  for (const table of [ja, ko, en]) assert.deepEqual(shape(table), shape(zh));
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
    assert.equal(new Set([zh, ja, ko, en].map((t) => t.states[state].text)).size, 4, `${state} is translated`);
    assert.equal(zh.states[state].action, en.states[state].action, `${state} offers the same button`);
  }
});

test('the titles and the hint said more than once come from one place', () => {
  for (const t of [zh, ja, ko, en]) {
    assert.equal(t.states.locked.title, t.states.invalid.title);
    assert.equal(t.states.generic.title, t.states.invalid.title);
    assert.equal(t.states.generic.text, t.states.invalid.text);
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
