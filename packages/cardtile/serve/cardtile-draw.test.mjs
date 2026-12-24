// reef.cards/draw: the first tile of several Cards drawn at random from the platform's pool.
// run: node --test packages/cardtile/serve/cardtile-draw.test.mjs
//
// What is held here, each through the Worker's own fetch handler:
//   · with the setting off (the default) /draw is the 404 of a handle nobody holds, and nothing is asked;
//   · a tile on the page is the one renderFirstTile hands over, its `<h1>` an `<h2>` and nothing else changed;
//   · a tile is drawn only while this store says `in` for that lifetime, and only up to DRAW_TILE_MAX_BYTES;
//   · which tiles are skipped is DRAW_RULE and nothing else, and a skipped one is refilled from the same answer;
//   · one call to the platform serves every visit of DRAW_LIST_TTL_S, and a platform that is slow, down or
//     refusing gives the 503 page, without being asked again by the next visitor.
// The Cache API and KV are stand-ins. Every handle, domain and Cards file is made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import worker, * as W from './card-worker.mjs';
import * as D from './cardtile-draw.mjs';
import { CSS, ICONS, ARROW, QR_VERSION } from './card-assets.mjs';
import { renderFirstTile } from '../cardtile-first-tile.mjs';
import { buildSandboxCard, LOCALE_KEYS, SANDBOX_LOCALES } from '../w/sandbox-i18n.mjs';
import { DECK_STRINGS } from '../w3/deck-i18n.mjs';
import { DECK_CSS_PATH } from '../w3/deck-page.mjs';
import { ON_DEMAND_TILES } from './size-tier.mjs';
import { videoScript, hashSource } from './cardtile-page-csp.mjs';

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────
const file = (title, line, more = '- [ ] %% card: text %% Words this person wrote') =>
  ['---', `title: ${title}`, '---', '', '## grid', '', ...(line ? [`- [ ] %% card: ${line}`, more] : []), ''].join('\n');

/** one Cards file for every reason renderFirstTile can give from a file: every empty kind, then the kinds that cannot share a page */
const EMPTY = {
  'no-tiles': file('Emptyhanded', ''),
  starter: buildSandboxCard('en'),
  'name-only': file('Nameonly', 'profile w=6 %% '),
  'no-content': file('Wordless', 'text %% '),
  'no-address': file('Nowhere', 'link w=6 %% [Nowhere]()'),
  'no-picture': file('Pictureless', 'feature w=3 %% '),
  'no-pictures': file('Slideless', 'slides w=6 %% '),
  'no-source': file('Filmless', 'video w=6 %% '),
  'no-links': file('Linkless', 'social %% '),
};
const APART = {
  embed: file('Embedder', 'embed w=6 %% <p>Hello</p><script>document.title = 1</script>'),
  'slides-css': file('Slider', 'slides w=6 images=https://example.com/a.png,https://example.com/b.png %% '),
  'channel-lookup': file('Channeler', 'video w=6 channel=@someone %% '),
};
const GOOD = {
  coral: file('Coral', 'text %% Words from coral'),
  kelp: file('Kelp', 'feature w=6 img=https://example.com/kelp.png %% '),
  urchin: file('Urchin', 'link w=6 %% [Shop](https://example.com/shop)'),
  limpet: file('Limpet', 'profile w=6 %% Writes about tide pools'),
};
const handleOf = (reason) => `empty-${reason}`;
const SKIPPED = Object.fromEntries(Object.entries({ ...EMPTY, ...APART }).map(([r, md]) => [handleOf(r), md]));

const store = (seed) => {
  const kv = new Map(Object.entries(seed));
  const reads = [];
  return { kv, reads,
    get: async (k) => { reads.push(k); return kv.has(k) ? kv.get(k) : null; },
    async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; },
    put: async (k, v) => { kv.set(k, v); } };
};
const ON = { CARD_CANONICAL_HOST: 'reef.cards', CARDS_DRAW: 'on' };
/** every file of the seed is in the pool, in the lifetime a handle starts with, unless the seed says otherwise */
const pooled = (seed) => ({ ...Object.fromEntries(Object.keys(seed).filter((k) => !k.includes(':')).map((h) => [`pool:${h}:0`, 'in'])), ...seed });
const envOf = (seed = { ...GOOD, ...SKIPPED }, extra = {}) => ({ PREVIEW: 'false', CARDS: store(pooled(seed)), ...ON, ...extra });

