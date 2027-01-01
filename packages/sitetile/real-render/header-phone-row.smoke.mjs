#!/usr/bin/env node
// A phone header with an action button stays one row: the Site name wraps beside the button and the
// menu button — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/header-phone-row.smoke.mjs --tile <checkout> \
//       [--engine chromium|webkit] [--shots <dir>]
//
// A wrapping flex row breaks its lines on each item's size before anything shrinks, so a name sized
// by its content pushed the menu button to a second row. Measured at 360, 375, 390, 414 and 768 wide,
// once as built and once with wider text (what a web font arriving late does to the same page). A
// header without an action button, and an image logo, keep the size and the wrapping they had. A word
// too long to fit still wraps the row, so near that width the row count can follow the font. With three
// icon buttons the header is the one it was. A theme that cuts a long name with an ellipsis still does.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const TILE = path.resolve(arg('--tile') || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const SHOTS = arg('--shots') ? path.resolve(arg('--shots')) : null;
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-header-phone-row');
const DIST = path.join(FIX, 'dist');

const CTA = 'header-cta: Start building=/other\n';
const ICONS = 'header-actions: Search = search link /other ; Cart = cart link /other\n';
// Three buttons, the cart as the drawer toggle it is on a shop (a checkbox and its label, not a link).
const THREE = 'header-actions: Search = search link /other ; Cart = cart toggle cart ; Help = search link /other\n';
const FIVE = 'Harbour Works Community Boat Studio';
const CJK = '港灣手作木船修造工作室';
const PAGES = {
  short: `brand: Oak\n${CTA}`,
  two: `brand: Harbour Works Studio\n${CTA}`,
  five: `brand: ${FIVE}\n${CTA}`,
  unbroken: `brand: Harbourworksboatbuilders\n${CTA}`,
  cjk: `brand: ${CJK}\n${CTA}`,
  icons: `brand: Harbour Works Studio\n${CTA}${ICONS}`,
  'cjk-icons': `brand: ${CJK}\n${CTA}${ICONS}`,
  three: `brand: ${FIVE}\n${CTA}${THREE}`,
  'cjk-three': `brand: ${CJK}\n${CTA}${THREE}`,
  cut: `brand: The Old ${FIVE} and Sail Loft\n${CTA}`,
  image: `site-logo: /logo.svg\n${CTA}`,
  sticky: `brand: ${FIVE}\nheader-sticky: true\n${CTA}`,
  overlay: `brand: ${FIVE}\n${CTA}`,
  'no-cta': `brand: ${FIVE}\n`,
};

rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
mkdirSync(path.join(FIX, 'public'), { recursive: true });
writeFileSync(path.join(FIX, 'public/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="32"><rect width="140" height="32" fill="#456"/></svg>');
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Phone header site\nlang: en-US\n---\n');
const write = (slug, fm, body) => writeFileSync(path.join(FIX, `content/${slug}.md`),
  `---\nsitetile-page: ${slug}\ntitle: ${slug}\nnav: Guide /other | Gallery /other\nnav-mobile: hamburger\n${fm}---\n\n${body}`);
const PROSE = '## Part\n%% sitetile: prose %%\nA short page.\n';
write('home', '', PROSE);
write('other', '', PROSE);
for (const [slug, fm] of Object.entries(PAGES)) {
  write(slug, fm, slug === 'overlay' ? '## A page that leads with an entrance hero\n%% sitetile: hero enter %%\n\nThe header floats over this.\n' : PROSE);
}
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!f.startsWith(DIST) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const types = { chromium: pw.chromium ?? pw.default?.chromium, webkit: pw.webkit ?? pw.default?.webkit };
const ENGINES = arg('--engine') ? [arg('--engine')] : ['chromium', 'webkit'];
const WIDTHS = [360, 375, 390, 414, 768];
const WIDER = '.rf-logo, .rf-header-cta { letter-spacing: 0.04em !important; }';
const CUT = '@layer reef.theme { .rf-logo { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 45vw; } }';
// Deletes the name's rule from the built page and says how many rules went.
const withoutRule = () => {
  let gone = 0;
  const walk = (list) => {
    for (let i = list.cssRules.length - 1; i >= 0; i -= 1) {
      const rule = list.cssRules[i];
      if (rule.selectorText?.includes('.rf-header-cta') && rule.selectorText.includes('.rf-logo') && rule.style.flexGrow === '1') { list.deleteRule(i); gone += 1; }
      else if (rule.cssRules) walk(rule);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet);
  return gone;
};
const ran = [], unlaunched = [], failures = [];
let cases = 0;

const facts = (pg) => pg.evaluate(() => {
  const header = document.querySelector('.rf-header');
  const logo = header.querySelector('.rf-logo');
  const items = ['.rf-logo', '.rf-header-cta', '.rf-header-actions', '.rf-nav-hamburger']
    .map((s) => header.querySelector(s)).filter(Boolean).map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
  let rows = 0, bottom = -Infinity;
  for (const r of items) { if (r.top >= bottom - 0.5) rows += 1; bottom = Math.max(bottom, r.bottom); }
  const range = document.createRange();
  range.selectNodeContents(logo);
  const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  // Characters on the name's last line, each one placed by its own rect.
  let last = 0, lastTop = -Infinity;
  const text = logo.firstChild;
  for (let i = 0; text?.nodeType === 3 && i < text.length; i += 1) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const top = Math.round(range.getBoundingClientRect().top);
    if (top > lastTop) { lastTop = top; last = 0; }
    last += 1;
  }
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, r: r.right }; };
  const cs = getComputedStyle(logo), hs = getComputedStyle(header);
  return {
    rows, lines, last, logo: box(logo), cut: logo.scrollWidth > logo.clientWidth, img: box(logo.querySelector('img')), cta: box(header.querySelector('.rf-header-cta')),
    burger: box(header.querySelector('.rf-nav-hamburger')), height: header.getBoundingClientRect().height,
    edge: header.getBoundingClientRect().right - parseFloat(hs.paddingRight), fontSize: parseFloat(cs.fontSize),
    flex: cs.flex, lineHeight: cs.lineHeight, overflowX: document.documentElement.scrollWidth - innerWidth,
    overlay: header.classList.contains('rf-header--overlay'), position: hs.position,
  };
});

