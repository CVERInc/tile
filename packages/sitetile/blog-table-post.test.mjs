// A post with a table, built through the normal build path (IR in, HTML out), so the table
// wrapping is checked where a reader meets it: in the page PostArticle renders.
//   run: node packages/sitetile/blog-table-post.test.mjs   (globbed into scripts/test.sh)
//   refresh the golden (only when a post's article markup is MEANT to change):
//     BLOG_TABLE_POST_GOLDEN=write node packages/sitetile/blog-table-post.test.mjs
//
// blog-tables.test.mjs drives the helper directly. This file is what turns red when PostArticle
// stops calling it: every body table sits in a named, focusable scroll container, and the built
// article of the fixture post equals the golden byte for byte.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const GOLDEN = join(HERE, 'fixtures', 'blog-table-post', 'devlog__table-post__article.html');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const TABLE = (rows) => ['| Name | Width |', '| --- | --- |', ...rows.map(([a, b]) => `| ${a} | ${b} |`)].join('\n');
const DEPTH = 5000;
const FILES = {
  '_site.md': '---\nbrand: Table Test\nlang: en\npackages: blog\nblog-title: Field Notes\n---\n',
  'home.md': '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nBody.\n',
  // A table before any heading (named by the post title), then one under `# Specs`, which follows
  // `## Intro`: the nearest preceding heading names it, whatever its level.
  'posts/table-post.md': '---\ntitle: A post with tables\ndate: 2026-03-12\n---\n'
    + `Before the first table.\n\n${TABLE([['Small', '100']])}\n\n## Intro\n\nBetween.\n\n# Specs\n\n`
    + `${TABLE([['Large', '1000'], ['Larger', '2000']])}\n\nAfter the tables.\n`,
  // Inline nesting far deeper than a call stack allows, in a post that also has a table.
  'posts/deep-post.md': '---\ntitle: A deep post\ndate: 2026-03-03\n---\n'
    + `Start ${'<small>'.repeat(DEPTH)}visible${'</small>'.repeat(DEPTH)} end.\n\n${TABLE([['Small', '100']])}\n`,
};
const article = (html) => (html.match(/<article class="bl-post h-entry">[\s\S]*?<\/article>/) || [])[0];
const REGION = /<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="([^"]+)"><table[ >]/g;
const sameBytes = (got, want, what) => {
  if (got === want) return;
  let i = 0; while (i < got.length && got[i] === want[i]) i++;
  assert.fail(`${what}: first difference at char ${i}:\n    want: ${JSON.stringify(want.slice(Math.max(0, i - 80), i + 80))}\n    got:  ${JSON.stringify(got.slice(Math.max(0, i - 80), i + 80))}`);
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-table-post END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-table-post-'));
  const irDir = join(work, 'ir');
  const outDir = join(work, 'out');
  for (const [rel, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
  const page = (slug) => {
    assert.equal(r.status, 0, `the build failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    const file = join(outDir, 'devlog', slug, 'index.html');
    assert.ok(existsSync(file), `devlog/${slug}/index.html was not written`);
    const found = article(readFileSync(file, 'utf8'));
    assert.ok(found, `devlog/${slug}/index.html has no <article class="bl-post h-entry">`);
    return found;
  };

  if (process.env.BLOG_TABLE_POST_GOLDEN === 'write') {
    mkdirSync(dirname(GOLDEN), { recursive: true });
    writeFileSync(GOLDEN, page('table-post'));
    console.log(`  · wrote the golden article to ${GOLDEN}`);
  }

  await test('every table of a built post sits in its own named, focusable scroll container', () => {
    const html = page('table-post');
    assert.equal((html.match(/<table[ >]/g) || []).length, 2, 'the fixture post renders two tables');
    const regions = [...html.matchAll(REGION)].map((m) => m[1]);
    assert.equal(regions.length, 2, 'each table is the first child of a scroll container');
    assert.equal((html.match(/<\/table><\/div>/g) || []).length, 2, 'each container closes straight after its table');
    for (const id of regions) assert.equal(html.split(` id="${id}"`).length, 2, `exactly one element carries id="${id}"`);
  });
  await test('a table before any heading is named by the post title; a later one by the nearest heading before it', () => {
    const html = page('table-post');
    const [first, second] = [...html.matchAll(REGION)].map((m) => m[1]);
    assert.match(html, new RegExp(`<h1 class="p-name" id="${first}">A post with tables</h1>`));
    assert.match(html, new RegExp(`<h1 id="${second}">Specs</h1>`), '`# Specs` names the table under it, not the earlier `## Intro`');
    assert.doesNotMatch(html, /<h2[^>]* id=/, '`## Intro` names no table');
  });
  await test('the built article of the table post is byte-identical to the golden', () => {
    sameBytes(page('table-post'), readFileSync(GOLDEN, 'utf8'), 'devlog/table-post');
  });
  await test(`a post with a table and ${DEPTH} levels of inline nesting builds, and its table is wrapped`, () => {
    const html = page('deep-post');
    assert.equal([...html.matchAll(REGION)].length, 1);
    assert.match(html, /visible/);
  });
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nblog-table-post: ${passed} passed`);
