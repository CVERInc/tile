// The suggestion banner shown to a visitor whose browser prefers a site's edition asks, in that
// edition's language, whether reading in THAT language is easier. Each edition's question names its
// own language; none offers another one.
//   run: node --test packages/sitetile/lingo-banner-own-language.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from './locale.mjs';

const OWN_LANGUAGE = [
  ['en-US', 'English'],
  ['ja-JP', '日本語'],
  ['zh-TW', '台灣華語'],
  ['zh-CN', '简体中文'],
  ['ko-KR', '한국어'],
];

test('each edition\'s banner question names its own language', () => {
  for (const [locale, language] of OWN_LANGUAGE) {
    assert.ok(L.bannerCopy(locale).prompt.includes(language), `${locale}: ${L.bannerCopy(locale).prompt}`);
  }
});

test('the Korean banner asks about Korean, in the polite register, and never offers English', () => {
  for (const spelling of ['ko-KR', 'ko-kr', 'ko']) {
    const { prompt } = L.bannerCopy(spelling);
    assert.equal(prompt, '한국어로 읽는 것이 더 편하십니까?', spelling);
    assert.equal(/영어|English/.test(prompt), false, spelling);
  }
  assert.deepEqual(L.bannerCopy('ko-KR'), { prompt: '한국어로 읽는 것이 더 편하십니까?', continue: '네', dismiss: '괜찮습니다' });
});

test('a Korean site\'s banner for a Korean browser carries the Korean question', () => {
  const banner = L.suggestionBanner({ locales: 'en-US, ko-KR', lang: 'en-US', defaultLocale: 'en-US', altLocales: ['en-US', 'ko-KR'] });
  assert.ok(JSON.stringify(banner).includes('한국어로 읽는 것이 더 편하십니까?'), JSON.stringify(banner));
  assert.equal(JSON.stringify(banner).includes('영어 웹사이트'), false);
});
