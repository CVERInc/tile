// How tall a tile is drawn on /draw (serve/cardtile-draw.mjs), and what its pictures ask for — in a real browser.
//
//   height   A text tile may hold as many words as a file has room for, and tiles stand one above the other: drawn at
//            its own height, one buried everybody after it. So a drawn tile takes the deck's rule for a side (deck.css, "a side
//            is a window of a fixed size onto what it holds"): never taller than 4.2/3 of its width, nor than the table a
//            pile lies on (the window less 108 px), and what does not fit is reached by scrolling the tile itself.
//            A tile that fits is as tall as it is, and does not scroll.
//   picture  A picture alone on its tile is shown whole inside that height, as the deck shows it, not scrolled.
//   asked    A picture linked by address is asked for without a referrer, whichever tile it is on.
//
//   PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/draw-tile-height.smoke.mjs [<base URL>]
//   … --engine chromium|webkit   (default chromium)
//   … --shots <folder>           photograph each page into it, to be looked at
//
// The base URL scripts/test.sh hands every browser smoke is accepted and not used: the page is the cardtile worker's
// own, answered in-process through page.route. Exits 1 on any failure, 2 when the browser does not launch.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import worker from '../serve/card-worker.mjs';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] || '' : '');
const ENGINE = opt('--engine') || 'chromium';
const SHOTS = opt('--shots');

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const lib = pw.default ?? pw;

const pic = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c03"/></svg>`;
const at = (w, h) => `https://pictures.example/${w}x${h}.svg`;
const file = (title, line) => ['---', `title: ${title}`, '---', '', '## grid', '', `- [ ] %% card: ${line}`, ''].join('\n');
// 200 KB of words, and one unbroken run longer than any line, before the last words of all
const HANDS = {
  words: {
    wordy: file('Wordy', `text %% ${'Many words here. '.repeat(12000)} ${'unbroken'.repeat(40)} THE-END`),
    short: file('Short', 'text %% A few words'),
  },
  pictures: {
    portrait: file('Portrait', `feature w=6 img=${at(600, 2400)} %% `),
    captioned: file('Captioned', `feature w=6 img=${at(900, 600)} title="A title" %% New`),
    face: file('Face', `profile w=6 avatar=${at(300, 300)} %% Dives`),
  },
};
let hand = HANDS.words;
const store = {
  get: async (k) => (/^pool:/.test(k) ? 'in' : hand[k] ?? null),
  async getWithMetadata(k, type) { const v = await this.get(k); return { value: v != null && type === 'stream' ? new Response(v).body : v, metadata: null }; },
};
const env = { PREVIEW: 'false', CARDS: store, CARD_CANONICAL_HOST: 'reef.cards', CARDS_DRAW: 'on' };
globalThis.fetch = async () => Response.json({ cards: Object.keys(hand).map((handle) => ({ handle })) });

let browser;
try { browser = await lib[ENGINE].launch(); } catch (e) { console.log(`💥 ${ENGINE} did not launch: ${String(e && e.message || e).split('\n')[0]}`); process.exit(2); }
console.log(`draw-tile-height smoke — ${ENGINE} ${browser.version()}`);

const failures = [];
let passes = 0;
const check = (name, ok, detail = '') => { if (ok) { passes++; console.log(`   ✓ ${name}`); } else { failures.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`   🔴 ${name}${detail ? ' — ' + detail : ''}`); } return ok; };

async function open(name, [vw, vh]) {
  hand = HANDS[name];
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  const asked = [];
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    const m = /^\/(\d+)x(\d+)\.svg$/.exec(u.pathname);
    if (u.host === 'pictures.example' && m) {
      asked.push({ path: u.pathname, referer: (await route.request().allHeaders()).referer });
      return route.fulfill({ contentType: 'image/svg+xml', body: pic(+m[1], +m[2]) });
    }
    if (u.host !== 'reef.cards') return route.abort();
    const r = await worker.fetch(new Request(u), env);
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    return route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
  });
  const res = await page.goto('https://reef.cards/draw');
  if (res.status() !== 200) throw new Error(`/draw answered ${res.status()}`);
  // every picture loaded, so a tile's height is its picture's and not a lazy 0
  await page.evaluate(async () => { for (const im of document.querySelectorAll('img')) { im.scrollIntoView(); await Promise.race([im.decode().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); } scrollTo(0, 0); });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/draw-${ENGINE}-${name}-${vw}x${vh}.png`, fullPage: true });
  const tiles = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.st-tile-solo')].map((el) => {
    const r = el.getBoundingClientRect(), img = el.querySelector('img');
    const box = img && img.getBoundingClientRect();
    el.scrollTop = el.scrollHeight;
    const end = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null; for (let n; (n = end.nextNode());) if (n.data.trim()) last = n;
    let tail = null;
    if (last) { const g = document.createRange(); g.setStart(last, Math.max(0, last.data.trimEnd().length - 7)); g.setEnd(last, last.data.trimEnd().length); tail = g.getBoundingClientRect(); }
    const out = { top: r.top + scrollY, width: r.width, height: r.height, scrolls: el.scrollHeight - el.clientHeight, wide: el.scrollWidth - el.clientWidth,
      tail: tail && tail.top >= r.top - 1 && tail.bottom <= r.bottom + 1 && tail.left >= r.left - 1 && tail.right <= r.right + 1,
      whole: box && box.top >= r.top - 1 && box.bottom <= r.bottom + 1, fit: img && getComputedStyle(img).objectFit };
    el.scrollTop = 0;
    return [el.getAttribute('aria-label'), out];
  })));
  const page$ = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, over: document.documentElement.scrollWidth - innerWidth }));
  await ctx.close();
  return { tiles, asked, page: page$ };
}

for (const size of [[390, 844], [1280, 900], [844, 390]]) {
  const [vw, vh] = size;
  const most = (t) => Math.min(t.width * 4.2 / 3, vh - 108) + 1;
  console.log(`— ${vw}×${vh}`);
  const w = await open('words', size);
  const { Wordy, Short } = w.tiles;
  check('a tile of 200 KB of words is no taller than a side of the deck', Wordy.height <= most(Wordy), `${Wordy.height} px of ${most(Wordy)}`);
  check('its last words are reached by scrolling the tile', Wordy.scrolls > 0 && Wordy.tail, JSON.stringify(Wordy));
  check('nothing on it is cut at the side', Wordy.wide <= 0, `${Wordy.wide} px`);
  check('a tile that fits does not scroll', Short.scrolls <= 0 && Short.height < 200, JSON.stringify(Short));
  check('the page is as long as its tiles, and no wider than the window', w.page.height <= 2 * most(Wordy) + 600 && w.page.over <= 0, JSON.stringify(w.page));
  const p = await open('pictures', size);
  const { Portrait } = p.tiles;
  check('a tall picture is shown whole in that height', Portrait.height <= most(Portrait) && Portrait.scrolls <= 0 && Portrait.whole && Portrait.fit === 'contain', JSON.stringify(Portrait));
  check('three pictures were asked for, none with a referrer', p.asked.length === 3 && p.asked.every((a) => a.referer === undefined), JSON.stringify(p.asked));
}

await browser.close();
if (failures.length) { console.log(`\n🔴 ${failures.length} failed, ${passes} passed`); process.exit(1); }
console.log(`\n✅ ${passes} checks`);
