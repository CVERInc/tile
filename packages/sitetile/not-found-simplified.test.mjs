// The 404 page reads in Simplified Chinese on a Simplified edition or Site.
//   run: node --test packages/sitetile/not-found-simplified.test.mjs
//
// uiCopy gives Simplified the zh-TW row on purpose (lingo-simplified.test.mjs R7), so the 404 asks a
// separate lookup, notFoundCopy. Everything that is not Simplified reads exactly what uiCopy returns.
// The built half needs the renderer's dependencies and says so when they are absent.

import '../../test/lib/test-tmp.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { notFoundCopy, uiCopy } from './locale.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const SIMPLIFIED = { notFoundTitle: '找不到页面', notFoundBody: '这个网站上没有这个网址。', notFoundHome: '回到首页' };
const TRADITIONAL = ['找不到頁面', '這個網站上沒有這個網址', '回到首頁'];

test('every Simplified spelling reads the Simplified 404', () => {
  for (const tag of ['zh-CN', 'zh-cn', 'ZH-CN', 'zh-Hans', 'zh-hans', 'zh-SG', 'zh-Hans-CN', 'zh-Hans-SG']) {
    assert.deepEqual(notFoundCopy(tag), SIMPLIFIED, tag);
  }
});

test('every other locale reads exactly what uiCopy returns, Traditional Chinese included', () => {
  for (const tag of ['en-US', 'en', 'zh-TW', 'zh-tw', 'zh-Hant', 'zh-Hant-TW', 'zh-HK', 'zh', 'ja-JP', 'ja', 'ko-KR', 'ko']) {
    const { notFoundTitle, notFoundBody, notFoundHome } = uiCopy(tag);
    assert.deepEqual(notFoundCopy(tag), { notFoundTitle, notFoundBody, notFoundHome }, tag);
  }
  assert.equal(notFoundCopy('zh-TW').notFoundTitle, '找不到頁面');
});

test('unknown, empty and missing tags read what uiCopy returns for them', () => {
  for (const tag of ['xx-YY', 'fr-FR', '', '  ', undefined, null]) {
    const { notFoundTitle, notFoundBody, notFoundHome } = uiCopy(tag);
    assert.deepEqual(notFoundCopy(tag), { notFoundTitle, notFoundBody, notFoundHome }, String(tag));
  }
});

test('uiCopy itself still gives Simplified the zh-TW row (R7 is not touched)', () => {
  assert.equal(uiCopy('zh-CN').notFoundTitle, '找不到頁面');
});

const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const built = existsSync(join(ASTRO, 'node_modules'));
const page = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: hero %%\n\nA fixture page.\n`;
const work = built ? mkdtempSync(join(tmpdir(), 'tile-404-simplified-')) : '';
const build = (name, files) => {
  const irDir = join(work, name, 'ir');
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const outDir = join(work, name, 'out');
  const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `build failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1200)}`);
  return (rel) => readFileSync(join(outDir, rel), 'utf8');
};

test('a zh-TW + zh-CN Site: zh-cn/404.html is Simplified, the root 404.html stays Traditional', { skip: !built && 'no renderer node_modules' }, () => {
  const read = build('twCn', {
    '_site.md': '---\nbrand: Crane Works\nlocales: zh-TW, zh-CN\npackages: lingo\n---\n',
    'home.md': page('sitetile-page: home\ntitle: 紙鶴工坊\nlang: zh-TW', '紙鶴'),
    'zh-cn/home.md': page('sitetile-page: home\ntitle: 纸鹤工坊\nlang: zh-CN', '纸鹤'),
  });
  const cn = read('zh-cn/404.html');
  for (const s of TRADITIONAL) assert.ok(!cn.includes(s), `Traditional string on the zh-cn 404: ${s}`);
  assert.match(cn, /<title>找不到页面 — 纸鹤工坊<\/title>/);
  assert.match(cn, /<h1>找不到页面<\/h1>/);
  assert.match(cn, /这个网站上没有这个网址。/);
  assert.match(cn, /<a href="\/zh-cn\/">回到首页<\/a>/);
  const root = read('404.html');
  assert.match(root, /<title>找不到頁面 — [^<]*<\/title>/);
  assert.match(root, /<h1>找不到頁面<\/h1>/);
  assert.match(root, /這個網站上沒有這個網址。/);
  assert.match(root, /<a href="\/">回到首頁<\/a>/);
  assert.doesNotMatch(root, /找不到页面|这个网站上没有这个网址|回到首页/);
});

test('a Simplified-default Site: the root 404.html is Simplified', { skip: !built && 'no renderer node_modules' }, () => {
  const read = build('cnDefault', {
    '_site.md': '---\nbrand: Crane Works\nlocales: zh-CN, en-US\npackages: lingo\n---\n',
    'home.md': page('sitetile-page: home\ntitle: 纸鹤工坊\nlang: zh-CN', '纸鹤'),
    'en-us/home.md': page('sitetile-page: home\ntitle: Crane Works\nlang: en-US', 'Cranes'),
  });
  const root = read('404.html');
  assert.match(root, /<h1>找不到页面<\/h1>/);
  assert.match(root, /这个网站上没有这个网址。/);
  assert.match(root, /<a href="\/">回到首页<\/a>/);
  for (const s of TRADITIONAL) assert.ok(!root.includes(s), s);
  assert.match(read('en-us/404.html'), /Page not found/);
});
