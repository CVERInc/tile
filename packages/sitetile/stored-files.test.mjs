// A site file held in a separate file store, recorded in public/ by a pointer (stored-file.mjs):
//   run: node packages/sitetile/stored-files.test.mjs   (globbed into scripts/test.sh)
//
// The first half asks the modules. The second builds one small site twice through the CLI, once with
// its media as files and once as pointers, and compares the two outputs: everything except the media
// itself has to be the same bytes, with the members-only selection on and off.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { applyMembersFiles, STORED_POINTERS_MARKER } from './astro/members-files-pass.mjs';
import { linkPublicDir } from './astro/public-dir.mjs';
import { checkStoredFiles, storedFilesPass, yieldToStoredFiles } from './astro/stored-files-pass.mjs';
import { appleTouchPng } from './icon-core.mjs';
import { parseStoredFile, servedNameOf, STORED_MAX_BYTES, STORED_SUFFIX } from './stored-file.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const ORIGIN = 'https://stored.example';
const work = mkdtempSync(join(tmpdir(), 'stored-files-'));
const SHA = 'a'.repeat(64);
const pointer = (extra = {}) => JSON.stringify({ 'reef-stored': 1, sha256: SHA, size: 1234, type: 'image/jpeg', ...extra });

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
};
const dirOf = (files) => writeTree(mkdtempSync(join(work, 'd-')), files);

// ── the pointer ──────────────────────────────────────────────────────────────────────────────────

test('a valid pointer is read, with and without a size in pixels', () => {
  const read = (s) => parseStoredFile(Buffer.from(s), 'a.jpg.reef-stored');
  assert.deepEqual(read(pointer()), { sha256: SHA, size: 1234, type: 'image/jpeg' });
  assert.deepEqual(read(pointer({ width: 640, height: 480 })), { sha256: SHA, size: 1234, type: 'image/jpeg', width: 640, height: 480 });
  assert.equal(read(pointer({ size: 0 })).size, 0);
  assert.equal(read(pointer().padEnd(STORED_MAX_BYTES)).size, 1234, 'exactly at the limit');
});

test('🔴 any other shape is refused, and the file is named', () => {
  const bad = {
    'not JSON': 'x', 'an array': '[]', null: 'null', empty: '',
    'a BOM': '\ufeff' + pointer(),
    'not UTF-8': Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('"}')]),
    'too large': pointer().padEnd(STORED_MAX_BYTES + 1),
    'version 2': pointer({ 'reef-stored': 2 }), 'version "1"': pointer({ 'reef-stored': '1' }), 'no version': JSON.stringify({ sha256: SHA, size: 1, type: 'a/b' }),
    'unknown key': pointer({ note: 'x' }),
    'short sha256': pointer({ sha256: 'ab' }), 'upper-case sha256': pointer({ sha256: 'A'.repeat(64) }),
    'negative size': pointer({ size: -1 }), 'fractional size': pointer({ size: 1.5 }), 'size as text': pointer({ size: '1' }),
    'no type': pointer({ type: undefined }), 'a type with a line break': pointer({ type: 'image/png\nx: y' }), 'not a type': pointer({ type: 'jpeg' }),
    'width alone': pointer({ width: 1 }), 'height alone': pointer({ height: 1 }), 'zero width': pointer({ width: 0, height: 1 }),
    'null size in pixels': pointer({ width: null, height: null }),
  };
  for (const [what, body] of Object.entries(bad)) {
    assert.throws(() => parseStoredFile(Buffer.from(body), 'm/a.jpg.reef-stored'), /m\/a\.jpg\.reef-stored is not a valid stored-file pointer/, what);
    assert.throws(() => checkStoredFiles(dirOf({ 'm/a.jpg.reef-stored': body })), /m\/a\.jpg\.reef-stored/, what);
  }
});

test('the suffix is reserved: it names a file, once', () => {
  assert.equal(servedNameOf('a/b.jpg'), null);
  assert.equal(servedNameOf('a/b.jpg.reef-stored'), 'a/b.jpg');
  for (const rel of ['.reef-stored', 'a/.reef-stored', 'a.jpg.reef-stored.reef-stored']) assert.throws(() => servedNameOf(rel), /not a valid stored-file pointer/, rel);
});

