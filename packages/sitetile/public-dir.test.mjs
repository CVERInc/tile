import '../../test/lib/test-tmp.mjs';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { linkPublicDir, noPublicCopyPlugin } from './astro/public-dir.mjs';
import { writeFileAtomicSync } from './write-file-atomic.mjs';
import { writeMergedHeaders } from './astro/svg-attachment-headers.mjs';
import { applyNoindex } from './astro/noindex-pass.mjs';
import { applyListTwins } from './astro/agent-list-twins.mjs';
import { applyMembersFiles } from './astro/members-files-pass.mjs';
import { applyScriptBase } from './astro/script-base-pass.mjs';
import { INBOX_FORM_SCRIPT } from './inbox-form-script.js';

const HERE = dirname(fileURLToPath(import.meta.url));
function fixture(files) {
  const root = fs.mkdtempSync(join(tmpdir(), 'public-dir-'));
  const pub = join(root, 'public'), dist = join(root, 'dist');
  fs.mkdirSync(pub);
  for (const [rel, bytes] of Object.entries(files)) {
    fs.mkdirSync(dirname(join(pub, rel)), { recursive: true });
    fs.writeFileSync(join(pub, rel), bytes);
  }
  return { root, pub, dist };
}
const sameInode = (a, b) => {
  const x = fs.statSync(a), y = fs.statSync(b);
  return x.dev === y.dev && x.ino === y.ino;
};
function snapshot(dir, prefix = '', files = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = join(prefix, e.name);
    if (e.isDirectory()) snapshot(join(dir, e.name), rel, files);
    else files[rel] = fs.readFileSync(join(dir, e.name));
  }
  return files;
}

test('all public files arrive byte-identically as links; generated files win collisions', () => {
  const files = { 'nested/large.bin': Buffer.alloc(2 ** 20, 91), 'tiny.txt': 'small', 'empty': '', 'page.html': 'public' };
  const { pub, dist } = fixture(files);
  fs.mkdirSync(join(pub, 'empty-dir'));
  fs.mkdirSync(dist);
  fs.writeFileSync(join(dist, 'page.html'), 'generated');
  fs.writeFileSync(join(dist, 'bundle.js'), 'build output');
  linkPublicDir(pub, dist);
  for (const rel of ['nested/large.bin', 'tiny.txt', 'empty']) {
    assert.deepEqual(fs.readFileSync(join(dist, rel)), Buffer.from(files[rel]));
    assert.ok(sameInode(join(pub, rel), join(dist, rel)), rel);
  }
  assert.ok(fs.statSync(join(dist, 'empty-dir')).isDirectory());
  assert.equal(fs.readFileSync(join(dist, 'page.html'), 'utf8'), 'generated');
  assert.equal(fs.readFileSync(join(dist, 'bundle.js'), 'utf8'), 'build output');
});

test('missing public directories and file/directory collisions preserve build outputs', () => {
  const { root, pub, dist } = fixture({ 'route/asset.txt': 'public', 'output': 'public file' });
  linkPublicDir(join(root, 'absent'), dist);
  assert.equal(fs.existsSync(dist), false);
  fs.mkdirSync(join(dist, 'output'), { recursive: true });
  fs.writeFileSync(join(dist, 'route'), 'generated endpoint');
  linkPublicDir(pub, dist);
  assert.equal(fs.readFileSync(join(dist, 'route'), 'utf8'), 'generated endpoint');
  assert.ok(fs.statSync(join(dist, 'output')).isDirectory());
});

