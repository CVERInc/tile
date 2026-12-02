// The files a members-only post shows join it in the members-only list (astro/members-files-pass.mjs).
//   run: node packages/sitetile/members-files-pass.test.mjs   (globbed into scripts/test.sh)
//
// The build half runs real `astro build`s of small sites, through the CLI, and reads the list the
// build wrote: what a members-only post shows is listed, what anything public also names is not,
// and every listed name is the file the site worker is asked for. Without REEF_MEMBERS_FILES=1 the
// output is compared, every file as bytes, with the same build by an engine whose astro.config.mjs
// does not register the pass. The pure half hands the pass output dirs written by hand, for the
// markup a post body cannot carry (the renderer escapes raw HTML): srcset, <style>, inline style,
// `data` and media metas.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { applyMembersFiles } from './astro/members-files-pass.mjs';
import { matchVerdictRule } from '../dynamic-corals/square-shop/shop-function-template.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const walk = (d) => (existsSync(d) ? readdirSync(d) : []).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
/** Every file under a dir, as bytes, by relative path. */
const tree = (dir) => Object.fromEntries(walk(dir).map((p) => [relative(dir, p), readFileSync(p)]));
const assertSameTree = (a, b, what) => {
  const ta = tree(a);
  const tb = tree(b);
  assert.deepEqual(Object.keys(ta).sort(), Object.keys(tb).sort(), `${what}: the same files`);
  for (const k of Object.keys(ta)) assert.ok(ta[k].equals(tb[k]), `${what}: ${k} differs`);
};

// ── the pure half: markup a post body cannot carry ───────────────────────────────────────────────

const site = (files) => {
  const root = mkdtempSync(join(work, 'pure-'));
  const out = join(root, 'out');
  const pub = join(root, 'public');
  for (const [rel, body] of Object.entries(files)) {
    writeTree(out, { [rel]: body });
    if (!rel.endsWith('.html') && rel !== 'reef-verdict.json') writeTree(pub, { [rel]: body });
  }
  return { out, pub, content: join(root, 'content') };
};
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

test('members-only side: srcset candidates, <style> and inline-style url(), `data`, media metas and a template are read', () => {
  const s = site({
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(
      '<img srcset="/s1.jpg 1x, /s,2.jpg 2x"><picture><source srcset="/s3.webp"></picture>'
      + '<div style="background:url(\'/inline.jpg\')"></div><object data="/obj.pdf"></object>'
      + '<template><img src="/tpl.jpg"></template><svg><image href="/svg-href.png"/></svg>',
      `<style>.h{background-image:url(/style.jpg)}</style><meta property="og:image" content="${ORIGIN}/og.jpg">`
      + '<meta property="og:video" content="/vid.mp4"><meta name="description" content="/not-media.jpg">'),
    'devlog/index.html': page('<p>public list</p>'),
    ...Object.fromEntries(['s1.jpg', 's,2.jpg', 's3.webp', 'inline.jpg', 'obj.pdf', 'tpl.jpg', 'svg-href.png', 'style.jpg', 'og.jpg', 'vid.mp4', 'not-media.jpg']
      .map((f) => [f, 'x'])),
  });
  const r = applyMembersFiles(s.out, { publicDir: s.pub, contentDir: s.content, site: ORIGIN });
  assert.deepEqual(r.files.gated, ['/inline.jpg', '/obj.pdf', '/og.jpg', '/s,2.jpg', '/s1.jpg', '/s3.webp', '/style.jpg', '/svg-href.png', '/tpl.jpg', '/vid.mp4']);
  assert.deepEqual(r.paths, ['/devlog/secret', ...r.files.gated]);
  assert.deepEqual(JSON.parse(readFileSync(join(s.out, 'reef-verdict.json'), 'utf8')), { schemaVersion: 1, ...r });
});