test('🔴 a file and a pointer for one name are refused, also across Unicode forms; a linked pointer is refused', () => {
  assert.throws(() => checkStoredFiles(dirOf({ 'a.jpg': 'x', 'a.jpg.reef-stored': pointer() })), /a\.jpg is in public\/ both/);
  assert.throws(() => checkStoredFiles(dirOf({ ['café.jpg'.normalize('NFD')]: 'x', ['café.jpg'.normalize('NFC') + STORED_SUFFIX]: pointer() })), /both/);
  const linked = dirOf({ 'real.txt': pointer() });
  symlinkSync(join(linked, 'real.txt'), join(linked, 'b.jpg.reef-stored'));
  assert.throws(() => checkStoredFiles(linked), /b\.jpg\.reef-stored .*not a regular file/);
  assert.deepEqual([...checkStoredFiles(dirOf({ 'a.jpg': 'x', 'b/a.jpg.reef-stored': pointer() })).keys()], ['b/a.jpg']);
});

test('a platform file the build reads cannot be a stored file', () => {
  for (const name of ['_headers', '_redirects', '_routes.json']) assert.throws(() => checkStoredFiles(dirOf({ [name + STORED_SUFFIX]: pointer() })), /the build has to read/);
});

test('after the build a pointer takes its address from a generated file; a generated text file is refused', () => {
  const out = dirOf({ 'apple-touch-icon.png': 'badge', 'keep.png': 'x', 'sitemap.xml': '<urlset/>' });
  const stored = (name) => checkStoredFiles(dirOf({ [name + STORED_SUFFIX]: pointer() }));
  assert.deepEqual(yieldToStoredFiles(out, stored('apple-touch-icon.png')), ['apple-touch-icon.png']);
  assert.deepEqual(readdirSync(out).sort(), ['keep.png', 'sitemap.xml']);
  assert.throws(() => yieldToStoredFiles(out, stored('sitemap.xml')), /sitemap\.xml/);
  assert.ok(existsSync(join(out, 'sitemap.xml')));
});

test('no pointer: neither step changes the output', () => {
  const pub = dirOf({ 'a.jpg': 'x', 'b/c.txt': 'y' });
  const out = dirOf({ 'a.jpg': 'x', 'index.html': 'z' });
  const pass = storedFilesPass();
  pass.hooks['astro:config:done']({ config: { publicDir: pathToFileURL(pub + '/') } });
  pass.hooks['astro:build:start']();
  pass.hooks['astro:build:done']({ dir: pathToFileURL(out + '/') });
  assert.deepEqual(readdirSync(out).sort(), ['a.jpg', 'index.html']);
  assert.equal(checkStoredFiles(join(pub, 'absent')).size, 0, 'no public/ at all');
});

// ── the members-only list ────────────────────────────────────────────────────────────────────────

