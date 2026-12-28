// The language switch of Cards in several languages (tile#348), in a real browser: serve/language-switch.test.mjs
// checks the markup and the rule in a stand-in document, with no layout, no deck and no navigation.
//
//   list   the footer's Language list, opened by a press in each view, at 390 and 1280 wide, with 2 languages and
//          with 9 (the longest names, a right-to-left page): every entry can be scrolled to and pressed (what is at
//          its middle is the entry itself), nothing is wider than the page, Escape and a press elsewhere close it.
//   bar    a visitor whose browser asks for another language than the page's sees one bar, the same markup in every
//          view, at the bottom edge, that covers neither the view switcher nor the fan button; closed, it stays closed
//          after a reload. A visitor who reads the page's language sees none.
//   place  a language link opens the page at the tile the visitor was on: in the stack, in the list and on the wall.
//   policy with the page policy enforced, none of it is refused.
//
//   PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-languages.smoke.mjs [<base URL>]
//   … --engine chromium|webkit|firefox   (default chromium)
//   … --only list|bar|place|noBar
//   … --frames <dir>                     also write a picture of each list and bar to <dir>
//
// The base URL scripts/test.sh hands every browser smoke is accepted and not used: the pages are the cardtile worker's
// own, answered in-process. Exits 1 on any failure, 2 when the browser does not launch.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import worker from '../serve/card-worker.mjs';
import { envWith, save, saveLang } from '../serve/languages-harness.mjs';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] || '' : '');
const ENGINE = opt('--engine') || 'chromium';
const FRAMES = opt('--frames') ? resolve(opt('--frames')) : '';
if (FRAMES) mkdirSync(FRAMES, { recursive: true });
const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const lib = pw.default ?? pw;

// ── the Cards: 12 tiles each, the same in every language, each naming its language and number ──────
const file = (tag, title, front = []) => ['---', `title: ${title}`, `lang: ${tag}`, ...front, '---', '', '## cards', '',
  ...Array.from({ length: 12 }, (_, i) => `- [ ] %% card: text w=6 %% ${tag} tile ${i}. Enough words that the wall is longer than one screen and has to be scrolled to reach the last of them.`), ''].join('\n');
const NINE = ['en-US', 'de', 'fr', 'es-419', 'pt-BR', 'ar', 'sr-Latn-RS', 'ja-JP', 'zh-TW'];
const LONG = 'Theodora Featherstonehaugh-Wriothesley and the Travelling Bookbinders';
async function cards(tags, title) {
  const env = envWith({ CARDS_PAGE_CSP: 'enforce' });
  const ok = (r) => { if (r.status !== 200) throw new Error(r.text); };
  ok(await save(env, file(tags[0], title, [`locales: [${tags.join(', ')}]`]), { create: true }));
  for (const t of tags.slice(1)) ok(await saveLang(env, t, file(t, title)));
  return env;
}
const TWO = await cards(['en-US', 'ja-JP'], 'Aster'), MANY = await cards(NINE, LONG);

let browser;
try { browser = await lib[ENGINE].launch(); } catch (e) { console.log(`💥 ${ENGINE} did not launch: ${String(e && e.message || e).split('\n')[0]}`); process.exit(2); }
console.log(`deck-languages smoke — ${ENGINE} ${browser.version()}`);
const failures = [];
let passes = 0;
const check = (name, ok, detail = '') => { if (ok) passes++; else { failures.push(name); console.log(`   🔴 ${name}${detail ? ` — ${detail}` : ''}`); } return ok; };

