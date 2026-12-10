import '../../test/lib/test-tmp.mjs';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { linkPublicDir, noPublicCopyPlugin, publicAfterBuild } from './astro/public-dir.mjs';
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

// Check output independence: walk with lstat and reject st_nlink > 1.
// Keep this independent of the public-directory implementation and its traversal.
function hardLinkFindings(dist) {
  const findings = [];
  const dirs = [''];
  while (dirs.length) {
    const dir = dirs.pop();
    for (const name of fs.readdirSync(join(dist, dir))) {
      const rel = join(dir, name);
      const st = fs.lstatSync(join(dist, rel));
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) dirs.push(rel);
      else if (st.nlink > 1) findings.push({ rule: 'hard link', path: rel });
    }
  }
  return findings;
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

test('opt-in preserves public symlinks without dereferencing their targets', () => {
  const { root, pub, dist } = fixture({ 'nested/data.txt': 'target bytes' });
  fs.writeFileSync(join(root, 'outside.txt'), 'outside bytes');
  fs.symlinkSync('../outside.txt', join(pub, 'link.txt'));
  fs.symlinkSync('nested', join(pub, 'directory'));
  linkPublicDir(pub, dist);
  assert.equal(fs.lstatSync(join(dist, 'link.txt')).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(join(dist, 'link.txt')), '../outside.txt');
  assert.equal(fs.readFileSync(join(dist, 'link.txt'), 'utf8'), 'outside bytes');
  assert.equal(fs.lstatSync(join(dist, 'directory')).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(join(dist, 'directory')), 'nested');
  assert.equal(fs.readFileSync(join(dist, 'directory/data.txt'), 'utf8'), 'target bytes');
});

test('opt-in never links files through a directory symlink outside public', () => {
  const { root, pub, dist } = fixture({ 'regular.txt': 'inside' });
  const outside = join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(join(outside, 'asset.txt'), 'outside bytes');
  fs.symlinkSync('../outside', join(pub, 'directory'));
  linkPublicDir(pub, dist);
  assert.equal(fs.statSync(join(outside, 'asset.txt')).nlink, 1, 'outside target must not gain a hard link');
  assert.equal(fs.lstatSync(join(dist, 'directory')).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(join(dist, 'directory')), '../outside');
  assert.ok(sameInode(join(pub, 'regular.txt'), join(dist, 'regular.txt')));
});

for (const [name, links] of [
  ['ancestor directory loop', { loop: '.' }],
  ['self loop', { loop: 'loop' }],
  ['mutual loop', { first: 'second', second: 'first' }],
]) {
  test(`opt-in preserves ${name} without following it`, () => {
    const { pub, dist } = fixture({ 'regular.txt': 'inside' });
    for (const [name, target] of Object.entries(links)) fs.symlinkSync(target, join(pub, name));
    // Bound a broken traversal without hanging the test process or printing its path/error.
    const result = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { linkPublicDir } from ${JSON.stringify(new URL('./astro/public-dir.mjs', import.meta.url).href)};
      try { linkPublicDir(process.argv[1], process.argv[2]); }
      catch { process.stdout.write('traversal failed'); }
    `, pub, dist], { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(result, '', 'symlink loops must not cause traversal errors');
    for (const [name, target] of Object.entries(links)) {
      assert.equal(fs.lstatSync(join(dist, name)).isSymbolicLink(), true);
      assert.equal(fs.readlinkSync(join(dist, name)), target);
    }
    assert.ok(sameInode(join(pub, 'regular.txt'), join(dist, 'regular.txt')));
  });
}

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
  const plugin = noPublicCopyPlugin(true);
  assert.equal(plugin.apply, 'build');
  assert.equal(plugin.configEnvironment('ssr'), undefined);
  assert.equal(plugin.configEnvironment('prerender'), undefined);
  assert.deepEqual(plugin.configEnvironment('client'), { build: { copyPublicDir: false } });
});

test('default Vite plugin leaves public copying enabled', () => {
  assert.equal(noPublicCopyPlugin().configEnvironment('client'), undefined);
});

test('default post-build integration does not link public files', () => {
  const { pub, dist } = fixture({ '_redirects': '/old /new 301\n' });
  fs.mkdirSync(dist);
  const integration = publicAfterBuild();
  integration.hooks['astro:config:done']({ config: { publicDir: pathToFileURL(pub) } });
  integration.hooks['astro:build:done']({ dir: pathToFileURL(dist) });
  assert.deepEqual(fs.readdirSync(dist), []);
});

for (const value of ['', '0', 'true', '1']) {
  test(`Astro config enables linking only for exact opt-in: ${JSON.stringify(value)}`, {
    skip: !fs.existsSync(join(HERE, 'astro/node_modules')) && 'install astro dependencies to load the config',
  }, () => {
    const result = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import config from ${JSON.stringify(new URL('./astro/astro.config.mjs', import.meta.url).href)};
      const plugin = config.vite.plugins.find((p) => p.name === 'sitetile-public-dir');
      process.stdout.write(JSON.stringify(plugin?.configEnvironment('client') ?? null));
    `], { encoding: 'utf8', env: { ...process.env, SCRIPT_BASE: '', SITETILE_LINK_PUBLIC: value } });
    assert.deepEqual(JSON.parse(result), value === '1' ? { build: { copyPublicDir: false } } : null);
  });
}