const page = (body) => `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;
/** The pass over an output holding `pages` and `media`, the media also in public/. */
const select = (pages, media) => {
  const out = dirOf({ 'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }), ...pages, ...media });
  return applyMembersFiles(out, { publicDir: dirOf(media), contentDir: join(out, 'no-content'), site: ORIGIN });
};
const asPointers = (media) => Object.fromEntries(Object.keys(media).map((k) => [k + STORED_SUFFIX, pointer()]));

test('🔴 a pointer is selected exactly as a file of its served name is', () => {
  const media = { 'm.jpg': 'x', 'a b.jpg': 'x', '照片.jpg': 'x', 'a#b.jpg': 'x', 'both.jpg': 'x', 'moved.jpg': 'x', 'under/x.pdf': 'x', 'clip.mp4': 'x', 'favicon.png': 'x', 'unused.jpg': 'x' };
  const pages = {
    'devlog/secret/index.html': page('<img src="/m.jpg"><img src="/a%20b.jpg"><img src="/%E7%85%A7%E7%89%87.jpg"><img src="/a%23b.jpg"><img src="/both.jpg">'
      + '<img src="/moved.jpg"><a href="/under/x.pdf">x</a><video src="/clip.mp4"></video><img src="/favicon.png">'),
    'index.html': page('<img src="/both.jpg">'),
    '_redirects': '/old.jpg /moved.jpg 301\n',
  };
  const real = select(pages, media);
  assert.deepEqual(real.files.gated, ['/a b.jpg', '/clip.mp4', '/m.jpg', '/under/x.pdf', '/照片.jpg'], 'CONTROL: the files');
  assert.deepEqual(select(pages, asPointers(media)), real);
});

test('🔴 the pass refuses a broken pointer, a name held both ways, and a public text file it cannot read', () => {
  const pages = { 'devlog/secret/index.html': page('<img src="/m.jpg">') };
  assert.throws(() => select(pages, { 'm.jpg.reef-stored': '{}' }), /m\.jpg\.reef-stored/);
  assert.throws(() => select(pages, { 'm.jpg': 'x', 'm.jpg.reef-stored': pointer() }), /both/);
  assert.throws(() => select(pages, { 'm.jpg.reef-stored': pointer(), 'data.json.reef-stored': pointer() }), /data\.json\.reef-stored: the build has to read/);
});

test('the marker a builder looks for is in the source of the pass', () => {
  assert.equal(STORED_POINTERS_MARKER, 'members-files-stored-pointers');
  assert.ok(readFileSync(join(ASTRO, 'members-files-pass.mjs'), 'utf8').includes('members-files-stored-pointers'));
});

// ── reading public/ ──────────────────────────────────────────────────────────────────────────────

test('picture size, existence and the icon source, read from pointers', () => {
  const root = dirOf({
    'public/sized.avif.reef-stored': pointer({ type: 'image/avif', width: 800, height: 600 }),
    'public/unsized.jpg.reef-stored': pointer(),
    'public/圖.jpg.reef-stored': pointer({ width: 3, height: 4 }),
    'public/broken.jpg.reef-stored': '{}',
    'public/mark.png.reef-stored': pointer({ type: 'image/png' }),
    'public/plain.txt': 'x',
  });
  const mod = (rel) => JSON.stringify(pathToFileURL(join(ASTRO, 'src/lib', rel)).href);
  // public-file.mjs takes public/ from the working directory when it is loaded.
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { localImageSize } = await import(${mod('image-size.mjs')});
    const { readPublic, publicHas } = await import(${mod('public-file.mjs')});
    const attempt = (f) => { try { return f(); } catch (e) { return 'threw: ' + e.message; } };
    console.log(JSON.stringify({
      sized: localImageSize('/sized.avif?v=1'), encoded: localImageSize('/%E5%9C%96.jpg'), unsized: localImageSize('/unsized.jpg'),
      missing: localImageSize('/none.jpg'), broken: attempt(() => localImageSize('/broken.jpg')),
      has: [publicHas('sized.avif'), publicHas('plain.txt'), publicHas('none.png')],
      jpeg: readPublic('unsized.jpg'), png: attempt(() => readPublic('mark.png')), none: readPublic('none.png'),
    }));`], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  assert.deepEqual(got.sized, { width: 800, height: 600 });
  assert.deepEqual(got.encoded, { width: 3, height: 4 });
  assert.equal(got.unsized, null);
  assert.equal(got.missing, null);
  assert.match(got.broken, /^threw: broken\.jpg\.reef-stored/);
  assert.deepEqual(got.has, [true, true, false]);
  assert.equal(got.jpeg, null, 'a stored JPEG is not an icon source, as its bytes would say');
  assert.match(got.png, /^threw: mark\.png\.reef-stored: .*needs the file itself/);
  assert.equal(got.none, null);
});

// ── whole builds ─────────────────────────────────────────────────────────────────────────────────

