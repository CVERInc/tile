// `rel-me:` in content/_site.md: the profiles elsewhere that belong to the site's owner, as
// <link rel="me"> in the head of each language's home page and nowhere else.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { relMeOf, relMeWarning } from './rel-me.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));

test('whole https addresses are read in order, each once, as they are written', () => {
  assert.deepEqual(relMeOf(' https://social.example/@Name ; https://code.example/name;https://social.example/@Name ;; '),
    { addresses: ['https://social.example/@Name', 'https://code.example/name'], skipped: [] });
  for (const none of [undefined, null, '', '  ', ' ; ', true, 7, ['https://social.example/@name']]) {
    assert.deepEqual(relMeOf(none), { addresses: [], skipped: [] });
  }
});

test('anything that is not a whole https address on another site is skipped and reported', () => {
  const refused = ['http://social.example/@name', '/about', '//social.example/@name', 'social.example/@name', '@name@social.example',
    'mailto:name@social.example', 'javascript:alert(1)', 'data:text/html,x', 'https:/social.example/@name', 'https://',
    'https://name:word@social.example/', 'https://social.example/a https://code.example/b', 'https://social.example/"><script>',
    'GitHub=https://code.example/name', 'https://site.example', 'https://SITE.example/about'];
  const ok = 'https://social.example/@name';
  assert.deepEqual(relMeOf([...refused, ok].join(' ; '), 'https://site.example/'), { addresses: [ok], skipped: refused });
  // the build may not know the site's own address
  assert.deepEqual(relMeOf('https://site.example/about').addresses, ['https://site.example/about']);
});

if (!existsSync(join(ENGINE, 'packages/sitetile/astro/node_modules/astro'))) {
  test('built pages (renderer toolchain not installed)', { skip: true }, () => {});
} else {
  const page = (title, extra = '') => `---\nsitetile-page: x\ntitle: ${title}\n${extra}---\n\n## ${title}\n%% sitetile: prose %%\n\nA fixture page.\n`;
  const post = (title) => `---\ntitle: ${title}\ndate: 2026-05-01\ntags: [notes]\n---\n\nA fixture post.\n`;
  const site = (line, extra = {}) => ({
    '_site.md': ['---', 'title: Example', 'locales: en, zh-TW, ja-JP', 'packages: lingo, blog', 'blog-tag-routes: true',
      'footer-social: Code=https://code.example/name ; Shop=https://shop.example', ...(line ? [line] : []), '---', ''].join('\n'),
    'home.md': page('Example', 'lang: en\n'),
    'about.md': page('About', 'lang: en\n'),
    'en.md': page('English', 'lang: en\n'), // the home page in English is /, not this one
    'zh-tw/home.md': page('範例'), // no `lang:`: the address says which home page it is
    'zh-tw/about.md': page('關於', 'lang: zh-TW\n'),
    'ja-jp/_site.md': '---\nnav: ホーム /ja-jp\n---\n',
    'ja-jp/home.md': page('例', 'lang: ja-JP\n'),
    'posts/one.md': post('One'),
    'posts/zh-tw/one.md': post('一'),
    ...extra,
  });
  const work = mkdtempSync(join(tmpdir(), 'rel-me-'));
  const build = (name, files) => {
    const irDir = join(work, name, 'ir'), outDir = join(work, name, 'out');
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://site.example', '--engine', ENGINE],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const log = `${r.stdout || ''}\n${r.stderr || ''}`;
    assert.equal(r.status, 0, log.slice(-3000));
    const html = new Map(readdirSync(outDir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.html'))
      .map((d) => join(d.parentPath, d.name)).map((p) => [relative(outDir, p).split('\\').join('/'), readFileSync(p, 'utf8')]));
    return { html, log };
  };
  const LINKS = '<link rel="me" href="https://social.example/@name"><link rel="me" href="https://code.example/name">';
  const HOMES = ['index.html', 'ja-jp/index.html', 'zh-tw/index.html'];
  const naming = (built) => [...built.html].filter(([, h]) => /\brel="?me\b/.test(h)).map(([rel]) => rel).sort();

  test('the home page of every language names the profiles; every other page is the page it was', () => {
    const before = build('before', site(''));
    const after = build('after', site('rel-me: https://social.example/@name ; https://code.example/name ; http://old.example/name'));
    assert.deepEqual(naming(before), []);
    assert.deepEqual(naming(after), HOMES);
    assert.ok(after.html.size > 8 && after.html.has('404.html') && after.html.has('zh-tw/about/index.html'), [...after.html.keys()].join(' '));
    assert.deepEqual([...after.html.keys()], [...before.html.keys()]);
    for (const [rel, html] of after.html) {
      assert.equal(html.split(LINKS).length - 1, HOMES.includes(rel) ? 1 : 0, rel);
      assert.equal(html.replace(LINKS, ''), before.html.get(rel), `${rel} changed beyond the links`);
    }
    assert.equal(after.log.split(relMeWarning('http://old.example/name')).length - 1, 1, 'the skipped address is named once');
  });

  test('only content/_site.md is read: a page or a locale folder cannot name a profile', () => {
    const theirs = 'rel-me: https://elsewhere.example/@other\n';
    const files = {
      'home.md': page('Example', `lang: en\n${theirs}`), 'about.md': page('About', `lang: en\n${theirs}`),
      'zh-tw/home.md': page('範例', `lang: zh-TW\n${theirs}`), 'ja-jp/_site.md': `---\nnav: ホーム /ja-jp\n${theirs}---\n`,
    };
    const unset = build('unset', site('', files));
    assert.deepEqual(naming(unset), []);
    const set = build('set', site('rel-me: https://social.example/@name', files));
    assert.deepEqual(naming(set), HOMES);
    for (const [rel, html] of set.html) assert.ok(!html.includes('elsewhere.example'), rel);
  });

  test('a blog at the root: its first page is the home page', () => {
    const files = site('rel-me: https://social.example/@name');
    delete files['home.md'];
    files['_site.md'] = files['_site.md'].replace('blog-tag-routes: true', 'blog-tag-routes: true\nblog-path: /\nblog-page-size: 1');
    files['posts/two.md'] = post('Two');
    assert.deepEqual(naming(build('root-blog', files)).filter((rel) => !rel.startsWith('ja-jp/')), ['index.html', 'zh-tw/index.html']);
  });
}
