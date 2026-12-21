// PLAYWRIGHT=/path/to/playwright/index.js node packages/sitetile/real-render/preview-layers.smoke.mjs
// Optional --baseline <original checkout> compares every live screenshot with that revision.
// --frames <directory> saves the PNGs. Both renderers run locally, including the Cards worker.
import '../../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { previewKey } from '../../cardtile/serve/card-api.mjs';
import { PREVIEW_BAR_ID, sitePreviewBarHtml, withPreviewBar } from '../../cardtile/preview-bar.mjs';

const arg = key => process.argv.includes(key) && resolve(process.argv[process.argv.indexOf(key) + 1]);
const root = arg('--tile') || fileURLToPath(new URL('../../../', import.meta.url));
const baseline = arg('--baseline');
const frames = arg('--frames');
if (frames) mkdirSync(frames, { recursive: true });
const bar = sitePreviewBarHtml('sample', 'en');
const host = '#' + PREVIEW_BAR_ID;
const viewports = [{ width: 390, height: 844 }, { width: 1381, height: 900 }];
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Build the actual scoped reader styles and controller, with a bottom announcement
// that shares space with the hover strip. Freeze its clock for the comparison.
function buildReader(source, name) {
  const packages = join(tmpdir(), name, 'packages');
  cpSync(join(source, 'packages'), packages, { recursive: true,
    filter: path => !/[/\\](node_modules|\.astro|dist[^/\\]*|\.smoke-[^/\\]+)$/.test(path) });
  const dir = join(packages, 'sitetile/astro');
  symlinkSync(join(root, 'packages/sitetile/astro/node_modules'), join(dir, 'node_modules'), 'dir');
  mkdirSync(join(dir, 'pagetile'), { recursive: true });
  writeFileSync(join(dir, 'pagetile/layers.book.md'), [
    '---', 'pagetile-book: true', 'title: Sample', '---', '', '# Pages', '', '## Page', '![[pagetile/page.png]]', '',
  ].join('\n'));
  writeFileSync(join(dir, 'content/_site.md'), [
    '---', 'sitetile-page: _site', 'title: Sample', 'lang: en-US',
    'announce: Details', 'announce-until: 2099-12-01T00:00:00Z', '---', '',
  ].join('\n'));
  execFileSync(join(dir, 'node_modules/.bin/astro'), ['build', '--silent'], { cwd: dir, stdio: 'inherit' });
  return join(dir, 'dist');
}

async function hit(page, selector, point) {
  const result = await page.evaluate(({ selector, point }) => {
    const target = document.querySelector(selector);
    const r = target.getBoundingClientRect();
    const [x, y] = point || [r.left + r.width / 2, r.top + r.height / 2];
    const top = document.elementFromPoint(x, y);
    return { x, y, ok: target.contains(top), actual: top?.outerHTML.slice(0, 100) };
  }, { selector, point });
  assert.ok(result.ok, selector + ' ' + JSON.stringify(result));
}

async function layers(page, preview, offsets, site = true) {
  assert.equal(await page.locator(host).count(), Number(preview));
  if (preview) {
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.ok((await page.locator(host).boundingBox()).height > 40);
    assert.equal(await page.locator(host).evaluate(el => getComputedStyle(el).zIndex), site ? '1002' : 'auto');
  }
  for (const [selector, offset] of Object.entries(offsets)) {
    const z = await page.locator(selector).evaluate(el => getComputedStyle(el).zIndex);
    assert.equal(+z, offset + (preview && site ? 1100 : 0), selector);
  }
}

