// A blog's pages carry the microformats2 classes another site or a feed reader looks for.
//   run: node packages/sitetile/microformats.test.mjs   (globbed into scripts/test.sh)
//
// One built site, read with an HTML parser. The classes sit on elements the pages already had.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · microformats SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const { parse } = createRequire(join(ASTRO, 'package.json'))('parse5');
  const work = mkdtempSync(join(tmpdir(), 'microformats-'));
  const irDir = join(work, 'ir'), outDir = join(work, 'out');
  const post = (title, n, extra = '') => `---\ntitle: ${title}\ndate: 2026-05-0${n}\ntags: [notes]\n${extra}---\n\nBody of ${title}.\n`;
  for (const [rel, body] of Object.entries({
    '_site.md': '---\ntitle: Example\npackages: blog\nblog-title: Field notes\nblog-tag-routes: true\nblog-label-routes: true\nblog-author: Ada\n---\n',
    'home.md': '---\nsitetile-page: home\ntitle: Example\n---\n\n## Hello\n%% sitetile: prose %%\n\nA fixture page.\n',
    'posts/one.md': post('One', 1, 'description: About one.\n') + '\n![](/img/one.png)\n',
    'posts/two.md': post('Two', 2, 'visibility: private\ndescription: HIDDEN\n'),
  })) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  assert.equal((await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://example.com' })).code, 0, 'the fixture did not build');

  const attr = (el, name) => (el.attrs || []).find((a) => a.name === name)?.value;
  const all = (node, cls) => (node.childNodes || []).flatMap((n) => [
    ...((attr(n, 'class') || '').split(/\s+/).includes(cls) ? [n] : []), ...all(n, cls)]);
  const text = (node) => (node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('')).trim();
  const page = (rel) => parse(readFileSync(join(outDir, rel), 'utf8'));
  const only = (node, cls) => { const found = all(node, cls); assert.equal(found.length, 1, `${cls}: ${found.length}`); return found[0]; };

  test('every page names the site as an h-card: its name and its home', () => {
    for (const rel of ['index.html', 'devlog/index.html', 'devlog/one/index.html']) {
      const card = only(page(rel), 'h-card');
      assert.deepEqual([text(card), attr(card, 'href')], ['Example', '/'], rel);
    }
  });
  for (const [rel, name] of [['devlog/index.html', 'Field notes'], ['tag/notes/index.html', null], ['search/label/notes/index.html', null]]) {
    test(`${rel} is a feed whose entries have a name, an address, a summary, a picture and a tag`, () => {
      const feed = only(page(rel), 'h-feed');
      const entries = all(feed, 'h-entry');
      assert.equal(entries.length, all(feed, 'bl-entry').length);
      const title = all(feed, 'p-name').find((n) => n.tagName === 'h1');
      assert.ok(title && text(title), 'the feed has a name');
      if (name) assert.equal(text(title), name);
      const one = entries.find((e) => text(only(e, 'p-name')) === 'One');
      assert.equal(attr(only(one, 'u-url'), 'href'), '/devlog/one');
      assert.equal(text(only(one, 'p-summary')), 'About one.');
      assert.equal(attr(only(one, 'u-featured'), 'src'), '/img/one.png');
      assert.equal(text(only(one, 'p-category')), 'notes');
      const two = entries.find((e) => text(only(e, 'p-name')) === 'Two');
      assert.equal(all(two, 'p-summary').length, 0, 'a private post has no summary to mark');
    });
  }
  test('a post is one entry with its title and its words, and never claims the blog index as its address', () => {
    const entry = only(page('devlog/one/index.html'), 'h-entry');
    assert.equal(text(only(entry, 'p-name')), 'One');
    assert.equal(text(only(entry, 'e-content')), 'Body of One.');
    assert.equal(all(entry, 'u-url').length, 0);
    // A parser gives an entry with no u- property the address of its one direct link: the back-link.
    assert.equal(attr(only(entry, 'u-x-archive'), 'href'), '/devlog');
  });
}
console.log(process.exitCode ? '✗ microformats: see above' : `✓ microformats: ${passed} passed`);
