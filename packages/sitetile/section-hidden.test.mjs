// `hidden` on a section's type line: the section stays in the source and out of the site.
//   run: node packages/sitetile/section-hidden.test.mjs   (wired into scripts/test.sh via the glob)
//
// isHiddenSection (site-core.js) is the one reader of the word. Whoever draws or lists a page's
// sections skips those it answers true for and renumbers nothing: the other sections print the ids
// they print when the word is not there. Every "it is gone" assertion stands beside one that a
// visible section's words are still there. The built pages are measured at the end.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(HERE, '..', '..');
const SITE_CORE = pathToFileURL(join(HERE, 'site-core.js')).href;
register('data:text/javascript,' + encodeURIComponent(
  `export function resolve(spec, ctx, next) {
     return spec === '@sitetile' ? { url: ${JSON.stringify(SITE_CORE)}, shortCircuit: true } : next(spec, ctx);
   }`), import.meta.url);
const { parseSite, serializeSite, renderSiteToHtml, isHiddenSection, pageH1Index, deriveDescription, KNOWN_TYPES } = await import(SITE_CORE);
const lib = (f) => import(pathToFileURL(join(HERE, 'astro/src/lib', f)).href);
const { footerWidgets } = await lib('blog.mjs');
const { pageDoc } = await lib('agent-artifacts.mjs');

console.log('section-hidden');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

const page = (...sections) => '---\nsitetile-page: about\ntitle: About\nlang: en-US\n---\n\n' + sections.join('\n\n') + '\n';
const section = (title, line = '', body = 'Words.') => `## ${title}\n${line ? `%% sitetile: ${line} %%\n` : ''}${body}`;
/** The same page with the bare word taken off every type line. */
const shown = (md) => md.replace(/^(%% sitetile: .*?) hidden(?= )/gm, '$1');
const idsOf = (html) => [...html.matchAll(/<section\b[^>]*\sid="([^"]*)"/g)].map((m) => m[1]);
const allIds = (html) => [...html.matchAll(/<[a-z][^>]*\sid="([^"]*)"/g)].map((m) => m[1]);
const formIds = (html) => allIds(html).filter((id) => id.startsWith('st-form-'));
const render = (md, opts) => renderSiteToHtml(parseSite(md), { path: '/about', ...opts });
const h1s = (html) => [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);

const STYLE = section('Paint', 'embed hidden', '<style>.secret-style{color:red}</style>');
const FORM = section('Write', 'form action=/x', '### Name\n### Message {textarea}');
const BARE_HERO = section('', 'hero', 'Picture band.');

// A hidden section, a hidden embed and a hidden page style between visible sections; the last one asks
// for the anchor and the heading id the first hidden one holds.
const MIDDLE = page(
  section('Hello', '', 'First words.'),
  section('Secret title', 'prose hidden id=x', 'Secret words.\n\n### Secret heading {#y}\nMore secret words.'),
  STYLE,
  section('Widget', 'embed hidden', '<div id="secret-box"></div><script>secretScript()</script><style>.secret-mixed{color:red}</style>'),
  FORM,
  section('Last', 'prose id=x', 'Last words.\n\n### Open heading {#y}\nOpen words.'),
);
/** What holds for MIDDLE in either renderer; `plain` is the page without the word. */
function assertMiddle(html, plain, own = idsOf) {
  assert.doesNotMatch(html, /secret/i);
  for (const words of ['First words.', 'Last words.', 'Open heading', 'Open words.']) assert.ok(html.includes(words), words);
  for (const words of ['Secret title', 'Secret words.', 'Secret heading', 'secret-box', 'secretScript', 'secret-style', 'secret-mixed']) {
    assert.ok(plain.includes(words), `CONTROL: ${words}`);
  }
  assert.deepEqual(own(plain), ['s1-hello', 'x', 's3-widget', 's4-write', 's5-last']);
  assert.deepEqual(own(html), ['s1-hello', 's4-write', 's5-last']);
  assert.ok(formIds(html).length > 0);
  assert.deepEqual(formIds(html), formIds(plain));
  assert.ok(allIds(plain).includes('y'), 'CONTROL');
  for (const id of ['x', 'y']) assert.ok(!allIds(html).includes(id), id);
}