async function logos(page, width, originalBar) {
  const css = readFileSync(join(root, 'packages/sitetile/astro/src/styles/site.css'), 'utf8');
  const box = async html => {
    await page.setContent('<!doctype html><style>body{margin:0}</style>' + html + '<main>Page</main>');
    return page.evaluate(() => {
      const el = document.querySelector('feelreef-preview-bar');
      return JSON.stringify({ bar: el.getBoundingClientRect(), offsetTop: el.offsetTop,
        pageTop: document.querySelector('main').getBoundingClientRect().top });
    });
  };
  const expected = await box(originalBar);
  const measured = await box(bar);
  assert.equal(measured, expected);
  console.log('Plain', measured, createHash('sha256').update(measured).digest('hex'));
  for (const mode of ['hamburger', 'fullscreen']) {
    const issue = mode === 'hamburger';
    // The engine switches off mobile navigation on desktop. Exercise its upper bound there too.
    const extra = issue ? '.rf-header{position:relative;z-index:20}' :
      '.rf-logo{position:relative}' + (width > 1024 ? '.rf-logo{z-index:1001}' : '');
    const fixture = html => `<!doctype html><style>${css}
      ${extra}.rf-header{padding:0;height:72px}.rf-logo{width:125px;height:72px}
      .bleed{position:absolute;top:-40px;left:0;background:red;width:125px;height:72px}</style>
      <body data-nav-mobile="${mode}">${html}
      <label class="rf-ha-overlay" data-ha-overlay="nav" for="rf-nav-toggle"></label>
      <header class="rf-header"><a class="rf-logo"><span class="bleed"></span></a>
      <nav class="rf-nav"><a>Menu</a></nav><input type="checkbox" hidden id="rf-nav-toggle">
      <label class="rf-nav-hamburger" for="rf-nav-toggle"><span class="rf-nav-glyph-close">X</span></label></header>`;
    await page.setContent(fixture(originalBar));
    await hit(page, '.bleed', [34, 34]);
    const capture = state => page.screenshot({ animations: 'disabled', path: frames ? join(frames, width + '-' + mode + '-' + state + '.png') : undefined });
    const before = await capture('before');
    await page.setContent(fixture(bar));
    await hit(page, host, [34, 34]);
    const after = await capture('after');
    const diff = await page.evaluate(async images => {
      const logo = document.querySelector('.bleed').getBoundingClientRect();
      const bottom = document.querySelector('feelreef-preview-bar').getBoundingClientRect().bottom;
      const [a, b] = await Promise.all(images.map(async src => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return new Uint32Array(ctx.getImageData(0, 0, image.width, image.height).data.buffer);
      }));
      let changed = 0, outside = 0, curvedEdge = 0;
      for (let i = 0; i < a.length; i++) {
        if (a[i] === b[i]) continue;
        changed++;
        const x = i % innerWidth, y = Math.floor(i / innerWidth);
        if (x < logo.left || x >= logo.right || y < Math.floor(logo.top) || y >= bottom) {
          outside++;
          if (innerWidth === 390 && x >= 388 && x <= 389 && y >= 74 && y <= 99) curvedEdge++;
        }
      }
      return { changed, outside, curvedEdge };
    }, [before, after].map(png => 'data:image/png;base64,' + png.toString('base64')));
    console.log(mode, width, diff);
    assert.ok(diff.changed > 0);
    // Accepted bleed at the hamburger's curved edge; every other outside pixel fails.
    const acceptedEdge = issue && width === 390 && diff.outside === 16 && diff.curvedEdge === 16;
    if (diff.outside && !acceptedEdge) failures.push(`logo/${mode}/${width}: ${diff.outside} changed pixels outside overlap`);
    if (width > 1024) continue;
    const toggle = page.locator('.rf-nav-hamburger');
    await toggle.click();
    await hit(page, issue ? '.rf-ha-overlay' : '.rf-nav', [200, 34]);
    await hit(page, '.rf-nav-hamburger');
    assert.ok(await page.locator('.rf-nav-glyph-close').isVisible());
    await toggle.click();
    assert.equal(await page.isChecked('#rf-nav-toggle'), false);
  }
}

