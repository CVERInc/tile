// `id=` on a section's type line: an anchor that stays when the section moves or is renamed.
//   run: node packages/sitetile/section-id.test.mjs   (wired into scripts/test.sh via the glob)
//
// A section's generated id is its place and its title (`s2-contact`), so a link to it breaks, or
// lands on another section, once somebody inserts a section above it or rewrites the heading.
// `id=visit-us` on the type line keeps one name for it. publicSections (site-core.js) decides, once
// per page, which sections get the name they ask for; the string render and the Astro views print
// its answer; parseSite's own `section.id` never changes. The built page is measured at the end.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSite, serializeSite, renderSiteToHtml, publicSections, takeDropWarnings, KNOWN_TYPES } from './site-core.js';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(HERE, '..', '..');

console.log('section-id');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

const page = (...sections) => '---\nsitetile-page: about\ntitle: About\nlang: en-US\n---\n\n' + sections.join('\n\n') + '\n';
const section = (title, line = '', body = 'Words.') => `## ${title}\n${line ? `%% sitetile: ${line} %%\n` : ''}${body}`;
const idsOf = (html) => [...html.matchAll(/<section\b[^>]*\sid="([^"]*)"/g)].map((m) => m[1]);
const allIds = (html) => [...html.matchAll(/<[a-z][^>]*\sid="([^"]*)"/g)].map((m) => m[1]);
/** The page's section ids and what was said about them. */
const render = (md, path = '/about') => {
  const said = [];
  const html = renderSiteToHtml(parseSite(md), { path, report: (m) => said.push(m) });
  return { html, ids: idsOf(html), said };
};
const STYLE = section('Paint', 'embed', '<style>p{color:red}</style>');
const CONTACT = section('Contact', 'prose id=visit-us align=left', 'Plan your visit.');

const BEFORE = page(section('Hello'), CONTACT, section(''), section('Last'));
const AFTER = page(STYLE, section('Hello'), section('New'), section(''), section('Last'),
  section('Find our studio', 'prose id=visit-us align=left', 'Plan your visit.'));

await test('🔴 the id stays through an insertion, a rename and a move; every other section keeps its number', () => {
  assert.deepEqual(render(BEFORE).ids, ['s1-hello', 'visit-us', 's3', 's4-last']);
  assert.deepEqual(render(AFTER).ids, ['s1-hello', 's2-new', 's3', 's4-last', 'visit-us']);
  for (const md of [BEFORE, AFTER]) assert.deepEqual(render(md).said, []);
});

await test('🔴 the model keeps the generated id, and rendering does not touch it', () => {
  const site = parseSite(BEFORE);
  const was = structuredClone(site);
  assert.deepEqual(site.sections.map((s) => s.id), ['s1-hello', 's2-contact', 's3', 's4-last']);
  renderSiteToHtml(site);
  publicSections(site.sections);
  assert.deepEqual(site, was);
});

await test('the id is written once, on the section\'s own tag, after its class', () => {
  const { html } = render(BEFORE);
  assert.ok(html.includes('<section class="st-prose" id="visit-us" data-align="left">'), html);
  assert.equal(html.split('visit-us').length, 2);
});

await test('🔴 the type line survives parse and serialize as written', () => {
  for (const params of ['id=visit-us align=left', 'align=left   id="visit-us"', 'id="not an id"', 'id=', 'id=a id=b']) {
    const md = page(section('Contact', `prose ${params}`));
    const once = serializeSite(parseSite(md));
    assert.ok(once.includes(`%% sitetile: prose ${params} %%`), `${params}\n${once}`);
    assert.equal(serializeSite(parseSite(once)), once, params);
  }
});

const VALID = [
  ['id=visit-us', 'visit-us'], ['id="visit-us"', 'visit-us'], ['wide id=Visit_Us2 align=left', 'Visit_Us2'],
  ['id=a', 'a'], [`id=${'a'.repeat(80)}`, 'a'.repeat(80)], ['note="an id = x" id=visit-us', 'visit-us'],
  // near the reserved names, and not one of them
  ['id=s', 's'], ['id=s2x', 's2x'], ['id=S2-contact', 'S2-contact'], ['id=style', 'style'],
];
await test('bare and quoted values are taken as written, case included', () => {
  for (const [params, id] of VALID) {
    const { ids, said } = render(page(section('Contact', `prose ${params}`)));
    assert.deepEqual(ids, [id], params);
    assert.deepEqual(said, [], params);
  }
});