/** a Cache API that keeps an answer for exactly the max-age it carries, on a clock the test moves */
function edgeCache() {
  const kept = new Map();
  const cache = { now: 0, kept,
    async match(req) { const e = kept.get(req.url); return e && cache.now < e.until ? new Response(e.body, { headers: e.headers }) : undefined; },
    async put(req, res) {
      const age = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control'))[1]);
      kept.set(req.url, { until: cache.now + age, headers: [...res.headers], body: await res.text() });
    } };
  return cache;
}
const dealt = (handles) => Response.json({ cards: handles.map((handle) => ({ handle, title: 'not read' })) });

/** run `fn` with the platform answering `answer(url, init)`, a fresh edge cache and a fixed (or real) die */
async function draw(answer, fn, { random } = {}) {
  const real = { fetch: globalThis.fetch, caches: globalThis.caches, random: Math.random, warn: console.warn };
  const calls = [], logs = [], cache = edgeCache();
  globalThis.fetch = async (u, init) => { calls.push(String(u)); return answer(String(u), init); };
  Object.defineProperty(globalThis, 'caches', { value: { default: cache }, configurable: true, writable: true });
  if (random) Math.random = random;
  console.warn = (line) => logs.push(line);
  try { return await fn({ calls, cache, logs }); } finally {
    globalThis.fetch = real.fetch; Math.random = real.random; console.warn = real.warn;
    Object.defineProperty(globalThis, 'caches', { value: real.caches, configurable: true, writable: true });
  }
}
const get = (env, { host = 'reef.cards', path = '/draw', headers = {}, method = 'GET' } = {}) =>
  worker.fetch(new Request(`https://${host}${path}`, { method, headers }), env);
const bodyOf = (page) => page.slice(page.indexOf('<body'));
const shown = (page) => [...page.matchAll(/<p class="draw-at"><a href="([^"]*)"/g)].map((m) => m[1]);
const addressOf = (handle) => `https://reef.cards/${handle}`;
/** a tile as this page writes it: under the page's one <h1> */
const lowered = (html) => html.replace('<h1 class="st-hero-name">', '<h2 class="st-hero-name">').replace('</h1>', '</h2>');

// ── the setting ──────────────────────────────────────────────────────────────────────────────────
test('off by default: /draw is the 404 of a handle nobody holds, byte for byte, and the platform is not asked', async () => {
  await draw(() => dealt(Object.keys(GOOD)), async ({ calls }) => {
    for (const v of [undefined, '', 'true', '1', 'ON', ' on', 'on ', true, 1]) {
      const env = () => envOf(GOOD, { CARDS_DRAW: v });
      const [a, b] = [await get(env()), await get(env(), { path: '/nobody' })];
      assert.equal(a.status, 404, `CARDS_DRAW=${JSON.stringify(v)}`);
      assert.deepEqual([...a.headers], [...b.headers]);
      assert.equal(await a.text(), await b.text());
    }
    assert.deepEqual(calls, []);
  });
});

test('on, it answers on reef.cards after the move and on no other host or stage', async () => {
  await draw(() => dealt(Object.keys(GOOD)), async ({ calls }) => {
    const seed = { ...GOOD, 'vanity:links.example': 'coral', 'vanityof:coral': 'links.example' };
    assert.equal((await get(envOf(seed), { host: 'links.example' })).status, 404, "a person's own domain");
    assert.equal((await get(envOf(seed), { host: 'saas.feelreef.com' })).status, 404);
    const old = await get(envOf(seed), { host: 'card.feelreef.com' });
    assert.deepEqual([old.status, old.headers.get('location')], [301, 'https://reef.cards/draw']);
    // reef.cards before the move: dark, then a read-only mirror
    for (const stage of [{}, { CARDS_HOST_OPEN: 'reef.cards' }]) {
      assert.equal((await get({ PREVIEW: 'false', CARDS: store(seed), CARDS_DRAW: 'on', ...stage })).status, 404);
    }
    assert.deepEqual(calls, []);
    for (const path of ['/draw', '/draw/', '/draw?lang=ja']) assert.equal((await get(envOf(seed), { path })).status, 200, path);
    const post = await get(envOf(seed), { method: 'POST' });
    assert.deepEqual([post.status, post.headers.get('allow')], [405, 'GET, HEAD']);
  });
});

