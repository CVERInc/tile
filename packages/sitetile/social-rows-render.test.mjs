// The icon rows `footer-social` and `sidebar-social`, as the built page carries them.
//
//   node packages/sitetile/social-rows-render.test.mjs
//
// A mail link draws an envelope, a link to the site itself a house, and `icon=<name>` the glyph the
// owner named. Every other kind of link must keep the markup it had before those rules existed, byte
// for byte. That markup is fixtures/social-rows-before.json: not written by hand, but read out of a
// site built by the renderer as it stood before the change, by this same file:
//   SOCIAL_ROWS_CAPTURE=<commit> node packages/sitetile/social-rows-render.test.mjs
// (check out the commit whose output is the wanted reference, copy this file and an empty fixtures
// directory into it, and name that commit. It rewrites the fixture and records the commit there as
// `source`, which no test reads.)
// Its two `//host` rows were captured again when such a link began to open in a new tab like any other
// that leaves the site; no other row moved.
//
// Needs the renderer's dependencies; names itself SKIPPED without them, like the astro smoke.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const BEFORE = new URL('./fixtures/social-rows-before.json', import.meta.url);
if (!existsSync(join(ENGINE, 'packages/sitetile/astro/node_modules'))) {
  console.log('  · social rows render SKIPPED — no packages/sitetile/astro/node_modules (run npm install there)');
  process.exit(0);
}

// label → href. `same`: the kinds whose markup must not move. The site is built as www.site.example.
const SAME = {
  Facebook: 'https://www.facebook.com/example', 'Facebook bare': 'https://facebook.com/example',
  Instagram: 'https://www.instagram.com/example', 'Instagram bare': 'https://instagram.com/example',
  X: 'https://x.com/example', 'X www': 'https://www.x.com/example',
  Twitter: 'https://twitter.com/example', 'Twitter www': 'https://www.twitter.com/example',
  YouTube: 'https://www.youtube.com/@example', 'YouTube bare': 'https://youtube.com/@example', 'YouTube short': 'https://youtu.be/abc',
  Threads: 'https://www.threads.net/@example', 'Threads bare': 'https://threads.net/@example', 'Threads com': 'https://www.threads.com/@example',
  Patreon: 'https://www.patreon.com/example', 'Patreon bare': 'https://patreon.com/example',
  'Facebook mobile': 'https://m.facebook.com/example', LINE: 'https://line.me/R/ti/p/example',
  Discord: 'https://discord.gg/example', Books: 'https://www.books.com.tw/web/example',
  Feed: 'https://feeds.feedburner.com/example', Phone: 'tel:+15550100',
  'Other host': '//cdn.example/x', 'Sub host': 'https://shop.site.example/',
  // spellings the brand table does not match
  'Upper case': 'https://Facebook.com/example', 'Trailing dot': 'https://facebook.com./example', Port: 'https://facebook.com:443/example',
  'Query only': 'https://x.com?q', 'No protocol': '//facebook.com/example', SMS: 'sms:+15550100',
  // neither the site's address nor a path on it
  Placeholder: '#', Anchor: '#x', Query: '?x', 'No scheme': 'shop.example', 'No scheme path': 'facebook.com/x',
  'No scheme mail': 'me@mail.example', 'Bare file': 'about.html', 'My icon': 'x',
};
const ENVELOPE = '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/>';
const HOUSE = '<path d="M3 10.6 12 3.4l9 7.2"/>';
const CHANGED = [
  ['Mail', 'mailto:me@mail.example', ENVELOPE],
  ['Mail subject', 'mailto:me@mail.example?subject=Hi', ENVELOPE],
  ['Site', 'https://www.site.example/', HOUSE],
  ['Site bare', 'https://site.example/shop?a=1', HOUSE],
  ['Site no protocol', '//site.example/a', HOUSE],
  ['About', '/about', HOUSE],
  ['Beside', './about', HOUSE],
  ['Above', '../about', HOUSE],
];
// Addresses written with character references. The page links to what `safeHref` returns, which has
// decoded some of them, so the mark has to follow that address and not the written one.
// [label, written, the address a browser reads from the page (null: no link), the house or not]
const REFERENCES = [
  ['Slash', '/&#47other.example/x', '//other.example/x', false],
  ['Slash hex', '/&#x2fother.example/x', '//other.example/x', false],
  ['Backslash', '/&#92other.example/x', '/\\other.example/x', false],
  ['Backslash hex', '/&#x5cother.example/x', '/\\other.example/x', false],
  ['Hex ampersand', '/&#x26#47other.example/x', '//other.example/x', false],
  ['Own host', '/&#47site.example/a', '//site.example/a', true],
  // not decoded, so still a path here
  ['Upper hex', '/&#X2Fother.example/x', '/&#X2Fother.example/x', true],
  ['Decoded once', '/&#38#47other.example/x', '/&#47other.example/x', true],
  // the row's own `;` ends the item inside the reference
  ['Slash closed', '/&#47;other.example/x', null, false],
  ['Named slash', '/&sol;other.example/x', '/&sol', true],
  ['Named backslash', '/&bsol;other.example/x', '/&bsol', true],
  ['Doubly encoded', '/&amp;#47other.example/x', '/&amp', true],
  // plain paths
  ['Root', '/', '/', true], ['Path', '/about', '/about', true], ['Here', './a', './a', true], ['Up', '../a', '../a', true],
  ['Path hash', '/a#b', '/a#b', true], ['Path query', '/?q=1&x=2', '/?q=1&x=2', true], ['Path ampersand', '/a&b', '/a&b', true],
];
const KEYS = { 'footer-social': 'rf-footer-social', 'sidebar-social': 'st-sidebar-social' };