for (const code of ['EXDEV', 'EPERM', 'EOPNOTSUPP']) {
  test(`${code} falls back to a real independent copy`, () => {
    const { pub, dist } = fixture({ 'asset.bin': Buffer.alloc(2 ** 20, 7) });
    const link = mock.method(fs, 'linkSync', () => { throw Object.assign(new Error(code), { code }); });
    syncBuiltinESMExports();
    try { linkPublicDir(pub, dist); } finally { link.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(fs.readFileSync(join(dist, 'asset.bin')), fs.readFileSync(join(pub, 'asset.bin')));
    assert.ok(!sameInode(join(pub, 'asset.bin'), join(dist, 'asset.bin')));
    fs.writeFileSync(join(dist, 'asset.bin'), 'edited copy');
    assert.equal(fs.statSync(join(pub, 'asset.bin')).size, 2 ** 20);
  });
}

test('public symlinks are dereferenced, matching Vite copyDir', () => {
  const { root, pub, dist } = fixture({ 'nested/data.txt': 'target bytes' });
  fs.writeFileSync(join(root, 'outside.txt'), 'outside bytes');
  fs.symlinkSync('../outside.txt', join(pub, 'link.txt'));
  fs.symlinkSync('nested', join(pub, 'directory'));
  linkPublicDir(pub, dist);
  assert.equal(fs.lstatSync(join(dist, 'link.txt')).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(join(dist, 'link.txt'), 'utf8'), 'outside bytes');
  assert.equal(fs.readFileSync(join(dist, 'directory/data.txt'), 'utf8'), 'target bytes');
});

test('atomic post-build replacement breaks a link before subsequent in-place writes', () => {
  const { pub, dist } = fixture({ 'asset.txt': 'original' });
  fs.chmodSync(join(pub, 'asset.txt'), 0o640);
  linkPublicDir(pub, dist);
  assert.ok(sameInode(join(pub, 'asset.txt'), join(dist, 'asset.txt')));
  writeFileAtomicSync(join(dist, 'asset.txt'), 'post-build edit');
  assert.ok(!sameInode(join(pub, 'asset.txt'), join(dist, 'asset.txt')));
  fs.writeFileSync(join(dist, 'asset.txt'), 'later in-place edit');
  assert.equal(fs.readFileSync(join(pub, 'asset.txt'), 'utf8'), 'original');
  assert.equal(fs.statSync(join(dist, 'asset.txt')).mode & 0o777, 0o640);
  assert.deepEqual(fs.readdirSync(dist), ['asset.txt']);
  assert.throws(() => writeFileAtomicSync(join(dist, 'asset.txt'), {}));
  assert.equal(fs.readFileSync(join(dist, 'asset.txt'), 'utf8'), 'later in-place edit');
  assert.deepEqual(fs.readdirSync(dist), ['asset.txt'], 'failed writes clean their temp files');
});

test('real post-build passes do not rewrite linked public originals', () => {
  const mark = '<!--sitetile:md-twin:00000000-0000-0000-0000-000000000001-->';
  const files = {
    '_headers': '/*\n  X-Test: original\n',
    'index.html': '<html><head><title>Home</title><meta name="sitetile:noindex" content="true"></head><body>Home</body></html>',
    'list/index.html': `<html><head><title>List</title></head><body>${mark}</body></html>`,
    'sitemap.xml': '<urlset><url><loc>https://example.com/</loc></url></urlset>',
    'reef-agent-markdown.json': JSON.stringify({ schemaVersion: 1, routes: [] }),
    'reef-verdict.json': JSON.stringify({ paths: ['/list/'] }),
  };
  const { pub, dist } = fixture(files);
  linkPublicDir(pub, dist);
  writeMergedHeaders(dist);
  applyNoindex(dist);
  applyListTwins(dist, new Map([['00000000-0000-0000-0000-000000000001', { heading: 'List', items: [] }]]));
  applyMembersFiles(dist, { publicDir: pub });
  for (const [rel, original] of Object.entries(files)) assert.equal(fs.readFileSync(join(pub, rel), 'utf8'), original, rel);
  for (const rel of ['_headers', 'index.html', 'sitemap.xml', 'list/index.html', 'reef-agent-markdown.json', 'reef-verdict.json']) {
    assert.ok(!sameInode(join(pub, rel), join(dist, rel)), `${rel} was replaced`);
  }
});

test('the script-base pass replaces linked HTML without changing public', {
  skip: !fs.existsSync(join(HERE, 'astro/node_modules')) && 'install astro dependencies for parse5',
}, () => {
  const { parse } = createRequire(new URL('./astro/package.json', import.meta.url))('parse5');
  const original = `<html><head></head><body><script>${INBOX_FORM_SCRIPT}</script></body></html>`;
  const { pub, dist } = fixture({ 'form.html': original });
  linkPublicDir(pub, dist);
  assert.deepEqual(applyScriptBase(dist, 'https://scripts.example/corals', parse), ['form.html']);
  assert.equal(fs.readFileSync(join(pub, 'form.html'), 'utf8'), original);
  assert.match(fs.readFileSync(join(dist, 'form.html'), 'utf8'), /src="https:\/\/scripts.example\/corals\//);
  assert.ok(!sameInode(join(pub, 'form.html'), join(dist, 'form.html')));
});

test('worker emission replaces an existing linked output without changing public', () => {
  const { pub, dist } = fixture({ '_worker.js': 'public worker source' });
  linkPublicDir(pub, dist);
  execFileSync(process.execPath, [join(HERE, '../dynamic-corals/square-shop/emit-shop-function.mjs'), '--out', join(dist, '_worker.js')], { stdio: 'pipe' });
  assert.equal(fs.readFileSync(join(pub, '_worker.js'), 'utf8'), 'public worker source');
  assert.ok(fs.statSync(join(dist, '_worker.js')).size > 1000);
  assert.ok(!sameInode(join(pub, '_worker.js'), join(dist, '_worker.js')));
});

test('Vite override is build-only and client-only', () => {
  const plugin = noPublicCopyPlugin();
  assert.equal(plugin.apply, 'build');
  assert.equal(plugin.configEnvironment('ssr'), undefined);
  assert.equal(plugin.configEnvironment('prerender'), undefined);
  assert.deepEqual(plugin.configEnvironment('client'), { build: { copyPublicDir: false } });
});

test('real Astro build: same full output as Vite copying, actual links, repeat build keeps public intact', {
  skip: !fs.existsSync(join(HERE, 'astro/node_modules')) && 'install astro dependencies to run the real build',
}, () => {
  const engine = fs.mkdtempSync(join(tmpdir(), 'public-dir-build-'));
  const root = join(engine, 'packages/sitetile/astro');
  fs.mkdirSync(dirname(root), { recursive: true });
  for (const n of fs.readdirSync(HERE)) {
    if (n !== 'astro') fs.symlinkSync(join(HERE, n), join(dirname(root), n));
  }
  for (const n of fs.readdirSync(join(HERE, '..'))) {
    if (n !== 'sitetile') fs.symlinkSync(join(HERE, '..', n), join(engine, 'packages', n));
  }
  try {
    fs.cpSync(join(HERE, 'astro'), root, {
      recursive: true,
      filter: (p) => !/(?:^|\/)(?:node_modules|\.astro|dist[^/]*)(?:\/|$)/.test(p),
    });
    fs.symlinkSync(join(HERE, 'astro/node_modules'), join(root, 'node_modules'), 'dir');
    for (const dir of ['public', 'content', 'blog', 'pagetile']) {
      fs.rmSync(join(root, dir), { recursive: true, force: true });
      fs.mkdirSync(join(root, dir));
    }
    fs.writeFileSync(join(root, 'content/_site.md'), '---\nbrand: Test Site\nlang: en-US\n---\n');
    fs.writeFileSync(join(root, 'content/home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n# Built page\n');
    fs.mkdirSync(join(root, 'public/nested'));
    fs.writeFileSync(join(root, 'public/nested/large.bin'), Buffer.alloc(2 ** 20, 43));
    fs.writeFileSync(join(root, 'public/tiny.txt'), 'public bytes');
    fs.writeFileSync(join(root, 'public/_headers'), '/*\n  X-Test: original\n');
    fs.writeFileSync(join(root, 'public/collision.txt'), 'public collision is preserved');
    fs.writeFileSync(join(root, 'src/pages/collision.txt.js'), 'export function GET() { return new Response("generated endpoint"); }');
    const publicBefore = snapshot(join(root, 'public'));
    const configPath = join(root, 'astro.config.mjs');
    const config = fs.readFileSync(configPath, 'utf8');
    const baseline = config.replace('publicAfterBuild(), ', '').replace(', noPublicCopyPlugin()', '');
    assert.notEqual(baseline, config);
    const build = (out) => execFileSync(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', join(root, out)], {
      cwd: root, timeout: 120000, stdio: 'inherit', env: { ...process.env, SCRIPT_BASE: '', SITE_URL: 'https://example.com', SITE_ID: '', SITETILE_AGENT_ARTIFACTS: '1' },
    });
    fs.writeFileSync(configPath, baseline);
    build('dist-baseline');
    const expected = snapshot(join(root, 'dist-baseline'));
    fs.writeFileSync(configPath, config);
    build('dist-linked');
    assert.deepEqual(snapshot(join(root, 'dist-linked')), expected, 'every output path and byte matches the original copy implementation');
    assert.ok(expected['index.html'].includes(Buffer.from('<html')));
    assert.equal(expected['collision.txt'].toString(), 'public collision is preserved');
    assert.ok(Object.keys(expected).length > 10, 'the full renderer emitted its build outputs');
    for (const rel of ['nested/large.bin', 'tiny.txt']) {
      assert.deepEqual(fs.readFileSync(join(root, 'dist-linked', rel)), publicBefore[rel]);
      assert.ok(sameInode(join(root, 'public', rel), join(root, 'dist-linked', rel)), rel);
    }
    assert.deepEqual(snapshot(join(root, 'public')), publicBefore);
    build('dist-linked');
    assert.deepEqual(snapshot(join(root, 'dist-linked')), expected);
    assert.deepEqual(snapshot(join(root, 'public')), publicBefore);
    // The header pass has detached this public asset; later in-place edits stay in dist.
    fs.writeFileSync(join(root, 'dist-linked/_headers'), 'edited after build');
    assert.deepEqual(fs.readFileSync(join(root, 'public/_headers')), publicBefore['_headers']);
  } finally { fs.rmSync(engine, { recursive: true, force: true }); }
});