// ── the page ─────────────────────────────────────────────────────────────────────────────────────
test('each tile is the one renderFirstTile draws, its heading one level down, with one stylesheet and the address of its Cards', async () => {
  await draw(() => dealt(Object.keys(GOOD)), async () => {
    const res = await get(envOf());
    const page = await res.text();
    assert.equal(res.status, 200);
    let css;
    for (const [h, md] of Object.entries(GOOD)) {
      const tile = renderFirstTile(md, addressOf(h), { handle: h, icons: ICONS, arrow: ARROW });
      css = tile.css;
      assert.ok(tile.html && page.includes(lowered(tile.html)), h);
    }
    assert.equal(page.split(css).length - 1, 1, 'the tile stylesheet once');
    // the sheets a person's own page has, in its order: the page's, the deck's (it lays out pictures and words in every view), the tiles'
    const at = [CSS, `<link rel="stylesheet" href="${DECK_CSS_PATH}">`, css].map((x) => page.indexOf(x));
    assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
    assert.deepEqual(shown(page).sort(), Object.keys(GOOD).map(addressOf).sort());
    assert.ok(!page.includes('Words this person wrote'), 'the first tile only');
    assert.ok(!page.includes('not read'), "nothing of the platform's answer but the handles");
  });
});

test('a Cards with a domain of its own is linked there; a binding that is no such domain is not', async () => {
  const seed = { coral: GOOD.coral, kelp: GOOD.kelp, 'vanityof:coral': 'links.example', 'vanityof:kelp': '127.0.0.1' };
  await draw(() => dealt(['coral', 'kelp']), async () => {
    assert.deepEqual(shown(await (await get(envOf(seed))).text()).sort(), ['https://links.example', addressOf('kelp')]);
  });
});

test('the page is not kept and not indexed, and carries the policy of a page people wrote', async () => {
  const seed = { film: file('Film', 'video w=6 yt=dQw4w9WgXcQ %% A film') };
  await draw(() => dealt(['film']), async () => {
    const res = await get(envOf(seed, { CARDS_PAGE_CSP: 'enforce' }));
    const page = await res.text();
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const csp = res.headers.get('content-security-policy');
    assert.ok(csp.includes(await hashSource(videoScript())));
    // every script on the page is one the policy lets run: the click-to-play one by hash, the QR file by origin
    assert.deepEqual([...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => [m[1], m[2]]),
      [[` src="/_coral/qr-${QR_VERSION}.js"`, ''], ['', videoScript()]]);
  });
});

test("the page's words are the deck's own for a draw page, in the visitor's language", async () => {
  await draw(() => dealt(Object.keys(GOOD)), async () => {
    for (const key of LOCALE_KEYS) {
      const res = await get(envOf(), { headers: { 'accept-language': SANDBOX_LOCALES[key].lang } });
      const page = await res.text();
      assert.ok(page.includes(`<html lang="${SANDBOX_LOCALES[key].lang}">`), key);
      // and never on the words of a person who named no language: those keep the default of their own page
      assert.ok(page.includes('<div lang="en"><article class="st-tile-solo"'), key);
      assert.ok(page.includes(`<h1>${DECK_STRINGS[key].drawWhere.replace(/'/g, '&#39;')}</h1>`), key);
    }
  });
});

test('one <h1> on the page, the page\'s own; a person\'s name on a profile tile is an <h2>', async () => {
  await draw(() => dealt(['limpet', 'reefer']), async () => {
    const page = await (await get(envOf({ limpet: GOOD.limpet, reefer: file('Reefer', 'profile w=6 %% Dives') }))).text();
    assert.deepEqual([...page.matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1]), [DECK_STRINGS.en.drawWhere]);
    assert.deepEqual([...page.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]).sort(), ['Limpet', 'Reefer']);
    assert.equal(page.match(/<\/?h1\b/g).length, 2);
    // each tile still names its person
    for (const name of ['Limpet', 'Reefer']) assert.match(page, new RegExp(`<article class="st-tile-solo"[^>]* aria-label="${name}"`));
  });
});

