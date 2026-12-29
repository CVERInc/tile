// A page whose address ends in a page extension (`/2023/11/x.html`) names that address as its own, and
// answers there.   run: node packages/sitetile/html-addresses.test.mjs   (globbed into scripts/test.sh)
//
// The build writes the page as the folder `2023/11/x.html/`, so the path the page is rendered under
// ends in a slash. The post list, the feed and the sitemap give the address without it. The canonical
// link, og:url, the structured data, the share links and the language alternates must say the same.
//
// The built half needs the renderer's dependencies and SAYS SO when they are absent, the same shape as
// form-home-locale.test.mjs. The pure half runs regardless.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import * as sitemap from './astro/src/lib/sitemap.mjs';
import { autoTrailingSlashAssets } from '../dynamic-corals/square-shop/fixtures/auto-trailing-slash-assets.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const SHOP = join(ENGINE, 'packages/dynamic-corals/square-shop');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// ── the pure half ────────────────────────────────────────────────────────────────────────────
await test('pageAddress drops the slash after a page extension and touches nothing else', () => {
  for (const [path, address] of [
    ['/2023/11/x.html/', '/2023/11/x.html'], ['/x.HTM/', '/x.HTM'], ['/old/page.php/', '/old/page.php'],
    ['/caf%C3%A9.html/', '/caf%C3%A9.html'], ['/zh-tw/a.b.html/', '/zh-tw/a.b.html'], ['/x.html', '/x.html'],
  ]) assert.equal(sitemap.pageAddress(path), address);
  for (const same of ['/', '/about/', '/about', '/v1.2/', '/v1.2', '/html/', '/x.html/more/', '/x.htmlx/', '/logo.png/', '/x.html//'])
    assert.equal(sitemap.pageAddress(same), same);
});

await test('the renderer and the site worker hold the same list of page extensions', () => {
  const list = /const PAGE_EXTENSIONS = new Set\((\[[^\]]*\])\)/.exec(readFileSync(join(SHOP, 'shop-function-template.js'), 'utf8'));
  assert.ok(list, 'the worker template no longer declares PAGE_EXTENSIONS as a literal list');
  assert.deepEqual([...sitemap.PAGE_EXTENSIONS].sort(), JSON.parse(list[1].replaceAll("'", '"')).sort());
});

