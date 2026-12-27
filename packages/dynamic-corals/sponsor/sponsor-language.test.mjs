// REEF with Sponsor — the block's own copy follows the page's language.
//   run: node packages/dynamic-corals/sponsor/sponsor-language.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from './sponsor-core.mjs';
import { fakeDocument, fakeWindow, fakeFetch } from './fake-dom.mjs';

const { readConfig, mountSponsor } = core;

// Written out here rather than read from the source, so a changed sentence is a changed test.
const COPY = {
  en: ['Amount', 'Sponsor', 'Enter an amount to sponsor.', 'Could not start that just now — try again.',
    "This site hasn't turned on payments yet.", 'Sponsoring is not set up on this site yet.'],
  ja: ['金額', '支援する', '支援する金額を入力してください。', '開始できませんでした。もう一度お試しください。',
    'このサイトはまだ支払いを受け付けていません。', 'このサイトではまだ支援の設定がされていません。'],
  hant: ['金額', '贊助', '請輸入贊助金額。', '現在無法開始，請再試一次。', '本站尚未開放付款。', '本站尚未設定贊助。'],
  hans: ['金额', '赞助', '请输入赞助金额。', '现在无法开始，请再试一次。', '本站尚未开放付款。', '本站尚未设置赞助。'],
  ko: ['금액', '후원하기', '후원할 금액을 입력해 주세요.', '지금은 시작할 수 없습니다. 다시 시도해 주세요.',
    '이 사이트는 아직 결제를 받지 않습니다.', '이 사이트는 아직 후원이 설정되지 않았습니다.'],
};
const KEYS = ['amount', 'submit', 'invalid', 'error', 'notActivated', 'unconnected'];
const OVERRIDES = ['data-amount-label', 'data-submit-label', 'data-invalid-label', 'data-error-label',
  'data-not-activated-label', 'data-unconnected-label'];

const TAGS = {
  en: ['en', 'en-US', 'EN-gb'],
  ja: ['ja', 'ja-JP', 'JA'],
  hant: ['zh-TW', 'zh-Hant', 'zh-Hant-TW', 'zh-HK', 'zh'],
  hans: ['zh-CN', 'zh-Hans', 'zh-Hans-CN', 'zh-SG', 'ZH-cn'],
  ko: ['ko', 'ko-KR'],
};

/** A container on a page whose <html lang> is `lang`; undefined = a page that declares none. */
function container(attrs, lang) {
  const doc = fakeDocument();
  doc.documentElement = { lang: lang === undefined ? '' : lang, getAttribute: () => null };
  const el = doc.createElement('div');
  el.ownerDocument = doc;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return { doc, el };
}

const labelsOf = (el) => {
  const { labels } = readConfig(el);
  return KEYS.map((key) => labels[key]);
};

for (const [language, tags] of Object.entries(TAGS)) {
  test(`${language}: the copy follows data-locale`, () => {
    for (const tag of tags) assert.deepEqual(labelsOf(container({ 'data-locale': tag }).el), COPY[language], tag);
  });

  test(`${language}: the copy follows <html lang>`, () => {
    for (const tag of tags) assert.deepEqual(labelsOf(container({}, tag).el), COPY[language], tag);
  });
}

test('data-locale wins over <html lang>, and an empty one does not', () => {
  assert.deepEqual(labelsOf(container({ 'data-locale': 'ko' }, 'ja').el), COPY.ko);
  assert.deepEqual(labelsOf(container({ 'data-locale': 'en' }, 'ja').el), COPY.en);
  assert.deepEqual(labelsOf(container({ 'data-locale': '' }, 'ja').el), COPY.ja);
});

test('the global document answers for a container that names no owner document', () => {
  const { doc, el } = container({}, 'ja');
  delete el.ownerDocument;
  globalThis.document = doc;
  try {
    assert.deepEqual(labelsOf(el), COPY.ja);
  } finally {
    delete globalThis.document;
  }
});

test('no signal, and a language without copy, read English', () => {
  assert.deepEqual(labelsOf(container({}).el), COPY.en, 'a page that declares no language');
  for (const tag of ['fr', 'de-DE', 'pt-BR']) {
    assert.deepEqual(labelsOf(container({}, tag).el), COPY.en, tag);
    assert.deepEqual(labelsOf(container({ 'data-locale': tag }, 'ja').el), COPY.en, `data-locale ${tag}`);
  }
  // No document anywhere, and a document with no root element: neither may throw.
  assert.equal(typeof document, 'undefined', 'this process has no page');
  const { doc, el } = container({});
  delete doc.documentElement;
  assert.deepEqual(labelsOf(el), COPY.en);
  delete el.ownerDocument;
  assert.deepEqual(labelsOf(el), COPY.en);
});

test('every data-*-label wins over the copy of the language, one at a time', () => {
  for (const [i, attribute] of OVERRIDES.entries()) {
    const expected = COPY.ja.slice();
    expected[i] = 'own words';
    assert.deepEqual(labelsOf(container({ [attribute]: 'own words' }, 'ja').el), expected, attribute);
  }
});

test('every language has all six labels, in its own words', () => {
  assert.ok(core.LABELS, 'the copy is one table');
  assert.deepEqual(Object.keys(core.LABELS), ['en-US', 'ja-JP', 'zh-TW', 'zh-CN', 'ko-KR']);
  const english = Object.values(core.LABELS['en-US']);
  for (const [locale, row] of Object.entries(core.LABELS)) {
    assert.deepEqual(Object.keys(row), KEYS, locale);
    for (const [key, text] of Object.entries(row)) {
      assert.ok(text.trim(), `${locale}.${key} is empty`);
      if (locale !== 'en-US') assert.ok(!english.includes(text), `${locale}.${key} is the English text`);
      if (locale.startsWith('zh')) assert.ok(!text.includes('您'), `${locale}.${key}`);
      if (locale === 'ko-KR') assert.ok(!/당신|너/.test(text), `${locale}.${key}`);
    }
  }
});

test('a block on a Japanese page shows the Japanese button and the Japanese refusal', async () => {
  const { doc, el } = container({
    'data-guild-id': 'g1', 'data-api-base': 'https://rsp.example', 'data-currency': 'JPY',
  }, 'ja');
  const fetch = fakeFetch({ json: { url: 'https://pay.example/session/abc' } });
  const parts = mountSponsor(el, { document: doc, window: fakeWindow(), fetch });
  assert.equal(parts.submit.textContent, '支援する');
  assert.ok(el.textContent.includes('金額'), 'the field label');
  parts.input.value = 'abc';
  await Promise.all(parts.root.dispatchEvent('submit'));
  assert.equal(parts.status.textContent, '支援する金額を入力してください。');
  assert.equal(fetch.calls.length, 0, 'nothing was sent');
});
