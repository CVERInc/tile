// A blog at the root keeps every title. Elsewhere the list can take both fields from its page.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const page = (...keys) => `---\nsitetile-page: x\n${keys.map((k) => k + '\n').join('')}---\n\n## Section\n%% sitetile: prose %%\nDisplaced body.\n`;
const post = (n) => `---\ntitle: Post ${n}\npubDate: 2026-01-0${n}\ntags: [notes]\n---\nText ${n}.\n`;
const site = (blogPath, files, extra = '') => ({
  '_site.md': `---\ntitle: Site title\nlocales: en-US, zh-TW\npackages: blog\nblog-path: ${blogPath}\nblog-page-size: 1\nblog-tag-routes: true\n${extra}---\n`,
  'home.md': page('title: Home title', 'description: Home description.'),
  'zh-tw.md': page('title: Translated home', 'description: Translated home description.'),
  'posts/a.md': post(1), 'posts/b.md': post(2), 'posts/zh-tw/a.md': post(1), 'posts/zh-tw/b.md': post(2),
  ...files,
});

// Author text that would break out of a <title>, an attribute or a JSON-LD block if anything but the
// ordinary page's own escaping stood between it and the page.
const HOSTILE_TITLE = `Notes & "quotes" </title><b>'x'</b>`;
const HOSTILE_DESCRIPTION = `A & B <script>"c"</script> ${'long line, '.repeat(400)}end`;
const HOSTILE = [`title: ${HOSTILE_TITLE}`, `description: ${HOSTILE_DESCRIPTION}`];
const SITES = {
  // `about` carries the very same two lines, so the ordinary page is the control for the escaping. The
  // other keys of blog.md are the ones the index has never read, and still does not.
  authored: site('/blog', {
    'about.md': page(...HOSTILE),
    'blog.md': page(...HOSTILE, 'noindex: false', 'share-title: Not this', 'share-image: /not-this.png', 'blog-title: Not this'),
    'zh-tw/blog.md': page('title: Translated list', 'description: Translated description.'),
  }),
  partial: site('/blog/', {
    'blog.md': page('description: Listing description.'),
    'zh-tw/blog.md': page('title: "Translated list"'),
  }, 'description: Site description.\n'),
  excluded: site('/blog', {
    'blog.md': page('title: Hidden', 'description: Hidden description.', 'noindex: true'),
    'zh-tw/blog.md': page('title: Untitled site', 'description: Listing description.'),
  }, 'description: Site description.\n'),
  legacy: {
    'home.md': page('title: Site title', 'packages: blog', 'blog-path: /news', 'lang: ar'),
    'news.md': page('title: |\n  \u0623\u062e\u0628\u0627\u0631', 'description: |\n  \u0623\u062e\u0628\u0627\u0631\n  \u0648\u0645\u0642\u0627\u0644\u0627\u062a'),
    'posts/a.md': post(1),
  },
  // Nothing is written at /home: home.md is the page at `/`, whatever its file is called.
  bare: site('/home', {}),
  root: site('/', {}),
  quiet: site('/', { 'home.md': '---\nsitetile-page: x\ntitle: Home title\n---\n' }),
  description: site('/', { 'home.md': '---\nsitetile-page: x\ndescription: Home description.\n---\n' }),
};

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · blog-index-authored-head SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-index-head-'));
  const logs = {};
  const build = (name) => {
    for (const [rel, body] of Object.entries(SITES[name])) {
      const file = join(work, name, 'ir', rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    }
    const out = join(work, name, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), join(work, name, 'ir'), out, '--site-url', 'https://example.com', '--engine', ENGINE],
      { encoding: 'utf8', env: { ...process.env, SITETILE_AGENT_ARTIFACTS: '1' } });
    assert.equal(r.status, 0, `astro build failed for the ${name} fixture:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    logs[name] = r.stdout + r.stderr;
    return (rel) => readFileSync(join(out, rel), 'utf8');
  };
  const read = Object.fromEntries(Object.keys(SITES).map((name) => [name, build(name)]));

  // The title and the description, from every place a head says them. JSON-LD is parsed, so its value is
  // the author's own text; the tags are compared as printed. (Its `name` is the site's, on every page.)
  const headOf = (html) => {
    const one = (re) => html.match(re)?.[1] ?? null;
    const ld = JSON.parse(one(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/));
    return {
      title: one(/<title>([^<]*)<\/title>/),
      ogTitle: one(/<meta property="og:title" content="([^"]*)"/),
      twitterTitle: one(/<meta name="twitter:title" content="([^"]*)"/),
      description: one(/<meta name="description" content="([^"]*)"/),
      ogDescription: one(/<meta property="og:description" content="([^"]*)"/),
      twitterDescription: one(/<meta name="twitter:description" content="([^"]*)"/),
      ldSite: ld.name,
      ldDescription: ld.description ?? null,
    };
  };
  const decoded = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const head = (title, description) => ({
    title, ogTitle: title, twitterTitle: title, description, ogDescription: description, twitterDescription: description, ldSite: 'Site title', ldDescription: description,
  });
  const indexAt = (name, rel) => {
    const html = read[name](join(rel, 'index.html'));
    assert.ok(html.includes('class="bl-index"'), `${name}: /${rel} is the generated index`);
    return headOf(html);
  };
  const twinTitle = (name, rel) => JSON.parse(read[name](join(rel, 'index.md')).match(/^title: (.*)$/m)[1]);

  test('🔴 authored title and description head the index, each language its own', () => {
    assert.equal(indexAt('authored', 'blog').ldDescription, HOSTILE_DESCRIPTION);
    assert.deepEqual(indexAt('authored', 'zh-tw/blog'), head('Translated list', 'Translated description.'));
  });
  test('🔴 author text is escaped exactly as on an ordinary page', () => {
    const about = headOf(read.authored('about/index.html'));
    assert.equal(about.ldDescription, HOSTILE_DESCRIPTION, 'control: the ordinary page carries the whole line');
    assert.equal(decoded(about.title), HOSTILE_TITLE, 'control: and the whole title, inside its element');
    assert.equal(decoded(about.ogDescription), HOSTILE_DESCRIPTION, 'control: and the whole line, inside its attribute');
    assert.deepEqual(indexAt('authored', 'blog'), about);
  });
  test('🔴 the pager pages of an index carry the same authored head, and their own canonical', () => {
    assert.deepEqual(indexAt('authored', 'blog/page/2'), indexAt('authored', 'blog'));
    assert.deepEqual(indexAt('authored', 'zh-tw/blog/page/2'), head('Translated list', 'Translated description.'));
    assert.ok(read.authored('blog/page/2/index.html').includes('<link rel="canonical" href="https://example.com/blog/page/2/">'));
  });
  test('a trailing slash preserves the match and each missing key keeps its site fallback', () => {
    for (const suffix of ['', '/page/2']) {
      assert.deepEqual(indexAt('partial', 'blog' + suffix), head('Blog — Site title', 'Listing description.'));
      assert.deepEqual(indexAt('partial', 'zh-tw/blog' + suffix), head('Translated list', 'Site description.'));
    }
  });
  test('a noindex page contributes neither key to the list', () => {
    for (const rel of ['blog', 'blog/page/2']) {
      assert.deepEqual(indexAt('excluded', rel), head('Blog — Site title', 'Site description.'));
      assert.doesNotMatch(read.excluded(rel + '/index.html'), /<meta name="robots"/);
    }
  });
  test('a placeholder leaves the generated title and allows the description', () => {
    for (const rel of ['zh-tw/blog', 'zh-tw/blog/page/2']) {
      assert.deepEqual(indexAt('excluded', rel), head('Blog — Site title', 'Listing description.'));
    }
  });
  test('without _site.md the list accepts right-to-left block scalars', () => {
    assert.deepEqual(indexAt('legacy', 'news'), head('\u0623\u062e\u0628\u0627\u0631', '\u0623\u062e\u0628\u0627\u0631\n\u0648\u0645\u0642\u0627\u0644\u0627\u062a'));
  });
  test('a root blog keeps the original title of each page in both languages', () => {
    assert.deepEqual(indexAt('root', ''), head('Site title', 'Home description.'));
    assert.deepEqual(indexAt('root', 'page/2'), head('Blog — Site title', 'Home description.'));
    for (const rel of ['zh-tw', 'zh-tw/page/2']) {
      assert.deepEqual(indexAt('root', rel), head('Blog — Site title', 'Translated home description.'));
    }
  });
  test('the fallback footer prints the list title', () => {
    const footer = (html) => html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1];
    assert.match(footer(read.partial('zh-tw/blog/index.html')), /<p>Translated list<\/p>/);
    assert.match(footer(read.root('index.html')), /<p>Site title<\/p>/);
  });
  test('the build explains which fields the list uses from each displaced file', () => {
    assert.ok(logs.authored.includes('content/blog.md is not published as a separate page. The blog list uses its title and description but omits its body.'));
    assert.ok(logs.root.includes('content/home.md is not published as a separate page. The blog list uses its description and shows home sections below the list.'));
    assert.ok(logs.root.includes('content/zh-tw.md is not published as a separate page. The blog list uses its description but omits its body.'));
    assert.ok(logs.excluded.includes('content/blog.md is not published as a separate page. The blog list ignores its title, description and body because it sets noindex.'));
    assert.doesNotMatch(logs.authored + logs.root, /Give one of them another path/);
  });
  test('🔴 no page at the address: generated title, no description (home.md is not the page at /home)', () => {
    for (const rel of ['home', 'home/page/2', 'zh-tw/home']) assert.deepEqual(indexAt('bare', rel), head('Blog — Site title', null), rel);
    assert.deepEqual(headOf(read.bare('index.html')), head('Home title', 'Home description.'), 'control: / is home.md');
  });
  test('the page\'s other keys still say nothing about the index', () => {
    const html = read.authored('blog/index.html');
    assert.ok(!html.includes('<meta name="robots"'), 'noindex:');
    assert.ok(read.authored('sitemap.xml').includes('<loc>https://example.com/blog/</loc>'), 'listed in the sitemap');
    assert.ok(!html.includes('not-this.png') && !html.includes('Not this'), 'share-title:, share-image:, blog-title:');
    assert.ok(!html.includes('Displaced body.'), 'its body');
    assert.match(html, /<h1 class="p-name">Blog<\/h1>/);
  });
  test('tag archives and the feed keep their own title and description', () => {
    assert.deepEqual(headOf(read.authored('tag/notes/index.html')), head('notes — Site title', null));
    const channel = read.authored('rss.xml').split('<item>')[0];
    assert.ok(channel.includes('<title>Site title</title>') && !channel.includes('long line'), 'the feed channel is the site\'s');
  });
  test('a home without a description or sections needs no warning', () => {
    assert.doesNotMatch(logs.quiet, /content\/home\.md is not published/);
  });
  test('a description alone does not imply home sections', () => {
    assert.ok(logs.description.includes('content/home.md is not published as a separate page. The blog list uses its description.'));
    assert.doesNotMatch(logs.description, /shows home sections/);
  });
  test('the translated home keeps its own Markdown title, heading and catalog label', () => {
    assert.equal(twinTitle('root', 'zh-tw'), 'Translated home');
    assert.match(read.root('zh-tw/index.md'), /^# Translated home$/m);
    assert.ok(read.root('llms.txt').includes('- [Translated home](/zh-tw/): Translated home description.'));
  });
  test('root list twins keep their original titles and headings in both languages', () => {
    assert.equal(twinTitle('root', ''), 'Site title');
    for (const rel of ['page/2', 'zh-tw/page/2']) {
      assert.equal(twinTitle('root', rel), 'Blog');
      assert.match(read.root(rel + '/index.md'), /^# Blog$/m);
    }
  });
  test('a list without an authored title keeps the content twin and the pager heading', () => {
    assert.equal(twinTitle('partial', 'blog'), '');
    assert.equal(twinTitle('partial', 'blog/page/2'), 'Blog');
    assert.equal(twinTitle('excluded', 'zh-tw/blog'), 'Untitled site');
    assert.equal(twinTitle('excluded', 'zh-tw/blog/page/2'), 'Blog');
    assert.equal(twinTitle('bare', 'home/page/2'), 'Blog');
  });
  test('generated twins follow an authored title and keep the visible heading', () => {
    for (const suffix of ['', '/page/2']) {
      assert.equal(twinTitle('authored', 'blog' + suffix), HOSTILE_TITLE);
      assert.equal(twinTitle('partial', 'zh-tw/blog' + suffix), 'Translated list');
    }
    assert.match(read.authored('blog/page/2/index.md'), /^# Blog$/m);
  });
}
console.log(`\n${process.exitCode ? '❌' : '✅'} blog-index-authored-head: ${passed} passed`);