// ── the rule and the refill ──────────────────────────────────────────────────────────────────────
test('CONTROL: the fixture pool holds every reason a file can give, and the table names every reason there is', () => {
  for (const [reason, md] of Object.entries({ ...EMPTY, ...APART })) assert.equal(renderFirstTile(md, addressOf('x')).reason, reason);
  // the closed list, read off the engine's own contract
  const src = readFileSync(new URL('../cardtile-first-tile.mjs', import.meta.url), 'utf8');
  const listed = [...src.matchAll(/^ \*                   ([a-z-]+) {2,}\S/gm)].map((m) => m[1]);
  assert.equal(listed.length, 14);
  assert.deepEqual(Object.keys(D.DRAW_RULE).sort(), ['', ...listed].sort());
  // two are the engine's catch-alls, which no file causes today (renderFirstTile's own tests reach them)
  assert.deepEqual(listed.filter((r) => !(r in EMPTY) && !(r in APART)), ['nothing', 'markup']);
  // the table as it starts: a tile with something on it is drawn, every other answer is skipped
  assert.deepEqual(Object.keys(D.DRAW_RULE).filter((r) => D.DRAW_RULE[r] !== 'skip'), ['']);
});

test('every empty kind is skipped and refilled from the spare handles of the same answer', async () => {
  // the die at its top leaves the order as dealt, so every skipped one is met before the first good one
  const pool = [...Object.keys(SKIPPED), ...Object.keys(GOOD)];
  await draw(() => dealt(pool), async ({ calls }) => {
    const page = await (await get(envOf())).text();
    assert.deepEqual(shown(page), Object.keys(GOOD).map(addressOf));
    assert.equal(calls.length, 1, 'one answer, no second call for the refill');
    for (const h of Object.keys(SKIPPED)) assert.ok(!page.includes(h), h);
  }, { random: () => 0.999999 });
});

test('the table is the one place that decides', async () => {
  const pool = [handleOf('name-only'), handleOf('embed'), 'coral'];
  const was = { ...D.DRAW_RULE };
  try {
    await draw(() => dealt(pool), async () => {
      assert.deepEqual(shown(await (await get(envOf())).text()), [addressOf('coral')]);
      D.DRAW_RULE['name-only'] = 'draw';
      assert.deepEqual(shown(await (await get(envOf())).text()), [handleOf('name-only'), 'coral'].map(addressOf));
      D.DRAW_RULE[''] = 'skip';
      assert.deepEqual(shown(await (await get(envOf())).text()), [addressOf(handleOf('name-only'))]);
      // a kind that hands no markup over has nothing to draw, whatever the table says
      D.DRAW_RULE.embed = 'draw';
      assert.deepEqual(shown(await (await get(envOf())).text()), [addressOf(handleOf('name-only'))]);
    }, { random: () => 0.999999 });
  } finally { Object.assign(D.DRAW_RULE, was); }
});

test('a stopped, missing or unreadable Cards is skipped, and so is a name that is no handle or comes twice', async () => {
  const seed = { ...GOOD, gone: GOOD.coral, 'stop:gone': 'retired' };
  const env = envOf(seed);
  const read = env.CARDS.get;
  env.CARDS.get = async (k) => { if (k.includes('broken')) throw new Error('store'); return read(k); };
  await draw(() => dealt(['gone', 'nobody', 'broken', '../x', 'a:b', '', null, 'coral', 'CORAL', 'coral', 'kelp']), async () => {
    assert.deepEqual(shown(await (await get(env)).text()), ['coral', 'kelp'].map(addressOf));
    assert.ok(!env.CARDS.reads.some((k) => /\.\.|a:b/.test(k)));
  }, { random: () => 0.999999 });
});

test('only a Cards this store says is `in` is drawn, also while the list that names it is still kept', async () => {
  const gen = 'a'.repeat(24);
  const seed = { ...GOOD, silent: GOOD.coral, 'pool:silent:0': null, odd: GOOD.coral, 'pool:odd:0': 'IN' };
  const env = envOf(seed);
  const kv = env.CARDS.kv;
  const now = async () => shown(await (await get(env)).text());
  await draw(() => dealt(['silent', 'odd', ...Object.keys(GOOD)]), async ({ calls }) => {
    assert.deepEqual(await now(), Object.keys(GOOD).map(addressOf));
    kv.set('pool:coral:0', 'out');                                             // opted out
    kv.set('gen:kelp', gen); kv.delete('kelp');                                // deleted
    kv.set('gen:urchin', gen); kv.set(`card:urchin:${gen}`, GOOD.urchin);      // deleted, and the handle made again
    assert.deepEqual(await now(), [addressOf('limpet')]);
    kv.set(`pool:urchin:${gen}`, 'in');
    assert.deepEqual(await now(), ['urchin', 'limpet'].map(addressOf));
    assert.equal(calls.length, 1, 'all of it on one kept list');
  }, { random: () => 0.999999 });
});