const work = mkdtempSync(join(tmpdir(), 'tile-social-rows-'));
// One site: every row on one two-column page, the footer row from `_site.md`.
async function rowsOf(name, items, siteUrl = 'https://www.site.example') {
  const irDir = join(work, `ir-${name}`);
  const outDir = join(work, `out-${name}`);
  mkdirSync(irDir);
  const value = items.join(' ; ');
  writeFileSync(join(irDir, '_site.md'), `---\nbrand: Example\nlang: en-US\nlocales: en-US\nfooter-social: ${value}\n---\n`);
  writeFileSync(join(irDir, 'home.md'), `---\nsitetile-page: home\ntitle: Example\nlayout: sidebar\nsidebar-social: ${value}\n---\n\n## Home\n%% sitetile: prose %%\n\nText.\n`);
  const r = await buildSite({ irDir, outDir, engineDir: ENGINE, siteUrl });
  assert.equal(r.code, 0, 'fixture build must succeed');
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  return Object.fromEntries(Object.entries(KEYS).map(([key, cls]) => {
    const nav = html.match(new RegExp(`<nav class="${cls}"[^>]*>([\\s\\S]*?)</nav>`));
    assert.ok(nav, `${key}: the row is on the page`);
    return [key, { nav: nav[0], links: nav[1].match(/<a [\s\S]*?<\/a>/g) || [] }];
  }));
}

