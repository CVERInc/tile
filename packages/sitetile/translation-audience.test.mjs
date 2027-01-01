// A translation of a post has the audience of that post, and is out of the lists when that post is,
// whatever its file name, slug or address.
//   run: node packages/sitetile/translation-audience.test.mjs   (globbed into scripts/test.sh)
//
// For the audience, one Site built twice. The only difference is `visibility: private` on the default-language posts;
// no translation says anything itself. The files that carry a translation's text in the public build
// are the list of outputs that can carry it, so nobody has to keep that list by hand: in the other
// build each of them is read again, and only the post's own page may still hold the text.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// How the two files of one post can be named: [name, default-language file, its keys, translation, its keys, the translation's path].
const PAIRS = [
  ['same', 'same', '', 'same', '', '/zh-tw/devlog/same'],
  ['own-slug', 'own-slug', 'slug: long-own-slug\n', 'own-slug', '', '/zh-tw/devlog/own-slug'],
  ['new-slug', 'new-slug', '', 'new-slug', 'slug: di-er-pian\n', '/zh-tw/devlog/di-er-pian'],
  ['named-by-slug', 'kept', 'slug: named-by-slug\n', 'named-by-slug', 'slug: di-san-pian\n', '/zh-tw/devlog/di-san-pian'],
  ['slug-by-name', 'slug-by-name', 'slug: long-slug-by-name\n', 'di-si-pian', 'slug: slug-by-name\n', '/zh-tw/devlog/slug-by-name'],
  ['address', 'address', 'permalink: /guide/address\n', 'di-wu-pian', 'permalink: /zh-tw/guide/address/\n', '/zh-tw/guide/address'],
  ['address-case', 'address-case', 'permalink: /guide/address-case\n', 'di-qi-pian', 'permalink: /zh-TW/guide/address-case\n', '/zh-TW/guide/address-case'],
  ['both-prefixed', 'both-prefixed', 'permalink: /en/guide/both-prefixed\n', 'di-ba-pian', 'permalink: /zh-tw/guide/both-prefixed\n', '/zh-tw/guide/both-prefixed'],
  // a slug too long for a folder's name: the address is the file's name, and the slug is still shared
  ['long-slug', 'long-slug', `slug: ${'長'.repeat(90)}\n`, 'di-jiu-pian', `slug: ${'長'.repeat(90)}\n`, '/zh-tw/devlog/di-jiu-pian'],
  ['letter-case', 'letter-case', '', 'Letter-Case', '', '/zh-tw/devlog/Letter-Case'],
  ['accents', 'caf\u00e9', '', 'cafe\u0301', 'slug: di-liu-pian\n', '/zh-tw/devlog/di-liu-pian'],
];
const words = (name) => [`TEASER-${name}-ZH`, `BODYTEXT-${name}-ZH`];

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · translation-audience SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'translation-audience-'));
  const page = (title, extra = '') => `---\nsitetile-page: x\ntitle: ${title}\n${extra}---\n\n## ${title}\n%% sitetile: prose %%\n\nA fixture page.\n`;
  // Odd rows have no description, so the excerpt is what every list and feed falls back to.
  const post = (title, n, extra, [teaser, body], categories = 'press') => `---\ntitle: ${title}\ndate: 2026-05-${String(n + 1).padStart(2, '0')}\ntags: [notes]\n${categories ? `categories: [${categories}]\n` : ''}author: Ada\n${extra}${n % 2 ? '' : `description: ${teaser}\n`}---\n\n${body} is the first line.\n`;
  // `categories`: the posts' own, and whether their translations say the same or nothing.
  const site = (mark, categories = 'press', translated = categories) => ({
    '_site.md': ['---', 'title: Example', 'locales: en, zh-TW', 'packages: lingo, blog', 'blog-tag-routes: true', 'blog-category-routes: true',
      'blog-author-routes: true', 'blog-label-routes: true', 'blog-page-size: 3', 'blog-sidebar: true', 'blog-post-sidebar: true', 'blog-related: 3',
      'blog-search: true', 'blog-search-body: true', 'blog-search-excerpt-chars: 300', 'blog-excerpt-chars: 300', 'blog-unlisted-categories: archive', '---', ''].join('\n'),
    'home.md': page('Example', 'lang: en\n'),
    'zh-tw/home.md': page('範例', 'lang: zh-TW\n'),
    'posts/open.md': post('Open', 20, 'slug: long-open\n', ['TEASER-open', 'BODYTEXT-open']),
    'posts/zh-tw/open.md': post('公開', 20, '', words('open')),
    ...Object.fromEntries(PAIRS.flatMap(([name, file, keys, zhFile, zhKeys], n) => [
      [`posts/${file}.md`, post(`En ${name}`, n, keys + mark, [`TEASER-${name}-EN`, `BODYTEXT-${name}-EN`], categories)],
      [`posts/zh-tw/${zhFile}.md`, post(`Zh ${name}`, n, zhKeys, words(name), translated)],
    ])),
  });
  // A process for each build: the renderer reads the agent switch from its environment.
  const build = (name, files) => {
    const irDir = join(work, name, 'ir'), outDir = join(work, name, 'out');
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const script = `const { buildSite } = await import(${JSON.stringify(new URL('../build/index.mjs', import.meta.url).href)});
      process.exitCode = (await buildSite(${JSON.stringify({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://example.com' })})).code;`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SITETILE_AGENT_ARTIFACTS: '1' } });
    assert.equal(child.status, 0, `${child.stdout || ''}\n${child.stderr || ''}`.slice(-2000));
    const files_ = readdirSync(outDir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
      .map((d) => relative(outDir, join(d.parentPath, d.name)).split('\\').join('/')).sort();
    const text = new Map(files_.map((rel) => [rel, readFileSync(join(outDir, rel), 'utf8')]));
    return { log: `${child.stdout}\n${child.stderr}`, text, holding: (list) => files_.filter((rel) => list.some((w) => text.get(rel).includes(w))) };
  };
  const shared = build('shared', site('')), members = build('members', site('visibility: private\n'));
  const own = (path) => `${path.slice(1)}/index.html`;
  const verdict = (b) => JSON.parse(b.text.get('reef-verdict.json') || '{"paths":[]}').paths;

  test('a public translation is in every output that carries post text', () => {
    const seen = new Set(PAIRS.flatMap(([name]) => shared.holding(words(name))));
    for (const rel of ['zh-tw/rss.xml', 'llms.txt', 'llms-full.txt', 'zh-tw/devlog/index.html', 'zh-tw/devlog/page/2/index.html',
      'zh-tw/devlog/same/index.html', 'zh-tw/devlog/same/index.md']) assert.ok(seen.has(rel), `${rel} not in:\n${[...seen].join('\n')}`);
    assert.deepEqual(verdict(shared), []);
  });
  for (const [name, , , , , path] of PAIRS) {
    test(`${name}: the translation's text is on its own page only, and that page has the post's audience`, () => {
      assert.ok(shared.holding(words(name)).length > 1, 'the public build carries it elsewhere too');
      assert.deepEqual(members.holding(words(name)), [own(path)]);
      assert.ok(verdict(members).map((p) => p.replace(/\/$/, '')).includes(path), `${path} not in ${verdict(members).join(' ')}`);
    });
  }
  test('a translation of a post for everyone stays for everyone, with the same files', () => {
    assert.deepEqual(members.holding(words('open')), shared.holding(words('open')).filter((rel) => members.text.has(rel)));
    assert.ok(members.holding(words('open')).includes('zh-tw/rss.xml'));
    assert.ok(!verdict(members).some((p) => /open/.test(p)));
  });
  test('a translation that matches a members-only post and a public one is members-only, and the build log names it', () => {
    const names = '/zh-tw/devlog/open-letter matches two posts, /devlog/members-letter (private) and /devlog/open-letter.';
    const both = build('both', {
      '_site.md': site('')['_site.md'], 'home.md': page('Example', 'lang: en\n'),
      'posts/post.md': post('En letter', 1, 'slug: members-letter\nvisibility: private\n', ['TEASER-a', 'BODYTEXT-a']),
      'posts/post-1.md': post('En open letter', 2, 'slug: open-letter\n', ['TEASER-b', 'BODYTEXT-b']),
      'posts/zh-tw/post.md': post('Zh both', 2, 'slug: open-letter\n', words('both')),
    });
    assert.deepEqual(both.holding(words('both')), ['zh-tw/devlog/open-letter/index.html']);
    assert.equal(both.log.split(names).length - 1, 1, both.log.slice(-1500));
    for (const b of [shared, members]) assert.ok(!b.log.includes('matches two posts'), 'a translation with one post is not named');
  });
  test('the posts themselves are still listed, in the feed and in the sitemap', () => {
    for (const [name] of PAIRS) for (const rel of ['zh-tw/rss.xml', 'llms.txt']) assert.ok(members.text.get(rel).includes(`Zh ${name}`), `${name} in ${rel}`);
    assert.equal(members.text.get('sitemap.xml'), shared.text.get('sitemap.xml'));
  });
  // The same pairs, for a post kept out of the lists: its page stays, and nothing else names it.
  const listed = build('listed', site('', 'press', '')), unlisted = build('unlisted', {
    ...site('', 'archive', ''),
    'posts/stated.md': post('En stated', 21, 'slug: long-stated\n', ['TEASER-s', 'BODYTEXT-s'], 'archive'),
    'posts/zh-tw/stated.md': post('Zh stated', 21, '', words('stated'), 'press'),
    'posts/two.md': post('En two', 22, 'slug: long-two\n', ['TEASER-t', 'BODYTEXT-t'], 'archive'),
    'posts/two-b.md': post('En two b', 23, 'slug: two-b-long\npermalink: /guide/two\n', ['TEASER-u', 'BODYTEXT-u']),
    'posts/zh-tw/two.md': post('Zh two', 22, 'permalink: /zh-tw/guide/two\n', words('two'), ''),
  });
  // Every file with the post's words, its title or its address, except the page at the same address in
  // the other language: a post's page always links its translation.
  const naming = (b, name, path) => [...b.text.keys()].filter((rel) => rel !== own(path.replace(/^\/zh-tw/i, ''))
    && (b.holding([`Zh ${name}<`, `Zh ${name}"`, ...words(name)]).includes(rel) || new RegExp(`${path}(?![\\w-])`).test(b.text.get(rel))));
  for (const [name, , , , , path] of PAIRS) {
    test(`${name}: a translation of an unlisted post keeps its page and nothing else names it`, () => {
      const before = naming(listed, name, path);
      for (const rel of [own(path), 'sitemap.xml', 'zh-tw/rss.xml', 'llms.txt', 'llms-full.txt']) assert.ok(before.includes(rel), `${rel} not in ${before.join(' ')}`);
      assert.deepEqual(naming(unlisted, name, path), [own(path)]);
    });
  }
  test('a translation with categories of its own, and one of a listed post, are listed', () => {
    for (const [name, path] of [['stated', '/zh-tw/devlog/stated'], ['open', '/zh-tw/devlog/open']]) {
      for (const rel of ['sitemap.xml', 'zh-tw/rss.xml', 'llms.txt', 'zh-tw/devlog/index.html']) assert.ok(naming(unlisted, name, path).includes(rel), `${name} in ${rel}`);
    }
  });
  test('a translation that matches an unlisted post and a listed one is unlisted, and the build log names it', () => {
    assert.deepEqual(naming(unlisted, 'two', '/zh-tw/guide/two'), [own('/zh-tw/guide/two')]);
    const names = '/zh-tw/guide/two matches two posts, /devlog/long-two (unlisted) and /guide/two.';
    assert.equal(unlisted.log.split(names).length - 1, 1, unlisted.log.slice(-1500));
    assert.equal(unlisted.log.split('matches two posts').length - 1, 1, 'a translation with one post is not named');
    assert.ok(!listed.log.includes('matches two posts'));
  });
  if (process.env.SHOW_OUTPUTS) console.log([...new Set(PAIRS.flatMap(([name]) => shared.holding(words(name))))].join('\n'));
}

console.log(`${process.exitCode ? '✗' : '✓'} translation-audience: ${passed} passed`);