const PNG = Buffer.from(appleTouchPng({ brand: 'Owner' }));   // a real 180×180 PNG
const IR = {
  '_site.md': '---\nbrand: Stored Test\nlang: en-US\npackages: blog\n---\n',
  'home.md': '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nSee ![s](/shared.png).\n',
  'posts/secret.md': '---\ntitle: Secret\ndate: 2026-03-01\nvisibility: private\n---\nText.\n\n![c](/list-cover.png)\n\n![a](/only-members.png) ![s](/shared.png)\n\n[d](/only-members.pdf)\n',
  'posts/open.md': '---\ntitle: Open\ndate: 2026-01-01\n---\n![o](/cover.png)\n\nText.\n',
};
const MEDIA = { 'cover.png': 'image/png', 'list-cover.png': 'image/png', 'only-members.png': 'image/png', 'shared.png': 'image/png', 'only-members.pdf': 'application/pdf', 'apple-touch-icon.png': 'image/png' };
const FILES = Object.fromEntries(Object.keys(MEDIA).map((k) => [k, PNG]));
const POINTERS = Object.fromEntries(Object.entries(MEDIA).map(([k, type]) => [k + STORED_SUFFIX,
  pointer({ type, size: PNG.length, ...(type === 'image/png' ? { width: 180, height: 180 } : {}) })]));

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · stored-files END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const tree = (dir) => Object.fromEntries(walk(dir).map((p) => [relative(dir, p), readFileSync(p)]));
  const sameTree = (a, b, what) => {
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `${what}: the same files`);
    for (const k of Object.keys(a)) assert.ok(a[k].equals(b[k]), `${what}: ${k} differs`);
  };
  const without = (files, names) => Object.fromEntries(Object.entries(files).filter(([k]) => !names.includes(k)));
  const ir = writeTree(join(work, 'ir'), IR);
  let n = 0;
  const run = (assets, { members, engine = ENGINE, extraEnv = {} } = {}) => {
    const outDir = join(work, `out-${++n}`);
    const env = { ...process.env };
    for (const k of ['REEF_MEMBERS_FILES', 'REEF_ONLY_POSTS']) delete env[k];
    if (members) env.REEF_MEMBERS_FILES = '1';
    Object.assign(env, extraEnv);
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), ir, outDir, '--assets', dirOf(assets), '--site-url', ORIGIN, '--engine', engine], { encoding: 'utf8', env });
    return { outDir, code: r.status, log: `${r.stdout || ''}\n${r.stderr || ''}` };
  };
  const built = (...args) => { const r = run(...args); assert.equal(r.code, 0, `the build failed:\n${r.log.slice(-1500)}`); return tree(r.outDir); };

  for (const members of [false, true]) {
    test(`🔴 members-only selection ${members ? 'on' : 'off'}: a site of pointers builds to the same bytes as the site of files, the media aside`, () => {
      const files = built(FILES, { members });
      const stored = built(POINTERS, { members });
      for (const k of Object.keys(MEDIA)) {
        assert.ok(files[k].equals(PNG), `CONTROL: ${k} is the file`);
        assert.equal(stored[k], undefined, `nothing is written at ${k}`);
        assert.equal(stored[k + STORED_SUFFIX].toString(), POINTERS[k + STORED_SUFFIX]);
      }
      const rest = without(stored, Object.keys(POINTERS));
      sameTree(rest, without(files, Object.keys(MEDIA)), 'the rest');
      for (const [k, body] of Object.entries(rest)) assert.ok(!body.includes('reef-stored'), `${k} names a pointer`);
      assert.match(rest['devlog/index.html'].toString(), /<img[^>]*cover\.png[^>]*width="180"[^>]*height="180"/, 'the card has its size');
      const list = JSON.parse(rest['reef-verdict.json']);
      if (members) assert.deepEqual(list.files.gated, ['/only-members.pdf', '/only-members.png']);
      else assert.deepEqual(list.paths, ['/devlog/secret']);
    });
  }

  test('🔴 a broken pointer stops the build before a page is rendered, with the selection off, and is named', () => {
    const r = run({ 'unused/x.jpg.reef-stored': '{"reef-stored":2}' });
    assert.notEqual(r.code, 0);
    assert.match(r.log, /unused\/x\.jpg\.reef-stored is not a valid stored-file pointer/);
  });

  test('a pointer at the address of a page\'s markdown copy is a collision, as a file there is', () => {
    const r = run({ 'index.md.reef-stored': pointer({ type: 'text/markdown' }) }, { extraEnv: { SITETILE_AGENT_ARTIFACTS: '1' } });
    assert.notEqual(r.code, 0);
    assert.match(r.log, /assets already carry \/index\.md/);
  });

  // Link-preview cards are drawn into the output after the build (og/build-og.mjs).
  const CARD = 'og/devlog/a.png';
  const cardPage = (head) => `<!DOCTYPE html><html><head><meta property="og:title" content="A">${head}</head><body></body></html>`;
  const CLAIM = `<meta property="og:image" content="${ORIGIN}/${CARD}">`;
  const NO_RENDERER = 'data:text/javascript,' + encodeURIComponent(`import Module from 'node:module';
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (s, ...rest) { if (s === 'satori') throw new Error('no renderer here'); return resolve.call(this, s, ...rest); };`);
  /** Draw the cards of an output, and return the output afterwards. */
  const drawCards = (out, { args = [], preload } = {}) => {
    const r = spawnSync(process.execPath, [...(preload ? ['--import', preload] : []), join(ENGINE, 'packages/sitetile/og/build-og.mjs'), out, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { files: tree(out), log: r.stdout };
  };
  const OWNERS = { file: { [CARD]: PNG }, pointer: { [CARD + STORED_SUFFIX]: pointer({ type: 'image/png' }) } };
  const drawBoth = (head, more = {}, options = {}) => Object.fromEntries(Object.entries(OWNERS).map(([kind, media]) =>
    [kind, drawCards(dirOf({ 'devlog/a/index.html': cardPage(head), ...media, ...more }), options)]));

  test('share image: a path no page claims keeps its file or its pointer', () => {
    const { file, pointer: stored } = drawBoth('');
    assert.ok(file.files[CARD].equals(PNG));
    assert.deepEqual(Object.keys(stored.files).sort(), ['devlog/a/index.html', CARD + STORED_SUFFIX]);
    assert.equal(stored.files[CARD + STORED_SUFFIX].toString(), OWNERS.pointer[CARD + STORED_SUFFIX]);
  });

  test('🔴 share image: the card a page claims replaces a pointer at its path, as it replaces a file', () => {
    const { file, pointer: stored } = drawBoth(CLAIM);
    assert.match(stored.log, /1 rendered/);
    assert.ok(!file.files[CARD].equals(PNG), 'CONTROL: the card replaced the file');
    sameTree(stored.files, file.files, 'the card');
  });

  test('🔴 share image: so does a card that is kept, offered under --reuse or already in place', () => {
    const drawn = drawBoth(CLAIM).file.files;
    const reused = drawBoth(CLAIM, {}, { args: ['--reuse', dirOf({ [CARD]: drawn[CARD] })] }).pointer;
    assert.match(reused.log, /0 rendered, 1 unchanged/);
    sameTree(reused.files, drawn, 'offered');
    const inPlace = drawCards(dirOf({ 'devlog/a/index.html': cardPage(CLAIM), ...OWNERS.pointer, [CARD]: drawn[CARD] }));
    assert.match(inPlace.log, /0 rendered, 1 unchanged/);
    sameTree(inPlace.files, drawn, 'in place');
  });

  test('🔴 share image: an optional card that cannot be drawn leaves neither a file nor a pointer', () => {
    const { file, pointer: stored } = drawBoth(CLAIM + '<meta name="sitetile:og-card" content="optional">', {}, { preload: NO_RENDERER });
    assert.match(stored.log, /1 omitted/);
    assert.deepEqual(Object.keys(file.files), ['devlog/a/index.html'], 'CONTROL: the file is gone');
    sameTree(stored.files, file.files, 'no card');
  });

  test('🔴 share image: an output hard-linked to the site\'s files loses the pointer, the site keeps it', () => {
    const site = dirOf(OWNERS.pointer);
    const out = dirOf({ 'devlog/a/index.html': cardPage(CLAIM) });
    linkPublicDir(site, out);
    const link = join(site, CARD + STORED_SUFFIX);
    assert.equal(statSync(link).ino, statSync(join(out, CARD + STORED_SUFFIX)).ino, 'CONTROL: one file, two names');
    assert.deepEqual(Object.keys(drawCards(out).files).sort(), ['devlog/a/index.html', CARD]);
    assert.deepEqual(Object.keys(tree(site)), [CARD + STORED_SUFFIX]);
    assert.equal(readFileSync(link, 'utf8'), OWNERS.pointer[CARD + STORED_SUFFIX]);
  });

  test('no pointer: byte-identical to the build of an engine that does not register the pass', () => {
    const root = join(work, '_engine-without-pass');
    mkdirSync(join(root, 'packages'), { recursive: true });
    for (const name of readdirSync(ENGINE)) if (name !== 'packages' && name !== '.git') symlinkSync(join(ENGINE, name), join(root, name));
    for (const name of readdirSync(join(ENGINE, 'packages'))) if (name !== 'sitetile') symlinkSync(join(ENGINE, 'packages', name), join(root, 'packages', name));
    const skip = new Set(['node_modules', 'dist', '.astro'].map((d) => join(ASTRO, d)));
    cpSync(join(ENGINE, 'packages/sitetile'), join(root, 'packages/sitetile'), { recursive: true, filter: (src) => !skip.has(src) });
    symlinkSync(realpathSync(join(ASTRO, 'node_modules')), join(root, RENDERER_SUBPATH, 'node_modules'));
    const config = join(root, RENDERER_SUBPATH, 'astro.config.mjs');
    const source = readFileSync(config, 'utf8');
    const stripped = source.replace(' storedFilesPass(),', '');
    assert.notEqual(stripped, source, 'the pass is registered');
    writeFileSync(config, stripped);
    sameTree(built(FILES, { members: true }), built(FILES, { members: true, engine: root }), 'no pointer');
  });
}