try {
  const same = Object.entries(SAME).map(([label, href]) => `${label}=${href}`);
  if (process.env.SOCIAL_ROWS_CAPTURE) {
    const rows = await rowsOf('capture', same);
    const out = Object.fromEntries(Object.entries(rows).map(([key, r]) => {
      assert.equal(r.links.length, same.length, key);
      return [key, Object.fromEntries(Object.keys(SAME).map((label, i) => [label, r.links[i]]))];
    }));
    writeFileSync(BEFORE, JSON.stringify({ source: process.env.SOCIAL_ROWS_CAPTURE, ...out }, null, 1) + '\n');
    console.log(`  · captured ${fileURLToPath(BEFORE)}`);
  } else {
    const before = JSON.parse(readFileSync(BEFORE, 'utf8'));
    const rows = await rowsOf('rows', [...same, ...[...CHANGED, ...REFERENCES].map(([label, href]) => `${label}=${href}`)]);
    // `icon=`: a known name wins over the brand, the envelope and the house; an unknown one draws
    // what the link draws without it.
    const named = await rowsOf('named', [
      'Facebook=https://www.facebook.com/example icon=house', 'Mail=mailto:me@mail.example icon=instagram', 'About=/about icon=mail',
      'Instagram=https://www.instagram.com/example icon=nope', 'Phone=tel:+15550100 icon=constructor', 'Mail2=mailto:me@mail.example icon=nope',
      'LINE=https://line.me/R/ti/p/example iconhost=mark.example', 'Upper=https://line.me/R/ti/p/example ICON=mail',
    ]);
    // No address given: the renderer builds under its https://example.com stand-in.
    const noSite = await rowsOf('no-site', ['Stand-in=https://example.com/', 'Stand-in www=https://www.example.com/a',
      'About=/about', 'Beside=./about', 'Above=../about', 'Mail=mailto:me@mail.example', 'Hash=#'], '');

    for (const key of Object.keys(KEYS)) {
      await test(`${key}: brands, unknown hosts, the feed and tel: keep their markup byte for byte`, () => {
        assert.deepEqual(Object.keys(before[key]), Object.keys(SAME), 'the reference covers every kind');
        Object.keys(SAME).forEach((label, i) => assert.equal(rows[key].links[i], before[key][label], label));
      });
      for (const [i, [label, href, glyph]] of CHANGED.entries()) {
        await test(`${key}: ${label} (${href}) draws ${glyph === HOUSE ? 'the house' : 'the envelope'}`, () => {
          const a = rows[key].links[same.length + i];
          assert.ok(a.includes(`href="${href}"`), a);
          assert.ok(a.includes(glyph), a);
          // one set with the row's generic link glyph: the same <svg> tag
          const svg = (s) => s.match(/<svg [^>]*>/)[0];
          assert.equal(svg(a), svg(before[key].LINE));
        });
      }
      for (const [label, written, href, own] of REFERENCES) {
        await test(`${key}: ${written} is marked by the address the page links to`, () => {
          const a = rows[key].links.find((l) => l.includes(`aria-label="${label}"`));
          if (href === null) return assert.equal(a, undefined);
          assert.ok(a, 'the link is on the page');
          // the emitter escapes `&` and `"` only
          const read = a.match(/ href="([^"]*)"/)[1].replaceAll('&amp;', '&');
          assert.equal(read, href);
          assert.equal(/^(www\.)?site\.example$/.test(new URL(read, 'https://www.site.example/').hostname), own, 'where a browser goes');
          assert.equal(a.includes(HOUSE), own, a);
        });
      }
      await test(`${key}: icon= names the glyph, and is no part of the address`, () => {
        const { links } = named[key];
        assert.equal(links.length, 8);
        assert.ok(links[0].includes('href="https://www.facebook.com/example"') && links[0].includes(HOUSE), links[0]);
        const instagram = before[key].Instagram.match(/<svg [\s\S]*<\/svg>/)[0];
        assert.ok(links[1].includes('href="mailto:me@mail.example"') && links[1].includes(instagram), links[1]);
        assert.ok(links[2].includes('href="/about"') && links[2].includes(ENVELOPE), links[2]);
      });
      await test(`${key}: ICON= names the glyph too`, () => {
        const a = named[key].links[7];
        assert.ok(a.includes('href="https://line.me/R/ti/p/example"') && a.includes(ENVELOPE), a);
      });
      await test(`${key}: iconhost= is no part of the address, and draws nothing of its own`, () => {
        assert.equal(named[key].links[6], before[key].LINE);
        assert.ok(!named[key].nav.includes('mark.example'));
      });
      await test(`${key}: built with no site address, a path draws the house and example.com does not`, () => {
        const { links } = noSite[key];
        const generic = before[key].LINE.match(/<svg [\s\S]*<\/svg>/)[0];
        const want = [generic, generic, HOUSE, HOUSE, HOUSE, ENVELOPE, generic];
        assert.equal(links.length, want.length);
        want.forEach((glyph, i) => assert.ok(links[i].includes(glyph), links[i]));
      });
      await test(`${key}: an unknown icon= name draws what the link draws without it`, () => {
        const { links } = named[key];
        assert.equal(links[3], before[key].Instagram);
        assert.equal(links[4], before[key].Phone);
        assert.ok(links[5].includes('href="mailto:me@mail.example"') && links[5].includes(ENVELOPE), links[5]);
      });
      await test(`${key}: the row asks for no picture and runs no script`, () => {
        for (const { nav } of [rows[key], named[key], noSite[key]]) {
          for (const bad of ['/_icon/', 'undefined', '<img', '<script', 'onerror', 'icon=', 'ICON=', 'iconhost=']) assert.ok(!nav.includes(bad), `${bad} in ${nav}`);
        }
      });
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
