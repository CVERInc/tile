// One page id for every language version of a page: `<body data-page-shared>`.
//   run: node packages/sitetile/page-id-shared.test.mjs
//
// `data-page` is the page's own `sitetile-page:`, and a translation carries its own (`about`, but
// `zh-tw-about`), so a theme rule written on it reaches one language. `data-page-shared` is the page's
// address with the language taken off, the way the language switcher takes it off (SiteLayout's
// `subPath`, the path hreflang and /language already go by).
//
// Every page here is built and read back. It needs the renderer's dependencies and says so without them.

import '../../test/lib/test-tmp.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const skip = !existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules')) && 'no renderer node_modules';
const work = mkdtempSync(join(tmpdir(), 'page-id-shared-'));

const page = (id, lang) => `---\nsitetile-page: ${id}\ntitle: Example\nlang: ${lang}\n---\n\n## Example\n%% sitetile: prose %%\n\nA fixture page.\n`;
const post = (title, extra = '') => `---\ntitle: ${title}\npubDate: 2026-01-02\ntags: [paper]\n${extra}---\n\nA fixture post.\n`;

async function build(name, files) {
  const irDir = join(work, name, 'ir'), outDir = join(work, name, 'out');
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const { code } = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://example.com' });
  assert.equal(code, 0, `the ${name} fixture did not build`);
  return outDir;
}
const bodyAttrs = (html) => {
  const tag = /<body\b[^>]*>/.exec(html)[0];
  return Object.fromEntries([...tag.matchAll(/\s([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
};
const htmlFiles = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.html')).sort();

const BLOG = 'blog-path: /journal\nblog-tag-routes: true\nblog-page-size: 1\n';

test('a Site in two languages', { skip }, async (t) => {
  const out = await build('two', {
    '_site.md': `---\nbrand: Example\nlocales: en-US, zh-TW\npackages: blog\n${BLOG}---\n`,
    'home.md': page('home', 'en-US'),
    'about.md': page('about', 'en-US'),
    'legal/terms.md': page('legal-terms', 'en-US'),
    '關於.md': page('關於', 'en-US'),
    // First parts that only look like a language: one the Site does not declare, one longer word, and
    // the default language's own code (the default language has no prefix, so this is a plain folder).
    'ja-jp/about.md': page('ja-jp-about', 'en-US'),
    'zh-tw-guide.md': page('zh-tw-guide', 'en-US'),
    'en-us/about.md': page('en-us-about', 'en-US'),
    'zh-tw/home.md': page('zh-tw', 'zh-TW'),
    'zh-tw/about.md': page('zh-tw-about', 'zh-TW'),
    'zh-tw/legal/terms.md': page('zh-tw-legal-terms', 'zh-TW'),
    'zh-tw/關於.md': page('zh-tw-關於', 'zh-TW'),
    'zh-tw/only-here.md': page('zh-tw-only-here', 'zh-TW'),
    'posts/first.md': post('First'),
    'posts/second.md': post('Second'),
    'posts/zh-tw/first.md': post('First again', 'lang: zh-TW\n'),
    'posts/zh-tw/second.md': post('Second again', 'lang: zh-TW\n'),
  });
  const body = (rel) => bodyAttrs(readFileSync(join(out, rel), 'utf8'));

  // [what, default language, other language, the shared id, data-page of each]
  const pairs = [
    ['home', 'index.html', 'zh-tw/index.html', 'home', ['home', 'zh-tw']],
    ['a page', 'about/index.html', 'zh-tw/about/index.html', 'about', ['about', 'zh-tw-about']],
    ['a nested page', 'legal/terms/index.html', 'zh-tw/legal/terms/index.html', 'legal/terms', ['legal-terms', 'zh-tw-legal-terms']],
    ['a page whose name is not ASCII', '關於/index.html', 'zh-tw/關於/index.html', '關於', ['關於', 'zh-tw-關於']],
    ['the blog index', 'journal/index.html', 'zh-tw/journal/index.html', 'journal', [undefined, undefined]],
    ['page 2 of the blog index', 'journal/page/2/index.html', 'zh-tw/journal/page/2/index.html', 'journal/page/2', [undefined, undefined]],
    ['a post', 'journal/first/index.html', 'zh-tw/journal/first/index.html', 'journal/first', [undefined, undefined]],
    ['a tag', 'tag/paper/index.html', 'zh-tw/tag/paper/index.html', 'tag/paper', [undefined, undefined]],
    ['the 404', '404.html', 'zh-tw/404.html', '404', [undefined, 'zh-tw']],
    ['the language chooser', 'language/index.html', 'zh-tw/language/index.html', 'language', ['home', 'zh-tw']],
  ];
  for (const [what, base, other, id, own] of pairs) {
    await t.test(`${what}: "${id}" in both languages, data-page as before`, () => {
      const got = [base, other].map(body);
      assert.deepEqual(got.map((b) => b['data-page-shared']), [id, id]);
      assert.deepEqual(got.map((b) => b['data-page']), own);
    });
  }
  await t.test('a page with no version in the default language still has the id a version would share', () => {
    assert.equal(body('zh-tw/only-here/index.html')['data-page-shared'], 'only-here');
  });
  await t.test('a first path part that only looks like a language is not cut', () => {
    assert.equal(body('ja-jp/about/index.html')['data-page-shared'], 'ja-jp/about');
    assert.equal(body('zh-tw-guide/index.html')['data-page-shared'], 'zh-tw-guide');
    assert.equal(body('en-us/about/index.html')['data-page-shared'], 'en-us/about');
  });
});

const ONE_LANGUAGE = {
  'no locales': 'packages: blog\n',
  'one locale': 'locales: en-US\npackages: blog\n',
  'one locale with packages: lingo': 'locales: en-US\npackages: lingo, blog\n',
};
for (const [name, keys] of Object.entries(ONE_LANGUAGE)) {
  test(`a Site in one language (${name}) has no data-page-shared on any page`, { skip }, async () => {
    const out = await build(name.replace(/\W+/g, '-'), {
      '_site.md': `---\nbrand: Example\n${keys}${BLOG}---\n`,
      'home.md': page('home', 'en-US'),
      'zh-tw/about.md': page('zh-tw-about', 'en-US'),
      'posts/first.md': post('First'),
    });
    const files = htmlFiles(out);
    for (const f of ['index.html', 'zh-tw/about/index.html', 'journal/first/index.html', '404.html']) {
      assert.ok(files.includes(f), `${f} was not built`);
    }
    assert.equal(bodyAttrs(readFileSync(join(out, 'zh-tw/about/index.html'), 'utf8'))['data-page'], 'zh-tw-about');
    assert.deepEqual(files.filter((f) => readFileSync(join(out, f), 'utf8').includes('data-page-shared')), []);
  });
}