const INNER = { stack: 'deck', list: 'list', wall: 'spread' };
const VIEWS = Object.keys(INNER);
const ORIGIN = 'http://card.feelreef.com';
const ready = async (page) => { await page.waitForFunction(() => window.__deckBoot === 'ready', null, { timeout: 15000 }); await page.waitForTimeout(1300); };
async function open(env, path, { width = 390, height = 844, locale = 'en-US', view = 'stack' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const refused = [];
  page.on('console', (m) => { if (/Content.Security.Policy/i.test(m.text())) refused.push(m.text()); });
  page.on('pageerror', (e) => refused.push(String(e)));
  await page.addInitScript((v) => { try { if (!localStorage.getItem('reef-card-layout')) localStorage.setItem('reef-card-layout', v); } catch (_) {} }, INNER[view]);
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.abort();
    const r = await worker.fetch(new Request(u.href.replace('http:', 'https:'), { headers: { 'accept-language': locale } }), env, {});
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    return route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto(ORIGIN + path);
  await ready(page);
  return { ctx, page, refused };
}
const shot = (page, name) => (FRAMES ? page.screenshot({ path: join(FRAMES, `${name}.png`) }) : null);
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const footerIntoView = (page) => page.evaluate(() => { if (!document.documentElement.classList.contains('deck')) scrollTo(0, 1e6); });
const lang = (page) => page.evaluate(() => document.documentElement.lang);

async function list(env, tags, served, width, view) {
  const at = `list ${tags} languages, ${served}, ${width}, ${view}`;
  const { ctx, page, refused } = await open(env, `/t?lang=${served}`, { width, height: 780, view, locale: served });
  await footerIntoView(page);
  await page.locator('.st-lang summary').click();
  const seen = await page.evaluate(async () => {
    const out = [];
    // a frame after the press, as a hand would be: before it, Chromium answers elementFromPoint in the old painting order
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const ul = document.querySelector('.st-lang ul').getBoundingClientRect();
    for (const a of document.querySelectorAll('.st-lang a')) {
      a.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const r = a.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      out.push({ tag: a.hreflang, hit: a.contains(hit), at: hit && !a.contains(hit) ? `${hit.tagName}.${hit.className}` : '', high: r.height >= 40, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight });
    }
    const left = [...document.querySelectorAll('.st-lang bdi')].map((b) => { const r = b.getBoundingClientRect(); return Math.round(document.querySelector('.st-lang').dir === 'rtl' ? r.right : r.left); });
    return { out, edges: new Set(left).size, fanned: document.documentElement.classList.contains('fan'), ul: [ul.left, ul.top, ul.right, ul.bottom].map(Math.round) };
  });
  check(`${at}: every language is there`, seen.out.length === tags, `${seen.out.length}`);
  check(`${at}: every entry can be pressed`, seen.out.every((e) => e.hit && e.high && e.inside), JSON.stringify(seen));
  check(`${at}: the names line up on the side the page reads from`, seen.edges === 1, `${seen.edges} edges`);
  check(`${at}: opening it does not fan the pile`, !seen.fanned);
  check(`${at}: nothing wider than the page`, await noOverflow(page));
  await shot(page, `list-${tags}-${served}-${width}-${view}`);
  await page.keyboard.press('Escape');
  check(`${at}: Escape closes it`, !(await page.evaluate(() => document.querySelector('.st-lang').open)));
  await page.locator('.st-lang summary').click();
  await page.mouse.click(width / 2, 90);
  check(`${at}: a press elsewhere closes it, and does nothing else`, await page.evaluate(() => !document.querySelector('.st-lang').open && !document.documentElement.matches('.fan,.open')));
  check(`${at}: the page policy refused nothing`, !refused.length, refused[0]);
  await ctx.close();
}

async function bar(env, served, locale, offered, width) {
  const at = `bar ${served} for ${locale}, ${width}`;
  const marks = [];
  for (const view of VIEWS) {
    const { ctx, page, refused } = await open(env, `/t?lang=${served}`, { width, view, locale });
    const got = await page.evaluate(() => {
      const b = document.querySelectorAll('.st-lingo');
      if (b.length !== 1) return { n: b.length };
      const box = (e) => { const r = e && e.getBoundingClientRect(); return r && r.height ? [r.left, r.top, r.right, r.bottom] : null; };
      const over = (p, q) => !!p && !!q && p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3];
      const me = box(b[0]), link = b[0].querySelector('a'), l = box(link), x = box(b[0].querySelector('button'));
      return { n: 1, html: b[0].outerHTML, tag: link.hreflang, edge: Math.abs(me[3] - innerHeight) < 1 && me[0] === 0, me,
        fan: over(me, box(document.querySelector('.deck-fanbtn'))), seg: over(me, box(document.querySelector('.deck-seg'))), words: over(l, x),
        hit: [l, x].map((r) => document.elementFromPoint((r[0] + r[2]) / 2, (r[1] + r[3]) / 2)).map((e) => { const c = e && e.closest('a,button'); return c && c.tagName; }).join() };
    });
    if (check(`${at}, ${view}: one bar`, got.n === 1, `${got.n}`)) {
      marks.push(got.html);
      check(`${at}, ${view}: it offers ${offered}`, got.tag === offered, got.tag);
      check(`${at}, ${view}: at the bottom edge, over neither switcher nor fan button`, got.edge && !got.fan && !got.seg && !got.words && got.hit === 'A,BUTTON', JSON.stringify({ ...got, html: '' }));
      check(`${at}, ${view}: nothing wider than the page`, await noOverflow(page));
      await shot(page, `bar-${served}-${locale}-${width}-${view}`);
      await page.locator('.st-lingo button').click();
      check(`${at}, ${view}: closed`, (await page.locator('.st-lingo').count()) === 0);
      await page.reload(); await ready(page);
      check(`${at}, ${view}: still closed after a reload`, (await page.locator('.st-lingo').count()) === 0);
    }
    check(`${at}, ${view}: the page policy refused nothing`, !refused.length, refused[0]);
    await ctx.close();
  }
  check(`${at}: the same markup in every view`, new Set(marks).size === 1);
}

