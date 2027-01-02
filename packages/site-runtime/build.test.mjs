// site-runtime build: the renderer's own page scripts as one versioned folder of plain files.
//
// Pure checks first (the rules a built folder must obey, each shown red on a fixture), then the
// real build, which needs esbuild and SKIPS BY NAME without it — the way test/runtime-scan.test.mjs
// does — so "could not look" never prints the same thing as "looked".
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import {
  RUNTIME_DIR, readPackage, checkPins, checkLayout, checkClassic, inboxFormModule,
  buildRuntime, esbuildAvailable, RuntimeBuildError, ALIASES,
} from './build.mjs';
import { ENTRIES } from './entries.mjs';
import { scriptBaseReader } from '../sitetile/astro/src/lib/script-base.mjs';
import { APPBAR_CORAL_FLOOR } from '../sitetile/astro/src/lib/appbar.mjs';
import { ANNOUNCE_GUARD_SCRIPT } from '../sitetile/astro/src/lib/announce.mjs';
import { INBOX_FORM_SCRIPT } from '../sitetile/inbox-form-script.js';
import { YOUTUBE_LINE_SCRIPT } from '../sitetile/youtube-line-script.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '../..');
const ASTRO = path.join(REPO, 'packages/sitetile/astro');
const NO_ESBUILD = !esbuildAvailable() && 'SKIPPED — no esbuild (npm ci in packages/sitetile/astro)';
const tmp = (label) => fs.mkdtempSync(path.join(os.tmpdir(), `site-runtime-${label}-`));
const ENGINE_BUBBLE = JSON.parse(fs.readFileSync(path.join(REPO, 'packages/dynamic-corals/inbox-bubble/package.json'), 'utf8')).version;

// ── The entry list ───────────────────────────────────────────────────────────────────────────────

// All 19 T3 entries plus the 4 T2 entries (head.js, age-gate.js, canonical-redirect.js,
// language-chooser.js). Three more wait on a scan-exception decision (entries.mjs; pinned by the
// last test below). Changing this list is a deliberate act: it is what a published release would
// contain.
const EXPECTED_ENTRIES = [
  'age-gate.js', 'announce-card.js', 'announce-guard.js', 'appbar.js', 'bleedblend.js',
  'blog-search.js', 'canonical-redirect.js', 'carousel-hero.js', 'carousel.js', 'grid-filter.js', 'grid-masonry.js',
  'head.js', 'header-actions-cart.js', 'header-actions.js', 'header-overlay.js',
  'hero-parallax.js', 'inbox-bubble-loader.js', 'inbox-form.js', 'label-filter.js',
  'language-chooser.js', 'locale-banner.js', 'preload-release.js', 'preview-gate.js',
  'theme-toggle.js',
];

test('the entry list is exactly the expected set, each name once, each a valid runtimeSrc file name', () => {
  const names = ENTRIES.map((e) => e.name);
  assert.deepEqual([...names].sort(), EXPECTED_ENTRIES);
  assert.equal(new Set(names).size, names.length, 'an entry name appears twice');
  const reader = scriptBaseReader({ SCRIPT_BASE: 'https://scripts.example.net/corals' });
  for (const n of names) assert.doesNotThrow(() => reader.runtimeSrc(n, '0.0.0'), n);
});

test('the classic (parser-blocking) entries are announce-guard.js and head.js; the rest are modules', () => {
  assert.deepEqual(ENTRIES.filter((e) => e.kind === 'classic').map((e) => e.name).sort(), ['announce-guard.js', 'head.js']);
  for (const e of ENTRIES) assert.ok(e.kind === 'module' || e.kind === 'classic', `${e.name}: kind ${e.kind}`);
});

test('only T2 data-reading entries read #rf-site-data', () => {
  const dataReaders = new Set(['head.js', 'age-gate.js', 'canonical-redirect.js', 'language-chooser.js']);
  for (const e of ENTRIES) {
    const src = e.file ? fs.readFileSync(e.file, 'utf8') : (e.contents ?? e.text ?? '');
    if (dataReaders.has(e.name)) {
      assert.ok(/rf-site-data|readSiteData|canonical-redirect-data/.test(src), `${e.name} must read rf-site-data`);
    } else {
      assert.ok(!/__canonicalRedirect|age-gate-key|ageGate|rf-site-data/.test(src), `${e.name} reads per-site data`);
    }
  }
});