test('public side: a public page naming a file in any spelling keeps it public, by name of the place', () => {
  const names = ['amp.jpg', 'pct-name.jpg', 'json.jpg', 'u.jpg', 'other-host.jpg', 'gated.jpg'];
  const s = site({
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(names.map((n) => `<img src="/${n}">`).join('')),
    'index.html': page('<img src="&#x2F;amp.jpg"><a href="/pct%2Dname.jpg">x</a><img src="https://cdn.other.example/other-host.jpg">'),
    'data.json': '{"a":"\\/json.jpg","b":"\\u002Fu.jpg"}',
    ...Object.fromEntries(names.map((f) => [f, 'x'])),
  });
  const r = applyMembersFiles(s.out, { publicDir: s.pub, contentDir: s.content, site: ORIGIN });
  assert.deepEqual(r.files.gated, ['/gated.jpg']);
  assert.deepEqual(r.files.public.map((p) => [p.path, p.because]).sort(), [
    ['/amp.jpg', 'index.html names it'], ['/json.jpg', 'data.json names it'], ['/other-host.jpg', 'index.html names it'],
    ['/pct-name.jpg', 'index.html names it'], ['/u.jpg', 'data.json names it'],
  ]);
});

test('a list with no path is left alone, and so is a dir with no list', () => {
  const s = site({ 'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: [] }), 'a.jpg': 'x' });
  assert.equal(applyMembersFiles(s.out, { publicDir: s.pub, contentDir: s.content, site: ORIGIN }), null);
  assert.equal(readFileSync(join(s.out, 'reef-verdict.json'), 'utf8'), JSON.stringify({ schemaVersion: 1, paths: [] }));
  const t = site({ 'a.jpg': 'x' });
  assert.equal(applyMembersFiles(t.out, { publicDir: t.pub, contentDir: t.content, site: ORIGIN }), null);
});

test('the renderer is wired: astro.config.mjs registers the pass last', () => {
  const config = readFileSync(join(ASTRO, 'astro.config.mjs'), 'utf8');
  assert.match(config, /integrations: \[[^\]]*agentListTwins\(\), membersFilesPass\(\)\]/);
});

// ── the build half ───────────────────────────────────────────────────────────────────────────────

const FILES_NFD = 'café.jpg';
const SECRET = [
  '---', 'title: Secret', 'date: 2026-03-01', 'visibility: private', '---',
  '![cover](/cover-listed.jpg)', '',
  'Body ![a](/m-pic.jpg) and ![b](rel.jpg) and ![c](https://members.example/abs.jpg)', '',
  '[download](/m-att.pdf)', '',
  '![/m-poster.jpg](/clip.mp4)', '',
  '![s](/shared.jpg) ![e](/pubpost.jpg) ![p](/prod.jpg) ![h](/hdr.jpg) ![r](/rw.jpg) ![x](/rx.jpg) ![d](/xdir/in.jpg)',
  '![css](/css.jpg) ![j](/island.jpg) ![he](/html-esc.jpg) ![pe](/pct-name.jpg) ![as](/_astro/own.jpg)', '',
  '![k](/%E7%85%A7%E7%89%87.jpg) ![sp](/a%20b.jpg) ![pc](/100%25.jpg) ![nfd](/cafe%CC%81.jpg) ![hash](/a%23b.jpg)', '',
].join('\n');
const MEMBERS_SITE = {
  ir: {
    '_site.md': '---\nbrand: Members Test\nlang: en-US\nlocales: en-US, zh-TW\npackages: blog\nblog-unlisted-categories: hidden\n---\n',
    'home.md': '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nSee ![shared](/shared.jpg) here.\n',
    'products/tea.md': '---\ncopy_format: words\nname: "Tea"\nmedia:\n  - /prod.jpg\n---\n',
    'posts/secret.md': SECRET,
    'posts/hidden.md': '---\ntitle: Hidden\ndate: 2026-02-01\nvisibility: private\ncategories: hidden\n---\n![cover](/cover-unlisted.jpg)\n\nText.\n',
    'posts/public.md': '---\ntitle: Open\ndate: 2026-01-01\n---\nOpen ![e](https://elsewhere.example/pubpost.jpg)\n',
    // a translation of the private post: private by its base; its first picture is its list picture
    'posts/zh-tw/secret.md': '---\ntitle: 秘密\ndate: 2026-03-01\n---\n![t](/tr-cover.jpg)\n\n![u](/tr-only.jpg)\n',
  },
  assets: {
    ...Object.fromEntries(['cover-listed.jpg', 'm-pic.jpg', 'abs.jpg', 'm-att.pdf', 'm-poster.jpg', 'clip.mp4', 'shared.jpg', 'pubpost.jpg',
      'prod.jpg', 'hdr.jpg', 'rw.jpg', 'rx.jpg', 'xdir/in.jpg', 'devlog/rel.jpg', 'devlog/secret/rel.jpg', 'css.jpg', 'island.jpg',
      'html-esc.jpg', 'pct-name.jpg', '_astro/own.jpg', '照片.jpg', 'a b.jpg', '100%.jpg', FILES_NFD, 'a#b.jpg', 'cover-unlisted.jpg',
      'tr-cover.jpg', 'tr-only.jpg'].map((f) => [f, `file ${f}`])),
    '_headers': '/hdr.jpg\n  Cache-Control: public, max-age=31536000, immutable\n',
    '_redirects': '/alias.jpg /rw.jpg 200\n',
    '_routes.json': JSON.stringify({ version: 1, include: ['/*'], exclude: ['/rx.jpg', '/xdir'] }),
    'extra.css': '.x{background:url("/css.jpg")}\n',
    'notes.html': '<!DOCTYPE html><html><body><img src="&#47;html-esc.jpg"><a href="/pct%2Dname.jpg">x</a></body></html>\n',
    // a JSON-escaped island: `\/` for every slash
    'island.json': '{"img":"\\/island.jpg"}\n',
  },
};
const PUBLIC_SITE = {
  ir: {
    '_site.md': '---\nbrand: Open Test\nlang: en\npackages: blog\n---\n',
    'home.md': '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nHello.\n',
    'posts/open.md': '---\ntitle: Open\ndate: 2026-01-01\n---\n![a](/open.jpg) ![b](/second.jpg)\n',
  },
  assets: { 'open.jpg': 'x', 'second.jpg': 'y' },
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · members-files-pass END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  // The reference engine: this checkout with the pass taken out of astro.config.mjs, every other file
  // the same (symlinked; the renderer copied, because a build stages content into it).
  const shadowEngine = () => {
    const root = join(work, '_engine-without-members-files');
    mkdirSync(root, { recursive: true });
    for (const n of readdirSync(ENGINE)) if (n !== 'packages' && n !== '.git') symlinkSync(join(ENGINE, n), join(root, n));
    mkdirSync(join(root, 'packages'), { recursive: true });
    for (const n of readdirSync(join(ENGINE, 'packages'))) if (n !== 'sitetile') symlinkSync(join(ENGINE, 'packages', n), join(root, 'packages', n));
    const skip = new Set([join(ASTRO, 'node_modules'), join(ASTRO, 'dist'), join(ASTRO, '.astro')]);
    cpSync(join(ENGINE, 'packages/sitetile'), join(root, 'packages/sitetile'), { recursive: true, filter: (src) => !skip.has(src) });
    const astro = join(root, RENDERER_SUBPATH);
    symlinkSync(realpathSync(join(ASTRO, 'node_modules')), join(astro, 'node_modules'));
    const cfgPath = join(astro, 'astro.config.mjs');
    const cfg = readFileSync(cfgPath, 'utf8');
    const stripped = cfg.replace(/,\s*membersFilesPass\(\)/, '');
    if (stripped === cfg) throw new Error('shadow engine: membersFilesPass() not found in astro.config.mjs');
    writeFileSync(cfgPath, stripped);
    return root;
  };
  const build = (name, fixture, { engine = ENGINE, env = {}, tag = 'out' } = {}) => {
    const dir = join(work, name);
    if (!existsSync(join(dir, 'ir'))) { writeTree(join(dir, 'ir'), fixture.ir); writeTree(join(dir, 'assets'), fixture.assets); }
    const outDir = join(dir, tag);
    const childEnv = { ...process.env, ...env };
    for (const k of ['REEF_MEMBERS_FILES', 'REEF_ONLY_POSTS']) if (!(k in env)) delete childEnv[k];
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), join(dir, 'ir'), outDir,
      '--assets', join(dir, 'assets'), '--site-url', ORIGIN, '--engine', engine], { encoding: 'utf8', env: childEnv });
    return { outDir, code: r.status, log: `${r.stdout || ''}\n${r.stderr || ''}` };
  };
  const ok = (b) => { assert.equal(b.code, 0, `the build failed:\n${b.log.slice(-1500)}`); return b; };
  const list = (b) => JSON.parse(readFileSync(join(ok(b).outDir, 'reef-verdict.json'), 'utf8'));

  const shadow = shadowEngine();
  const on = build('members', MEMBERS_SITE, { env: { REEF_MEMBERS_FILES: '1' } });
  const GATED = ['/100%.jpg', '/a b.jpg', '/abs.jpg', '/café.jpg', '/clip.mp4', '/cover-unlisted.jpg', '/devlog/rel.jpg',
    '/devlog/secret/rel.jpg', '/hdr.jpg', '/m-att.pdf', '/m-pic.jpg', '/m-poster.jpg', '/tr-only.jpg', '/照片.jpg'];

  test('listed: a picture, an attachment, a poster and its video, relative and own-origin absolute addresses, a translation\'s file', () => {
    const { files } = list(on);
    for (const f of ['/m-pic.jpg', '/m-att.pdf', '/m-poster.jpg', '/clip.mp4', '/devlog/secret/rel.jpg', '/abs.jpg', '/tr-only.jpg']) {
      assert.ok(files.gated.includes(f), `${f} is members-only`);
    }
  });
  test('listed: the cover of a members-only post in an unlisted category (no post list draws it)', () => {
    assert.ok(list(on).files.gated.includes('/cover-unlisted.jpg'));
  });
  test('listed: a file only _headers names', () => {
    assert.ok(list(on).files.gated.includes('/hdr.jpg'));
  });
  test('🔴 public page also names it: not listed, and the place is named', () => {
    const { files } = list(on);
    const kept = Object.fromEntries(files.public.map((p) => [p.path, p.because]));
    assert.equal(kept['/shared.jpg'], 'content/home.md names it');                    // a public page's source
    assert.equal(kept['/pubpost.jpg'], 'devlog/index.html names it');                 // by an address on another host
    assert.equal(kept['/css.jpg'], 'extra.css names it');                             // public CSS
    assert.equal(kept['/island.jpg'], 'island.json names it');                        // JSON-escaped
    assert.equal(kept['/html-esc.jpg'], 'notes.html names it');                       // HTML-escaped
    assert.equal(kept['/pct-name.jpg'], 'notes.html names it');                       // percent-encoded
    assert.match(kept['/rw.jpg'], /^_redirects rewrites/);                            // a 200 rewrite target
    assert.match(kept['/rx.jpg'], /^_routes\.json excludes \/rx\.jpg/);               // a plain exclude
    assert.match(kept['/xdir/in.jpg'], /^_routes\.json excludes \/xdir/);             // under an excluded folder
    assert.match(kept['/cover-listed.jpg'], /names it$/);                             // the list picture
    assert.match(kept['/tr-cover.jpg'], /names it$/);                                 // the translation's list picture
    for (const f of Object.keys(kept)) assert.ok(!files.gated.includes(f), f);
  });
  test('🔴 product copy: a picture its `media:` names stays public', () => {
    const { files } = list(on);
    assert.equal(files.public.find((p) => p.path === '/prod.jpg')?.because, 'content/products/tea.md names it');
    assert.ok(!files.gated.includes('/prod.jpg'));
  });
  test('nothing under /_astro/ is listed', () => {
    assert.ok(existsSync(join(on.outDir, '_astro/own.jpg')), 'the fixture file reached the output');
    assert.ok(!list(on).paths.some((p) => p.startsWith('/_astro/')));
  });
  test('the list: post paths as before, then the file paths sorted; files.gated is that tail', () => {
    const l = list(on);
    assert.deepEqual(l.paths.slice(0, 3), ['/devlog/secret', '/devlog/hidden', '/zh-tw/devlog/secret']);
    assert.deepEqual(l.files.gated, GATED);
    assert.deepEqual(l.paths, [...l.paths.slice(0, 3), ...GATED]);
    assert.equal(l.schemaVersion, 1);
  });
  test('🔴 CJK, space, % and NFD names are listed as the file the worker is asked for; a # name is reported, not listed', () => {
    const l = list(on);
    const contract = join(work, 'contract.json');
    writeFileSync(contract, JSON.stringify({
      schemaVersion: 2, bindingName: 'RSP', forward: [{ match: 'prefix', value: '/api/', methods: ['GET'] }],
      verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
      onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
    }));
    const worker = join(work, 'worker.mjs');
    execFileSync(process.execPath, [join(ENGINE, 'packages/dynamic-corals/square-shop/emit-shop-function.mjs'), '--api-contract', contract,
      '--gated-manifest', join(on.outDir, 'reef-verdict.json'), '--api', 'https://api.example', '--out', worker], { stdio: ['ignore', 'ignore', 'pipe'] });
    const line = readFileSync(worker, 'utf8').split('\n').find((l2) => /^\s*const CFG = /.test(l2));
    const rules = JSON.parse(line.replace(/^\s*const CFG = /, '').replace(/;\s*$/, '')).apiTransport.verdict;
    // the request a browser sends for each file, spelled from its name on disk (NFD stays NFD)
    for (const onDisk of ['照片.jpg', 'a b.jpg', '100%.jpg', FILES_NFD, 'm-pic.jpg']) {
      assert.ok(existsSync(join(on.outDir, onDisk)), `${onDisk} is in the output`);
      const request = '/' + encodeURIComponent(onDisk);
      assert.ok(matchVerdictRule(rules, request), `${request} meets a members-only rule`);
    }
    assert.ok(l.files.gated.includes('/café'.normalize() + '.jpg'), 'the NFD name is listed in NFC');
    for (const request of ['/shared.jpg', '/a%23b.jpg', '/prod.jpg']) assert.equal(matchVerdictRule(rules, request), null, `${request} stays public`);
    const hash = l.files.public.find((p) => p.path === '/a#b.jpg');
    assert.ok(hash, 'the # name is reported');
    assert.match(hash.because, /#/);
    assert.ok(!l.paths.includes('/a#b.jpg'));
  });

  // Without the input: the same build by an engine that does not register the pass.
  const ref = build('members', MEMBERS_SITE, { engine: shadow, tag: 'ref' });
  const unset = build('members', MEMBERS_SITE, { tag: 'unset' });
  const other = build('members', MEMBERS_SITE, { env: { REEF_MEMBERS_FILES: 'true' }, tag: 'true' });
  test('🔴 without the input (unset): byte-identical to the build without the pass, a site with members-only posts', () => {
    assertSameTree(ok(unset).outDir, ok(ref).outDir, 'unset');
    assert.equal(JSON.parse(readFileSync(join(unset.outDir, 'reef-verdict.json'), 'utf8')).paths.length, 3, 'the list holds the post paths only');
  });
  test('🔴 without the input (set to a value other than 1): byte-identical to the build without the pass', () => {
    assertSameTree(ok(other).outDir, ok(ref).outDir, 'REEF_MEMBERS_FILES=true');
  });

  const narrowRef = build('members', MEMBERS_SITE, { engine: shadow, env: { REEF_ONLY_POSTS: 'secret' }, tag: 'narrow-ref' });
  const narrowUnset = build('members', MEMBERS_SITE, { env: { REEF_ONLY_POSTS: 'secret' }, tag: 'narrow-unset' });
  const narrowZero = build('members', MEMBERS_SITE, { env: { REEF_ONLY_POSTS: 'secret', REEF_MEMBERS_FILES: '0' }, tag: 'narrow-0' });
  const narrowOn = build('members', MEMBERS_SITE, { env: { REEF_ONLY_POSTS: 'secret', REEF_MEMBERS_FILES: '1' }, tag: 'narrow-1' });
  test('🔴 without the input, a narrowed render is not refused (unset, and 0), and is the build without the pass', () => {
    assertSameTree(ok(narrowUnset).outDir, ok(narrowRef).outDir, 'narrowed, unset');
    assertSameTree(ok(narrowZero).outDir, narrowRef.outDir, 'narrowed, REEF_MEMBERS_FILES=0');
  });
  test('with the input, a narrowed render of a site with members-only posts is refused: a full render is needed', () => {
    assert.notEqual(narrowOn.code, 0, 'the narrowed build must fail');
    assert.match(narrowOn.log, /a full render is needed/);
  });

  const openOn = build('open', PUBLIC_SITE, { env: { REEF_MEMBERS_FILES: '1' } });
  const openRef = build('open', PUBLIC_SITE, { engine: shadow, env: { REEF_MEMBERS_FILES: '1' }, tag: 'ref' });
  const openNarrow = build('open', PUBLIC_SITE, { env: { REEF_MEMBERS_FILES: '1', REEF_ONLY_POSTS: 'open' }, tag: 'narrow' });
  test('no members-only post: byte-identical output with the input, and a narrowed render is not refused', () => {
    assertSameTree(ok(openOn).outDir, ok(openRef).outDir, 'no members-only post');
    assert.deepEqual(JSON.parse(readFileSync(join(openOn.outDir, 'reef-verdict.json'), 'utf8')).paths, []);
    ok(openNarrow);
  });
}