async function noBar() {
  const { ctx, page } = await open(TWO, '/t?lang=ja-JP', { locale: 'ja-JP' });
  check('no bar for a visitor who reads the page’s language', (await page.locator('.st-lingo').count()) === 0);
  const own = await page.evaluate(() => document.querySelector('footer.st-footer > div > a').getAttribute('href'));
  check('the footer’s link to its own page keeps the language in the address', own === '/t?lang=ja-JP', own);
  await ctx.close();
}

async function place(view) {
  const { ctx, page } = await open(TWO, '/t?lang=en-US', { view, locale: 'en-US' });
  const near = () => page.evaluate((wall) => {
    if (!wall) return document.querySelector('.deck-table') && window.__deckCur();
    let best = null, far = Infinity;
    for (const c of document.querySelectorAll('main .st-cell')) { const r = c.getBoundingClientRect(), d = Math.abs((r.top + r.bottom - innerHeight) / 2); if (d < far) { far = d; best = c; } }
    return Number(/tile (\d+)/.exec(best.textContent)[1]);
  }, view === 'wall');
  if (view === 'wall') await page.evaluate(() => document.querySelectorAll('main .st-cell')[6].scrollIntoView({ block: 'center', behavior: 'instant' }));
  else await page.evaluate(() => window.__deckJump(6));
  await page.waitForTimeout(500);
  check(`place, ${view}: CONTROL the visitor is on tile 6`, (await near()) === 6, String(await near()));
  // on the wall the footer is at the end of the page: the link is followed from where the visitor is, as from the bar
  await page.evaluate(() => { document.querySelector('.st-lang').open = true; document.querySelector('.st-lang a[hreflang="ja-JP"]').click(); });
  await page.waitForFunction(() => document.documentElement.lang === 'ja-JP', null, { timeout: 15000 });
  await ready(page);
  check(`place, ${view}: the Japanese page opens on tile 6`, (await near()) === 6 && (await lang(page)) === 'ja-JP', String(await near()));
  check(`place, ${view}: the view is kept`, (await page.evaluate(() => document.documentElement.dataset.view)) === view);
  await page.reload(); await ready(page);
  if (view !== 'wall') check(`place, ${view}: carried once, not for ever`, (await near()) === 0, String(await near()));
  await ctx.close();
}

const only = opt('--only');
const jobs = [
  ...VIEWS.flatMap((v) => [() => list(MANY, 9, 'ar', 390, v), () => list(TWO, 2, 'ja-JP', 390, v)]),
  () => list(MANY, 9, 'de', 1280, 'stack'), () => list(MANY, 9, 'es-419', 390, 'wall'),
  () => bar(TWO, 'en-US', 'ja-JP', 'ja-JP', 390), () => bar(MANY, 'ar', 'sr-Latn-RS', 'sr-Latn-RS', 390), () => bar(MANY, 'de', 'es-MX', 'es-419', 1280),
  noBar, ...VIEWS.map((v) => () => place(v)),
];
if (only) jobs.splice(0, jobs.length, ...jobs.filter((j) => String(j).includes(only)));
// four pages at a time: each job has a context of its own
await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift());) { try { await j(); } catch (e) { check('a step ran', false, String(e && e.message || e).split('\n')[0]); } } }));
await browser.close();
console.log(failures.length ? `deck-languages smoke: ${failures.length} FAILED, ${passes} passed` : `deck-languages smoke: ${passes} passed`);
process.exit(failures.length ? 1 : 0);