await test('🔴 a hidden section is not drawn, and every other anchor and form id is unchanged', () => {
  assertMiddle(render(MIDDLE), render(shown(MIDDLE)));
});

const HIDES = ['hidden', 'hidden wide', 'hidden id=a align=left', 'hidden=true', 'hidden=no', 'hidden=', 'hidden="yes"', 'hidden="a b" wide',
  'hidden wide hidden=false', '  hidden  '];
const SHOWS = ['', 'wide', 'hidden=false', 'wide hidden=false', 'hidden="false"', 'eyebrow="hidden"', 'eyebrow="a hidden gem"', 'cta="hidden"→/x',
  'cta="Go"→/hidden', 'cta="Go" → /hidden', 'bg=/a/hidden', 'bg=/hidden wide', 'hidden-gem', 'not-hidden', 'data-hidden=true', 'hidden_x', 'Hidden',
  'eyebrow=hidden', 'bg=/x?hidden=1', 'hidden="false" wide',
  // Accepted and read by nothing before the word had a meaning; still so.
  'wide hidden', 'eyebrow=The hidden valley', 'id=a hidden align=left', 'cta="Go"→/go hidden', 'eyebrow="hidden" hidden', 'wide hidden=true'];
await test('🔴 the word hides only as the first word after the type', () => {
  for (const [list, want] of [[HIDES, true], [SHOWS, false]]) for (const params of list) {
    const site = parseSite(page(section('Contact', `prose ${params}`)));
    assert.equal(isHiddenSection(site.sections[0]), want, params);
    assert.equal(renderSiteToHtml(site).includes('Words.'), !want, params);
    if (!want) assert.equal(renderSiteToHtml(site), renderSiteToHtml(site, { drawHidden: true }), params);
  }
  const named = parseSite(page(section('Contact', 'hidden'))).sections[0];
  assert.deepEqual([named.type, isHiddenSection(named)], ['hidden', false], 'after `sitetile:` it is a type');
  for (const none of [undefined, null, {}, { type: 'prose' }]) assert.equal(isHiddenSection(none), false);
});

const BODY = { embed: '<b>Words.</b>', collection: '### G\n#### One\nWords.', people: '### Ann\nWords.', form: 'Words.\n\n### Name', faq: '### Q\nWords.',
  timeline: '### 2024\nWords.', links: '- [Words.](/a)', tagcloud: '- [Words.](/a)', social: '- [Words.](https://example.com/a)' };
await test('every section type takes it', () => {
  for (const type of KNOWN_TYPES) {
    const md = page(section('T', `${type} hidden`, BODY[type] || '### One\nWords.'));
    assert.equal(render(md), '', type);
    assert.notEqual(render(shown(md)), '', type);
  }
});

const FIRST = page(STYLE, section('Secret', 'prose hidden', 'Secret words.'), section('Second', '', 'Second words.'), section('Third'));
const AFTER_HERO = page(BARE_HERO, section('Secret', 'prose hidden'), section('Second', '', 'Second words.'));
const NONE = page(STYLE, section('Secret', 'prose hidden', 'Secret words.'), section('Secret too', 'hero hidden', 'Secret words.'));
await test('🔴 the h1 and the description go to the section that has them without the hidden one', () => {
  const at = (md) => pageH1Index(parseSite(md).sections);
  assert.deepEqual([at(FIRST), h1s(render(FIRST))], [2, ['Second']]);
  assert.equal(deriveDescription(parseSite(FIRST).sections), 'Second words.');
  assert.equal(deriveDescription(parseSite(shown(FIRST)).sections), 'Secret words.', 'CONTROL');
  assert.deepEqual([at(AFTER_HERO), h1s(render(AFTER_HERO))], [2, ['Second']]);
  assert.deepEqual(h1s(render(shown(AFTER_HERO))), ['Secret'], 'CONTROL');
  assert.deepEqual([at(NONE), render(NONE), deriveDescription(parseSite(NONE).sections)], [-1, '', '']);
});