async function measure(browser, engine) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, reducedMotion: 'reduce' });
  const pg = await ctx.newPage();
  const seen = {};
  for (const slug of Object.keys(PAGES)) {
    for (const w of WIDTHS) {
      await pg.setViewportSize({ width: w, height: 800 });
      await pg.goto(`${origin}/${slug}/`, { waitUntil: 'load' });
      const plain = await facts(pg);
      if (SHOTS && w < 400) { mkdirSync(SHOTS, { recursive: true }); await pg.screenshot({ path: path.join(SHOTS, `${slug}-${w}.${engine}.png`), clip: { x: 0, y: 0, width: w, height: 200 } }); }
      await pg.addStyleTag({ content: WIDER });
      seen[`${slug}@${w}`] = { plain, wider: await facts(pg) };
      const f = seen[`${slug}@${w}`];
      console.log(`  ${slug}@${w}: rows ${f.plain.rows}/${f.wider.rows}, name lines ${f.plain.lines}/${f.wider.lines}, last line ${f.plain.last}/${f.wider.last}, name ${Math.round(f.plain.logo.w)}px, header ${Math.round(f.plain.height)}px, overflow ${f.plain.overflowX}`);
    }
  }
  // The theme's cut, and the three-button headers beside the same page without the rule.
  const cut = [], three = [];
  const look = async (slug, w, name) => {
    await pg.setViewportSize({ width: w, height: 800 });
    await pg.goto(`${origin}/${slug}/`, { waitUntil: 'load' });
    if (slug === 'cut') await pg.addStyleTag({ content: CUT });
    if (SHOTS && name) await pg.screenshot({ path: path.join(SHOTS, `${name}-${w}.${engine}.png`), clip: { x: 0, y: 0, width: w, height: 200 } });
    return facts(pg);
  };
  for (const w of [320, 360, 390]) cut.push({ w, ...await look('cut', w, 'cut-themed') });
  for (const slug of ['three', 'cjk-three']) {
    for (const w of [360, 375, 390]) {
      const built = await look(slug, w, `${slug}-built`);
      const gone = await pg.evaluate(withoutRule);
      three.push({ slug, w, built, gone, before: await facts(pg) });
    }
  }
  console.log(`  cut by the theme: ${cut.map((f) => `${f.w}: rows ${f.rows}, overflow ${f.overflowX}, cut ${f.cut}`).join('; ')}`);
  console.log(`  three buttons, height built/without the rule: ${three.map((t) => `${t.slug}@${t.w} ${Math.round(t.built.height)}/${Math.round(t.before.height)}`).join('; ')}`);
  await ctx.close();

  const single = (name, bad) => {
    cases += 1;
    if (bad.length) failures.push(`[${engine}] ${name}: ${bad.join('; ')}`);
    console.log(`  ${bad.length ? 'FAIL' : 'ok  '} ${name} [${engine}]`);
  };
  single('a theme that cuts a long name still does: one row, no sideways scroll', cut.flatMap((f) =>
    (f.rows === 1 && f.overflowX <= 0 && f.cut ? [] : [`${f.w}: rows ${f.rows}, overflow ${f.overflowX}px, cut ${f.cut}`])));
  single('a header with three icon buttons is the height it was', three.flatMap((t) =>
    (t.gone !== 1 ? [`${t.slug}@${t.w}: ${t.gone} rules removed`]
      : Math.abs(t.built.height - t.before.height) > 0.5 ? [`${t.slug}@${t.w}: ${t.built.height}px, ${t.before.height}px without the rule`] : [])));

  const check = (name, slugs, fn) => {
    cases += 1;
    const bad = [];
    for (const slug of slugs) for (const w of WIDTHS) for (const font of ['plain', 'wider']) {
      const f = seen[`${slug}@${w}`][font];
      const why = fn(f, { slug, w, font });
      if (why) bad.push(`${slug}@${w} ${font}: ${why}`);
    }
    if (bad.length) failures.push(`[${engine}] ${name}: ${bad.join('; ')}`);
    console.log(`  ${bad.length ? 'FAIL' : 'ok  '} ${name} [${engine}]`);
  };
  const ROW = ['short', 'two', 'five', 'cjk', 'sticky', 'overlay'];
  const oneRow = (f) => (f.rows !== 1 ? `${f.rows} rows` : '');
  check('name, action and menu button are one row', ROW, oneRow);
  check('the fixtures are what they claim', ['overlay', 'sticky'], (f, { slug }) =>
    (slug === 'overlay' ? (f.overlay ? '' : 'not an overlay header') : (f.position === 'sticky' ? '' : `position ${f.position}`)));
  check('a long name takes more than one line on a narrow phone, a short one does not', ['short', 'five'], (f, { slug, w }) =>
    (slug === 'short' ? (f.lines !== 1 ? `${f.lines} lines` : '') : (w <= 390 && f.lines < 2 ? `${f.lines} line` : f.lines > 3 ? `${f.lines} lines` : '')));
  check('a wrapped name does not leave one character on its last line', ['cjk'], (f) =>
    (f.last < 2 ? `${f.last} character on line ${f.lines}` : ''));
  check('the row count does not change with wider text', [...ROW, 'icons', 'image'], (f, { slug, w, font }) =>
    (font === 'wider' && f.rows !== seen[`${slug}@${w}`].plain.rows ? `${seen[`${slug}@${w}`].plain.rows} → ${f.rows}` : ''));
  check('the menu button keeps its size and the right edge; nothing overflows', Object.keys(PAGES), (f) =>
    (Math.abs(f.burger.w - 40) > 1 ? `menu ${f.burger.w}px wide`
      : Math.abs(f.burger.r - f.edge) > 1 ? `menu ends at ${f.burger.r}, edge ${f.edge}`
        : f.overflowX > 0 ? `overflow ${f.overflowX}px` : ''));
  check('a name beside icon buttons is never squeezed to a sliver', ['cjk-icons', 'icons'], (f) =>
    (f.logo.w < 4 * f.fontSize - 1 ? `name ${Math.round(f.logo.w)}px at ${f.fontSize}px type` : ''));
  check('two icon buttons stay in one row on a wider phone', ['icons'], (f, { w }) => (w === 414 && f.rows !== 1 ? `${f.rows} rows` : ''));
  check('an image logo keeps its size', ['image'], (f) => (f.img && Math.abs(f.img.w - 140) < 1 ? '' : `image ${f.img && f.img.w}px`));
  check('a header without an action button is sized as before', ['no-cta'], (f, { w }) =>
    (f.flex !== '0 1 auto' ? `flex ${f.flex}` : f.lineHeight === `${f.fontSize * 1.1}px` ? `line-height ${f.lineHeight}` : w === 360 && f.rows !== 2 ? `${f.rows} rows` : ''));
}

try {
  for (const engine of ENGINES) {
    let browser;
    try { browser = await types[engine].launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    try { await measure(browser, engine); } finally { await browser.close(); }
    ran.push(engine);
  }
} finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (!ran.length) { console.error('header-phone-row smoke: no engine launched'); process.exit(1); }
console.log(`header-phone-row smoke: ${cases - failures.length}/${cases} cases passed (${ran.join(', ')})`);
if (failures.length) { for (const f of failures) console.error(`  ✗ ${f}`); process.exit(1); }