test('real Astro build: default copy, explicit opt-in links, repeat build keeps public intact', {
  skip: !fs.existsSync(join(HERE, 'astro/node_modules')) && 'install astro dependencies to run the real build',
}, async (t) => {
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
    // The renderer ships this file even when the site has no assets/ directory.
    fs.copyFileSync(join(HERE, 'astro/public/_redirects'), join(root, 'public/_redirects'));
    fs.writeFileSync(join(root, 'public/collision.txt'), 'public collision is preserved');
    fs.writeFileSync(join(root, 'src/pages/collision.txt.js'), 'export function GET() { return new Response("generated endpoint"); }');
    const publicBefore = snapshot(join(root, 'public'));
    const build = (out, optIn) => {
      const env = { ...process.env, SCRIPT_BASE: '', SITE_URL: 'https://example.com', SITE_ID: '', SITETILE_AGENT_ARTIFACTS: '1' };
      delete env.SITETILE_LINK_PUBLIC;
      if (optIn !== undefined) env.SITETILE_LINK_PUBLIC = optIn;
      execFileSync(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', join(root, out)], {
        cwd: root, timeout: 120000, stdio: 'pipe', env,
      });
    };
    assert.equal(fs.existsSync(join(root, 'assets')), false);
    build('dist-baseline');
    const expected = snapshot(join(root, 'dist-baseline'));
    await t.test('default copies every dist file with nlink 1', () => {
      for (const rel of Object.keys(expected)) assert.equal(fs.lstatSync(join(root, 'dist-baseline', rel)).nlink, 1, rel);
    });
    await t.test('asset-less default has no shared regular-file inodes', () => {
      assert.ok(expected['_redirects'], 'the tracked renderer file is present');
      assert.deepEqual(hardLinkFindings(join(root, 'dist-baseline')), []);
    });
    build('dist-linked', '1');
    assert.deepEqual(snapshot(join(root, 'dist-linked')), expected, 'every output path and byte matches the original copy implementation');
    assert.ok(expected['index.html'].includes(Buffer.from('<html')));
    assert.equal(expected['collision.txt'].toString(), 'public collision is preserved');
    assert.ok(Object.keys(expected).length > 10, 'the full renderer emitted its build outputs');
    for (const rel of ['nested/large.bin', 'tiny.txt', '_redirects']) {
      assert.deepEqual(fs.readFileSync(join(root, 'dist-linked', rel)), publicBefore[rel]);
      assert.ok(sameInode(join(root, 'public', rel), join(root, 'dist-linked', rel)), rel);
    }
    assert.deepEqual(snapshot(join(root, 'public')), publicBefore);
    build('dist-linked', '1');
    assert.deepEqual(snapshot(join(root, 'dist-linked')), expected);
    assert.deepEqual(snapshot(join(root, 'public')), publicBefore);
    // The header pass has detached this public asset; later in-place edits stay in dist.
    fs.writeFileSync(join(root, 'dist-linked/_headers'), 'edited after build');
    assert.deepEqual(fs.readFileSync(join(root, 'public/_headers')), publicBefore['_headers']);
  } finally { fs.rmSync(engine, { recursive: true, force: true }); }
});