const MALFORMED = ['id', 'id=', 'id=""', 'id = visit-us', 'id= visit-us', 'id="visit-us"→/contact', 'id="visit us"', 'id=" visit-us"',
  'id=#visit-us', 'id=visit#us', 'id=visit"us', 'id="visit-us', 'id="visit-us"x', 'id=1st', 'id=-a', 'id=_a', 'id=a.b', 'id=a:b', 'id=é', 'id=訪問',
  `id=${'a'.repeat(81)}`, 'id=a id=b', 'id=a id=a', 'id=a id=', 'id=\x1b[31mred'];
await test('🔴 anything else is ignored with a warning that names the page and the section', () => {
  for (const params of MALFORMED) {
    const { ids, said } = render(page(section('Contact', `prose ${params}`)));
    assert.deepEqual(ids, ['s1-contact'], params);
    assert.equal(said.length, 1, `${params}: ${JSON.stringify(said)}`);
    assert.match(said[0], /^\[sitetile\] \/about: section s1-contact: /, params);
    assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(said[0]), params);
  }
});

await test('params that only look like it are not an id', () => {
  for (const params of ['', 'data-id=x', 'ID=x', 'eyebrow="my id"', 'eyebrow="an id = x"', 'eyebrow = "an id = x"', 'bg=/id']) {
    const { ids, said } = render(page(section('Contact', params ? `prose ${params}` : '')));
    assert.deepEqual(ids, ['s1-contact'], params);
    assert.deepEqual(said, [], params);
  }
});

await test('🔴 generated, internal and layout names cannot be taken', () => {
  for (const id of ['s1', 's2-contact', 's99', 's1-', 'style-1', 'style-guide', 'rf-nav', 'rf-site-data', 'st-ha-cart',
    'st-age-gate-title', 'signet-locale-banner', 'bleedblend-tint-top', 'dc-dock-sheet']) {
    const { ids, said } = render(page(section('Contact', `prose id=${id}`)));
    assert.deepEqual(ids, ['s1-contact'], id);
    assert.equal(said.length, 1, id);
    assert.ok(said[0].includes(`"${id}"`) && said[0].includes('reserved'), said[0]);
  }
});

const GROUPS = section('Catalog', 'collection', '### Tools\n#### One\nA.\n### Toys\n#### Two\nB.');
const TEAM = section('Team', 'people', '### Staff\n#### Ann\nA.');
const FORM = section('Write', 'form action=/x', '### Name\n### Message {textarea}');
const INBOX = section('Write', 'form action=inbox', '### Message {textarea}');
const RAW = (html) => section('Raw', 'embed', html);
// what else is on the page, and the id it already carries — before and after the section that asks
const HELD = [
  ['a collection group heading', GROUPS, 'group-tools'], ['a people group heading', TEAM, 'people-staff'],
  ['a form control', FORM, (n) => `st-form-${n}-f1`], ['an inbox form\'s message line', INBOX, (n) => `inbox-not-claimed-${n}`],
  ['an embed', RAW('<div id="map"></div>'), 'map'], ['an embed, single quotes', RAW("<div class='x'\n ID = 'map' ></div>"), 'map'],
  ['an embed, no quotes', RAW('<div id=map></div>'), 'map'], ['an embed, an entity', RAW('<div id="m&#97;p"></div>'), 'map'],
  ['an embed, after a `>` in a value', RAW('<div title="a > b" id="map"></div>'), 'map'],
  ['an embed, after a comment and a script', RAW('<!-- c --!><script>let a = "<b>";</script><div id="map"></div>'), 'map'],
];
await test('🔴 an id already on the page wins, wherever it is, and nothing is printed twice', () => {
  for (const [what, md, held] of HELD) for (const first of [true, false]) {
    const id = typeof held === 'function' ? held(first ? 0 : 1) : held;
    const asks = section('Contact', `prose id=${id}`);
    const { html, ids, said } = render(first ? page(md, asks) : page(asks, md));
    const [own, other] = first ? ['s2-contact', 's1-'] : ['s1-contact', 's2-'];
    assert.ok(ids.includes(own), `${what}: ${ids}`);
    assert.equal(allIds(html).length, new Set(allIds(html)).size, `${what}: ${allIds(html)}`);
    assert.equal(said.length, 1, `${what}: ${JSON.stringify(said)}`);
    assert.ok(said[0].includes(own) && said[0].includes(`"${id}"`) && said[0].includes(`section ${other}`), said[0]);
  }
});

await test('text that only looks like an id on the page takes nothing', () => {
  for (const html of ['<!-- <div id="map"></div> -->', '<script>const h = \'<div id="map"></div>\';</script>', '<textarea><div id="map"></textarea>',
    '<div data-id="map" title=\'id="map"\'></div>', '<p>id="map"</p>', '<div id="a" id="map"></div>']) {
    const { ids, said } = render(page(RAW(html), section('Contact', 'prose id=map')));
    assert.deepEqual([ids[ids.length - 1], said], ['map', []], html);
  }
});