test('only src/lib/site-data.mjs refers to the runtime package (for its version)', () => {
  const r = spawnSync('git', ['grep', '--untracked', '-l', '-E', '-e', '(\\.\\./)+site-runtime/', '-e', 'packages/site-runtime', '--', 'src', 'astro.config.mjs'], { cwd: ASTRO, encoding: 'utf8' });
  assert.equal(r.status, 0, `expected src/lib/site-data.mjs to reference site-runtime/package.json: ${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n').filter(Boolean), ['src/lib/site-data.mjs']);
});

// ── Pins ─────────────────────────────────────────────────────────────────────────────────────────

test('the package pins inbox-bubble at or above the appbar floor and no higher than the engine source', () => {
  const { version, pins } = readPackage();
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(checkPins(pins, { floor: APPBAR_CORAL_FLOOR, engineVersion: ENGINE_BUBBLE }), []);
});

test('RED: a pinned bubble below 0.8.0 fails', () => {
  const p = checkPins({ 'inbox-bubble': '0.7.12' }, { floor: '0.8.0', engineVersion: '0.9.3' });
  assert.equal(p.length, 1);
  assert.match(p[0], /below the floor 0\.8\.0/);
});

test('RED: a pin that is a channel, a range, newer than the engine, missing or unknown fails', () => {
  const opts = { floor: '0.8.0', engineVersion: '0.9.3' };
  for (const bad of ['v0', '^0.9.0', '0.9', '0.9.3-rc.1', '', 9]) {
    assert.ok(checkPins({ 'inbox-bubble': bad }, opts).length, `accepted ${JSON.stringify(bad)}`);
  }
  assert.match(checkPins({ 'inbox-bubble': '0.10.0' }, opts).join(), /newer than the engine's own/);
  assert.match(checkPins({}, opts).join(), /no inbox-bubble pin/);
  assert.match(checkPins({ 'inbox-bubble': '0.9.3', carousel: '0.1.0' }, opts).join(), /unknown pin "carousel"/);
  assert.deepEqual(checkPins({ 'inbox-bubble': '0.8.0' }, opts), []);
  assert.deepEqual(checkPins({ 'inbox-bubble': '0.9.3' }, opts), []);
});

// ── Layout of a built folder ─────────────────────────────────────────────────────────────────────

const files = (o) => new Map(Object.entries(o));

test('GREEN: flat names and ./ imports of files in the same folder pass', () => {
  assert.deepEqual(checkLayout(files({
    'a.js': 'import{x}from"./chunk-AB12CD34.js";import "./b.js";export{y}from"./b.js";import("./b.js");',
    'b.js': 'export const y=1;', 'chunk-AB12CD34.js': 'export const x=1;',
  })), []);
});

test('RED: a nested or non-plain file name fails', () => {
  for (const name of ['sub/a.js', '../a.js', 'a.mjs', '.a.js', 'a b.js', 'a.min.js', 'manifest.json']) {
    assert.ok(checkLayout(files({ [name]: '' })).length, `accepted ${name}`);
  }
});

test('RED: an import that is not ./<file in this folder> fails', () => {
  for (const spec of ['../x.js', '/x.js', 'https://cdn.example/x.js', 'pkg', './sub/x.js', './missing.js', './b.js?v=1', './B.js']) {
    for (const form of [`import "${spec}";`, `import{a}from"${spec}";`, `export*from"${spec}";`, `import("${spec}");`]) {
      const p = checkLayout(files({ 'a.js': form, 'b.js': '' }));
      assert.ok(p.length, `accepted ${form}`);
    }
  }
});

// ── Classic files ────────────────────────────────────────────────────────────────────────────────

test('RED: a classic file (head.js) with import or export fails; a plain script passes', () => {
  for (const src of ['import x from "./a.js";x();', 'export const a=1;', 'import("./a.js");', 'import.meta.url;',
    'export default 1;', 'var a=1;\nexport{a};']) {
    assert.ok(checkClassic('head.js', src).length, `accepted ${JSON.stringify(src)}`);
  }
  assert.deepEqual(checkClassic('head.js', '(function(){var o={import:1};o.import;})();'), []);
  assert.deepEqual(checkClassic('announce-guard.js', ANNOUNCE_GUARD_SCRIPT), []);
  assert.ok(checkClassic('head.js', '(function(){').length, 'accepted a syntax error');
});

// ── Copies of inline texts: they must not drift from what the layout and pages emit today ───────

const dedent = (s) => {
  const lines = s.replace(/^\n+|\s+$/g, '').split('\n');
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(ind)).join('\n');
};
// A copy opens with one /* … */ header saying where its text comes from; the rest is the text.
const body = (file) => fs.readFileSync(path.join(RUNTIME_DIR, 'src', file), 'utf8').replace(/^\/\*[\s\S]*?\*\/\n/, '').trimEnd();
const blocks = (rel, open) => {
  const text = fs.readFileSync(path.join(ASTRO, rel), 'utf8');
  const out = [];
  for (let i = text.indexOf(open); i >= 0; i = text.indexOf(open, i + 1)) {
    out.push(dedent(text.slice(i + open.length, text.indexOf('</script>', i))));
  }
  return out;
};

test('preload-release.js is the layout\'s rf-preload release, byte for byte', () => {
  const found = blocks('src/layouts/SiteLayout.astro', '<script is:inline>').filter((b) => b.includes('rf-preload'));
  assert.equal(found.length, 1);
  assert.equal(body('preload-release.js'), found[0]);
});

test('label-filter.js is the two label pages\' two inline blocks, byte for byte, in order', () => {
  const a = blocks('src/pages/search/label/[tag]/index.astro', '<script is:inline>');
  const b = blocks('src/pages/search/label/[tag]/page/[n].astro', '<script is:inline>');
  assert.equal(a.length, 2);
  assert.deepEqual(b, a, 'the two label pages no longer carry the same scripts');
  assert.equal(body('label-filter.js'), a.join('\n\n'));
});

test('preview-gate.js is the preview index\'s script, byte for byte', () => {
  const found = blocks('src/pages/preview/[...book].astro', '<script>\n');
  assert.equal(found.length, 1);
  assert.equal(body('preview-gate.js'), found[0]);
});

// ── inbox-form.js: one module for every inbox form, instead of one inline copy per form ─────────

test('INBOX_FORM_SCRIPT names document.currentScript exactly once (the line the module replaces)', () => {
  assert.equal(INBOX_FORM_SCRIPT.split('document.currentScript').length - 1, 1);
});

test('inbox-form.js: only the head and tail change; it walks every inbox form section, in order', () => {
  const mod = inboxFormModule(INBOX_FORM_SCRIPT);
  assert.ok(!mod.includes('currentScript'));
  assert.ok(mod.startsWith("document.querySelectorAll('.st-form-section[data-inbox-copy]').forEach((root) => {\n"));
  // the body between the head and the tail, up to its last statement (the tail takes the
  // indentation before `})();` with it, so trailing whitespace is not part of the comparison)
  const inner = (s) => s.slice(s.indexOf('if (!root) return;\n') + 'if (!root) return;\n'.length, s.lastIndexOf('})();')).trimEnd();
  assert.equal(mod.slice(mod.indexOf('{\n') + 2, mod.lastIndexOf('});')).trimEnd(), inner(INBOX_FORM_SCRIPT));
  // run it against two stand-in sections: each must be driven, and the query must be the scoped one
  const seen = [];
  const root = (id) => ({ id, dataset: {}, querySelectorAll() { seen.push(id); return []; }, querySelector() { return null; } });
  const doc = { querySelectorAll(sel) { seen.push(sel); return [root('a'), root('b')]; } };
  new Function('document', 'location', 'window', mod)(doc, { search: '', hash: '', href: 'http://localhost/' }, {});
  assert.deepEqual(seen, ['.st-form-section[data-inbox-copy]', 'a', 'b']);
});

test('RED: inboxFormModule refuses a script whose head or tail it does not recognise', () => {
  assert.throws(() => inboxFormModule(INBOX_FORM_SCRIPT.replace("closest('.st-form-section')", "closest('.x')")));
  assert.throws(() => inboxFormModule(INBOX_FORM_SCRIPT.replace(/\}\)\(\);\s*$/, '})()')));
  assert.throws(() => inboxFormModule(INBOX_FORM_SCRIPT + 'document.currentScript;'));
});

// ── The real build ───────────────────────────────────────────────────────────────────────────────

test('the build resolves the renderer\'s import aliases exactly as astro.config.mjs does', () => {
  const config = fs.readFileSync(path.join(ASTRO, 'astro.config.mjs'), 'utf8');
  const fromConfig = Object.fromEntries([...config.matchAll(/'(@[\w-]+)':\s*fileURLToPath\(new URL\('([^']+)', import\.meta\.url\)\)/g)]
    .map(([, k, rel]) => [k, path.join(ASTRO, rel)]));
  assert.ok(Object.keys(fromConfig).length >= 4, 'could not read the config\'s aliases');
  assert.deepEqual({ ...ALIASES }, fromConfig);
});

let built = null;
const build = () => (built ??= (async () => {
  const outDir = path.join(tmp('a'), 'out');
  return { outDir, ...(await buildRuntime({ outDir, commit: 'test000' })) };
})());
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('build: a flat folder whose manifest lists every file on disk with its SHA-256', { skip: NO_ESBUILD }, async () => {
  const { outDir, manifest } = await build();
  const { version, pins } = readPackage();
  const onDisk = fs.readdirSync(outDir).sort();
  assert.ok(onDisk.every((n) => !fs.statSync(path.join(outDir, n)).isDirectory()), 'a directory in the output');
  assert.deepEqual(onDisk, [...Object.keys(manifest.files), 'manifest.json'].sort());
  for (const [n, f] of Object.entries(manifest.files)) {
    const buf = fs.readFileSync(path.join(outDir, n));
    assert.equal(f.sha256, sha(buf), n);
    assert.equal(f.bytes, buf.length, n);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8')), manifest);
  assert.equal(manifest.id, 'site-runtime');
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.pins, pins);
  assert.deepEqual(manifest.entries.map((e) => e.file), EXPECTED_ENTRIES);
  assert.deepEqual(checkLayout(new Map(Object.keys(manifest.files).map((n) => [n, fs.readFileSync(path.join(outDir, n), 'utf8')]))), []);
});

// Every order that reaches manifest.json is plain UTF-16 code-unit order, never a locale's
// collation: "B.js" before "a.js" (upper case first) and "a-b.js" before "a_b.js" ("-" is 0x2D,
// "_" is 0x5F). localeCompare puts both pairs the other way round, and may differ between machines.
// Classic entries only, so this needs no esbuild and never skips.
test('RED: manifest entries and files are in code-unit order, not locale order', async () => {
  const CODE_UNIT = ['B.js', 'a-b.js', 'a.js', 'a_b.js'];
  assert.notDeepEqual([...CODE_UNIT].sort((a, b) => a.localeCompare(b)), CODE_UNIT, 'the fixture must be one where the two orders disagree');
  const outDir = path.join(tmp('order'), 'out');
  const entries = ['a_b.js', 'a.js', 'B.js', 'a-b.js'].map((name) => ({ name, kind: 'classic', text: 'void 0;' }));
  const { manifest, files } = await buildRuntime({ outDir, commit: 'test000', entries, exceptionsFile: 'none' });
  assert.deepEqual(manifest.entries.map((e) => e.file), CODE_UNIT);
  assert.deepEqual(Object.keys(manifest.files), CODE_UNIT);
  assert.deepEqual(files, CODE_UNIT);
  const onDisk = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  assert.deepEqual(onDisk.entries.map((e) => e.file), CODE_UNIT);
  assert.deepEqual(Object.keys(onDisk.files), CODE_UNIT);
});

test('build: every entry is stamped and registers its version; chunks are stamped only', { skip: NO_ESBUILD }, async () => {
  const { outDir, manifest } = await build();
  const entryNames = new Set(manifest.entries.map((e) => e.file));
  for (const n of Object.keys(manifest.files)) {
    const text = fs.readFileSync(path.join(outDir, n), 'utf8');
    assert.ok(text.startsWith(`/*! site-runtime@${manifest.version} +test000 `), `${n}: no stamp`);
    assert.equal(text.includes(`['site-runtime']='${manifest.version}'`), entryNames.has(n), `${n}: trailer`);
  }
});

test('build: announce-guard.js is the layout\'s guard text, as a classic script', { skip: NO_ESBUILD }, async () => {
  const { outDir } = await build();
  const text = fs.readFileSync(path.join(outDir, 'announce-guard.js'), 'utf8');
  assert.ok(text.includes(ANNOUNCE_GUARD_SCRIPT));
  assert.deepEqual(checkClassic('announce-guard.js', text), []);
});

test('build: the bubble loader imports the pinned coral beside the runtime, from import.meta.url', { skip: NO_ESBUILD }, async () => {
  const { outDir } = await build();
  const { pins } = readPackage();
  const text = fs.readFileSync(path.join(outDir, 'inbox-bubble-loader.js'), 'utf8');
  assert.ok(text.includes(`new URL("../../inbox-bubble/${pins['inbox-bubble']}/inbox-bubble.js", import.meta.url)`));
  assert.ok(!/\/v0\//.test(text), 'the loader names a channel');
});

test('build: no network origin that today\'s inline and hoisted sources do not already name', { skip: NO_ESBUILD }, async () => {
  const { outDir, manifest } = await build();
  const origins = [];
  for (const n of Object.keys(manifest.files).sort()) {
    for (const m of fs.readFileSync(path.join(outDir, n), 'utf8').matchAll(/(?:https?:)?\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) origins.push(`${n} ${m[0]}`);
  }
  // The one origin: the bubble loader's fallback API base for a bubble that names none, the same
  // literal the layout inlines today (src/lib/inbox-bubble-loader.mjs `claimed`).
  assert.deepEqual(origins, ['inbox-bubble-loader.js https://feelreef.com']);
  assert.ok(fs.readFileSync(path.join(ASTRO, 'src/lib/inbox-bubble-loader.mjs'), 'utf8').includes("'https://feelreef.com'"));
});

test('build: two builds of the same commit are byte-identical', { skip: NO_ESBUILD }, async () => {
  const { outDir } = await build();
  const again = path.join(tmp('b'), 'out');
  await buildRuntime({ outDir: again, commit: 'test000' });
  const list = (d) => fs.readdirSync(d).sort();
  assert.deepEqual(list(again), list(outDir));
  for (const n of list(outDir)) assert.equal(sha(fs.readFileSync(path.join(again, n))), sha(fs.readFileSync(path.join(outDir, n))), n);
});

test('build: the runtime scan passes with exactly one exception, the loader\'s import(src), used once', { skip: NO_ESBUILD }, async () => {
  const { scan } = await build();
  assert.equal(scan.failures.length, 0);
  assert.deepEqual(scan.excepted.map((f) => [f.file, f.rule, f.construct]), [['inbox-bubble-loader.js', 'dynamic-import', 'import(src)']]);
  const list = JSON.parse(fs.readFileSync(path.join(RUNTIME_DIR, 'runtime-scan.exceptions.json'), 'utf8')).exceptions;
  assert.equal(list.length, 1);
});

test('RED: an entry that writes a cookie fails the build, and nothing is written', { skip: NO_ESBUILD }, async () => {
  const outDir = path.join(tmp('red'), 'out');
  const bad = { name: 'bad.js', kind: 'module', contents: 'document.cookie = "a=1";', resolveDir: RUNTIME_DIR };
  await assert.rejects(() => buildRuntime({ outDir, commit: 'test000', entries: [...ENTRIES, bad] }),
    (e) => e instanceof RuntimeBuildError && e.problems.some((p) => /bad\.js.*cookie-write/.test(p)));
  assert.ok(!fs.existsSync(outDir), 'a refused build wrote its folder');
});

test('RED: a classic entry with an export fails the build', { skip: NO_ESBUILD }, async () => {
  const outDir = path.join(tmp('red2'), 'out');
  const bad = { name: 'bad-classic.js', kind: 'classic', text: 'export const a = 1;' };
  await assert.rejects(() => buildRuntime({ outDir, commit: 'test000', entries: [...ENTRIES, bad] }),
    (e) => e instanceof RuntimeBuildError && e.problems.some((p) => /bad-classic\.js/.test(p)));
});

test('RED: the build refuses a folder that already has something in it', { skip: NO_ESBUILD }, async () => {
  const outDir = tmp('full');
  fs.writeFileSync(path.join(outDir, 'x'), '');
  await assert.rejects(() => buildRuntime({ outDir, commit: 'test000' }), /not empty/);
});

test('the three entries left out are left out because the scan refuses them, each for a `src` it sets', { skip: NO_ESBUILD }, async () => {
  const SRC = path.join(ASTRO, 'src/packages');
  const held = [
    { name: 'youtube-line.js', kind: 'module', contents: YOUTUBE_LINE_SCRIPT, resolveDir: RUNTIME_DIR },
    { name: 'blog-archive.js', kind: 'module', file: path.join(SRC, 'blog-archive/blog-archive.js') },
    { name: 'pagetile-reader.js', kind: 'module', file: path.join(SRC, 'pagetile-reader/reader.js') },
  ];
  for (const e of held) {
    await assert.rejects(() => buildRuntime({ outDir: path.join(tmp('held'), 'out'), commit: 'test000', entries: [...ENTRIES, e] }),
      (err) => err instanceof RuntimeBuildError && err.problems.length > 0
        && err.problems.every((p) => /: script-src — /.test(p)) && err.problems.some((p) => p.startsWith(`${e.name}:`)),
      `${e.name} is no longer refused for a src — it may belong in the entry list now`);
  }
});