async function headers(page, source, preview, shot) {
  const css = ['site', 'carousel-hero'].map(file =>
    readFileSync(join(source, 'packages/sitetile/astro/src/styles', file + '.css'), 'utf8')).join('\n');
  for (const carousel of [false, true]) {
    await page.setContent(`<!doctype html><style>${css}</style>
      <body data-header="overlay" data-nav-mobile="fullscreen">${preview ? bar : ''}
      <header class="rf-header rf-header--overlay ${carousel ? 'rf-header--carousel' : ''}">
        <a class="rf-logo" href="#">Logo</a><nav class="rf-nav"></nav>
        <input type="checkbox" hidden id="rf-nav-toggle">
        <label class="rf-nav-hamburger" for="rf-nav-toggle">Menu</label>
      </header><main class="rf-main"><div class="st-hero-overlay">Hero</div></main>`);
    const z = await page.locator('.rf-header').evaluate(el => getComputedStyle(el).zIndex);
    assert.equal(z, carousel ? (preview ? '1120' : '20') : (preview ? '1100' : 'auto'));
    // The live hero text (1) can overlap the plain fixed header (auto).
    if (preview || carousel) await hit(page, '.rf-logo');
    else await hit(page, '.st-hero-overlay', [30, 20]);
    await shot(carousel ? 'carousel' : 'hero');
    if (page.viewportSize().width === 390 && (preview || carousel)) {
      const toggle = page.locator('.rf-nav-hamburger');
      await hit(page, '.rf-nav-hamburger');
      await toggle.click();
      await hit(page, '.rf-nav', [200, 34]);
      await toggle.click();
    }
  }
}

// Use the shipping declarations, including the locale banner's inline Astro rule.
// The overlap geometry is deliberate: these regressions require two controls at one point.
async function neighbours(page, source, preview, shot) {
  const read = path => readFileSync(join(source, 'packages', path), 'utf8');
  const site = read('sitetile/astro/src/styles/site.css');
  const carousel = read('sitetile/astro/src/styles/carousel-hero.css');
  const bleed = read('sitetile/astro/src/packages/bleedblend/style.css');
  const layout = read('sitetile/astro/src/layouts/SiteLayout.astro');
  const shop = read('dynamic-corals/square-shop/square-shop.js').replaceAll('${PREFIX}', 'dc-square-shop');
  const reader = read('sitetile/astro/src/pages/preview/[chapter].astro');
  const rule = (text, selector) => {
    const at = text.indexOf(selector + ' {');
    assert.ok(at >= 0, 'missing rule: ' + selector);
    return text.slice(at, text.indexOf('}', at) + 1);
  };
  const cart = rule(shop, '.dc-square-shop-bottom') + rule(shop, '.dc-square-shop-bottom--on');
  const bottom = rule(reader, '.ptr-bar-bottom') + rule(reader, '.ptr-hotzone-bottom');
  const locale = layout.match(/const LINGO_BAR_POSITION = `([\s\S]*?)`;/)[1]
    .replaceAll('\\n', '').replace("${tHeaderSticky ? 'relative' : 'sticky'}", 'sticky')
    .replace("${tHeaderSticky ? '50' : 'calc(var(--rf-preview-z, 0) + 50)'}", 'calc(var(--rf-preview-z, 0) + 50)');
  const setup = async (extra, html) => page.setContent(`<!doctype html><style>${site}${carousel}${bleed}${cart}${bottom}${locale}
    body{margin:0;min-height:100vh}.rf-header{top:0;height:72px;padding:0}
    .rf-announce-card{height:60px;width:240px}.dc-square-shop-bottom{height:60px}
    .bleedblend-top,.bleedblend-bottom{height:60px;background:#ffe090}
    .ptr-bar-bottom{opacity:1;transform:none}.ptr-hotzone-bottom{display:block}
    ${extra}</style><body data-header="overlay">${html}${preview ? bar : ''}</body>`);
  await setup('.rf-announce-card{left:calc(50% - 165px)}', '<aside class="rf-announce-card">Announcement</aside><button class="dc-square-shop-bottom dc-square-shop-bottom--on">Cart</button>');
  await hit(page, '.dc-square-shop-bottom', [page.viewportSize().width / 2 - 56, page.viewportSize().height - 42]);
  await shot('shop-announcement');
  for (const kind of ['locale', 'bleedblend']) {
    for (const mode of ['overlay', 'carousel']) {
      await setup('', `<div class="${kind === 'locale' ? 'locale-banner ' : ''}bleedblend-top">Language</div>
        <header class="rf-header rf-header--overlay ${mode === 'carousel' ? 'rf-header--carousel' : ''}">Header</header>`);
      await hit(page, '.bleedblend-top', [100, 20]);
      await shot(kind + '-' + mode);
    }
  }
  for (const control of ['rf-announce-card', 'ptr-hotzone-bottom', 'ptr-bar-bottom']) {
    await setup('', `<div class="bleedblend-bottom">Bottom</div><aside class="${control}">Control</aside>`);
    await hit(page, '.bleedblend-bottom', [100, page.viewportSize().height - 34]);
    await shot('bleedblend-' + control);
  }
}