await test('🔴 the first valid claim wins; a later one keeps its generated id and names both places', () => {
  const { ids, said } = render(page(section('One', 'prose id="visit us"'), section('Two', 'prose id=visit-us'),
    section('Three', 'cta id="visit-us" button="Go"→/go'), section('Four', 'prose id=Visit-us')));
  assert.deepEqual(ids, ['s1-one', 'visit-us', 's3-three', 'Visit-us']);
  assert.equal(said.length, 2);
  for (const part of ['/about', '"visit-us"', 's2-two', 's3-three']) assert.ok(said[1].includes(part), said[1]);
  const { warnings } = publicSections(parseSite(page(section('One', 'prose id=a'), section('Two', 'prose id=a'))).sections, { page: '/x' });
  assert.deepEqual(warnings.map(({ message, ...w }) => w), [{ page: '/x', section: 's2-two', reason: 'taken', id: 'a', other: 's1-one' }]);
});

await test('🔴 a style-only embed has no section to name: warned, and the name stays free', () => {
  const { html, ids, said } = render(page(section('Paint', 'embed id=visit-us', '<style>p{color:red}</style>'), CONTACT));
  assert.deepEqual(ids, ['visit-us']);
  assert.equal(allIds(html).length, 1);
  assert.equal(said.length, 1);
  assert.match(said[0], /section style-1-paint: .*"visit-us"/);
});

await test('the same id on another page is that page\'s own', () => {
  for (const path of ['/about', '/zh-tw/about']) assert.deepEqual([render(BEFORE, path).ids[1], render(BEFORE, path).said], ['visit-us', []]);
});

const BODY = { embed: '<b>x</b>', collection: '### G\n#### One\nA.', people: '### Ann\nA.', form: '### Name', faq: '### Q\nA.',
  timeline: '### 2024\nA.', links: '- [A](/a)', tagcloud: '- [A](/a)', social: '- [A](https://example.com/a)' };
const ALL = KNOWN_TYPES.map((t) => section(`T ${t}`, `${t} id=my-${t}`, BODY[t] || '### One\nWords.'));
await test('every section type takes it', () => {
  assert.deepEqual(render(page(...ALL)).ids, KNOWN_TYPES.map((t) => `my-${t}`));
});

await test('🔴 without the param the caller gets its own sections back, and nothing is said', () => {
  const { sections } = parseSite(page(GROUPS, TEAM, FORM, RAW('<div id="map"></div>')));
  const got = publicSections(sections);
  assert.equal(got.sections, sections);
  assert.deepEqual(got.warnings, []);
});

await test('resolving names leaves no refused-destination record of its own', () => {
  takeDropWarnings();
  publicSections(parseSite(page(section('A', 'cta id=a button="x"→javascript:alert(1)'))).sections);
  assert.deepEqual(takeDropWarnings(), []);
});

await test('reading a page full of unclosed markup stays linear', () => {
  const ms = (n) => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const { sections } = parseSite(page(RAW(['<!--', '<script>', '<a b="', "<a '", '< ', '<a ' + ' '.repeat(40)].map((x) => x.repeat(n)).reverse().join('\n')), CONTACT));
      const t = performance.now(); publicSections(sections); best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  ms(500);
  const small = ms(2000), large = ms(16000);
  assert.ok(large < Math.max(small, 2) * 8 * 4, `2,000 → ${small.toFixed(1)}ms, 16,000 → ${large.toFixed(1)}ms`);
});