test('a tile over DRAW_TILE_MAX_BYTES is skipped and refilled, so one press has a ceiling', async () => {
  const picture = (bytes) => `${file('Heavy', 'feature w=6 img=asset:big %% ')}\n## assets\n\n- [ ] %% card: asset id=big mime=image/webp %% ${'A'.repeat(bytes)}\n`;
  const tileOf = (md) => lowered(renderFirstTile(md, addressOf('x'), { handle: 'x', icons: ICONS, arrow: ARROW }).html);
  const frame = Buffer.byteLength(tileOf(picture(4))) - 4;
  const room = D.DRAW_TILE_MAX_BYTES - frame;
  const at = room - (room % 4);
  assert.ok(tileOf(picture(at)).includes('A'.repeat(at)), 'CONTROL: the picture is inlined');
  // words weigh too, in bytes: three for each of these letters
  const wordy = file('Wordy', `text %% ${'字'.repeat(Math.ceil(D.DRAW_TILE_MAX_BYTES / 3))}`);
  const seed = { x: picture(at), over: picture(at + 4), huge: picture(24 * 1024 * 1024), wordy, coral: GOOD.coral };
  await draw(() => dealt(['huge', 'over', 'wordy', 'x', 'coral']), async () => {
    const page = await (await get(envOf(seed))).text();
    assert.deepEqual(shown(page), ['x', 'coral'].map(addressOf));
  }, { random: () => 0.999999 });
  // four of the heaviest that pass, and the page around them
  const hand = Object.fromEntries(['a1', 'a2', 'a3', 'a4', 'a5'].map((h) => [h, picture(at)]));
  await draw(() => dealt(Object.keys(hand)), async () => {
    const bytes = (await (await get(envOf(hand))).arrayBuffer()).byteLength;
    assert.ok(bytes > 4 * at && bytes < 2.1 * 1024 * 1024, `${bytes} bytes`);
  });
});

test('a hand is DRAW_HAND tiles, and no file is read past it', async () => {
  const seed = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, file(`P${i}`, `text %% Words ${i}`)]));
  const env = envOf(seed);
  await draw(() => dealt(Object.keys(seed)), async () => {
    assert.equal(shown(await (await get(env)).text()).length, D.DRAW_HAND);
    assert.equal(new Set(env.CARDS.reads.filter((k) => k.startsWith('gen:'))).size, D.DRAW_HAND);
  });
});

test('a file above the size tier is read by its first window: same first tile, own colours, blank still skipped', async () => {
  const many = (line) => ['---', 'title: Long', "accent: '#ff0066'", 'theme: light', '---', '', '## grid', '',
    ...Array.from({ length: ON_DEMAND_TILES + 1 }, () => `- [ ] %% card: ${line}`), ''].join('\n');
  // the starter's own tiles over and over: still nobody's words, and its first tile alone does not say so
  const [front, tiles] = buildSandboxCard('en').split(/(?<=## \w+\n+)(?=- )/);
  const starter = front + `${tiles.trimEnd()}\n`.repeat(ON_DEMAND_TILES);
  const seed = { long: many('text %% Again'), hollow: many('link w=6 %% [Nowhere]()'), starter };
  await draw(() => dealt(['hollow', 'starter', 'long']), async () => {
    const page = await (await get(envOf(seed))).text();
    assert.deepEqual(shown(page), [addressOf('long')]);
    assert.ok(page.includes(renderFirstTile(seed.long, addressOf('long'), { handle: 'long', icons: ICONS, arrow: ARROW }).html));
  });
});

// ── the platform: one call for many visits, and none it can take the page down with ──────────────
test('visits share one drawn list, each with its own shuffle, until DRAW_LIST_TTL_S is up', async () => {
  const seed = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, file(`P${i}`, `text %% Words ${i}`)]));
  await draw(() => dealt(Object.keys(seed)), async ({ calls, cache }) => {
    const hands = new Set();
    for (let i = 0; i < 100; i += 1) hands.add(shown(await (await get(envOf(seed))).text()).join());
    assert.equal(calls.length, 1, '100 visits, one call');
    assert.ok(hands.size > 10, `${hands.size} different hands`);
    cache.now = D.DRAW_LIST_TTL_S - 1;
    await get(envOf(seed));
    assert.equal(calls.length, 1);
    cache.now = D.DRAW_LIST_TTL_S;
    await get(envOf(seed));
    assert.equal(calls.length, 2);
  });
  // the limit is 60 a minute: neither a good list nor a failing platform may be asked faster than a tenth of it
  assert.ok(60 / D.DRAW_LIST_TTL_S <= 6 && 60 / D.DRAW_REST_S <= 6);
});