// A later dock must remain below a search panel. This also probes integer overflow
// in the browser, which cannot be inferred by adding the source numbers in JS.
async function ceiling(page, source, preview, shot) {
  const site = readFileSync(join(source, 'packages/sitetile/astro/src/styles/site.css'), 'utf8');
  const dock = readFileSync(join(source, 'packages/dynamic-corals/shared/dock.mjs'), 'utf8')
    .match(/const DOCK_CSS = `([\s\S]*?)`;/)[1];
  await page.setContent(`<!doctype html><style>${site}</style><body>${preview ? bar : ''}
    <div class="st-search" style="display:block">Search</div><dc-probe>Dock</dc-probe></body>`);
  await page.locator('dc-probe').evaluate((el, css) => {
    const shadow = el.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${css}:host{top:0;left:0;right:auto;bottom:auto;width:120px;height:60px;pointer-events:auto;background:#ffe090}</style><slot></slot>`;
  }, dock);
  await shot('search-dock');
  await hit(page, '.st-search', [30, 30]);
}

async function reader(page, dist, preview, shot) {
  await page.clock.setFixedTime(new Date('2026-01-01T00:00:00Z'));
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/preview/c1-pages/') {
      const html = readFileSync(join(dist, pathname, 'index.html'), 'utf8');
      return route.fulfill({ contentType: 'text/html', body: preview ? withPreviewBar(html, () => bar) : html });
    }
    if (pathname.startsWith('/_astro/')) return route.fulfill({ path: join(dist, pathname) });
    return route.fulfill({ contentType: 'image/png', body: pixel });
  });
  await page.goto('http://site.test/preview/c1-pages/');
  await page.locator('[data-act="immersive"]').click();
  await page.locator('.ptr-close').waitFor();
  await layers(page, preview, { '.ptr-close': 21, '.ptr-bar-bottom': 20, '.ptr-hotzone-bottom': 19, '.rf-announce-card': 30 });
  await hit(page, '.ptr-close');
  const { width, height } = page.viewportSize();
  await hit(page, '.ptr-hotzone-bottom', [width - 30, height - 20]);
  await shot('reader');
  await page.mouse.move(width - 30, height - 20);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.ptr-bar-bottom')).opacity === '1');
  await hit(page, '.ptr-bar-bottom', [width - 30, height - 20]);
  await hit(page, '.rf-announce-x');
  await shot('toolbar');
  await page.locator('.ptr-close').click();
  assert.ok(await page.locator('.ptr-close').isHidden());
}

