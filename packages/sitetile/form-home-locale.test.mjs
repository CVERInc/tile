// An inbox form's success card sends the visitor back to the home of the language they are reading.
//   run: node packages/sitetile/form-home-locale.test.mjs   (globbed into scripts/test.sh)
//
// 🩸 reef#1891. Measured on a two-locale site whose default is English: after a successful
// submit on the zh-TW contact page, the card's two links were
//     <a href="/zh-tw/contact/" data-inbox-again>   ← in the visitor's language
//     <a href="/">                                  ← the ENGLISH home
// The first is the page's own built path. The second was a literal. The engine writes both links
// and the owner can edit neither, so a visitor who had just written to the site in one language
// was handed back to it in another.
//
// The rule this file holds: "Back to homepage" is the home of the locale the page's own URL sits
// under, and the locale prefix is used only when that locale's home CONTENT FILE exists. A language
// with a contact page and no home file yet keeps `/`: a link to the other language's home is a
// detour, a link to a missing page is a dead end. The measurement is "the content file is there" —
// the same one hreflang uses — so a content file that exists but is never built into a page (for
// instance a `home.md` with no `sitetile-page:`) is outside what this file checks for the card.
//
// The home links around the page (the header and sidebar logo, the footer logo and wordmark, the
// breadcrumb of a page and of a post) ask whether anything answers at the language's address: a content
// page, a page of the blog, or a page or a redirect in public/. A `home.md` that is not built does not count.
//
// It needs the renderer's dependencies and SAYS SO when they are absent — same shape as
// not-found-locale.test.mjs. The pure half below runs regardless.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import * as lingo from './astro/src/packages/lingo/locale.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// ── the pure half ────────────────────────────────────────────────────────────────────────────
// `localeHomePath({ locales, pathname, contentRels })`. Uneven on purpose: the default (ko-KR) is
// neither first nor last alphabetically, zh-TW is mixed-case, and `en` has pages but no home.
const LOCALES = 'ko-KR, zh-TW, en';
const RELS = new Set(['home', 'help/contact', 'zh-tw', 'zh-tw/help/contact', 'en/help/contact']);
const home = (pathname, over = {}) => {
  assert.equal(typeof lingo.localeHomePath, 'function', 'lingo/locale.mjs does not export localeHomePath');
  return lingo.localeHomePath({ locales: LOCALES, pathname, contentRels: RELS, ...over });
};

await test('🔴 a page under a non-default locale → that locale\'s home, in its URL spelling', () => {
  assert.equal(home('/zh-tw/help/contact/'), '/zh-tw/');
  assert.equal(home('/zh-tw/'), '/zh-tw/');
  assert.equal(home('zh-tw/help/contact'), '/zh-tw/', 'slashes on the pathname are not part of the question');
});

await test('a default-locale page → /', () => {
  assert.equal(home('/help/contact/'), '/');
  assert.equal(home('/'), '/');
  // The default locale has no prefix; a path that happens to start with its code is an ordinary page.
  assert.equal(home('/ko-kr/help/', { contentRels: new Set([...RELS, 'ko-kr']) }), '/');
});

await test('🔴 a locale with pages but NO home content file → /, not the prefix', () => {
  assert.equal(home('/en/help/contact/'), '/');
});

await test('a locale home written as <loc>/home, before the build collapses it, counts too', () => {
  assert.equal(home('/en/help/contact/', { contentRels: new Set(['home', 'en/home']) }), '/en/');
});

await test('no measurement handed in → the prefix alone decides (the header logo\'s existing answer)', () => {
  assert.equal(home('/en/help/contact/', { contentRels: undefined }), '/en/');
  assert.equal(home('/help/contact/', { contentRels: undefined }), '/');
});

await test('a site that declares no locales → / for every path, whatever it looks like', () => {
  for (const locales of ['', undefined, []]) {
    assert.equal(home('/zh-tw/help/contact/', { locales }), '/');
    assert.equal(home('/en/', { locales }), '/');
  }
  // One declared language: it is the default, so nothing is prefixed.
  assert.equal(home('/zh-tw/help/contact/', { locales: 'zh-TW' }), '/');
});

await test('a first segment that only LOOKS like a locale is a page, not a language', () => {
  assert.equal(home('/english/help/'), '/');
  assert.equal(home('/zh-TW/help/'), '/', 'the URL form is lowercase; the data spelling is not a prefix');
  assert.equal(home('/zh/help/'), '/');
});