test('it is asked at the address the Worker already keeps for the platform', async () => {
  const at = async (extra) => draw(() => dealt(['coral']), async ({ calls }) => { await get(envOf(GOOD, extra)); return new URL(calls[0]); });
  const std = await at({});
  assert.deepEqual([std.origin, std.pathname], ['https://feelreef.com', '/api/v2/public/card-draw']);
  assert.equal((await at({ INBOX_PLATFORM_ORIGIN: 'https://platform.example' })).origin, 'https://platform.example');
});

const FAILURES = {
  'an error': () => new Response('no', { status: 500 }),
  'an error that carries a list': () => Response.json({ cards: [{ handle: 'coral' }] }, { status: 500 }),
  'the limit': () => Response.json({ error: 'rate_limited' }, { status: 429 }),
  'a network failure': () => { throw new TypeError('fetch failed'); },
  'not JSON': () => new Response('<!doctype html>', { status: 200 }),
  'JSON of another shape': () => Response.json({ ok: true, cards: 3, next: null }),
  'a list under another name': () => Response.json({ cards: [], recent: [{ handle: 'coral' }] }),
  'a list with no name': () => Response.json([{ handle: 'coral' }]),
  'a list one level down': () => Response.json({ data: { cards: [{ handle: 'coral' }] } }),
  'null': () => Response.json(null),
  'an empty pool': () => dealt([]),
};
const OTHER_SHAPE = ['JSON of another shape', 'a list under another name', 'a list with no name', 'a list one level down', 'null', 'an empty pool'];
test('a platform that does not answer gives the 503 page, and the next visitor does not ask it again', async () => {
  for (const [name, answer] of Object.entries(FAILURES)) {
    await draw(answer, async ({ calls, cache, logs }) => {
      const res = await get(envOf(), { headers: { 'accept-language': 'ja' } });
      assert.equal(res.status, 503, name);
      assert.equal(res.headers.get('cache-control'), 'no-store', name);
      assert.equal(res.headers.get('retry-after'), String(D.DRAW_REST_S), name);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex', name);
      assert.ok(bodyOf(await res.text()).includes(W.NOT_FOUND_WORDS.ja), name);
      assert.equal(logs.length, 1, `${name}: one line for the operator`);
      if (OTHER_SHAPE.includes(name)) assert.equal(JSON.parse(logs[0]).why, 'no_handles', `${name}: it answered, and not with the list`);
      assert.equal((await get(envOf())).status, 503, name);
      assert.equal(calls.length, 1, `${name}: at rest`);
      cache.now = D.DRAW_REST_S;
      await get(envOf());
      assert.equal(calls.length, 2, `${name}: asked again after the rest`);
    });
  }
});

test('a platform that never answers is given up on', { timeout: 20_000 }, async () => {
  const never = (_, init) => new Promise((resolve, reject) => {
    const alive = setInterval(() => {}, 1000);   // AbortSignal.timeout alone does not keep Node running
    init?.signal?.addEventListener('abort', () => { clearInterval(alive); reject(init.signal.reason); });
  });
  await draw(never, async () => {
    const t = Date.now();
    assert.equal((await get(envOf())).status, 503);
    assert.ok(Date.now() - t < 5000);
  });
});

test('a visitor whose own call failed uses the list another visitor just got, and does not write over it', async () => {
  await draw(null, async ({ cache }) => {
    let n = 0, release;
    const first = new Promise((r) => { release = r; });
    globalThis.fetch = async () => { n += 1; if (n === 1) { await first; return new Response('', { status: 429 }); } return dealt(['coral']); };
    const slow = get(envOf());
    for (let i = 0; !n && i < 1000; i += 1) await new Promise((r) => setImmediate(r));
    assert.equal((await get(envOf())).status, 200);
    release();
    assert.equal((await slow).status, 200);
    assert.equal([...cache.kept.values()].at(-1).body, '["coral"]');
  });
});

test('a hand with nothing to draw is the 503 page too, and the cache failing does not take the page down', async () => {
  await draw(() => dealt(Object.keys(SKIPPED)), async () => { assert.equal((await get(envOf())).status, 503); });
  await draw(() => dealt(['coral']), async ({ cache }) => {
    cache.match = async () => { throw new Error('cache'); };
    cache.put = async () => { throw new Error('cache'); };
    assert.equal((await get(envOf())).status, 200);
  });
});