async function cards(page, worker, preview, view, background, shot) {
  const id = 'a'.repeat(32);
  const player = view === 'player';
  const md = ['---', 'card-page: sample', 'title: Sample', 'view: ' + (player ? 'stack' : view),
    ...(background ? ['backdrop: https://example.com/image.png'] : []), '---', '', '## cards', '',
    player ? '- [ ] %% card: video w=6 yt=abcdefghijk %% Play' : '- [ ] %% card: text w=6 back=#details %% Turn over',
    '- [ ] %% card: profile w=6 avatar=https://example.com/avatar.png %% Header',
    '', '## back: details | Details', '', '- [ ] %% card: text %% The other side.', ''].join('\n');
  const store = {
    get: async k => k === previewKey(id) || k === 'sample' ? md : null,
    async getWithMetadata(k) { return { value: await this.get(k), metadata: k === previewKey(id) ? { handle: 'sample', gen: 0 } : null }; },
  };
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.host !== 'card.test' && route.request().resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html', body: '<body style="background:#222;color:white">Player</body>' });
    }
    if (route.request().resourceType() === 'image' || u.host !== 'card.test') {
      return route.fulfill({ contentType: 'image/png', body: pixel });
    }
    const r = await worker.fetch(new Request('http://x' + u.pathname), { CARDS: store, PREVIEW: 'false' });
    return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto('http://card.test/' + (preview ? '_preview/' + id : 'sample'));
  await page.locator('.deck-bar').waitFor();
  if (view !== 'wall') {
    await page.locator('.deck-stack:not(.dealing):not(.dealt)').waitFor();
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a =>
      a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
  }
  // The first snap on a pile scrolls the bar out of view. Hold scroll 0 so a
  // hidden bar cannot make a covered button pass. Leave live pages untouched.
  if (preview && view !== 'wall') {
    await page.addStyleTag({ content: 'html.deck{scroll-snap-type:none}' });
    await page.waitForFunction(() => {
      if (scrollY === 0) return true;
      scrollTo({ top: 0, behavior: 'instant' });
      return false;
    });
  }
  await layers(page, preview, { '.deck-bar': 50 }, false);
  await hit(page, '.deck-seg button');
  const suffix = background ? '-backdrop' : '';
  if (player) {
    await page.locator('.st-embed-video-btn').click();
    await page.frameLocator('.deck-player iframe').getByText('Player').waitFor();
    await layers(page, preview, { '.deck-player': 60 }, false);
    await hit(page, '.deck-player', [38, 38]);
    await hit(page, '.deck-player iframe');
    await shot('player');
    await page.mouse.click(38, 38);
    await page.locator('.deck-player').waitFor({ state: 'hidden' });
  } else if (view === 'wall') {
    await page.locator('.st-back-door').click();
    await page.locator('.dc-drawer-close').waitFor();
    await layers(page, preview, { '.dc-drawer-layer': 600, '.dc-drawer-close': 602 }, false);
    await hit(page, '.dc-drawer-close');
    await hit(page, '.dc-drawer-scrim', [6, 32]);
    await hit(page, background ? '.deck-seg button' : '.dc-drawer-scrim',
      await page.locator('.deck-seg button').first().evaluate(e => { const r = e.getBoundingClientRect(); return [r.x + 10, r.y + 10]; }));
    await shot('drawer' + suffix);
    await page.locator('.dc-drawer-close').click();
    await page.locator('.dc-drawer').waitFor({ state: 'hidden' });
    if (background) return;
    // Sample the same frame of the animated code in both builds.
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
    await page.locator('.cp-icon').click();
    await page.clock.runFor(550);
    await layers(page, preview, { '#qr-overlay': 399, '#qr-modal-title': 401, '#qr-overlay > button': 402, '#qr-group': 500 }, false);
    assert.equal(await page.locator('#qr-overlay > div').last().evaluate(el => getComputedStyle(el).zIndex), '401');
    await hit(page, '#qr-overlay > button');
    await hit(page, '#qr-overlay', [6, 32]);
    await hit(page, '#qr-group');
    await shot('qr');
    await page.locator('#qr-overlay > button').click();
    await page.clock.runFor(1200);
    assert.ok(await page.locator('#qr-overlay').isHidden());
  } else {
    // A failed next-window fetch exposes the pager over the table. Model that
    // state here without loading thousands of tiles into the fixture.
    await page.evaluate(() => {
      document.querySelector('main').insertAdjacentHTML('beforeend', '<nav class="st-pager"><a href="#next">Next</a></nav>');
      document.documentElement.setAttribute('data-deck-pager', '');
    });
    await layers(page, preview, { '.st-pager': 12 }, false);
    await hit(page, '.st-pager a');
    await shot('pager-' + view);
    await page.locator('.deck-card[data-back="details"] .deck-front').click();
    await page.locator('.deck-back:focus').waitFor();
    await layers(page, preview, { '.deck-veil': 9, '.deck-table': 10, '.deck-close': 402 }, false);
    await hit(page, '.deck-close');
    await hit(page, view === 'list' ? '.deck-shade' : '.deck-veil', [6, 32]);
    await hit(page, '.deck-card.is-open .deck-back');
    await shot(view + suffix);
    await page.locator('.deck-close').click();
    await page.locator('.deck-close').waitFor({ state: 'hidden' });
  }
}

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await (pw.chromium ?? pw.default.chromium).launch();
const reference = new Map();
const hitReference = new Map();
const failures = [];
try {
  console.log('Preview layers, Chromium', browser.version());
  const originalBar = baseline
    ? (await import(pathToFileURL(join(baseline, 'packages/cardtile/preview-bar.mjs')))).sitePreviewBarHtml('sample', 'en')
    : bar.replace('</style>', ':host{position:static!important;z-index:auto!important}</style>');
  for (const [name, source] of [['before', baseline], ['after', root]]) {
    if (!source) continue;
    const dist = buildReader(source, name);
    const { default: worker } = await import(pathToFileURL(join(source, 'packages/cardtile/serve/card-worker.mjs')));
    for (const viewport of viewports) {
      const open = async () => {
        const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
        page.setDefaultTimeout(10000);
        // QR decoration chooses random cells and delays. Both builds need the same
        // sequence as well as the same clock to make a byte comparison meaningful.
        await page.addInitScript(() => {
          let seed = 123456789;
          Math.random = () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
          };
        });
        return page;
      };
      if (name === 'after') {
        const page = await open();
        try { await logos(page, viewport.width, originalBar); }
        catch (error) {
          failures.push(`logos/${viewport.width}: ${error.message}`);
          console.error(failures.at(-1));
        }
        await page.close();
      }
      for (const preview of [false, true]) {
        for (const [view, background] of [['headers'], ['neighbours'], ['ceiling'], ['reader'], ['wall'], ['wall', true], ['stack'], ['list', true], ['player']]) {
          const isCards = ['wall', 'stack', 'list', 'player'].includes(view);
          if (name === 'before' && preview && !isCards) continue;
          const page = await open();
          const shot = async state => {
            const key = viewport.width + '-' + state + (preview ? '-preview' : '');
            const png = await page.screenshot({ animations: 'disabled' });
            if (frames) writeFileSync(join(frames, key + '-' + name + '.png'), png);
            const hits = await page.evaluate(() => {
              const result = [];
              for (let y = 10; y < innerHeight; y += 24) for (let x = 10; x < innerWidth; x += 24) {
                const e = document.elementFromPoint(x, y);
                result.push(e ? [e.localName, e.id, e.getAttribute('class')] : null);
              }
              return result;
            });
            if (name === 'before') { reference.set(key, png); hitReference.set(key, hits); }
            else if (baseline && (!preview || isCards)) {
              assert.deepEqual(hits, hitReference.get(key), key + ' hits changed');
              assert.ok(png.equals(reference.get(key)), key + ' pixels changed');
            }
            console.log(preview ? 'preview' : name, key, 'OK');
          };
          try {
            if (view === 'headers') await headers(page, source, preview, shot);
            else if (view === 'neighbours') await neighbours(page, source, preview, shot);
            else if (view === 'ceiling') await ceiling(page, source, preview, shot);
            else if (view === 'reader') await reader(page, dist, preview, shot);
            else await cards(page, worker, preview, view, background, shot);
          } catch (error) {
            failures.push(`${name}/${viewport.width}/${preview}/${view}: ${error.message}`);
            console.error(failures.at(-1));
          }
          await page.close();
        }
      }
    }
  }
} finally {
  await browser.close();
}

assert.deepEqual(failures, [], 'preview layer regressions');