await test('🔴 the type line is saved as written, and the parsed page still holds the section', () => {
  for (const params of ['hidden', 'hidden id=x', 'wide   hidden', 'hidden=false', 'hidden="yes" wide']) {
    const once = serializeSite(parseSite(page(section('Contact', `prose ${params}`))));
    assert.ok(once.includes(`%% sitetile: prose ${params} %%`), `${params}\n${once}`);
    assert.equal(serializeSite(parseSite(once)), once, params);
  }
  const strip = (md) => parseSite(md).sections.map(({ params, ...s }) => s);
  assert.deepEqual(strip(MIDDLE), strip(shown(MIDDLE)));
});

await test('🔴 drawHidden draws the page as it is without the word', () => {
  for (const md of [MIDDLE, FIRST, AFTER_HERO, NONE]) {
    assert.equal(render(md, { drawHidden: true }), render(shown(md)));
    assert.notEqual(render(md), render(shown(md)), 'CONTROL');
    assert.equal(render(shown(md), { drawHidden: true }), render(shown(md)));
  }
});

const LIST = (title, word) => section(title, `prose${word}`, `- [${title} item](/${title.toLowerCase()})`);
const TAGS = (title, word) => section(title, `tagcloud${word}`, `- [${title} item](/${title.toLowerCase()})`);
const HOME = page(LIST('Secretlist', ' hidden'), TAGS('Secrettags', ' hidden'), STYLE, LIST('Openlist', ''), TAGS('Opentags', ''),
  section('Closing', '', 'Closing words.')).replace('page: about', 'page: home');
await test('🔴 the footer lists pass a hidden list over and take the next one', () => {
  const of = (md) => footerWidgets({ '../content/home.md': md });
  assert.deepEqual([of(HOME).popular.heading, of(HOME).categories.heading], ['Openlist', 'Opentags']);
  assert.deepEqual([of(shown(HOME)).popular.heading, of(shown(HOME)).categories.heading], ['Secretlist', 'Secrettags'], 'CONTROL');
  assert.equal(of(page(LIST('Secretlist', ' hidden'), TAGS('Secrettags', ' hidden'))), null);
});

const parse5 = (() => { try { createRequire(join(HERE, 'astro/src/lib/visible-text.mjs')).resolve('parse5'); return true; } catch { return false; } })();
if (!parse5) console.log('  · the agent document SKIPPED — needs parse5 (npm ci in packages/sitetile/astro)');
else await test('🔴 the document for AI readers has no hidden words, in its text or its summary', () => {
  const doc = (md) => pageDoc({ path: '/about', title: 'About', summary: '', sections: parseSite(md).sections });
  assert.equal(doc(FIRST).summary, 'Second words.');
  assert.equal(doc(FIRST).body, '# About\n\n## Second\n\nSecond words.\n\n## Third\n\nWords.');
  assert.match(doc(shown(FIRST)).body, /Secret words\./, 'CONTROL');
  assert.deepEqual([doc(NONE).summary, doc(NONE).body], ['', '# About']);
});

