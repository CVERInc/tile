// A page in another language that lists the default language's posts: a strip (`carousel posts=N`) or
// the archive tree. What the Site keeps out of its lists stays out there, and a card never leads to an
// unlisted translation.
//   run: node packages/sitetile/unlisted-language-pages.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH, buildSite } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · unlisted-language-pages SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'unlisted-language-pages-'));
  const home = (lang) => `---\nsitetile-page: x\ntitle: Example\nlang: ${lang}\nlayout: sidebar\n---\n\n## News\n%% sitetile: carousel posts=9 %%\n\n## Text\n%% sitetile: prose %%\n\nRead [the kept post](/devlog/kept).\n`;
  const post = (title, day, categories) => `---\ntitle: ${title}\ndate: 2026-05-${day}\n${categories ? `categories: [${categories}]\n` : ''}---\n\n![](/p.png)\n\nText of ${title}.\n`;
  const files = {
    '_site.md': '---\ntitle: Example\nlocales: en, zh-TW, ja-JP\npackages: lingo, blog\nsidebar-archive: true\nblog-unlisted-categories: archive\n---\n',
    'ja-jp/_site.md': '---\ntitle: Example\nblog-unlisted-categories: diary\n---\n',
    'home.md': home('en'), 'zh-tw/home.md': home('zh-TW'), 'ja-jp/home.md': home('ja-JP'),
    'posts/kept.md': post('Kept', '05', 'press'), 'posts/zh-tw/kept.md': post('留著', '05', 'archive'),
    'posts/both.md': post('Both', '04', 'press'), 'posts/zh-tw/both.md': post('兩種', '04', ''),
    'posts/hidden.md': post('Hidden', '03', 'archive'), 'posts/zh-tw/hidden.md': post('收起', '03', ''),
    'posts/diary.md': post('Diary', '02', 'diary'),
    'posts/ja-jp/both.md': post('両方', '04', ''), 'posts/ja-jp/hidden.md': post('収納', '03', ''),
  };
  const build = async (name, files) => {
    const irDir = join(work, name, 'ir'), outDir = join(work, name, 'out');
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    assert.equal((await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://example.com' })).code, 0, 'the Site builds');
    return outDir;
  };
  let outDir = await build('layered', files);
  const html = (path) => readFileSync(join(outDir, path, 'index.html'), 'utf8');
  const part = (path, from, to) => { const h = html(path), i = h.indexOf(from); assert.ok(i >= 0, `${from} in /${path}`); return h.slice(i, h.indexOf(to, i)); };
  const links = (s) => [...s.matchAll(/href="([^"]*\/devlog\/[^"]*)"/g)].map((m) => m[1].replace(/\/$/, ''));
  const strip = (path) => links(part(path, 'class="st-car-track', '</section>'));
  const tree = (path) => links([...html(path).matchAll(/<ul class="st-archive-posts">.*?<\/ul>/gs)].join(''));

  test('the default language lists what the Site lists', () => {
    assert.deepEqual(strip(''), ['/devlog/kept', '/devlog/both', '/devlog/diary']);
  });
  test('a card leads to the translation only when the translation is listed', () => {
    assert.deepEqual(strip('zh-tw'), ['/devlog/kept', '/zh-tw/devlog/both', '/devlog/diary']);
    assert.ok(existsSync(join(outDir, 'zh-tw/devlog/kept/index.html')), 'the unlisted translation keeps its page');
  });
  test('a link the author wrote still leads to the unlisted translation', () => {
    assert.match(html('zh-tw'), /<a href="\/zh-tw\/devlog\/kept"[^>]*>the kept post<\/a>/);
  });
  test("a language's own setting: what the Site keeps out is there only as a translation that the language lists", () => {
    assert.deepEqual(links(html('ja-jp/devlog')).filter((h) => /hidden/.test(h)).slice(0, 1), ['/ja-jp/devlog/hidden']);
    assert.deepEqual(strip('ja-jp'), ['/devlog/kept', '/ja-jp/devlog/both', '/ja-jp/devlog/hidden']);
    assert.deepEqual(tree('ja-jp'), ['/devlog/kept', '/devlog/both']);
    assert.deepEqual(tree(''), ['/devlog/kept', '/devlog/both', '/devlog/diary']);
  });
  // A Site without `_site.md`: its home page is where its settings are.
  const own = 'packages: blog\nsidebar-archive: true\n';
  outDir = await build('home-only', {
    'home.md': home('en').replace('lang: en\n', `lang: en\n${own}blog-unlisted-categories: archive\n`),
    'about.md': home('en').replace('lang: en\n', `lang: en\n${own}`).replace('sitetile-page: x', 'sitetile-page: about'),
    'posts/kept.md': files['posts/kept.md'], 'posts/hidden.md': files['posts/hidden.md'],
  });
  test('without `_site.md`, every page lists what the blog itself lists', () => {
    for (const path of ['', 'about']) assert.deepEqual([strip(path), tree(path)], [['/devlog/kept'], ['/devlog/kept']]);
  });
}

console.log(`${process.exitCode ? '✗' : '✓'} unlisted-language-pages: ${passed} passed`);