await test('🔴 every id the layout writes is one a section cannot take', () => {
  const src = readFileSync(join(HERE, 'astro/src/layouts/SiteLayout.astro'), 'utf8');
  const ids = [...src.matchAll(/(?<![\w-])(?:id=(?:"|\{[^}"'`]*')|(?:id|drawerId): `)([a-z][\w-]*)/g)].map((m) => m[1]);
  for (const known of ['rf-nav', 'rf-nav-toggle', 'rf-theme-toggle', 'st-age-gate-check', 'signet-locale-banner', 'st-ha-', 'st-ha-drawer-']) {
    assert.ok(ids.includes(known), `the scan missed ${known}: ${ids}`);
  }
  for (const id of ids) assert.equal(render(page(section('Contact', `prose id=${id}`))).ids[0], 's1-contact', id);
});

// ── a real build ─────────────────────────────────────────────────────────────────────────────────
if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · the built pages' section ids SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const tmp = process.env.TMPDIR || tmpdir();
  mkdirSync(tmp, { recursive: true });
  /** Build one site and return its pages and its log. `astro build` inherits buildSite's stdio, so it runs in a child. */
  const build = (files) => {
    const ir = mkdtempSync(join(tmp, 'tile-section-id-ir-'));
    const out = mkdtempSync(join(tmp, 'tile-section-id-out-'));
    try {
      for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(ir, f)), { recursive: true }); writeFileSync(join(ir, f), text); }
      const runner = `const { buildSite } = await import(${JSON.stringify(pathToFileURL(join(ENGINE, 'packages', 'build', 'index.mjs')).href)});
        process.exitCode = (await buildSite(${JSON.stringify({ irDir: ir, engineDir: ENGINE, outDir: out, siteUrl: 'https://example.com' })})).code;`;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', runner], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const log = `${child.stdout || ''}\n${child.stderr || ''}`;
      assert.equal(child.status, 0, log.slice(-2000));
      const read = (p) => readFileSync(join(out, p, 'index.html'), 'utf8');
      return { read, said: log.split('\n').filter((l) => /\[sitetile\] \/\S*: section /.test(l)) };
    } finally { rmSync(ir, { recursive: true, force: true }); }
  };
  const ownIds = (html) => idsOf(html).filter((id) => !/^signet-/.test(id));

  await test('🔴 built pages print the same ids the string render does, and the log names what was refused', () => {
    const files = {
      '_site.md': '---\ntitle: Studio\nlang: en-US\nlocales: en-US, zh-TW\nembed: <div id="site-wide"></div>\n---\n',
      'home.md': page(section('Welcome')).replace('page: about', 'page: home'),
      'before.md': BEFORE, 'after.md': AFTER,
      'zh-tw/before.md': page(section('你好'), section('聯絡', 'prose id=visit-us')).replace('en-US', 'zh-TW'),
      'types.md': page(...ALL),
      'held.md': page(...HELD.slice(0, 5).flatMap(([, md, held], i) => [md, section(`Asks ${i}`, `prose id=${typeof held === 'function' ? held(i * 2) : held}`)])),
      'refused.md': page(section('One', 'prose id=twice'), section('Two', 'prose id=twice'), section('Three', 'prose id="no good"'),
        section('Four', 'prose id=site-wide'), section('Paint', 'embed id=paint', '<style>p{color:red}</style>')),
    };
    const { read, said } = build(files);
    assert.deepEqual(ownIds(read('before')), ['s1-hello', 'visit-us', 's3', 's4-last']);
    assert.deepEqual(ownIds(read('after')), ['s1-hello', 's2-new', 's3', 's4-last', 'visit-us']);
    assert.deepEqual(ownIds(read('zh-tw/before')), ['s1-' + parseSite(files['zh-tw/before.md']).sections[0].id.slice(3), 'visit-us']);
    assert.deepEqual(ownIds(read('types')), KNOWN_TYPES.map((t) => `my-${t}`));
    assert.deepEqual(ownIds(read('held')), parseSite(files['held.md']).sections.map((s) => s.id));
    assert.deepEqual(ownIds(read('refused')), ['twice', 's2-two', 's3-three', 's4-four']);
    for (const p of ['before', 'after', 'zh-tw/before', 'types', 'held', 'refused']) {
      const ids = allIds(read(p));
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], p);
    }
    const on = (p) => said.filter((l) => l.includes(`/${p}`) && !l.includes(`zh-tw/${p}`));
    assert.equal(on('held').length, 5, said.join('\n'));
    assert.equal(on('refused').length, 4, said.join('\n'));
    assert.equal(said.length, 9, said.join('\n'));
    const twice = on('refused').find((l) => l.includes('"twice"'));
    assert.ok(twice.includes('s1-one') && twice.includes('s2-two'), twice);
  });

  await test('🔴 the sections under a root-mounted blog keep theirs too', () => {
    const { read, said } = build({
      '_site.md': '---\ntitle: Notes\nlang: en-US\npackages: blog\nblog-path: /\nembed: <div id="site-wide"></div>\n---\n',
      'home.md': page(section('Contact', 'prose id=visit-us'), FORM, section('Form', 'prose id=st-form-2-f1'), section('Wide', 'prose id=site-wide')).replace('page: about', 'page: home'),
      'posts/p1.md': '---\ntitle: P1\ndate: 2026-01-01\n---\nBody text.\n',
    });
    const html = read('');
    assert.match(html, /<section class="bl-index"/, 'CONTROL: the blog is the home page');
    assert.deepEqual(ownIds(html), ['visit-us', 's2-write', 's3-form', 's4-wide']);
    assert.equal(said.length, 2, said.join('\n'));
  });
}

console.log(`  ${passed} passed`);