// ── the real half: IR in, HTML and a worker out ──────────────────────────────────────────────
const md = (fm, body) => `---\n${fm}\n---\n\n${body}\n`;
const IR = {
  '_site.md': '---\nbrand: Lantern Bay\nlang: en-US\nlocales: en-US, zh-TW\npackages: blog\nblog-path: /blog\nblog-url-pattern: /%year%/%monthnum%/%postname%.html\nblog-share: email, facebook, twitter, x\nblog-tag-routes: true\n---\n',
  'home.md': md('sitetile-page: home\ntitle: Home', '## Home\n%% sitetile: prose %%\n\nHello.'),
  'about.md': md('sitetile-page: about\ntitle: About', '## About\n%% sitetile: prose %%\n\nAbout us.'),
  'zh-tw/home.md': md('sitetile-page: home\ntitle: 首頁\nlang: zh-TW', '## 首頁\n%% sitetile: prose %%\n\n你好。'),
  'posts/x.md': md('title: Post X\ndate: 2023-11-05\ntags: [news, notes.html]', 'Body of post X.'),
  'posts/members.md': md('title: Members\ndate: 2023-11-06\nvisibility: private', 'Body for members.'),
  'posts/slashed.md': md('title: Slashed\ndate: 2023-11-07\npermalink: /fin/index.html/', 'Written with its slash.'),
  'posts/versioned.md': md('title: Version\ndate: 2023-11-08\npermalink: /v1.2', 'Release body.'),
  'posts/zh-tw/x.md': md('title: 文章\ndate: 2023-11-05\ntags: [news]', '文章內文。'),
};
const SITE = 'https://example.com';
const decode = (s) => s.replaceAll('&amp;', '&');
const attr = (html, re) => [...html.matchAll(re)].map((m) => decode(m[1]));
const declared = (html) => ({
  canonical: attr(html, /<link rel="canonical" href="([^"]*)"/g),
  ogUrl: attr(html, /<meta property="og:url" content="([^"]*)"/g),
  alternates: attr(html, /<link rel="alternate"[^>]*hreflang="[^"]*"[^>]*href="([^"]*)"/g),
  jsonLd: attr(html, /<script type="application\/ld\+json"[^>]*>([^<]*)</g).join('\n'),
  share: attr(html, /href="(https:\/\/(?:www\.facebook|twitter|x)\.com\/[^"]*)"/g).map((u) => new URL(u).searchParams.get('u') || new URL(u).searchParams.get('url')).filter(Boolean),
  mail: attr(html, /href="mailto:\?([^"]*)"/g).map((q) => new URLSearchParams(q).get('body')),
  returns: attr(html, /\/language\?return=([^"&]*)/g).map(decodeURIComponent),
});

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · html-addresses END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-html-addresses-'));
  const irDir = join(work, 'ir');
  const outDir = join(work, 'out');
  for (const [rel, body] of Object.entries(IR)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const built = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: SITE });
  assert.equal(built.code, 0, 'astro build failed');
  const page = (path) => readFileSync(join(outDir, path, 'index.html'), 'utf8');
  const listed = attr(readFileSync(join(outDir, 'sitemap.xml'), 'utf8'), /<loc>([^<]*)<\/loc>/g);

  // Every self-reference of one page is `address`, and the sitemap lists that address.
  const says = (path, { alternates, post = true }) => {
    const address = SITE + path;
    const d = declared(page(path));
    assert.deepEqual(d.canonical, [address]);
    assert.deepEqual(d.ogUrl, [address]);
    assert.deepEqual([...new Set(d.alternates)].sort(), alternates.map((p) => SITE + p).sort());
    assert.ok(listed.includes(address), `the sitemap does not list ${address}`);
    if (!post) return;
    assert.ok(d.jsonLd.includes(`"${address}"`) && !d.jsonLd.includes(`${address}/`), 'structured data');
    assert.ok(d.share.length >= 3, 'the share row is gone from the fixture');
    assert.deepEqual([...new Set(d.share)], [address]);
    assert.deepEqual(d.mail, [address]);
  };

  await test('a .html post: canonical, og:url, structured data, share links and alternates are the sitemap\'s address', () => {
    const both = ['/2023/11/x.html', '/zh-tw/2023/11/x.html'];
    says(both[0], { alternates: both });
    says(both[1], { alternates: both });
  });

  await test('its language link comes back to that address', () => {
    const { returns } = declared(page('/2023/11/x.html'));
    assert.ok(returns.length > 0, 'the page has no language link');
    assert.deepEqual([...new Set(returns)], ['/2023/11/x.html']);
  });

  await test('an address the sitemap lists with its slash keeps it: a written permalink, a tag archive', () => {
    says('/fin/index.html/', { alternates: [] });
    says('/tag/notes.html/', { alternates: ['/tag/notes.html/'], post: false });
  });

  await test('an ordinary address and a version number keep their slash', () => {
    assert.deepEqual(declared(page('/about')).canonical, [SITE + '/about/']);
    assert.deepEqual(declared(page('/v1.2')).canonical, [SITE + '/v1.2/']);
    assert.deepEqual([...new Set(declared(page('/v1.2')).share)], [SITE + '/v1.2/']);
  });

  // The same build behind its own worker.
  const gated = join(work, 'gated.json');
  const verdict = ['_reef/verdict.json', 'reef-verdict.json'].map((f) => join(outDir, f)).find(existsSync);
  assert.ok(verdict, 'the build wrote no list of members-only pages');
  writeFileSync(gated, readFileSync(verdict));
  const contract = join(work, 'contract.json');
  writeFileSync(contract, JSON.stringify({ schemaVersion: 2, bindingName: 'SEAMLINK', verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' }, onBindingMissing: { status: 599, cacheControl: 'private, no-store' }, forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }] }));
  const out = join(work, '_worker.mjs');
  execFileSync('node', [join(SHOP, 'emit-shop-function.mjs'), '--api', 'https://api.example', '--platform-origin', 'https://platform.example', '--emitter-commit', 'test', '--api-contract', contract, '--gated-manifest', gated, '--canonical-host', 'example.com', '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  const worker = (await import(pathToFileURL(out).href)).default;
  const files = {};
  for (const e of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.html')) { const f = join(e.parentPath ?? e.path, e.name); files['/' + f.slice(outDir.length + 1)] = readFileSync(f, 'utf8'); }
  }
  const ask = async (path, { allow = false, redirects = {}, ...init } = {}) => {
    const res = await worker.fetch(new Request(SITE + path, { redirect: 'manual', ...init }), {
      ASSETS: autoTrailingSlashAssets({ files, redirects }),
      SEAMLINK: { fetch: async () => new Response(JSON.stringify({ allow }), { headers: { 'content-type': 'application/json' } }) },
    }, { waitUntil() {} });
    return { status: res.status, location: res.headers.get('location'), body: await res.text() };
  };

  await test('served: every address the sitemap lists answers 200, and the page there names it', async () => {
    assert.ok(listed.length >= 8);
    for (const loc of listed) {
      const path = loc.slice(SITE.length);
      if (path === '/v1.2') continue; // the sitemap takes it for a file; its page says /v1.2/ (unchanged here)
      const r = await ask(path, { allow: true }); // members-only posts are listed too
      assert.deepEqual([r.status, declared(r.body).canonical], [200, [loc]], path);
    }
  });

  await test('served: a .html address answers GET, HEAD and a query with the page; the slash address still does', async () => {
    for (const p of ['/2023/11/x.html', '/2023/11/x.html?utm=a', '/2023/11/x.html/']) {
      const r = await ask(p);
      assert.equal(r.status, 200, p);
      assert.ok(r.body.includes('Body of post X.'), p);
      assert.deepEqual(declared(r.body).canonical, [SITE + '/2023/11/x.html'], p);
    }
    assert.deepEqual(await ask('/2023/11/x.html', { method: 'HEAD' }), { status: 200, location: null, body: '' });
  });

  await test('served: a members-only post is refused at both spellings and opens at both for a member', async () => {
    for (const p of ['/2023/11/members.html', '/2023/11/members.html/']) {
      const no = await ask(p);
      assert.equal(no.status, 404, p);
      assert.ok(!no.body.includes('Body for members.'), p);
      const yes = await ask(p, { allow: true });
      assert.equal(yes.status, 200, p);
      assert.ok(yes.body.includes('Body for members.'), p);
    }
  });

  await test('served: a redirect written for the address stands, a missing one is 404, /v1.2 keeps its hop', async () => {
    const moved = await ask('/2023/11/x.html', { redirects: { '/2023/11/x.html': [301, '/about/'] } });
    assert.deepEqual([moved.status, moved.location], [301, '/about/']);
    assert.equal((await ask('/2023/11/none.html')).status, 404);
    const v = await ask('/v1.2');
    assert.deepEqual([v.status, v.location], [307, '/v1.2/']);
  });
}
console.log(`\n${process.exitCode ? 'FAILED' : 'ok'} — ${passed} passed`);