// ── a real build ─────────────────────────────────────────────────────────────────────────────────
if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · the built pages SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const tmp = process.env.TMPDIR || tmpdir();
  mkdirSync(tmp, { recursive: true });
  /** Build one site with the files for AI readers on, and return a reader of its output. */
  const build = (files) => {
    const ir = mkdtempSync(join(tmp, 'tile-section-hidden-ir-'));
    const out = mkdtempSync(join(tmp, 'tile-section-hidden-out-'));
    try {
      for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(ir, f)), { recursive: true }); writeFileSync(join(ir, f), text); }
      const runner = `const { buildSite } = await import(${JSON.stringify(pathToFileURL(join(ENGINE, 'packages', 'build', 'index.mjs')).href)});
        process.exitCode = (await buildSite(${JSON.stringify({ irDir: ir, engineDir: ENGINE, outDir: out, siteUrl: 'https://example.com' })})).code;`;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', runner],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SITETILE_AGENT_ARTIFACTS: '1' } });
      assert.equal(child.status, 0, `${child.stdout || ''}\n${child.stderr || ''}`.slice(-2000));
      return (p) => readFileSync(join(out, p), 'utf8');
    } finally { rmSync(ir, { recursive: true, force: true }); }
  };
  const ownIds = (html) => idsOf(html).filter((id) => !/^signet-/.test(id));
  const description = (html) => /<meta name="description" content="([^"]*)"/.exec(html)?.[1];

  await test('🔴 built pages leave the hidden sections out, and so do the files for AI readers', () => {
    const read = build({
      '_site.md': '---\ntitle: Studio\nlang: en-US\n---\n',
      'home.md': HOME,
      'middle.md': MIDDLE, 'plain.md': shown(MIDDLE),
      'first.md': FIRST, 'hero.md': AFTER_HERO, 'none.md': NONE,
    });
    assertMiddle(read('middle/index.html'), read('plain/index.html'), ownIds);
    assert.deepEqual([h1s(read('first/index.html')), description(read('first/index.html'))], [['Second'], 'Second words.']);
    assert.deepEqual(h1s(read('hero/index.html')), ['Second']);
    assert.deepEqual([ownIds(read('none/index.html')), h1s(read('none/index.html'))], [[], []]);
    for (const p of ['index', 'first/index', 'hero/index', 'none/index']) assert.doesNotMatch(read(`${p}.html`), /secret/i, p);
    for (const p of ['middle', 'first', 'none']) {
      assert.match(read(`${p}/index.html`), /rf-foot-popular[\s\S]*Openlist item/, `${p}: the footer list`);
      assert.match(read(`${p}/index.html`), /rf-foot-tagcloud[\s\S]*Opentags item/, `${p}: the footer tags`);
      assert.doesNotMatch(read(`${p}/index.md`), /secret/i, p);
    }
    assert.match(read('middle/index.md'), /Last words\./);
    // `plain` is the control in both files: its words are there, once, under its own heading.
    const summary = read('llms.txt').split('\n').filter((l) => /secret/i.test(l));
    assert.deepEqual(summary, [], 'every summary comes from a visible section');
    assert.match(read('llms.txt'), /Second words\./);
    assert.equal(read('llms-full.txt').split('Secret title').length, 2, 'only the page without the word has it');
    assert.equal(read('llms-full.txt').split('Last words.').length, 3);
  });

  await test('🔴 the sections under a root-mounted blog too', () => {
    const read = build({
      '_site.md': '---\ntitle: Notes\nlang: en-US\npackages: blog\nblog-path: /\n---\n',
      'home.md': HOME, 'about.md': page(section('About us')),
      'posts/p1.md': '---\ntitle: P1\ndate: 2026-01-01\n---\nBody text.\n',
    });
    const html = read('index.html');
    assert.match(html, /<section class="bl-index"/, 'CONTROL: the blog is the home page');
    assert.doesNotMatch(html, /secret/i);
    assert.ok(html.includes('Closing words.'));
    assert.deepEqual(ownIds(html), ['s3-openlist', 's4-opentags', 's5-closing']);
    assert.doesNotMatch(read('about/index.html'), /secret/i);
    assert.doesNotMatch(read('llms-full.txt'), /secret/i);
  });
}

console.log(`  ${passed} passed`);