// ── the real half: IR in, HTML out ───────────────────────────────────────────────────────────
const formPage = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: form action=inbox %%\n\nA fixture form.\n\n### Email {email}\n### Message {textarea}\n`;
const plain = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: prose %%\n\nA fixture page.\n`;
const linked = (lang) => plain(`sitetile-page: about\ntitle: About\nlang: ${lang}\nlayout: sidebar\nbreadcrumb-label: About`, 'About').replace('A fixture page.', 'To the [front](/) page.');
const post = '---\ntitle: P1\ndate: 2026-01-02\n---\nBody text.\n';
const SITES = {
  // Three declared languages. The default (ko-KR) is not the first alphabetically. zh-TW has a home
  // and spells its pages `lang: zh-Hant` — a correct spelling that is NOT its URL prefix. `en` has a
  // contact page and no home. Every form sits two levels down, so "the page's own path" and "the
  // home" are never the same string.
  multi: {
    '_site.md': '---\nbrand: Tsuru Paper\nlocales: ko-KR, zh-TW, en\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: 종이학\nlang: ko-KR', '종이학'),
    'help/contact.md': formPage('sitetile-page: contact\ntitle: 문의\nlang: ko-KR', '문의'),
    'zh-tw/home.md': plain('sitetile-page: home\ntitle: 紙鶴工坊\nlang: zh-Hant', '紙鶴'),
    'zh-tw/help/contact.md': formPage('sitetile-page: contact\ntitle: 聯絡我們\nlang: zh-Hant', '聯絡我們'),
    'en/help/contact.md': formPage('sitetile-page: contact\ntitle: Contact\nlang: en', 'Contact'),
  },
  // One language, no `locales:`. `en/contact` is a folder that merely looks like a locale.
  mono: {
    '_site.md': '---\nbrand: 折り鶴\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: 折り鶴\nlang: ja', '折り鶴'),
    'help/contact.md': formPage('sitetile-page: contact\ntitle: お問い合わせ\nlang: ja', 'お問い合わせ'),
    'en/contact.md': formPage('sitetile-page: contact-en\ntitle: Contact\nlang: ja', 'Contact'),
  },
  // Says nothing at all about language.
  undeclared: {
    '_site.md': '---\nbrand: Nobody\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: Nobody', 'Nothing declared'),
    'help/contact.md': formPage('sitetile-page: contact\ntitle: Contact', 'Contact'),
  },
  // Every home link there is: en (default) and ja-JP have a home page; zh-TW has none, but a page in a
  // folder named `home`. The home of ko-KR is a file in public/, zh-CN redirects its own, and fr's is a post.
  links: {
    '_site.md': '---\nbrand: Crane Paper\nlocales: en, zh-TW, ja-JP, ko-KR, zh-CN, fr\npackages: lingo, blog\nsite-logo: /logo.svg\nfooter-logo: /logo.svg\nfooter-brand: Crane Paper\nfooter-cols: Shop: Cranes=/cranes\nblog-breadcrumb: true\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: Cranes\nlang: en', 'Cranes'),
    'about.md': linked('en'),
    'zh-tw/about.md': linked('zh-TW'),
    'zh-tw/home/home.md': plain('sitetile-page: page\ntitle: 家\nlang: zh-TW', '家'),
    'ja-jp/home.md': plain('sitetile-page: home\ntitle: 折り鶴\nlang: ja-JP', '折り鶴'),
    'ja-jp/about.md': linked('ja-JP'),
    'ko-kr/about.md': linked('ko-KR'),
    'zh-cn/about.md': linked('zh-CN'),
    'fr/about.md': linked('fr'),
    'posts/p1.md': post, 'posts/zh-tw/p1.md': post, 'posts/ja-jp/p1.md': post,
    'posts/fr/p1.md': post.replace('title: P1', 'title: P1\npermalink: /fr/'),
  },
  // The blog is at the Site's root, so `/zh-tw/` is the list of the Chinese posts. ja-JP has no posts.
  rootBlog: {
    '_site.md': '---\nbrand: Crane Paper\nlocales: en, zh-TW, ja-JP\npackages: blog\nblog-path: /\nblog-breadcrumb: true\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: Cranes\nlang: en', 'Cranes'),
    'zh-tw/contact.md': formPage('sitetile-page: contact\ntitle: 聯絡\nlang: zh-TW', '聯絡').replace('A fixture form.', '[front](/)'),
    'ja-jp/contact.md': formPage('sitetile-page: contact\ntitle: 連絡\nlang: ja-JP', '連絡'),
    'posts/p1.md': post, 'posts/zh-tw/p1.md': post,
  },
  // The main blog is at /zh-tw/, one of its posts is at /ja-jp/ and another is named ko-kr. fr has only a
  // post at /fr/fr/, the home.md of zh-CN is not a page, and /de/ is a post of fr.
  mainBlog: {
    '_site.md': '---\nbrand: Crane Paper\nlocales: en, zh-TW, ja-JP, ko-KR, fr, zh-CN, de\npackages: blog\nblog-path: /zh-tw\nblog-url-pattern: /%postname%\n---\n',
    'home.md': plain('sitetile-page: home\ntitle: Cranes\nlang: en', 'Cranes'),
    'zh-tw/about.md': linked('zh-TW'), 'ja-jp/about.md': linked('ja-JP'), 'ko-kr/about.md': linked('ko-KR'),
    'fr/about.md': linked('fr'), 'zh-cn/about.md': linked('zh-CN'), 'de/about.md': linked('de'),
    'zh-cn/home.md': plain('title: 纸鹤\nlang: zh-CN', '纸鹤'),
    'posts/p1.md': post.replace('title: P1', 'title: P1\npermalink: /ja-jp/'), 'posts/ko-kr.md': post, 'posts/fr/fr.md': post,
    'posts/fr/p2.md': post.replace('title: P1', 'title: P2\npermalink: /de/'),
  },
};
const PUBLIC = { links: { 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'ko-kr/index.html': '<!doctype html><title>종이학</title>', '_redirects': '/old /about 301\n/zh-cn/ /zh-cn/about/ 302\n' } };

// EVERY "back" and "again" link in the page, not the first: a later one would be the one clicked.
const hrefs = (html, cls) => [...html.matchAll(new RegExp(`<p class="${cls}"><a href="([^"]*)"`, 'g'))].map((m) => m[1]);
const backLinks = (html) => hrefs(html, 'st-form-success-back');
const againLinks = (html) => hrefs(html, 'st-form-success-again');
const logoLinks = (html) => [...html.matchAll(/<a class="rf-logo reef-logo h-card" href="([^"]*)"/g)].map((m) => m[1]);
// Every home link around the page's own text, by what it is.
const AROUND = {
  logo: /<a class="rf-logo reef-logo h-card" href="([^"]*)"/g, sidebar: /<a class="st-sidebar-logo" href="([^"]*)"/g,
  footerLogo: /<a class="rf-footer-logo-link" href="([^"]*)"/g, wordmark: /<a class="rf-foot-wordmark" href="([^"]*)"/g,
  crumb: /<nav class="rf-breadcrumb [^"]*"[^>]*>\s*<a href="([^"]*)"/g,
};
const around = (html) => Object.fromEntries(Object.entries(AROUND).map(([k, re]) => [k, [...html.matchAll(re)].map((m) => m[1]).join(' ')]));
const PAGE = (href) => ({ logo: href, sidebar: href, footerLogo: href, wordmark: href, crumb: href });
const front = (html) => (/<a href="([^"]*)"[^>]*>front<\/a>/.exec(html) || [])[1];

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · form-home-locale END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
  console.log('    (the builds below are the only part that reads a real form page; a green run without them is narrower)');
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-form-home-'));
  const built = {};
  try {
    for (const [name, files] of Object.entries(SITES)) {
      const irDir = join(work, name, 'ir');
      for (const [rel, body] of Object.entries(files)) {
        mkdirSync(dirname(join(irDir, rel)), { recursive: true });
        writeFileSync(join(irDir, rel), body);
      }
      const assetsDir = PUBLIC[name] && join(work, name, 'public');
      for (const [rel, body] of Object.entries(PUBLIC[name] || {})) {
        mkdirSync(dirname(join(assetsDir, rel)), { recursive: true });
        writeFileSync(join(assetsDir, rel), body);
      }
      const outDir = join(work, name, 'out');
      const r = await buildSite({ irDir, engineDir: ENGINE, outDir, assetsDir, siteUrl: 'https://example.com' });
      assert.equal(r.code, 0, `astro build failed for the ${name} fixture`);
      built[name] = { outDir, read: (rel) => readFileSync(join(outDir, rel, 'index.html'), 'utf8') };
    }
    const resolves = (outDir, href) => existsSync(join(outDir, href.replace(/^\/+|\/+$/g, ''), 'index.html'));
    // One card per fixture page, so "exactly one link" also proves the fixture still renders it.
    const one = (list, what) => { assert.equal(list.length, 1, `expected exactly one ${what}, found ${list.length}`); return list[0]; };

    await test('🔴 non-default locale with a home → Back to homepage is /zh-tw/, and it exists', () => {
      const { outDir, read } = built.multi;
      const html = read('zh-tw/help/contact');
      assert.equal(one(againLinks(html), '"send another" link'), '/zh-tw/help/contact/', 'the fixture stopped being a locale form page');
      const back = one(backLinks(html), '"back to homepage" link');
      assert.equal(back, '/zh-tw/');
      assert.ok(resolves(outDir, back), `points at a page the build never wrote: ${back}`);
      assert.equal(back, one(logoLinks(html), 'header logo'), 'the card and the header logo disagree about where home is');
    });

    await test('default-locale form page → /', () => {
      const html = built.multi.read('help/contact');
      assert.equal(one(againLinks(html), '"send another" link'), '/help/contact/');
      assert.equal(one(backLinks(html), '"back to homepage" link'), '/');
    });

    await test('🔴 a locale with a form page but no home file → /, and /en/ really is not there', () => {
      const { outDir, read } = built.multi;
      const html = read('en/help/contact');
      assert.equal(one(againLinks(html), '"send another" link'), '/en/help/contact/');
      const back = one(backLinks(html), '"back to homepage" link');
      assert.equal(back, '/');
      assert.ok(resolves(outDir, back));
      // CONTROL: without this, "/" could be passing on a fixture that grew an /en/ home.
      assert.equal(resolves(outDir, '/en/'), false, 'the fixture has an /en/ home now — this case no longer tests the fallback');
      assert.equal(resolves(outDir, '/zh-tw/'), true, '`resolves` cannot see a home that is there');
    });

    await test('🔴 the header logo agrees with the card: / where en has no home, / on the default locale', () => {
      const { read } = built.multi;
      const en = read('en/help/contact');
      assert.equal(one(logoLinks(en), 'header logo'), '/', 'the logo leads to a home that was never built');
      assert.equal(one(backLinks(en), '"back to homepage" link'), '/', 'the card should have stayed measured');
      const def = read('help/contact');
      assert.equal(one(logoLinks(def), 'header logo'), '/');
      assert.equal(one(backLinks(def), '"back to homepage" link'), '/');
    });

    await test('one language, no locales → / on every form page, locale-looking folder included', () => {
      const { read } = built.mono;
      assert.equal(one(backLinks(read('help/contact')), '"back to homepage" link'), '/');
      assert.equal(one(againLinks(read('en/contact')), '"send another" link'), '/en/contact/');
      assert.equal(one(backLinks(read('en/contact')), '"back to homepage" link'), '/');
      assert.equal(one(logoLinks(read('en/contact')), 'header logo'), '/');
    });

    await test('nothing declared → the two links exactly as they were', () => {
      const html = built.undeclared.read('help/contact');
      const tail = /<p class="st-form-success-again">[\s\S]*?<\/div>/.exec(html);
      assert.ok(tail, 'no success card on the undeclared fixture');
      assert.equal(tail[0], '<p class="st-form-success-again"><a href="/help/contact/" data-inbox-again>再送一則</a></p> <p class="st-form-success-back"><a href="/">回首頁</a></p> </div>');
    });

    await test('🔴 a language with no home: every home link of a page and of a post is /', () => {
      const { outDir, read } = built.links;
      assert.equal(resolves(outDir, '/zh-tw/'), false, 'the fixture has a /zh-tw/ home now');
      assert.deepEqual(around(read('zh-tw/about')), PAGE('/'));
      assert.deepEqual(around(read('zh-tw/devlog/p1')), { ...PAGE('/'), sidebar: '' });
    });

    await test('🔴 a page in a folder named `home` is no home for a link the author wrote', () => {
      assert.ok(resolves(built.links.outDir, '/zh-tw/home/'));
      assert.equal(front(built.links.read('zh-tw/about')), '/');
    });

    await test('a language with a home, and the default language: the home links as they were', () => {
      const { read } = built.links;
      assert.deepEqual(around(read('ja-jp/about')), PAGE('/ja-jp/'));
      assert.deepEqual(around(read('ja-jp/devlog/p1')), { ...PAGE('/ja-jp/'), sidebar: '' });
      assert.equal(front(read('ja-jp/about')), '/ja-jp/');
      assert.deepEqual(around(read('about')), PAGE('/'));
    });

    await test('a language home that is a post, or that public/ holds or redirects: the home links as they were', () => {
      assert.ok(resolves(built.links.outDir, '/fr/'));
      assert.deepEqual(around(built.links.read('fr/about')), PAGE('/fr/'));
      assert.ok(resolves(built.links.outDir, '/ko-kr/'));
      assert.deepEqual(around(built.links.read('ko-kr/about')), PAGE('/ko-kr/'));
      assert.deepEqual(around(built.links.read('zh-cn/about')), PAGE('/zh-cn/'));
    });

    await test('a blog at the root: the list of a language\'s posts is its home, for the card too', () => {
      const { outDir, read } = built.rootBlog;
      assert.ok(resolves(outDir, '/zh-tw/'));
      for (const rel of ['zh-tw/contact', 'zh-tw/p1']) assert.equal(one(logoLinks(read(rel)), 'header logo'), '/zh-tw/', rel);
      assert.equal(around(read('zh-tw/p1')).crumb, '/zh-tw/');
      assert.equal(front(read('zh-tw/contact')), '/zh-tw/');
      assert.equal(one(backLinks(read('zh-tw/contact')), '"back to homepage" link'), '/zh-tw/');
    });
    await test('🔴 a blog at the root: a language with no posts has no home', () => {
      const { outDir, read } = built.rootBlog;
      assert.equal(resolves(outDir, '/ja-jp/'), false);
      assert.equal(one(logoLinks(read('ja-jp/contact')), 'header logo'), '/');
      assert.equal(one(backLinks(read('ja-jp/contact')), '"back to homepage" link'), '/');
    });

    await test('🔴 a page of the main blog at a language\'s address is that language\'s home', () => {
      const { outDir, read } = built.mainBlog;
      for (const loc of ['zh-tw', 'ja-jp', 'ko-kr']) {
        assert.ok(resolves(outDir, `/${loc}/`), loc);
        assert.equal(one(logoLinks(read(`${loc}/about`)), 'header logo'), `/${loc}/`);
      }
    });
    await test('🔴 a post of another language at a language\'s address is that language\'s home', () => {
      const { outDir, read } = built.mainBlog;
      assert.ok(resolves(outDir, '/de/'));
      assert.equal(one(logoLinks(read('de/about')), 'header logo'), '/de/');
    });
    await test('a post inside a language, named as the language, is not its home', () => {
      const { outDir, read } = built.mainBlog;
      assert.deepEqual([resolves(outDir, '/fr/fr/'), resolves(outDir, '/fr/')], [true, false]);
      assert.equal(one(logoLinks(read('fr/about')), 'header logo'), '/');
    });
    await test('🔴 a home.md that is not built into a page is no home', () => {
      const { outDir, read } = built.mainBlog;
      assert.equal(resolves(outDir, '/zh-cn/'), false);
      assert.equal(one(logoLinks(read('zh-cn/about')), 'header logo'), '/');
    });

    // A language's own "not found" page: its button, and its Language link, which is told the same
    // address whether or not the language has a home.
    const notFound = (site, loc) => {
      const html = readFileSync(join(built[site].outDir, loc, '404.html'), 'utf8');
      return [(/st-notfound">[\s\S]*?<a href="([^"]*)"/.exec(html) || [])[1], (/href="([^"]*\/language\?return=[^"]*)"/.exec(html) || [])[1]];
    };
    await test('🔴 the "not found" page of a language with no home: its button is /', () => {
      assert.deepEqual(notFound('links', 'zh-tw'), ['/', '/zh-tw/language?return=%2Fzh-tw%2F']);
      assert.deepEqual(notFound('rootBlog', 'ja-jp'), ['/', '/ja-jp/language?return=%2Fja-jp%2F']);
    });
    await test('the "not found" page of a language with a home, or with a blog at the root: its button as it was', () => {
      assert.deepEqual(notFound('links', 'ja-jp'), ['/ja-jp/', '/ja-jp/language?return=%2Fja-jp%2F']);
      assert.deepEqual(notFound('rootBlog', 'zh-tw'), ['/zh-tw/', '/zh-tw/language?return=%2Fzh-tw%2F']);
    });
  } finally {
    if (process.env.KEEP_FORM_HOME_OUT) console.log(`  · kept: ${work}`);
    else rmSync(work, { recursive: true, force: true });
  }
}

console.log(`\n  ${passed} passed`);
