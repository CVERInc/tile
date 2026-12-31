// The Card write API.  run: node --test card-api.test.mjs
//
// 🔴 Every gate here is asserted BOTH ways. A test that only shows the happy path proves a route
// exists; it does not prove the guard on it has ever fired — 「從沒看過它失敗的檢查」. So each refusal
// is paired with the same call made legitimately, and each acceptance with the version that must be
// refused. Where the pairing is not obvious the comment says which half is the control.
import assert from 'node:assert/strict';
import test from 'node:test';
import { handleApi as handleApiAsWritten, previewKey, goneKey, liveCard, unreadCard, cardKey, stopKey, poolKey, genKey, vanityKey, vanityOfKey, vanityBindKey, bindVanity, HostBindings, CardLifetime, ENDED_KEEP_MS, TICKET_TTL_MS, PREVIEW_TTL, _internal } from './card-api.mjs';
import worker from './card-worker.mjs';
import { assembleSave, thinCard, assetManifest, cardVersion, referencedAssets, cardAdvice } from '../card-save.mjs';
import { parseCard, serializeCard } from '../card-core.js';
import { twinned, asCalled, onCards } from './api-prefix-twin.mjs';
// every `/_api/card/…` request below goes to `/_api/cards/…` instead when card-api-cards-twin.test.mjs runs this file
const handleApi = twinned(handleApiAsWritten);

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────

// a 1x1 transparent GIF — real base64, so the manifest's byte maths is measured on real bytes
const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const HAND_TYPED = [
  '---', 'card-page: t', 'title: Tester', '---', '',
  '## grid', '',
  '- [ ] %% card: profile w=6 avatar="asset:pic" %% hello',
  '- [ ] %% card: link w=3 %% [Site](https://example.com)',
  '',
  '## assets', '',
  `- [ ] %% card: asset id=pic mime=image/gif %% ${GIF}`,
  `- [ ] %% card: asset id=unused mime=image/gif %% ${GIF}`,
  '',
].join('\n');

/**
 * 🔴 The fixture is CANONICALISED, and the raw one above is kept so the difference can be asserted.
 *
 * Hand-typing a card and calling it representative is the trap 「範本的缺陷會乘以 N」 names: HAND_TYPED
 * has one blank line the serializer does not emit, so a byte-exactness control written against it
 * fails for a reason that has nothing to do with the code under test — and the obvious "fix" would
 * have been to loosen the control until it passed. Measured against the three LIVE cards instead
 * (three real cards, 1,161,154 B / 986 B / 166,368 B, 2026-07-30): all three are already
 * canonical and all three round-trip byte-exact through assembleSave. So canonical is what a real
 * card looks like, and that is what the fixture is.
 */
const CARD = serializeCard(parseCard(HAND_TYPED));

const TOKEN = 'super-secret-bearer';
let TOKEN_HASH;

/** A Map-backed KV. Says so: it is a stand-in for the shape, and the real store's eventual
 *  consistency is exactly what it CANNOT model — which is why the card's truth is the handle's object,
 *  not KV (tile#209 r2); tests that need a lagging read wrap `get` (lagKv). */
const fakeKv = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return {
    _m: m,
    _ttl: new Map(),
    _meta: new Map(),
    /** the real KV pages at 1000; a test shrinks it to prove the caller walks the cursor. */
    _pageSize: 1000,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    // the real KV's shape: `{ value, metadata }`, metadata null when none was written
    async getWithMetadata(k) { return { value: await this.get(k), metadata: this._meta.has(k) ? this._meta.get(k) : null }; },
    async put(k, v, opts) {
      m.set(k, v);
      if (opts?.expirationTtl) this._ttl.set(k, opts.expirationTtl);
      if (opts?.metadata !== undefined) this._meta.set(k, opts.metadata); else this._meta.delete(k);
    },
    async delete(k) { m.delete(k); this._meta.delete(k); },
    // KV.list's shape: { keys: [{ name, metadata? }], list_complete, cursor? }, in key order.
    async list({ prefix = '', cursor } = {}) {
      const names = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      const from = cursor ? Number(cursor) : 0;
      const slice = names.slice(from, from + this._pageSize);
      const done = from + slice.length >= names.length;
      return {
        keys: slice.map((name) => (this._meta.has(name) ? { name, metadata: this._meta.get(name) } : { name })),
        list_complete: done,
        ...(done ? {} : { cursor: String(from + slice.length) }),
      };
    },
  };
};

const call = (env, method, path, body, token = TOKEN) => {
  const url = new URL('https://card.feelreef.com' + path);
  const req = new Request(url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return handleApi(req, env, url);
};

/**
 * A Durable Object namespace holding the real HostBindings class: one object per name, its requests
 * delivered concurrently — what the runtime does once a request awaits anything outside the object
 * (every KV call does). 🔴 It adds NO ordering of its own, so any order a test sees is HostBindings'
 * own queue. `busy(name)` counts the requests inside that object now, queued ones included.
 * Each object has its own `state.storage` (a Map behind the Durable Object storage calls it uses);
 * `storageOf(name)` is that storage, made before the object if a test needs to hold one of its calls.
 * `objectEnv` is the env the OBJECT sees: another location's view of the same KV (codex r6), or env.
 */
const doStorage = () => {
  const m = new Map();
  return {
    _m: m,
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; },
    async put(k, v) { m.set(k, structuredClone(v)); },
    async delete(k) { return m.delete(k); },
    // the storage API's prefix listing: a Map in key order (r3 sweeps card keys by prefix)
    async list({ prefix = '' } = {}) { return new Map([...m.keys()].filter((k) => k.startsWith(prefix)).sort().map((k) => [k, structuredClone(m.get(k))])); },
    // r9: the retry an object schedules when a KV write-through fails; `alarm(name)` below fires it
    _alarm: null,
    async setAlarm(t) { this._alarm = t; },
    async getAlarm() { return this._alarm; },
  };
};
const objectNs = (Class) => (env, objectEnv = env, { prepare = null } = {}) => {
  const objects = new Map(), inside = new Map(), storages = new Map(), ready = new Map();
  const storageOf = (name) => { if (!storages.has(name)) storages.set(name, doStorage()); return storages.get(name); };
  return {
    storageOf,
    idFromName: (name) => ({ name }),
    get: ({ name }) => ({
      async fetch(url, init) {
        if (!objects.has(name)) objects.set(name, new Class({ storage: storageOf(name) }, objectEnv));
        if (prepare && !ready.has(name)) ready.set(name, prepare(objects.get(name), name, objectEnv));
        if (ready.has(name)) await ready.get(name);
        inside.set(name, (inside.get(name) || 0) + 1);
        try { return await objects.get(name).fetch(new Request(url, init)); } finally { inside.set(name, inside.get(name) - 1); }
      },
    }),
    busy: (name) => inside.get(name) || 0,
    /** what the runtime does when the alarm the object set comes due */
    alarm: (name) => { storageOf(name)._alarm = null; return objects.get(name).alarm(); },
  };
};
const hostBindingsNs = objectNs(HostBindings);
/** the same, holding the real CardLifetime class: one object per handle (r8) */
const cardLifetimesNs = objectNs(CardLifetime);
/**
 * 🔴 tile#209 r4: a handle's object adopts a card it has never held from KV and refuses every write
 * on it until its alarm settles it (first contact). A SEEDED card in these tests stands for a card
 * the object already holds — the steady state almost every test is about — so by default each object
 * is prepared with the seeded card as held and settled, through the class's own keepCard (not a copy
 * of its storage layout). `firstContact: true` leaves the object empty: those tests are about adoption.
 */
//
// An EMPTY seeded handle stands for one the object knows has no card (r5: a KV miss alone is unknown).
// It touches neither the object's storage METHODS nor KV's (tests wrap those to hold or count calls):
// it reads the raw maps, has a scratch CardLifetime write the held card into a scratch storage, and
// copies those keys in.
const presettle = async (object, handle, objectEnv) => {
  const real = object.storage._m, kvMap = objectEnv.CARDS._m;
  const gen = (real.get('life') || {}).gen || '0';
  if (real.has(`card:${gen}`)) return;
  const md = kvMap.get(cardKey(handle, gen)) ?? (gen === '0' ? kvMap.get(handle) : undefined);
  // r5: an empty handle stands for one the object KNOWS has no card (as a generation it started does)
  if (md == null) { real.set('life', { ...(real.get('life') || { gen, hosts: [], pending: {} }), cardless: gen }); return; }
  const scratchStore = doStorage();
  scratchStore._m.set('life', { gen, hosts: [], pending: {} });
  await new CardLifetime({ storage: scratchStore }, objectEnv).keepCard(handle, gen, md, await cardVersion(md), 'written', null, { from: 'kv-settled' });
  for (const [k, v] of scratchStore._m) if (k.startsWith('card:')) real.set(k, v);
};
const envWith = (seed, { firstContact = false } = {}) => {
  const env = { CARDS: fakeKv(seed), MCP_TOKEN_HASH: TOKEN_HASH };
  env.HOST_BINDINGS = hostBindingsNs(env);
  env.CARD_LIFETIMES = cardLifetimesNs(env, env, firstContact ? {} : { prepare: presettle });
  return env;
};

test('worker: malformed handle paths are not found without reading KV', async (t) => {
  const handle = 'sample';
  const seed = {
    [cardKey(handle, '0')]: CARD,
    [stopKey(handle, '0')]: JSON.stringify({ at: 1, reason: 'Fixture review note' }),
    [genKey(handle)]: '0',
    [goneKey(handle)]: '{}',
    [vanityKey('sample.example')]: handle,
    [vanityOfKey(handle, '0')]: 'sample.example',
    'try:fixture': CARD,
  };
  const names = [
    cardKey(handle, '0'), cardKey(handle, '0').toUpperCase(),
    stopKey(handle, '0'), genKey(handle), goneKey(handle),
    vanityKey('sample.example'), vanityOfKey(handle, '0'), 'try:fixture',
    'bad_name', '_sample', '-sample', 'a'.repeat(64), 'sample%3A0', '%73ample',
  ];
  const snapshot = async (response) => ({
    status: response.status, headers: [...response.headers], body: await response.text(),
  });
  for (const name of names) await t.test(name, async () => {
    for (const [host, settings] of [
      ['card.feelreef.com', {}],
      ['reef.cards', { CARDS_HOST_OPEN: 'reef.cards' }],
      ['reef.cards', { CARD_CANONICAL_HOST: 'reef.cards' }],
      ['cards-alt.feelreef.com', { CARD_PATH_HOSTS: 'cards-alt.feelreef.com' }],
    ]) {
      const env = { ...envWith(seed), ...settings, PREVIEW: 'false', CARDTILE_PICTURES: 'url' };
      const get = env.CARDS.get.bind(env.CARDS), reads = [];
      env.CARDS.get = async (key) => { reads.push(key); return get(key); };
      for (const init of [{}, { method: 'HEAD' }, { headers: { accept: 'text/markdown' } }]) {
        const missing = await snapshot(await worker.fetch(new Request(`https://${host}/missing`, init), env));
        assert.equal(missing.status, 404);
        const stopped = await snapshot(await worker.fetch(new Request(`https://${host}/${handle}`, init), env));
        assert.deepEqual(stopped, missing);
        for (const tail of ['', '/', '.md', '/other', '/avatar', '/favicon.ico', '/favicon.svg', '/apple-touch-icon.png',
          `/a/${'a'.repeat(64)}.gif`, `/_embed/${'a'.repeat(64)}`, '?w=1']) {
          if (settings.CARDS_HOST_OPEN) {
            const control = await snapshot(await worker.fetch(new Request(`https://${host}/missing${tail}`, init), env));
            assert.deepEqual(control, missing, `${host}/missing${tail}: shared page`);
          }
          reads.length = 0;
          const response = await snapshot(await worker.fetch(new Request(`https://${host}/${name}${tail}`, init), env));
          assert.deepEqual(response, missing, `${host}/${name}${tail}: not-found response`);
          assert.deepEqual(reads, [], `${host}/${name}${tail}: KV reads`);
        }
      }
    }
  });
});

test('worker: valid handle spelling and length retain page and markdown responses', async () => {
  for (const handle of ['a', '0', 'some-handle', 'a-', 'a'.repeat(63)]) {
    const env = envWith({ [cardKey(handle, '0')]: CARD });
    for (const spelling of [handle, handle.toUpperCase()]) {
      const page = await worker.fetch(new Request(`https://card.feelreef.com/${spelling}`), env);
      assert.equal(page.status, 200, spelling);
      assert.match(await page.text(), /Tester/);
      const md = await worker.fetch(new Request(`https://card.feelreef.com/${spelling}.md`), env);
      assert.equal(md.status, 200, spelling);
      assert.equal(await md.text(), CARD);
    }
  }
});

test('worker: a stopped handle has the absent preview response on every preview exit', async (t) => {
  const id = 'a'.repeat(32), handle = 'sample';
  const draft = CARD.replace('## grid', '## grid\n\n- [ ] %% card: embed w=6 %% <p>Fixture frame</p>');
  const snapshot = async (response) => ({
    status: response.status, headers: [...response.headers], body: await response.text(),
  });
  for (const [gen, key, marker] of [
    ['0', stopKey(handle, '0'), JSON.stringify({ reason: 'Fixture review note' })],
    ['0', `stop:${handle}`, ''],
    ['7', stopKey(handle, '7'), JSON.stringify({ reason: 'Fixture review note' })],
  ]) await t.test(key, async () => {
    const env = { ...envWith({ [genKey(handle)]: gen }), CARDS_PAGE_CSP: 'enforce' };
    await env.CARDS.put(previewKey(id), draft, { metadata: { handle, gen } });
    const url = `https://card.feelreef.com/_preview/${id}`;
    const before = await snapshot(await worker.fetch(new Request(url), env));
    assert.equal(before.status, 200);
    const embed = before.body.match(/\/_preview\/[a-f0-9]{32}\/_embed\/[a-f0-9]{64}/)?.[0];
    assert.ok(embed, 'the preview has an embed document');
    const frame = `https://card.feelreef.com${embed}`;
    const frameInit = { headers: { 'sec-fetch-dest': 'iframe' } };
    const beforeFrame = await snapshot(await worker.fetch(new Request(frame, frameInit), env));
    assert.equal(beforeFrame.status, 200);
    assert.match(beforeFrame.body, /Fixture frame/);
    await env.CARDS.put(key, marker);
    for (const [address, init] of [[url, {}], [url, { method: 'HEAD' }], [frame, frameInit]]) {
      const missing = await snapshot(await worker.fetch(new Request(address, init), { ...env, CARDS: fakeKv() }));
      const stopped = await snapshot(await worker.fetch(new Request(address, init), env));
      assert.deepEqual(stopped, missing, address);
    }
    await env.CARDS.delete(key);
    assert.deepEqual(await snapshot(await worker.fetch(new Request(url), env)), before);
    assert.deepEqual(await snapshot(await worker.fetch(new Request(frame, frameInit), env)), beforeFrame);
  });
});

test('worker: handle API reads require authorization before any KV read', async () => {
  const env = envWith({ [cardKey('sample', '0')]: CARD, [stopKey('sample', '0')]: 'Fixture review note' });
  env.CARDS.get = async () => { assert.fail('anonymous API request read KV'); };
  for (const prefix of ['card', 'cards']) for (const tail of ['', '/full', '/stop', '/lifetime', '/asset/pic']) {
    const response = await worker.fetch(new Request(`https://card.feelreef.com/_api/${prefix}/sample${tail}`), env);
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /Tester|Fixture review note/);
  }
});
/** the same env with no handle objects: every read is KV's alone (the control for a lagged read) */
const kvOnly = (env) => ({ ...env, CARD_LIFETIMES: undefined });
/** the body every door serves — NOT a raw `get('<handle>')`: a save writes `card:<handle>:<gen>` (r3),
 *  and a raw read would keep finding the untouched legacy seed and pass without measuring anything. */
const bodyOf = async (env, handle = 't') => (await liveCard(env.CARDS, handle)).md;

test.before(async () => { TOKEN_HASH = await _internal.sha256Hex(TOKEN); });

// ── the door ─────────────────────────────────────────────────────────────────────────────────────

test('a request outside /_api/ is NOT ours — the renderer keeps it', async () => {
  const url = new URL('https://card.feelreef.com/somehandle');
  assert.equal(await handleApi(new Request(url), envWith({}), url), null);
});

test('🔴 no token, wrong token → 401; the right token → not 401', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'GET', '/_api/card/t', null, null)).status, 401);
  assert.equal((await call(env, 'GET', '/_api/card/t', null, 'wrong')).status, 401);
  // CONTROL: the same call with the real token gets through, so the 401s above mean "the guard
  // fired" and not "this route does not exist".
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 200);
});

test('🔴 the two 401s are indistinguishable — never say WHICH way it failed', async () => {
  const env = envWith({ t: CARD });
  const a = await (await call(env, 'GET', '/_api/card/t', null, null)).json();
  const b = await (await call(env, 'GET', '/_api/card/t', null, 'wrong')).json();
  assert.deepEqual(a, b);
});

test('🔴 FAIL CLOSED: no MCP_TOKEN_HASH configured → every write is refused, not waved through', async () => {
  // A forgotten `wrangler secret put` must not look like a working deploy. This is the assertion
  // that makes that true — without it, the absent-secret path is the one nobody ever runs.
  // (CARD_LIFETIMES is bound, as in every deploy: since tile#209 a card write runs in the handle's
  // object, and an env without it fails closed on its own — that is not what this test asks about.)
  const env = { CARDS: fakeKv({ t: CARD }) };
  env.CARD_LIFETIMES = cardLifetimesNs(env, env, { prepare: presettle });
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  assert.equal(res.status, 503);
  // CONTROL: same env plus the hash, same call → it works. So 503 is about the secret, not the body.
  const ok = await call({ ...env, MCP_TOKEN_HASH: TOKEN_HASH }, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  assert.equal(ok.status, 200);
});

test('timingSafeEqualHex: equal, unequal, and different lengths', () => {
  assert.equal(_internal.timingSafeEqualHex('abcd', 'abcd'), true);
  assert.equal(_internal.timingSafeEqualHex('abcd', 'abce'), false);
  assert.equal(_internal.timingSafeEqualHex('abcd', 'abc'), false);
  assert.equal(_internal.timingSafeEqualHex('abcd', null), false);
});

// ── get_cards ─────────────────────────────────────────────────────────────────────────────────────

test('🔴 get_cards is THIN — no base64 crosses the wire, and the manifest says what was left behind', async () => {
  const res = await call(envWith({ t: CARD }), 'GET', '/_api/card/t');
  const body = await res.json();
  assert.ok(!body.markdown.includes(GIF), 'the assets lane came through anyway');
  assert.ok(!/##\s*assets/i.test(body.markdown));
  assert.ok(body.markdown.includes('asset:pic'), 'the REFERENCE must survive — only the bytes go');
  assert.equal(body.total_bytes, CARD.length);
  assert.deepEqual(body.assets.map((a) => [a.id, a.referenced]), [['pic', true], ['unused', false]]);
  assert.equal(body.assets[0].mime, 'image/gif');
  assert.equal(body.assets[0].bytes, Math.floor(GIF.replace(/=+$/, '').length * 3 / 4));
  assert.equal(body.version, await cardVersion(CARD));
});

test('get_cards on a handle with no card → 404, and a bad handle → 400', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'GET', '/_api/card/nobody')).status, 404);
  assert.equal((await call(env, 'GET', '/_api/card/' + encodeURIComponent('bad handle!'))).status, 400);
});

// ── full owner read ───────────────────────────────────────────────────────────────────────────────

test('full owner read returns the stored bytes, identical to the public fat markdown', async () => {
  for (const md of [CARD, HAND_TYPED.replace('hello', 'hello 🐚').replace(/\n/g, '\r\n')]) {
    const env = envWith({ t: md });
    const publicRes = await worker.fetch(new Request('https://card.feelreef.com/t.md'), env);
    assert.equal(publicRes.status, 200);
    const publicBytes = Buffer.from(await publicRes.arrayBuffer());
    assert.deepEqual(publicBytes, Buffer.from(md));
    const res = await call(env, 'GET', '/_api/card/t/full');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), publicBytes);
  }
});

test('a serving stop leaves the full owner read available with the same bytes', async () => {
  const env = envWith({ t: CARD });
  const publicRes = await worker.fetch(new Request('https://card.feelreef.com/t.md'), env);
  assert.equal(publicRes.status, 200);
  const publicBytes = Buffer.from(await publicRes.arrayBuffer());
  for (const marker of ['', JSON.stringify({ reason: 'Review requested' })]) {
    env.CARDS._m.set('stop:t', marker);
    assert.equal((await worker.fetch(new Request('https://card.feelreef.com/t.md'), env)).status, 404);
    const res = await call(env, 'GET', '/_api/card/t/full');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), publicBytes);
    assert.deepEqual([...env.CARDS._m], [['t', CARD], ['stop:t', marker]]);
  }
});

test('full owner read uses the existing bearer guard, including an authorized control', async () => {
  const env = envWith({ t: CARD, 'stop:t': '' });
  const missing = await call(env, 'GET', '/_api/card/t/full', null, null);
  const wrong = await call(env, 'GET', '/_api/card/t/full', null, 'wrong');
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(await missing.json(), await wrong.json());
  assert.equal((await call({ ...env, MCP_TOKEN_HASH: null }, 'GET', '/_api/card/t/full')).status, 503);
  const res = await call(env, 'GET', '/_api/card/t/full');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), CARD);
});

test('full owner read with no card returns the neighbouring routes\' JSON error', async () => {
  const env = envWith({ 'stop:t': '' });
  const res = await call(env, 'GET', '/_api/card/t/full');
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { error: 'No card at "t".' });
  env.CARDS._m.set('t', CARD);
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 200);
});

test('full owner read refuses other methods without changing the stored card or stop', async () => {
  const env = envWith({ t: CARD, 'stop:t': '' });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    const res = await call(env, method, '/_api/card/t/full');
    assert.equal(res.status, 405, method);
    assert.deepEqual(await res.json(), { error: `${method} not allowed here.` });
  }
  assert.deepEqual([...env.CARDS._m], [['t', CARD], ['stop:t', '']]);
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 200);
});

test('full owner read refuses bad handles before touching the store', async () => {
  const env = envWith({ t: CARD }), reads = [];
  const get = env.CARDS.get.bind(env.CARDS);
  env.CARDS.get = async (k) => { reads.push(k); return get(k); };
  for (const handle of ['', '-t', 'bad%20handle', 'bad%2Fhandle', '%ZZ', 't'.repeat(64)]) {
    const res = await call(env, 'GET', `/_api/card/${handle}/full`);
    assert.equal(res.status, 400, handle);
    assert.deepEqual(await res.json(), { error: `Bad handle ${JSON.stringify(handle)}.` });
  }
  assert.deepEqual(reads, []);
  const res = await call(env, 'GET', '/_api/card/%54/full');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), CARD);
  // the body and its generation come from the handle's object, which holds this card; KV is read for
  // the serving stop only — that generation's and, generation 0 only, the pre-r3 bare key (reef#2618
  // r3). The stop is reported, never decides the answer (tile#338)
  assert.deepEqual(reads.sort(), ['stop:t', 'stop:t:0']);
  // CONTROL: at first contact the object does not speak for the card, so the body is KV's — read at
  // the generation the object named, never KV's `gen:t` (tile#365 r2: that may still name a deleted one)
  const first = envWith({ t: CARD }, { firstContact: true }), firstReads = [];
  const firstGet = first.CARDS.get.bind(first.CARDS);
  first.CARDS.get = async (k) => { firstReads.push(k); return firstGet(k); };
  assert.equal(await (await call(first, 'GET', '/_api/card/t/full')).text(), CARD);
  assert.deepEqual(firstReads.sort(), ['card:t:0', 'stop:t', 'stop:t:0', 't']);
  // and with no object bound, KV's own generation is read, as before the object existed
  const bare = kvOnly(envWith({ t: CARD })), bareReads = [];
  const bareGet = bare.CARDS.get.bind(bare.CARDS);
  bare.CARDS.get = async (k) => { bareReads.push(k); return bareGet(k); };
  assert.equal(await (await call(bare, 'GET', '/_api/card/t/full')).text(), CARD);
  assert.deepEqual(bareReads.sort(), ['card:t:0', 'gen:t', 'stop:t', 'stop:t:0', 't']);
});

// ── serving stop ─────────────────────────────────────────────────────────────────────────────────

test('stop and resume only set and clear the marker, with or without a card body', async () => {
  for (const hasCard of [true, false]) {
    const seed = {
      ...(hasCard ? { t: CARD } : {}),
      'vanity:card.example': 't', 'vanityof:t': 'card.example',
    };
    const env = envWith(seed);
    const writes = [], deletes = [];
    const put = env.CARDS.put.bind(env.CARDS);
    // a stop reads nothing from KV: never the body, and the lifetime it belongs to (r3) is the handle's
    // object's word, not `gen:t` (tile#399)
    env.CARDS.get = async (k) => { throw new Error(`stop must never read ${k}`); };
    env.CARDS.put = async (k, v, opts) => { writes.push(k); await put(k, v, opts); };
    env.CARDS.delete = async (k) => { deletes.push(k); env.CARDS._m.delete(k); };
    const reason = hasCard ? 'Review requested' : '';
    const stopped = await call(env, 'PUT', '/_api/card/T/stop', hasCard ? { reason } : undefined);
    assert.equal(stopped.status, 200);
    assert.deepEqual(await stopped.json(), { handle: 't', stopped: true });
    const marker = JSON.parse(env.CARDS._m.get('stop:t:0'));
    assert.deepEqual(Object.keys(marker).sort(), ['reason', 'stopped_at']);
    assert.equal(marker.reason, reason);
    assert.equal(new Date(marker.stopped_at).toISOString(), marker.stopped_at);
    assert.deepEqual(writes, ['stop:t:0']);
    assert.deepEqual([...env.CARDS._m].filter(([k]) => k !== 'stop:t:0'), Object.entries(seed));
    for (let i = 0; i < 2; i++) {
      const resumed = await call(env, 'DELETE', '/_api/card/t/stop');
      assert.equal(resumed.status, 200);
      assert.deepEqual(await resumed.json(), { handle: 't', stopped: false });
      assert.equal(env.CARDS._m.has('stop:t:0'), false);
    }
    // generation 0 also clears the pre-r3 `stop:<handle>`, so a legacy stop can always be lifted
    assert.deepEqual(deletes, ['stop:t:0', 'stop:t', 'stop:t:0', 'stop:t']);
    assert.deepEqual([...env.CARDS._m], Object.entries(seed));
  }
});

test('stop and resume use the existing bearer guard, including an authorized control', async () => {
  for (const method of ['PUT', 'DELETE']) {
    const env = envWith({ t: CARD, 'stop:t': '{"reason":"Review requested"}' });
    const before = [...env.CARDS._m];
    const missing = await call(env, method, '/_api/card/t/stop', null, null);
    const wrong = await call(env, method, '/_api/card/t/stop', null, 'wrong');
    assert.equal(missing.status, 401);
    assert.equal(wrong.status, 401);
    assert.deepEqual(await missing.json(), await wrong.json());
    assert.equal((await call({ ...env, MCP_TOKEN_HASH: null }, method, '/_api/card/t/stop')).status, 503);
    assert.deepEqual([...env.CARDS._m], before, 'a refused serving action changed the store');
    assert.equal((await call(env, method, '/_api/card/t/stop')).status, 200);
    assert.equal(env.CARDS._m.has('stop:t:0'), method === 'PUT');
    if (method === 'DELETE') assert.equal(env.CARDS._m.has('stop:t'), false, 'resume left the pre-r3 stop behind');
    assert.equal(env.CARDS._m.get('t'), CARD);
  }
});

test('the stop path refuses other methods and leaves unrelated endpoints unknown', async () => {
  const env = envWith({ t: CARD });
  for (const method of ['GET', 'POST', 'PATCH', 'HEAD', 'OPTIONS']) {
    assert.equal((await call(env, method, '/_api/card/t/stop')).status, 405, method);
  }
  for (const path of ['/_api/card/t/stopped', '/_api/card/t/stop/extra', '/_api/whatever']) {
    const res = await call(env, 'PUT', path);
    assert.equal(res.status, 404, path);
    assert.deepEqual(await res.json(), { error: `No such endpoint: ${asCalled(path)}` });
  }
  assert.deepEqual([...env.CARDS._m], [['t', CARD]]);
  assert.equal((await call(env, 'PUT', '/_api/card/t/stop')).status, 200);
});

test('stop and resume refuse bad handles before touching the store', async () => {
  const env = envWith({ t: CARD });
  for (const handle of ['', '-t', 'bad%20handle', 'bad%2Fhandle', '%ZZ', 't'.repeat(64)]) {
    for (const method of ['PUT', 'DELETE']) {
      assert.equal((await call(env, method, `/_api/card/${handle}/stop`)).status, 400, `${method} ${handle}`);
    }
  }
  assert.deepEqual([...env.CARDS._m], [['t', CARD]]);
  assert.equal((await call(env, 'PUT', '/_api/card/t/stop')).status, 200);
});

// ── save_cards ────────────────────────────────────────────────────────────────────────────────────

test('🔴 a save sent WITHOUT assets keeps the pictures — this is the whole thin-card bargain', async () => {
  // The failure this prevents: an agent does the obvious thing (get_cards → edit → save_cards) and
  // blanks every image on someone's live page, because the card it sent honestly had no assets lane.
  const env = envWith({ t: CARD });
  const thin = thinCard(CARD).replace('hello', 'hello there');
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thin });
  assert.equal(res.status, 200);
  const stored = await bodyOf(env);
  assert.ok(stored.includes(GIF), 'the assets were dropped');
  assert.equal(Object.keys(parseCard(stored).assets).length, 2);
  assert.ok(stored.includes('hello there'), 'the edit did not land');
});

test('a save notes the size of the body beside it, so a reader can judge it unread', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('title:', 'note: x\ntitle:') })).status, 200);
  const { value, metadata } = await env.CARDS.getWithMetadata('card:t:0');
  assert.deepEqual(metadata, { bytes: Buffer.byteLength(value) });
  const row = await unreadCard(env.CARDS, 't', '0');
  assert.deepEqual([row.body, row.bytes], [value, metadata.bytes]);
  // a body from before generations noted nothing, and is read only while there is no newer one
  assert.deepEqual(await unreadCard(envWith({ old: CARD }).CARDS, 'old', '0'), { body: CARD, bytes: null });
  assert.equal(await unreadCard(envWith({ old: CARD }).CARDS, 'old', 'a'.repeat(24)), null);
});

// reef#2725 — a save answers WHICH commit it was, not only what the card now says. `version` is a hash
// of the bytes, so a revert (A → B → A) answers the same version twice and a consumer cannot tell the
// third save from the first. `commit` is the handle's object's own order: `serial` rises on every
// write of a generation (keepCard), `lifetime` rises every time a lifetime ends (/end), `gen` names it.
// Additive: every field a save answered before is still there.
test('🔴 a save answers its commit: serial rises on every write, even when a revert repeats the version', async () => {
  const env = envWith({ t: CARD });
  const saves = [];
  for (const word of ['A', 'B', 'A']) {
    const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', `hello ${word}`) });
    assert.equal(res.status, 200);
    saves.push(await res.json());
  }
  assert.equal(saves[0].version, saves[2].version, 'control: the revert repeats the version — a hash cannot order these');
  for (const s of saves) {
    assert.deepEqual(Object.keys(s.commit).sort(), ['gen', 'lifetime', 'serial']);
    assert.ok(Number.isSafeInteger(s.commit.serial) && Number.isSafeInteger(s.commit.lifetime));
    assert.equal(typeof s.version, 'string', 'the existing fields are kept');
    assert.equal(typeof s.bytes, 'number');
  }
  assert.deepEqual(new Set(saves.map((s) => `${s.commit.gen}/${s.commit.lifetime}`)).size, 1, 'one lifetime');
  assert.ok(saves[0].commit.serial < saves[1].commit.serial && saves[1].commit.serial < saves[2].commit.serial,
    `serials ${saves.map((s) => s.commit.serial)}`);
  // A dry run commits nothing and so answers no commit.
  const dry = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), dry_run: true });
  assert.equal('commit' in (await dry.json()), false);
});

test('🔴 a save in the next lifetime answers a higher lifetime, so its commit orders after every commit of the last', async () => {
  const env = envWith({ t: CARD });
  const before = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'hello old') })).json();
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  const created = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Next'), create: true });
  assert.equal(created.status, 200);
  const after = await created.json();
  assert.notEqual(after.commit.gen, before.commit.gen, 'control: the delete started another generation');
  assert.equal(after.commit.lifetime, before.commit.lifetime + 1);
  assert.ok(after.commit.serial <= before.commit.serial, 'control: serial alone would order the new card BEFORE the old one');
});

// reef#4525 — the authenticated read answers the commit of the card it returns, from the handle's
// object (CardLifetime.held): the same `{ gen, lifetime, serial }` the save that wrote it answered. A
// card the object does not hold as an ordered commit (KV's copy only, an unknown card, a card adopted
// from KV whose window is still open) and a Worker with no object bound answer `commit: null` —
// explicitly, never a made-up version 0: KV's copy may be the stale one.
const getCard = async (env, handle = 't', token) => {
  const res = await call(env, 'GET', `/_api/card/${handle}`, null, token);
  return { status: res.status, body: await res.json() };
};
/** count every storage call that writes or schedules, on the handle's object (the map compare misses a rewrite of the same value) */
const countObjectWrites = (env, handle = 't') => {
  const storage = env.CARD_LIFETIMES.storageOf(handle), seen = [];
  const real = {};
  for (const m of ['put', 'delete', 'deleteAll', 'setAlarm', 'deleteAlarm', 'transaction']) {
    real[m] = storage[m];
    storage[m] = async (...a) => { seen.push(m); return real[m] ? real[m].apply(storage, a) : undefined; };
  }
  return { seen, restore: () => { for (const m of Object.keys(real)) { if (real[m]) storage[m] = real[m]; else delete storage[m]; } } };
};

test('🔴 #4525 the read answers the commit of the save that wrote the card', async () => {
  const env = envWith({ t: CARD });
  const saved = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'hello read') });
  assert.equal(saved.status, 200);
  const { commit } = await saved.json();
  const { status, body } = await getCard(env);
  assert.equal(status, 200);
  assert.ok(body.markdown.includes('hello read'), 'CONTROL: the read returns the saved card');
  assert.deepEqual(body.commit, commit);
  assert.deepEqual(Object.keys(body.commit).sort(), ['gen', 'lifetime', 'serial']);
  assert.ok(body.commit.serial >= 1, 'a commit is never version 0');
  // additive: every field the read answered before is still there
  for (const k of ['handle', 'version', 'markdown', 'assets', 'total_bytes', 'serving']) assert.ok(k in body, k);
});

test('🔴 #4525 a second save reads back a higher serial, in the same lifetime', async () => {
  const env = envWith({ t: CARD });
  const reads = [];
  for (const word of ['one', 'two']) {
    const saved = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', `hello ${word}`) });
    assert.equal(saved.status, 200);
    const { body } = await getCard(env);
    assert.deepEqual(body.commit, (await saved.json()).commit);
    reads.push(body.commit);
  }
  assert.equal(reads[1].gen, reads[0].gen);
  assert.equal(reads[1].lifetime, reads[0].lifetime);
  assert.ok(reads[1].serial > reads[0].serial, `serials ${reads.map((c) => c.serial)}`);
});

test('🔴 #4525 delete and create again: the read answers the next lifetime (lifetime + 1)', async () => {
  const env = envWith({ t: CARD });
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'hello old') });
  const before = (await getCard(env)).body.commit;
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.equal((await getCard(env)).status, 404, 'CONTROL: the deleted card is not read');
  const created = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Next'), create: true });
  assert.equal(created.status, 200);
  const after = (await getCard(env)).body.commit;
  assert.deepEqual(after, (await created.json()).commit);
  assert.notEqual(after.gen, before.gen);
  assert.equal(after.lifetime, before.lifetime + 1);
});

test('🔴 #4525 a card the object holds as no ordered commit reads `commit: null`: KV only, adopted and unsettled, unknown', async () => {
  const env = envWith({ t: CARD }, { firstContact: true });
  const life = env.CARD_LIFETIMES.storageOf('t');
  // KV only: the object has never held this card
  let read = await getCard(env);
  assert.equal(read.status, 200, 'CONTROL: the card is read (from KV)');
  assert.ok('commit' in read.body, 'the read left `commit` out instead of answering null');
  assert.equal(read.body.commit, null);
  assert.equal(life._m.has('card:0'), false, 'CONTROL: the read adopted the card');
  // adopted, window open: a write adopts it from KV and is refused until the alarm settles it
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  assert.equal(life._m.get('card:0').from, 'kv', 'CONTROL: the card is adopted, unsettled');
  read = await getCard(env);
  assert.equal(read.status, 200);
  assert.equal(read.body.commit, null);
  // CONTROL: once the alarm settles it, the same card reads its commit — so the null above was the state
  const real = Date.now;
  Date.now = () => real() + 61000;
  try { await env.CARD_LIFETIMES.alarm('t'); } finally { Date.now = real; }
  assert.equal(life._m.get('card:0').from, 'kv-settled');
  read = await getCard(env);
  assert.deepEqual(read.body.commit, { gen: '0', lifetime: 0, serial: life._m.get('card:0').serial });

  // unknown: the object met the handle on a KV miss; KV then answers a body — still no ordered commit
  const unknown = envWith({}, { firstContact: true });
  await call(unknown, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' });
  assert.equal(unknown.CARD_LIFETIMES.storageOf('t')._m.get('card:0').from, 'unknown', 'CONTROL: the object holds the card as unknown');
  unknown.CARDS._m.set('t', CARD);
  read = await getCard(unknown);
  assert.equal(read.status, 200, 'CONTROL: KV answers the card');
  assert.ok('commit' in read.body);
  assert.equal(read.body.commit, null);
});

test('🔴 #4525 a Worker with no object bound reads `commit: null`', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  assert.ok((await getCard(env)).body.commit, 'CONTROL: bound, the same card reads its commit');
  const { status, body } = await getCard(kvOnly(env));
  assert.equal(status, 200);
  assert.ok('commit' in body);
  assert.equal(body.commit, null);
});

test('🔴 #4525 reading the commit writes nothing to the object and arms no alarm', async () => {
  // written here, adopted and unsettled, and never met: every state the read can find the object in
  const written = envWith({ t: CARD });
  assert.equal((await call(written, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  const adopted = envWith({ t: CARD }, { firstContact: true });
  await call(adopted, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' });
  const fresh = envWith({ t: CARD }, { firstContact: true });
  for (const [name, env, held] of [['written', written, true], ['adopted', adopted, false], ['never met', fresh, false]]) {
    const storage = env.CARD_LIFETIMES.storageOf('t');
    const before = structuredClone([...storage._m]), kv = structuredClone([...env.CARDS._m]), alarm = storage._alarm;
    const writes = countObjectWrites(env);
    let read;
    try { read = await getCard(env); } finally { writes.restore(); }
    assert.equal(read.status, 200, name);
    assert.equal(read.body.commit != null, held, `${name}: commit ${JSON.stringify(read.body.commit)}`);
    assert.deepEqual(writes.seen, [], `${name}: the read called ${writes.seen}`);
    assert.deepEqual([...storage._m], before, `${name}: the read wrote to the object`);
    assert.equal(storage._alarm, alarm, `${name}: the read armed an alarm`);
    assert.deepEqual([...env.CARDS._m], kv, `${name}: the read wrote to KV`);
  }
});

test('🔴 #4525 the read without a bearer is still 401, and answers no commit', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  for (const token of [null, 'wrong']) {
    const { status, body } = await getCard(env, 't', token);
    assert.equal(status, 401, String(token));
    assert.equal('commit' in body, false, `${token}: a refused read carried a commit`);
    assert.equal('markdown' in body, false);
  }
  // CONTROL: the same read with the bearer answers the commit
  const ok = await getCard(env);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.commit && ok.body.commit.serial >= 1);
});

test('CONTROL: the same round trip with NO edit is byte-identical to what was stored', async () => {
  // If this drifts, every "the edit landed" assertion above is measuring serialization noise.
  const env = envWith({ t: CARD });
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  assert.equal(await bodyOf(env), CARD);
});

test('🔴 a NON-canonical card is normalised ONCE and then stops moving', async () => {
  // The property that matters is convergence, not identity: a save must not be a file that grows a
  // blank line every time somebody edits it. HAND_TYPED is the specimen — asserted to actually
  // differ, so this measures normalisation rather than a no-op.
  assert.notEqual(HAND_TYPED, CARD, 'the fixture is already canonical — this test proves nothing');
  const env = envWith({ t: HAND_TYPED });
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(HAND_TYPED) });
  const first = await bodyOf(env);
  assert.notEqual(first, HAND_TYPED, 'nothing was normalised');
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(first) });
  assert.equal(await bodyOf(env), first, 'the card is still drifting on the second save');
});

test('🔴 orphans are REPORTED, and the bytes are still there afterwards', async () => {
  const env = envWith({ t: CARD });
  const body = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).json();
  assert.deepEqual(body.orphans, ['unused']);
  assert.equal(body.assets_carried, 2);
  // the report is not a deletion
  assert.ok((await bodyOf(env)).includes('id=unused'), 'reporting an orphan collected it');
});

test('CONTROL: an orphan that becomes referenced stops being reported', async () => {
  // Without this, `orphans: ['unused']` could equally mean "the scanner found nothing at all".
  const env = envWith({ t: CARD });
  const thin = thinCard(CARD).replace('[Site](https://example.com)', '[Site](https://example.com)')
    .replace('avatar="asset:pic"', 'avatar="asset:pic" chips="asset:unused"');
  const body = await (await call(env, 'PUT', '/_api/card/t', { markdown: thin })).json();
  assert.deepEqual(body.orphans, []);
});

test('🔴 base_version guards the write, and the conflict names both sides', async () => {
  const env = envWith({ t: CARD });
  const stale = 'v1:0000000000000000';
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), base_version: stale });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.conflict, true);
  assert.equal(body.expected, stale);
  assert.equal(body.current, await cardVersion(CARD));
  assert.equal(await bodyOf(env), CARD, 'a refused save wrote anyway');
  // CONTROL: the CORRECT base_version passes. Otherwise the 409 might just mean "guard always fires".
  const ok = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), base_version: await cardVersion(CARD) });
  assert.equal(ok.status, 200);
});

test('base_version against a handle that has no card is a conflict, not a create', async () => {
  const env = envWith({});
  const res = await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD), base_version: 'v1:abc' });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).current, null);
  // CONTROL: no base_version → it creates.
  const made = await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD) });
  assert.equal(made.status, 200);
  assert.equal((await made.json()).created, true);
});

test('dry_run validates and writes nothing', async () => {
  const env = envWith({ t: CARD });
  const body = await (await call(env, 'PUT', '/_api/card/t', {
    markdown: thinCard(CARD).replace('hello', 'changed'), dry_run: true,
  })).json();
  assert.equal(body.dry_run, true);
  assert.equal(body.wouldChange, true);
  assert.equal(await bodyOf(env), CARD, 'dry_run wrote');
  // CONTROL: an unchanged dry_run reports wouldChange:false — so the flag tracks the content.
  const same = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), dry_run: true })).json();
  assert.equal(same.wouldChange, false);
});

test('an empty markdown is refused — a save is never how a card gets deleted', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: '' })).status, 400);
  assert.equal((await call(env, 'PUT', '/_api/card/t', {})).status, 400);
  assert.equal(await bodyOf(env), CARD);
});

test('saved headings with Unicode separators load, preview and keep their pictures', async () => {
  for (const br of ['\u2028', '\u2029']) {
    for (const kind of ['face', 'block', 'back']) {
      const heading = kind === 'back' ? `back: more | More${br}details` : `More${br}details`;
      const stored = kind === 'face'
        ? CARD.replace('## grid', `## ${heading}`)
        : CARD.replace('\n## assets', `\n## ${heading}\n\n- [ ] %% card: text %% Details\n\n\n## assets`);
      const expectedThin = stored.slice(0, stored.indexOf('## assets')).trimEnd() + '\n';
      const env = envWith({ t: stored });
      const res = await call(env, 'GET', '/_api/card/t');
      assert.equal(res.status, 200);
      const got = await res.json();
      assert.equal(got.markdown, expectedThin);
      assert.equal(got.version, await cardVersion(stored));
      assert.deepEqual(got.assets, assetManifest(CARD));
      const md = await worker.fetch(new Request('https://card.feelreef.com/t', { headers: { Accept: 'text/markdown' } }), env);
      assert.equal(md.status, 200);
      assert.equal(await md.text(), expectedThin);
      assert.equal((await worker.fetch(new Request('https://card.feelreef.com/t'), env)).status, 200);
      const preview = await call(env, 'POST', '/_api/preview', { handle: 't', markdown: expectedThin });
      assert.equal(preview.status, 200);
      const { url } = await preview.json();
      const id = url.split('/').pop();
      const draft = await call(env, 'GET', `/_api/preview/${id}`);
      assert.equal(draft.status, 200);
      assert.equal((await draft.json()).markdown, stored);
      assert.equal((await worker.fetch(new Request(url), env)).status, 200);
      assert.equal(await bodyOf(env), stored, 'reads leave saved bytes unchanged');
      const put = await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime: 'image/gif' });
      assert.equal(put.status, 200);
      assert.equal(thinCard(await bodyOf(env)), expectedThin);
      const del = await call(env, 'DELETE', '/_api/card/t/asset/two');
      assert.equal(del.status, 200);
      assert.equal(await bodyOf(env), stored);
      const fresh = envWith({ t: CARD });
      const save = await call(fresh, 'PUT', '/_api/card/t', { markdown: expectedThin });
      assert.equal(save.status, 200);
      assert.equal(await bodyOf(fresh), stored, 'new heading text saves unchanged');
    }
  }
});

test('new marker fields with line breaks are refused with a reason on both save boundaries', async () => {
  for (const br of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    for (const marker of ['card', 'cardtile']) {
      const markdown = `## grid\n- [ ] %% ${marker}: text title="First${br}Second" %% Hello\n`;
      const env = envWith({ t: CARD });
      for (const dry_run of [false, true]) {
        const res = await call(env, 'PUT', '/_api/card/t', { markdown, dry_run });
        assert.equal(res.status, 400, JSON.stringify({ br, marker, dry_run }));
        assert.match((await res.json()).error, /marker fields.*line break/i);
      }
      const direct = await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://card-lifetime.invalid/save', {
        method: 'POST', body: JSON.stringify({ handle: 't', gen: '0', markdown, check: true }),
      });
      assert.equal(direct.status, 400);
      assert.match((await direct.json()).error, /marker fields.*line break/i);
      assert.equal(await bodyOf(env), CARD);
      const bodyOnly = `## grid\n- [ ] %% ${marker}: text %% First${br}Second\n`;
      assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: bodyOnly })).status, 200);
    }
  }
});

test('the structural diff shows what the write actually changed', async () => {
  const env = envWith({ t: CARD });
  const thin = thinCard(CARD).replace(/- \[ \] %% card: link[^\n]*\n/, '');
  const body = await (await call(env, 'PUT', '/_api/card/t', { markdown: thin, dry_run: true })).json();
  assert.equal(body.diff.cells.before, 2);
  assert.equal(body.diff.cells.after, 1);
  assert.deepEqual(body.diff.types.link, { before: 1, after: 0 });
  // CONTROL: an unchanged save reports no type deltas at all.
  const same = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), dry_run: true })).json();
  assert.deepEqual(same.diff.types, {});
});

// ── assets ───────────────────────────────────────────────────────────────────────────────────────

test('put_asset adds bytes and bumps the version', async () => {
  const env = envWith({ t: CARD });
  const before = await cardVersion(CARD);
  const body = await (await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime: 'image/gif' })).json();
  assert.equal(body.id, 'two');
  assert.notEqual(body.version, before);
  assert.equal(Object.keys(parseCard(await bodyOf(env)).assets).length, 3);
});

test('put_asset refuses a multiline mime without changing the saved Cards', async () => {
  const env = envWith({ t: CARD });
  const res = await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime: 'image/gif\nextra' });
  assert.equal(res.status, 400);
  assert.equal(typeof (await res.json()).error, 'string');
  assert.equal(await bodyOf(env), CARD);
});

test('put_asset refuses unsupported or malformed media types on both write boundaries', async () => {
  const invalid = [
    'text/plain', 'text/html', 'application/octet-stream', 'audio/mpeg', 'video/mp4',
    'image', 'image/', 'image/unknown', 'image/*', 'image/png; charset=utf-8',
    'image/png;charset=utf-8', 'image/gif extra=1', ' image/png', 'image/png ',
    'image/png\t', 'image/png\0', 'image/png%%',
    ...['\n', '\r', '\r\n', '\u2028', '\u2029'].flatMap((br) => [`image/png${br}`, `image/png${br}extra`]),
  ];
  for (const mime of invalid) {
    const env = envWith({ t: CARD });
    const res = await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime });
    assert.equal(res.status, 400, JSON.stringify(mime));
    assert.deepEqual(await res.json(), { error: '`mime` must be a supported image media type.' });
    const direct = await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://card-lifetime.invalid/asset', {
      method: 'POST', body: JSON.stringify({ handle: 't', kind: 'put', id: 'two', b64: GIF, mime }),
    });
    assert.equal(direct.status, 400, JSON.stringify(mime));
    assert.deepEqual(await direct.json(), { error: 'bad_request' });
    assert.equal(await bodyOf(env), CARD);
    assert.equal(await cardVersion(await bodyOf(env)), await cardVersion(CARD));
  }
});

test('put_asset accepts every supported picture type and normalizes media type casing', async () => {
  for (const mime of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']) {
    for (const input of [mime, mime.toUpperCase()]) {
      const env = envWith({ t: CARD });
      const res = await call(env, 'PUT', '/_api/card/t/asset/two', { base64: ` ${GIF}\n`, mime: input });
      assert.equal(res.status, 200, input);
      const saved = parseCard(await bodyOf(env));
      assert.deepEqual(saved.assets.two, { mime, b64: GIF });
      assert.deepEqual(saved.cells, parseCard(CARD).cells);
      assert.deepEqual(saved.assets.pic, parseCard(CARD).assets.pic);
      const direct = await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://card-lifetime.invalid/asset', {
        method: 'POST', body: JSON.stringify({ handle: 't', kind: 'put', id: 'two', b64: 'QUJD', mime: input }),
      });
      assert.equal(direct.status, 200, input);
      assert.deepEqual(parseCard(await bodyOf(env)).assets.two, { mime, b64: 'QUJD' });
    }
  }
});

test('put_asset keeps the WebP default for omitted, null and empty mime', async () => {
  for (const mime of [undefined, null, '']) {
    const env = envWith({ t: CARD });
    const res = await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime });
    assert.equal(res.status, 200);
    assert.deepEqual(parseCard(await bodyOf(env)).assets.two, { mime: 'image/webp', b64: GIF });
  }
});

test('saved Cards with unsupported or multiline mime still load and accept a replacement picture', async () => {
  for (const mime of ['text/plain', 'image/unknown', 'image/gif\nextra', 'image/gif\u2028extra', 'image/gif\u2029extra']) {
    const stored = CARD.replace('mime=image/gif', `mime=${mime}`);
    const env = envWith({ t: stored });
    const loaded = parseCard(stored);
    assert.deepEqual(loaded.cells, parseCard(CARD).cells);
    assert.deepEqual(loaded.assets.unused, parseCard(CARD).assets.unused);
    const res = await call(env, 'GET', '/_api/card/t');
    assert.equal(res.status, 200);
    const got = await res.json();
    if (/[\n\u2028\u2029]/.test(mime)) {
      assert.equal(loaded.assets.pic, undefined);
      assert.equal(got.assets.some((a) => a.id === 'pic'), false);
    } else {
      assert.equal(loaded.assets.pic.mime, mime);
      assert.equal(got.assets.find((a) => a.id === 'pic').mime, mime);
    }
    const page = await worker.fetch(new Request('https://card.feelreef.com/t'), env, { waitUntil() {} });
    assert.equal(page.status, 200);
    await page.text();
    assert.equal(await bodyOf(env), stored, 'reading changed the saved bytes');
    assert.equal((await call(env, 'PUT', '/_api/card/t/asset/pic', { base64: GIF, mime: 'image/gif' })).status, 200);
    assert.equal(await bodyOf(env), CARD);
  }
});

test('🔴 put_asset stores an id that is also an Object.prototype name', async () => {
  // The API takes these ids, so a 200 means the bytes are in the file.
  const BARE = '---\ncard-page: test\n---\n\n## front\n\n- [ ] %% card: text %% Hello\n';
  for (const id of ['__proto__', 'constructor']) {
    const env = envWith({ t: BARE });
    assert.deepEqual(Object.keys(parseCard(BARE).assets), [], 'setup: no assets');
    const res = await call(env, 'PUT', `/_api/card/t/asset/${id}`, { base64: 'QUJD', mime: 'image/png' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).id, id);
    assert.ok((await bodyOf(env)).includes(`- [ ] %% card: asset id=${id} mime=image/png %% QUJD\n`), `${id}: 200, and no asset line`);
    // putting it again replaces the bytes on the one line and keeps its spelling
    assert.equal((await call(env, 'PUT', `/_api/card/t/asset/${id}`, { base64: GIF, mime: 'image/gif' })).status, 200);
    const again = await bodyOf(env);
    assert.ok(again.includes(`- [ ] %% card: asset id=${id} mime=image/gif %% ${GIF}\n`), `${id}: re-put wrote no line`);
    assert.equal(again.split(`asset id=${id} `).length, 2, `${id}: written twice`);
  }
  // `constructor` on a lane that does not hold it is a new line, in the current spelling
  const NEWLY = CARD.replace(/%% card:/g, '%% cardtile:');
  const env = envWith({ t: NEWLY });
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/constructor', { base64: GIF, mime: 'image/gif' })).status, 200);
  const after = await bodyOf(env);
  assert.ok(after.includes(`- [ ] %% card: asset id=constructor mime=image/gif %% ${GIF}\n`), 'an id the lane does not hold got a marker');
  // … and once the lane holds it as `cardtile:`, a re-put keeps that
  const held = envWith({ t: after.replace('%% card: asset id=constructor', '%% cardtile: asset id=constructor') });
  assert.equal((await call(held, 'PUT', '/_api/card/t/asset/constructor', { base64: 'QUJD', mime: 'image/png' })).status, 200);
  assert.ok((await bodyOf(held)).includes('- [ ] %% cardtile: asset id=constructor mime=image/png %% QUJD\n'), 're-putting `constructor` respelled its line');
});

test('🔴 a stored card written `%% cardtile:` keeps that spelling through save_cards and put_asset', async () => {
  // The marker has two spellings for a while (docs/VOCABULARY.md); a write must not turn one into
  // the other. Every line of the stored card, the assets lane included, says `cardtile:`.
  const NEWLY = CARD.replace(/%% card:/g, '%% cardtile:');
  assert.ok(NEWLY.includes('%% cardtile: asset') && !NEWLY.includes('%% card:'), 'setup');
  const env = envWith({ t: NEWLY });
  const got = await (await call(env, 'GET', '/_api/card/t')).json();
  assert.ok(got.markdown.includes('%% cardtile:') && !got.markdown.includes('%% card:'), 'the thin exit respelled a line');
  const saved = await call(env, 'PUT', '/_api/card/t', { markdown: got.markdown, base_version: got.version });
  assert.equal(saved.status, 200);
  assert.equal(await bodyOf(env), NEWLY, 'a save of what was read changed the stored file');
  // a NEW asset is a new line and is written in the current spelling; the lines already there stay
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime: 'image/gif' })).status, 200);
  const after = await bodyOf(env);
  assert.ok(after.includes('- [ ] %% card: asset id=two mime=image/gif'), 'a new asset line is written `%% card:`');
  assert.equal(after.replace(/^- \[ \] %% card: asset id=two [^\n]*\n/m, ''), NEWLY, 'adding an asset respelled the others');
  // putting an id the lane already holds keeps that line's spelling
  const id = Object.keys(parseCard(NEWLY).assets)[0];
  assert.equal((await call(env, 'PUT', `/_api/card/t/asset/${id}`, { base64: GIF, mime: 'image/gif' })).status, 200);
  assert.ok((await bodyOf(env)).includes(`- [ ] %% cardtile: asset id=${id} mime=image/gif %% ${GIF}`), 're-putting an asset respelled its line');
  // …and the control: the same writes on the old spelling leave no `cardtile:` behind
  const old = envWith({ t: CARD });
  await call(old, 'PUT', '/_api/card/t/asset/two', { base64: GIF, mime: 'image/gif' });
  assert.ok(!(await bodyOf(old)).includes('cardtile:'), 'a write respelled a line forward');
});

test('put_asset refuses input that is not base64, and a bad id', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/two', { base64: 'not base64!!' })).status, 400);
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/' + encodeURIComponent('a/b'), { base64: GIF })).status, 400);
  assert.equal(Object.keys(parseCard(await bodyOf(env)).assets).length, 2, 'a refused put wrote anyway');
  // CONTROL: valid base64 under a valid id lands.
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/two', { base64: GIF })).status, 200);
});

test('🔴 delete_asset REFUSES while the card still points at it', async () => {
  const env = envWith({ t: CARD });
  const res = await call(env, 'DELETE', '/_api/card/t/asset/pic');
  assert.equal(res.status, 409);
  assert.equal((await res.json()).referenced, true);
  assert.ok((await bodyOf(env)).includes('id=pic'));
  // CONTROL: the UNreferenced one deletes. So the 409 is about the reference, not about DELETE.
  const gone = await call(env, 'DELETE', '/_api/card/t/asset/unused');
  assert.equal(gone.status, 200);
  assert.equal(Object.keys(parseCard(await bodyOf(env)).assets).length, 1);
});

test('delete_asset on an id that is not there → 404', async () => {
  assert.equal((await call(envWith({ t: CARD }), 'DELETE', '/_api/card/t/asset/ghost')).status, 404);
});

// ── list + preview ───────────────────────────────────────────────────────────────────────────────

test('🔴 list_cards answers about the handles it is GIVEN — it never decides which', async () => {
  // The registry decides. If this endpoint ever grew a "cards for account X" mode it would be a
  // second authorisation path, in a second repo, on a second deploy cadence.
  const env = envWith({ t: CARD, other: CARD.replace('title: Tester', 'title: Other') });
  const body = await (await call(env, 'POST', '/_api/cards', { handles: ['t', 'nope'] })).json();
  assert.deepEqual(body.cards.map((c) => c.handle), ['t']);
  assert.equal(body.cards[0].title, 'Tester');
  assert.equal(body.cards[0].assets, 2);
  // 'other' EXISTS and was not asked for, so it is absent because of the argument, not the store
  const both = await (await call(env, 'POST', '/_api/cards', { handles: ['t', 'other'] })).json();
  assert.deepEqual(both.cards.map((c) => c.handle), ['t', 'other']);
});

test('preview_cards parks a draft with a TTL and hands back a URL', async () => {
  const env = envWith({ t: CARD });
  const body = await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) })).json();
  const id = /\/_preview\/([0-9a-f]{32})$/.exec(body.url)[1];
  assert.equal(body.expires_in_seconds, PREVIEW_TTL);
  assert.equal(env.CARDS._ttl.get(previewKey(id)), PREVIEW_TTL);
  // 🔴 the draft carries the pictures — a preview without them answers a different question
  assert.ok((await env.CARDS.get(previewKey(id))).includes(GIF));
  // and the live card is untouched
  assert.equal(await bodyOf(env), CARD);
});

test('preview_cards, one handle, body and bearer: stopped is refused like a malformed handle, never saved keeps the new-card flow, live gets a URL', async (t) => {
  // The same request, word for word, against each store. Only the store differs.
  const handle = 'sample';
  const request = Object.freeze({ handle, markdown: thinCard(CARD) });
  const ask = (env) => call(env, 'POST', '/_api/preview', request);
  const parked = (env) => [...env.CARDS._m.keys()].filter((k) => k.startsWith(previewKey('')));
  const draftId = (body) => /\/_preview\/([0-9a-f]{32})$/.exec(body.url ?? '')?.[1];
  const previewPage = (env, id) => worker.fetch(new Request(`https://card.feelreef.com/_preview/${id}`), env);
  // the refusal a malformed handle gets, with this request's own handle in it
  const refusal = { error: `Bad handle ${JSON.stringify(handle)}.` };

  await t.test('never saved: the new-card flow is intact — 200, a URL that renders, one parked draft', async () => {
    const env = envWith({});
    const res = await ask(env);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.notDeepEqual(body, refusal);
    const id = draftId(body);
    assert.ok(id, 'a never-saved handle gets a preview URL');
    assert.deepEqual(parked(env), [previewKey(id)], 'exactly one draft is parked');
    assert.equal((await previewPage(env, id)).status, 200);
  });

  const marker = JSON.stringify({ reason: 'Fixture review note' });
  for (const [name, setUp, stop, lift] of [
    ['a stop of the first lifetime', () => envWith({ [cardKey(handle, '0')]: CARD }),
      (env) => env.CARDS.put(stopKey(handle, '0'), marker), (env) => env.CARDS.delete(stopKey(handle, '0'))],
    ['the older stop key', () => envWith({ [cardKey(handle, '0')]: CARD }),
      (env) => env.CARDS.put(`stop:${handle}`, ''), (env) => env.CARDS.delete(`stop:${handle}`)],
    ['a stop of a later lifetime, through the API', async () => {
      const env = envWith({});
      assert.equal((await call(env, 'PUT', `/_api/card/${handle}`, { markdown: thinCard(CARD) })).status, 200);
      assert.equal((await call(env, 'DELETE', `/_api/card/${handle}`)).status, 200);
      assert.equal((await call(env, 'PUT', `/_api/card/${handle}`, { markdown: thinCard(CARD) })).status, 200);
      assert.notEqual(await env.CARDS.get(genKey(handle)), null, 'a later lifetime');
      return env;
    }, async (env) => assert.equal((await call(env, 'PUT', `/_api/card/${handle}/stop`, { reason: 'Fixture review note' })).status, 200),
    async (env) => assert.equal((await call(env, 'DELETE', `/_api/card/${handle}/stop`)).status, 200)],
  ]) await t.test(`live, then stopped (${name}), then lifted`, async () => {
    const env = await setUp();
    // live: a preview URL that renders, as before
    const live = await ask(env);
    assert.equal(live.status, 200);
    const id = draftId(await live.json());
    assert.ok(id, 'a live handle gets a preview URL');
    assert.equal((await previewPage(env, id)).status, 200);
    await env.CARDS.delete(previewKey(id));

    await stop(env);
    const refused = await ask(env);
    assert.equal(refused.status, 400);
    const text = await refused.text();
    assert.deepEqual(JSON.parse(text), refusal, 'the malformed-handle refusal, and no URL');
    assert.doesNotMatch(text, /_preview|Fixture review note/);
    assert.deepEqual(parked(env), [], 'no draft is parked for a stopped handle');
    // and it goes out with the same status and headers a malformed handle's refusal does
    const malformed = await call(env, 'POST', '/_api/preview', { ...request, handle: '-ample' });
    assert.equal(malformed.status, refused.status);
    assert.deepEqual([...malformed.headers], [...refused.headers]);
    assert.deepEqual(await malformed.json(), { error: 'Bad handle "-ample".' });

    // the stop lifted: the same request is handed a working URL again
    await lift(env);
    const again = await ask(env);
    assert.equal(again.status, 200);
    const next = draftId(await again.json());
    assert.ok(next);
    assert.equal((await previewPage(env, next)).status, 200);
  });
});

// ── the parked draft, read back for the owner's editor ──────────────────────────────────────────────
//
// The preview bar's buttons open the platform's Cards editor with `?preview=<id>`; the editor starts
// from this draft instead of the saved card. The read is bearer-gated like every route here (the
// platform's server is the only caller, after its own sign-in and seat check on the handle this answer
// names), and it says which version of the card the draft was made against, so the editor can refuse
// to start from a draft that newer work has overtaken.
test('GET /_api/preview/<id> answers the draft, its handle, its lifetime and the version it was made against', async () => {
  const env = envWith({ t: CARD });
  const before = await (await call(env, 'GET', '/_api/card/t')).json();
  const parked = await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD).replace('hello', 'hello again') })).json();
  const id = /\/_preview\/([0-9a-f]{32})$/.exec(parked.url)[1];
  const res = await call(env, 'GET', `/_api/preview/${id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const draft = await res.json();
  assert.deepEqual(Object.keys(draft).sort(), ['base_version', 'gen', 'handle', 'markdown', 'source_version', 'target']);
  assert.equal(draft.target, 'main');
  assert.equal(draft.source_version, before.version);
  assert.equal(draft.handle, 't');
  assert.equal(draft.gen, (await env.CARDS.getWithMetadata(previewKey(id))).metadata.gen, 'the lifetime the draft is stamped with');
  assert.equal(draft.base_version, before.version, 'the version get_cards answered when the draft was parked');
  assert.equal(draft.markdown, await env.CARDS.get(previewKey(id)), 'the parked bytes, pictures included');
  assert.ok(draft.markdown.includes('hello again') && draft.markdown.includes(GIF));
  // after a save the card moves on and the draft does not: the caller can see the two differ
  const saved = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'newer work') })).json();
  assert.notEqual(saved.version, draft.base_version, 'control: the save really moved the version');
  assert.equal((await (await call(env, 'GET', `/_api/preview/${id}`)).json()).base_version, before.version);
});

test('GET /_api/preview/<id>: unknown, malformed or expired is one answer, 404 preview_expired; no bearer is 401', async () => {
  const env = envWith({ t: CARD });
  for (const id of ['f'.repeat(32), 'nope', 'F'.repeat(32)]) {
    const res = await call(env, 'GET', `/_api/preview/${id}`);
    assert.equal(res.status, 404, id);
    assert.deepEqual(await res.json(), { error: 'preview_expired' });
  }
  const parked = await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) })).json();
  const id = /\/_preview\/([0-9a-f]{32})$/.exec(parked.url)[1];
  assert.equal((await call(env, 'GET', `/_api/preview/${id}`, null, null)).status, 401, 'the bearer guards it like every other read');
  assert.equal((await call(env, 'GET', `/_api/preview/${id}`, null, 'wrong')).status, 401);
  assert.equal((await call(env, 'DELETE', `/_api/preview/${id}`)).status, 405, 'read only');
  // the card deleted: its draft is the deleted lifetime's, so it is expired, as the renderer says
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  const gone = await call(env, 'GET', `/_api/preview/${id}`);
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: 'preview_expired' });
});

test('a draft parked before the version rode along answers base_version null (the caller cannot vouch for it)', async () => {
  const env = envWith({ t: CARD });
  const id = 'e'.repeat(32);
  await env.CARDS.put(previewKey(id), CARD, { metadata: { handle: 't', gen: 0 } });
  const draft = await (await call(env, 'GET', `/_api/preview/${id}`)).json();
  assert.equal(draft.base_version, null);
  assert.equal(draft.handle, 't');
});

// The read decides whether a draft is the handle's current lifetime by the handle's object, as the
// POST does (currentGen), never by this location's `gen:` copy: right after a DELETE that copy can still
// name the ended lifetime, and a draft of that lifetime that outlived the delete's sweep would be
// answered as the new lifetime's.
test('GET /_api/preview/<id>: a draft of an ended lifetime is expired even where KV still names that lifetime', async () => {
  const env = envWith({ t: CARD });
  const parked = await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) })).json();
  const id = /\/_preview\/([0-9a-f]{32})$/.exec(parked.url)[1];
  const row = await env.CARDS.getWithMetadata(previewKey(id));
  const oldGen = env.CARDS._m.get(genKey('t')) ?? null;
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.notEqual(env.CARDS._m.get(genKey('t')) ?? null, oldGen, 'control: the delete moved the generation');
  // the draft outlived the sweep (it was parked while the delete ran), and this location's KV has not seen
  // the new generation yet
  await env.CARDS.put(previewKey(id), row.value, { metadata: row.metadata });
  if (oldGen == null) env.CARDS._m.delete(genKey('t')); else env.CARDS._m.set(genKey('t'), oldGen);
  const res = await call(env, 'GET', `/_api/preview/${id}`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'preview_expired' });
  // CONTROL: with no object bound, KV is the only word there is, and the same draft reads as current
  assert.equal((await call(kvOnly(env), 'GET', `/_api/preview/${id}`)).status, 200);
});

test('the preview address: the host the API was asked on until the cutover, the people\'s host after it', async (t) => {
  const ask = async (host, extra) => {
    const env = { ...envWith({ t: CARD }), ...extra };
    const url = new URL(`https://${host}/_api/preview`);
    const res = await handleApiAsWritten(new Request(url, {
      method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ handle: 't', markdown: thinCard(CARD) }),
    }), env, url);
    return new URL((await res.json()).url).host;
  };
  await t.test('dark', async () => assert.equal(await ask('card.feelreef.com', {}), 'card.feelreef.com'));
  await t.test('open', async () => assert.equal(await ask('card.feelreef.com', { CARDS_HOST_OPEN: 'reef.cards' }), 'card.feelreef.com'));
  await t.test('canonical', async () => assert.equal(await ask('card.feelreef.com', { CARD_CANONICAL_HOST: 'reef.cards' }), 'reef.cards'));
  await t.test('split, asked on the service host', async () =>
    assert.equal(await ask('cards.feelreef.com', { CARD_CANONICAL_HOST: 'reef.cards', CARDS_SERVICE_HOST: 'cards.feelreef.com' }), 'reef.cards'));
  await t.test('service host open, before the cutover', async () =>
    assert.equal(await ask('cards.feelreef.com', { CARDS_SERVICE_HOST: 'cards.feelreef.com' }), 'cards.feelreef.com'));
});

test('an unknown endpoint under /_api/ is a 404 WITH a token — not a silent pass to the renderer', async () => {
  assert.equal((await call(envWith({}), 'GET', '/_api/whatever')).status, 404);
  assert.equal((await call(envWith({ t: CARD }), 'POST', '/_api/card/t')).status, 405);
});

// ── the pure half ────────────────────────────────────────────────────────────────────────────────

test('referencedAssets over-counts rather than under-counts, on purpose', () => {
  // …and each one's raster copy (`<id>.png`, reef#1092) rides along — no cell names a copy
  assert.deepEqual([...referencedAssets('avatar="asset:a" and prose mentioning asset:b')], ['a', 'a.png', 'b', 'b.png']);
  // base64 has no colon, so a blob can never be mistaken for a reference
  assert.deepEqual([...referencedAssets(GIF)], []);
});

test('assembleSave on a NEW card carries nothing and reports nothing', () => {
  const { md, orphans, carried } = assembleSave(thinCard(CARD), null);
  assert.deepEqual(orphans, []);
  assert.equal(carried, 0);
  assert.ok(!md.includes(GIF));
});

test('assembleSave IGNORES an assets lane the caller sent — the store is the source', () => {
  // A caller that posts a fat card must not be able to rewrite the bytes through the save door;
  // put_asset is the one door for that.
  // a forged blob that cannot occur by accident — 'AAAA' would have matched inside the real GIF's
  // own base64 (`…AIAAAAAAAP…`), i.e. a control that passes because the needle is in the haystack.
  const FORGED = 'Zm9yZ2VkLWJ5dGVzLW5vdC1hLXBpY3R1cmU=';
  const forged = CARD.split(GIF).join(FORGED);
  const { md } = assembleSave(forged, CARD);
  assert.ok(md.includes(GIF), "the caller's bytes won");
  assert.ok(!md.includes(FORGED));
});

// ── advice: what a save or a preview says about the card it was handed ───────────────────────────────
//
// A card was saved with no avatar, eight pictures linked from another site (one of them not
// loading), and — on the way to repairing it — a preview whose pictures pointed at ids the store did
// not hold. Every one of those answered 200 and said nothing. Advice is reported, never enforced:
// each of the three is something a creator may mean.

const cardOf = (...cells) => ['---', 'card-page: t', 'title: Tester', '---', '', '## grid', '', ...cells, ''].join('\n');
const codes = (advice) => advice.map((a) => a.code);

test('🔴 advice: a picture id the card points at and the store does not hold is named', () => {
  const md = cardOf('- [ ] %% card: profile w=6 avatar=asset:face %% hi', '- [ ] %% card: feature w=6 img=asset:gone %%');
  const advice = cardAdvice(parseCard(md), { face: { mime: 'image/gif', b64: GIF } });
  const missing = advice.find((a) => a.code === 'missing_assets');
  assert.deepEqual(missing.ids, ['gone']);
  assert.match(missing.say, /draws nothing/);
  // CONTROL: once it is stored, the same card gets no such row
  assert.equal(codes(cardAdvice(parseCard(md), { face: { mime: 'image/gif', b64: GIF }, gone: { mime: 'image/gif', b64: GIF } })).includes('missing_assets'), false);
});

test('🔴 advice: a picture that is only linked is named, by the cell and param that link it', () => {
  const md = cardOf(
    '- [ ] %% card: profile w=6 avatar=https://elsewhere.example/me.png %% hi',
    '- [ ] %% card: slides w=6 images=https://elsewhere.example/a.png,asset:kept,https://elsewhere.example/b.png %%',
    '- [ ] %% card: link w=3 %% [Site](https://example.com)',
  );
  const linked = cardAdvice(parseCard(md), { kept: { mime: 'image/gif', b64: GIF } }).find((a) => a.code === 'linked_pictures');
  assert.deepEqual(linked.where, [
    { cell: 'profile', param: 'avatar', url: 'https://elsewhere.example/me.png' },
    { cell: 'slides', param: 'images', url: 'https://elsewhere.example/a.png' },
    { cell: 'slides', param: 'images', url: 'https://elsewhere.example/b.png' },
  ]);
  assert.match(linked.say, /not stored/);
  // CONTROL: a link cell's own address is a destination, not a picture
  assert.equal(linked.where.some((w) => w.url === 'https://example.com'), false);
});

test('🔴 advice: a profile with no avatar is named; one with an avatar, and a card with no profile, are not', () => {
  const none = cardAdvice(parseCard(cardOf('- [ ] %% card: profile w=6 %% hi')), {});
  assert.deepEqual(codes(none), ['no_avatar']);
  assert.match(none[0].say, /avatar=/);
  assert.deepEqual(cardAdvice(parseCard(cardOf('- [ ] %% card: profile w=6 avatar=asset:face %% hi')), { face: { mime: 'image/gif', b64: GIF } }), []);
  assert.deepEqual(cardAdvice(parseCard(cardOf('- [ ] %% card: link w=3 %% [Site](https://example.com)')), {}), []);
});

test('advice rides a dry run, a save and a preview — and a card with nothing to say answers an empty list', async () => {
  const env = envWith({ t: CARD });
  const bare = thinCard(CARD).replace(' avatar="asset:pic"', '');
  assert.notEqual(bare, thinCard(CARD), 'the fixture no longer carries the avatar this test removes');
  const dry = await (await call(env, 'PUT', '/_api/card/t', { markdown: bare, dry_run: true })).json();
  assert.deepEqual(codes(dry.advice), ['no_avatar']);
  const preview = await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: bare })).json();
  assert.deepEqual(codes(preview.advice), ['no_avatar']);
  const saved = await (await call(env, 'PUT', '/_api/card/t', { markdown: bare })).json();
  assert.deepEqual(codes(saved.advice), ['no_avatar']);
  assert.deepEqual(saved.images_cleared, ['pic']);
  const replay = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).json();
  assert.deepEqual(codes(replay.advice), ['missing_assets']);
  assert.equal((await call(env, 'PUT', '/_api/cards/t/asset/pic', { mime: 'image/gif', base64: GIF })).status, 200);
  const back = await (await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).json();
  assert.deepEqual(back.advice, []);
});

test('thinCard is idempotent and assetManifest counts decoded bytes', () => {
  assert.equal(thinCard(thinCard(CARD)), thinCard(CARD));
  assert.equal(assetManifest(thinCard(CARD)).length, 0);
});

// ── delete_card (reef#2618) ──────────────────────────────────────────────────────────────────────
//
// the product owner's ruling: an owner may delete their Card — nothing kept, the handle free at once. What IS
// kept is one fact with no content in it: that this handle had a card and when it went (`gone:`).
// The public address does NOT say so: tile-lab#51 r2 (停權／刪除／不存在 look the same) — a deleted
// Card answers exactly as a handle that never existed, the shaped no-card 404 (card-worker.test.mjs
// proves the byte identity). The marker stays for the store's own bookkeeping only.

const page = (env, path) => worker.fetch(new Request('https://card.feelreef.com' + path), env);
const previewIdOf = async (env, handle) => {
  const body = await (await call(env, 'POST', '/_api/preview', { handle, markdown: thinCard(CARD) })).json();
  return /\/_preview\/([0-9a-f]{32})$/.exec(body.url)[1];
};

test('🔴 delete → 404 (as never-existed) → PUT → 200: the handle is released, and the next save brings it back', async () => {
  const env = envWith({ t: CARD });
  // CONTROL: the card serves before the delete, so the 404 below is about the delete.
  assert.equal((await page(env, '/t')).status, 200);

  const res = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { handle: 't', deleted: true });
  assert.equal(env.CARDS._m.has('t'), false, 'the card body survived its delete');

  for (const path of ['/t', '/t.md', '/t/favicon.ico']) {
    const gone = await page(env, path);
    assert.equal(gone.status, 404, `${path} after delete`);
    const text = await gone.text();
    assert.ok(!text.includes('Tester') && !text.includes(GIF), `${path}: the 404 leaked the old card`);
  }
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 404, 'the API still sees a card');

  const created = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Next') });
  assert.equal(created.status, 200);
  assert.equal((await created.json()).created, true);
  assert.equal(env.CARDS._m.has(goneKey('t')), false, 'the save left the gone marker behind');
  const back = await page(env, '/t');
  assert.equal(back.status, 200);
  assert.ok((await back.text()).includes('Next'));
});

test('🔴 the gone marker holds no content — only that it was deleted, and when', async () => {
  const env = envWith({ t: CARD, 'stop:t': JSON.stringify({ stopped_at: 'x', reason: 'private words' }) });
  const before = Date.now();
  await call(env, 'DELETE', '/_api/card/t');
  const raw = env.CARDS._m.get(goneKey('t'));
  assert.equal(typeof raw, 'string');
  const marker = JSON.parse(raw);
  // the WHOLE shape, not "has deleted_at": an extra field is exactly how content creeps back in
  assert.deepEqual(Object.keys(marker), ['deleted_at']);
  assert.match(marker.deleted_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(marker.deleted_at) >= before - 1000);
  assert.ok(raw.length < 64, `a ${raw.length}-byte marker is carrying something`);
  assert.equal(env.CARDS._meta.has(goneKey('t')), false, 'the marker carries metadata');
});

test('🔴 delete sweeps stop:<handle> and EVERY preview of that handle — and only that handle', async () => {
  const env = envWith({ t: CARD, other: CARD });
  env.CARDS._pageSize = 2; // more previews than one page: the sweep must follow the cursor
  const mine = [await previewIdOf(env, 't'), await previewIdOf(env, 't'), await previewIdOf(env, 't')];
  const theirs = [await previewIdOf(env, 'other'), await previewIdOf(env, 'other')];
  await env.CARDS.put('stop:other', '{}');
  // CONTROL: the previews exist and render before the delete.
  for (const id of mine) assert.equal((await page(env, `/_preview/${id}`)).status, 200);
  await env.CARDS.put('stop:t', '{}');
  for (const id of mine) assert.equal((await page(env, `/_preview/${id}`)).status, 404);

  await call(env, 'DELETE', '/_api/card/t');
  for (const id of mine) {
    assert.equal(env.CARDS._m.has(previewKey(id)), false, `preview ${id} of a deleted card survived`);
    assert.equal((await page(env, `/_preview/${id}`)).status, 404);
  }
  assert.equal(env.CARDS._m.has('stop:t'), false);
  // the neighbour is untouched
  for (const id of theirs) assert.equal(env.CARDS._m.has(previewKey(id)), true, "swept another handle's preview");
  assert.equal(env.CARDS._m.get('other'), CARD);
  assert.equal(env.CARDS._m.get('stop:other'), '{}');
});

test("🔴 delete unbinds the card's own domain, so the next owner of the handle does not inherit it", async () => {
  const env = envWith({
    t: CARD, 'vanity:me.example': 't', 'vanityof:t': 'me.example',
    other: CARD, 'vanity:else.example': 'other', 'vanityof:other': 'else.example',
  });
  // CONTROL: bound, the canonical address 301s to the creator's domain.
  assert.equal((await page(env, '/t')).status, 301);
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal(env.CARDS._m.has('vanityof:t'), false);
  // the pointer is shared with whatever binds the host next (r5, card-api vanityKey): DELETE leaves it,
  // and without a binding of the handle's current lifetime it serves nothing (below)
  assert.equal(env.CARDS._m.get('vanity:me.example'), 't');
  assert.equal(env.CARDS._m.get('vanity:else.example'), 'other');
  assert.equal(env.CARDS._m.get('vanityof:other'), 'else.example');
  // a reused handle is served at its own address, not 301'd to the previous owner's domain
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  assert.equal((await page(env, '/t')).status, 200);
  assert.equal((await host(env, 'me.example', '/')).status, 404, "the previous owner's domain serves the next owner");
  assert.equal((await host(env, 'else.example', '/')).status, 200, "CONTROL: the neighbour's domain still serves");
});

test('delete twice: the second answers deleted:false, rewrites no marker, and only starts a new generation', async () => {
  const env = envWith({ t: CARD });
  await call(env, 'DELETE', '/_api/card/t');
  const first = env.CARDS._m.get(goneKey('t'));
  // 🔴 Count the writes, don't compare timestamps: two calls inside one millisecond serialize the same
  // `deleted_at`, so "the marker reads the same" passes even when the second call rewrote it (r1 review
  // P3: the `had || marked` mutant survived exactly that way). The claim is the exact list of puts:
  // the marker is never rewritten, and the generation always is (r3, codex r2 finding 4) — a marker
  // means a lifetime ended here, and a later one may be live where this request's reads cannot see.
  const puts = [];
  const put = env.CARDS.put.bind(env.CARDS);
  env.CARDS.put = async (k, v, opts) => { puts.push(k); return put(k, v, opts); };
  const again = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { handle: 't', deleted: false });
  assert.deepEqual(puts, [genKey('t')], 'the second delete wrote something other than a new generation');
  assert.equal(env.CARDS._m.get(goneKey('t')), first);
  assert.equal((await page(env, '/t')).status, 404);
});

test('🔴 If-Generation: a delete checked in an ended lifetime is refused 412 and leaves the next card alone (reef#2618 r4)', async () => {
  const env = envWith({ t: CARD });
  const lifetimeOfT = async () => (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
  const withGen = (gen) => {
    const url = new URL('https://card.feelreef.com/_api/card/t');
    return handleApi(new Request(url, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}`, 'if-generation': gen } }), env, url);
  };
  // request A checks ownership and reads its lifetime, then stalls; request B deletes the same lifetime
  const checkedByA = await lifetimeOfT();
  const b = await withGen(checkedByA);
  assert.equal(b.status, 200, 'CONTROL: the current lifetime deletes');
  assert.deepEqual(await b.json(), { handle: 't', deleted: true });
  // the handle is released; the next owner saves a new card into the next lifetime
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Next') })).status, 200);
  assert.notEqual(await lifetimeOfT(), checkedByA);
  const before = new Map(env.CARDS._m);
  // A arrives with the lifetime it checked
  const a = await withGen(checkedByA);
  assert.equal(a.status, 412);
  assert.equal((await a.json()).error, 'stale_generation');
  assert.deepEqual(new Map(env.CARDS._m), before, 'a stale delete wrote to the store');
  assert.ok((await bodyOf(env)).includes('Next'), 'a stale delete erased the next lifetime\'s card');
  assert.equal((await page(env, '/t')).status, 200);
});

/** DELETE with If-Generation, through `env` (a test may hand it a view of the real env) */
const deleteIn = (env, gen, handle = 't') => {
  const url = new URL(`https://card.feelreef.com/_api/card/${handle}`);
  return handleApi(new Request(url, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}`, 'if-generation': gen } }), env, url);
};
/** everything a refused DELETE must leave byte-identical: KV (values and metadata) and the object's storage and alarm */
const everyKey = (env, handle = 't') => {
  const life = env.CARD_LIFETIMES.storageOf(handle);
  return { kv: new Map(env.CARDS._m), meta: new Map(env.CARDS._meta), life: new Map(life._m), alarm: life._alarm };
};

test('🔴 r15 the fence is the first write: a DELETE whose lifetime ends while it runs is refused with every key untouched, at each step up to /end (reef#2618, tile#207 codex r1 #1)', async () => {
  // A reads the generation and starts its DELETE; at its k-th call (a KV call or an object call) it
  // stalls while B deletes that same lifetime and the next owner saves a card; then A goes on. Every k
  // up to and including A's /end is a stale DELETE, and must answer 412 having written nothing. HEAD
  // (r4) checked /current first and /end second, and wrote `gone:` between them: rotated between
  // the two, A put the marker back over the next owner's card and only then was refused.
  let rows = 0, fence = false;
  for (let k = 1; ; k++) {
    const env = envWith({ t: CARD });
    const checked = (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
    let n = 0, armed = true, at = null, after = null;
    const step = async (what) => {
      if (!armed || ++n !== k) return;
      armed = false; at = what;
      const b = await deleteIn(env, checked);
      assert.equal(b.status, 200, `[step ${k}: ${what}] CONTROL: B deletes the lifetime A checked`);
      assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
      after = everyKey(env);
    };
    const store = env.CARDS;
    const viewOf = (ns) => ({ ...ns, get: (id) => {
      const o = ns.get(id);
      return { async fetch(url, init) {
        const op = new URL(url).pathname;
        await step(`${op} ${id.name}`);
        const res = await o.fetch(url, init);
        if (op === '/end') armed = false; // past A's fence A is no longer stale: B would be
        return res;
      } };
    } });
    const viewA = { ...env, CARD_LIFETIMES: viewOf(env.CARD_LIFETIMES), HOST_BINDINGS: viewOf(env.HOST_BINDINGS),
      CARDS: Object.fromEntries(['get', 'getWithMetadata', 'put', 'delete', 'list'].map((m) =>
        [m, async (...args) => { await step(`${m} ${typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0])}`); return store[m](...args); }])) };
    const a = await deleteIn(viewA, checked);
    if (at == null) break; // A reached its /end before step k
    rows += 1;
    if (at.startsWith('/end ')) fence = true;
    const where = `[step ${k}: ${at}]`;
    assert.equal(a.status, 412, `${where} a DELETE checked in an ended lifetime was not refused`);
    assert.equal((await a.json()).error, 'stale_generation', where);
    assert.deepEqual(everyKey(env), after, `${where} a refused DELETE wrote a key`);
    assert.ok((await bodyOf(env)).includes('Next owner'), `${where} a refused DELETE erased the next lifetime's card`);
    assert.equal((await page(env, '/t')).status, 200, where);
  }
  assert.ok(fence, `CONTROL: no row stalled A at its /end (${rows} rows)`);
});

test('🔴 r15 /current reads only, and a stale DELETE refuses without reconciling: a pending inverse stays pending, KV untouched (reef#2618, tile#207 codex r1 #2)', async () => {
  // a real failed write-through: the bind is accepted, its inverse put to KV fails, CardLifetime keeps
  // `cache: 'pending'` and schedules its alarm. r4's /current (and /end before its fence) ran load(),
  // which flushed: a read wrote `vanityof:t:0` and the object's storage.
  const env = envWith({ t: CARD });
  const put = env.CARDS.put.bind(env.CARDS);
  let fail = true;
  env.CARDS.put = async (k, ...rest) => {
    if (fail && k === vanityOfKey('t', '0')) throw new Error('injected inverse put failure');
    return put(k, ...rest);
  };
  await bindVanity(env, 't', 'card.example');
  fail = false;
  assert.equal(env.CARD_LIFETIMES.storageOf('t')._m.get('life').cache, 'pending', 'CONTROL: the injected failure left the inverse pending');
  assert.equal(env.CARDS._m.has(vanityOfKey('t', '0')), false, 'CONTROL: the inverse is not in KV');
  env.CARD_LIFETIMES.storageOf('t')._alarm = null; // the retry is due; nothing but the alarm may run it now
  const before = everyKey(env);
  const current = await call(env, 'GET', '/_api/card/t/lifetime');
  assert.equal(current.status, 200);
  assert.deepEqual(await current.json(), { handle: 't', gen: '0' });
  assert.deepEqual(everyKey(env), before, 'GET /lifetime (/current) wrote a key');
  const stale = await deleteIn(env, '0123456789abcdef01234567'); // well-formed (r16), not the current one
  assert.equal(stale.status, 412);
  assert.deepEqual(everyKey(env), before, 'a stale DELETE wrote a key before refusing');
  // CONTROL: the write path still reconciles — the alarm delivers the pending inverse
  await env.CARD_LIFETIMES.alarm('t');
  assert.equal(env.CARDS._m.get(vanityOfKey('t', '0')), 'card.example', 'CONTROL: the alarm did not deliver the pending inverse');
});

test('🔴 r16 an If-Generation that is present but not a generation is 400 bad_generation, with every key untouched — only an ABSENT header skips the fence (reef#2618, tile#207 codex r2 #1)', async () => {
  // HEAD passed `meant || null`: an empty value (or whitespace, which Headers trims to empty) became
  // "no header", /end rotated the current lifetime, and the next owner's card went missing.
  const env = envWith({ t: CARD });
  for (const bad of ['', '   ', 'abc', '-1', '00', '0123456789ABCDEF01234567', '0123456789abcdef0123456']) {
    const before = everyKey(env);
    const res = await deleteIn(env, bad);
    assert.equal(res.status, 400, `If-Generation ${JSON.stringify(bad)} was not refused as a bad request`);
    assert.equal((await res.json()).error, 'bad_generation', JSON.stringify(bad));
    assert.deepEqual(everyKey(env), before, `If-Generation ${JSON.stringify(bad)} wrote a key`);
    assert.equal((await page(env, '/t')).status, 200, JSON.stringify(bad));
  }
  // CONTROL: a well-formed current generation still deletes (and a stale one still fences: r4, r15)
  const ok = await deleteIn(env, '0');
  assert.equal(ok.status, 200, 'CONTROL: the current generation did not delete');
  assert.deepEqual(await ok.json(), { handle: 't', deleted: true });
  // CONTROL: the generation a delete rotates to is itself well-formed — the next DELETE can name it
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  const next = (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
  assert.notEqual(next, '0');
  assert.equal((await deleteIn(env, next)).status, 200, 'CONTROL: a rotated generation was refused as malformed');
  // CONTROL: an absent header is the documented legacy path — no fence, the delete goes through
  const legacy = envWith({ t: CARD });
  const absent = await call(legacy, 'DELETE', '/_api/card/t');
  assert.equal(absent.status, 200, 'CONTROL: a DELETE without If-Generation was refused');
  assert.deepEqual(await absent.json(), { handle: 't', deleted: true });
});

test('delete a handle that never existed: deleted:false, no marker, still the ordinary 404', async () => {
  const env = envWith({ other: CARD });
  const res = await call(env, 'DELETE', '/_api/card/never');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { handle: 'never', deleted: false });
  // a marker here would make the public page claim a card that never was. The generation is written
  // anyway (r4): DELETE rotates whatever it saw, so the price of a no-op delete is this one small key.
  assert.deepEqual([...env.CARDS._m.keys()], ['other', genKey('never')]);
  assert.equal((await page(env, '/never')).status, 404);
});

test('delete_card uses the bearer guard and refuses bad handles before touching the store', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'DELETE', '/_api/card/t', null, null)).status, 401);
  assert.equal((await call(env, 'DELETE', '/_api/card/t', null, 'wrong')).status, 401);
  assert.equal((await call(env, 'DELETE', '/_api/card/Bad_Handle!')).status, 400);
  assert.deepEqual([...env.CARDS._m], [['t', CARD]], 'a refused delete changed the store');
  // CONTROL: the authorised call does delete.
  assert.equal((await (await call(env, 'DELETE', '/_api/card/t')).json()).deleted, true);
});

test('a gone marker WITH a live card body is not a 404 — the live card wins', async () => {
  // A body of the CURRENT lifetime (here: one from before generations, generation 0's legacy key) is
  // the card. A save that raced the delete is not this case — it lands on a dead generation's key (below).
  const env = envWith({ t: CARD, [goneKey('t')]: JSON.stringify({ deleted_at: new Date().toISOString() }) });
  assert.equal((await page(env, '/t')).status, 200);
});

// ── lifetimes (reef#2618 r2, r3) ─────────────────────────────────────────────────────────────────
//
// KV has no compare-and-swap, so a write admitted before a delete can still land after it. These
// reproduce the r1 and r2 reviews' sequences with PROMISE BARRIERS (the write is held at a named await
// and released after the delete), never with timing — and assert the stale write is not served, and
// the next owner's card is what it was. r3: what makes that true is the KEY, not a check.

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const NEXT = thinCard(CARD).replace('Tester', 'Next owner');
const host = (env, h, path) => worker.fetch(new Request(`https://${h}${path}`), env);

test("🔴 a creator's former domain serves nothing after delete + reuse — on every path, not only /", async () => {
  const env = envWith({ t: CARD, 'vanity:former.example': 't', 'vanityof:t': 'former.example' });
  // CONTROL: bound, the domain serves the card at / and 301s its old /t alias there.
  assert.equal((await host(env, 'former.example', '/')).status, 200);
  assert.equal((await host(env, 'former.example', '/t')).status, 301);

  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);

  // the Cloudflare-for-SaaS hostname may still route here; without a binding, no path names a card
  for (const path of ['/', '/t', '/t.md', '/t/favicon.ico', '/t/avatar', '/index.md']) {
    const res = await host(env, 'former.example', path);
    assert.equal(res.status, 404, `former.example${path}`);
    assert.ok(!(await res.text()).includes('Next owner'), `former.example${path} served the next owner`);
  }
  // CONTROL: the next owner's card is served — at the canonical address.
  const canon = await page(env, '/t');
  assert.equal(canon.status, 200);
  assert.ok((await canon.text()).includes('Next owner'));
});

test('🔴 an old save held on Web Risk across delete + reuse is refused, and the next owner keeps their card', async () => {
  const env = envWith({ t: CARD });
  const started = deferred(), release = deferred();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    started.resolve();
    await release.promise;
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  try {
    // admitted: valid base_version, generation captured — then held at the Web Risk lookup
    const pending = call({ ...env, WEB_RISK_API_KEY: 'fixture-only' }, 'PUT', '/_api/card/t',
      { markdown: thinCard(CARD), base_version: await cardVersion(CARD) });
    await started.promise;
    assert.deepEqual(await (await call(env, 'DELETE', '/_api/card/t')).json(), { handle: 't', deleted: true });
    assert.equal((await page(env, '/t')).status, 404);
    assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
    const nextBody = await bodyOf(env);
    assert.ok(nextBody.includes('Next owner'));
    release.resolve();

    const stale = await pending;
    assert.equal(stale.status, 409, 'a save from the deleted lifetime was accepted');
    assert.equal((await stale.json()).stale_generation, true);
    assert.equal(await bodyOf(env), nextBody, "the stale save touched the next owner's bytes");
    const res = await page(env, '/t');
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes('Next owner') && !text.includes('>Tester<'), 'the former card came back');
  } finally {
    globalThis.fetch = realFetch;
    release.resolve();
  }
});

/** hold the FIRST put whose key passes `match` until released; `started` resolves to that key. */
const holdPut = (env, match) => {
  const started = deferred(), release = deferred();
  const put = env.CARDS.put.bind(env.CARDS);
  let hold = true;
  env.CARDS.put = async (k, v, opts) => {
    if (hold && match(k)) { hold = false; started.resolve(k); await release.promise; }
    return put(k, v, opts);
  };
  return { started: started.promise, release: () => release.resolve() };
};
/** a handle in a lifetime that is not its first: created, deleted, created again. */
const reborn = async (md = thinCard(CARD)) => {
  const env = envWith({});
  await call(env, 'PUT', '/_api/card/t', { markdown: md });
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: md })).status, 200);
  assert.match(env.CARDS._m.get(genKey('t')), /^[0-9a-f]{24}$/);
  return env;
};

test('🔴 a save whose put lands AFTER the delete lands on the dead generation: 404, never the deleted card; the next delete sweeps it', async () => {
  // The window no check can close: held INSIDE the put, after every check passed.
  const env = envWith({ t: CARD });
  const held = holdPut(env, (k) => k === cardKey('t', '0'));
  const pending = call(env, 'PUT', '/_api/card/t',
    { markdown: thinCard(CARD).replace('hello', 'late words'), base_version: await cardVersion(CARD) });
  await held.started;
  assert.equal((await (await call(env, 'DELETE', '/_api/card/t')).json()).deleted, true);
  held.release();

  const stale = await pending;
  assert.equal(stale.status, 409, 'the writer was told "saved" for a write that is never served');
  assert.ok(env.CARDS._m.get(cardKey('t', '0')).includes('late words'), 'CONTROL: the stale body did land in the store');
  for (const path of ['/t', '/t.md', '/t/favicon.ico']) {
    const res = await page(env, path);
    assert.equal(res.status, 404, `${path} resurrected the deleted card`);
    assert.ok(!(await res.text()).includes('late words'));
  }
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 404);
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 404);
  // the sweep: the next delete removes every lifetime's body
  await call(env, 'DELETE', '/_api/card/t');
  assert.deepEqual([...env.CARDS._m.keys()].filter((k) => k.startsWith('card:t:') || k === 't'), []);
});

// ── codex r2's four interleavings (reef#2618 r3) ─────────────────────────────────────────────────

test('🔴 r2#1 a create whose write is held across a second create + delete does not bring either back', async () => {
  const env = envWith({});
  const held = holdPut(env, (k) => k.startsWith('card:t:') || k === genKey('t'));
  const pending = call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'create A') });
  const key = await held.started;
  assert.equal(key, cardKey('t', '0'), 'a create wrote something before its body — it must never write gen:');
  // 🔴 tile#209: the second create of the same lifetime can no longer land while the first is
  // mid-put — card writes of one lifetime run one at a time in the handle's object. It waits; the
  // DELETE (the lifetime's own queue) does not, and ends the lifetime under both of them.
  let secondAnswered = false;
  const second = call(env, 'PUT', '/_api/card/t', { markdown: NEXT }).then((r) => { secondAnswered = true; return r; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(secondAnswered, false, 'a second write of the same card ran while the first was mid-put');
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  held.release();
  assert.equal((await pending).status, 409);
  const late = await second;
  assert.equal(late.status, 409);
  assert.equal((await late.json()).stale_generation, true, 'the queued create was not told its lifetime ended');
  const res = await page(env, '/t');
  assert.notEqual(res.status, 200, 'a held create resurrected the deleted handle');
  const text = await res.text();
  assert.ok(!text.includes('create A') && !text.includes('Next owner'));
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 404);
});

test("🔴 r2#2 an old owner's body put held across delete + reuse leaves the next owner's bytes intact", async () => {
  const env = envWith({ t: CARD });
  const held = holdPut(env, (k) => k === 't' || k.startsWith('card:t:'));
  const pending = call(env, 'PUT', '/_api/card/t',
    { markdown: thinCard(CARD).replace('hello', 'former words'), base_version: await cardVersion(CARD) });
  await held.started;
  await call(env, 'DELETE', '/_api/card/t');
  const created = await call(env, 'PUT', '/_api/card/t', { markdown: NEXT });
  assert.equal(created.status, 200);
  const nextBody = await bodyOf(env);
  held.release();
  assert.equal((await pending).status, 409);
  assert.equal(await bodyOf(env), nextBody, "the former owner's put overwrote the next owner's body");
  const full = await call(env, 'GET', '/_api/card/t/full');
  assert.equal(full.status, 200);
  assert.equal(await full.text(), nextBody);
  const res = await page(env, '/t');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('Next owner') && !text.includes('former words'));
});

test("🔴 r2#3 a stop held across delete + reuse is inert: the next owner's card keeps serving", async () => {
  const env = envWith({ t: CARD });
  const held = holdPut(env, (k) => k.startsWith('stop:t'));
  const pending = call(env, 'PUT', '/_api/card/t/stop', { reason: 'former owner' });
  await held.started;
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  assert.equal((await page(env, '/t')).status, 200);
  held.release();
  assert.equal((await pending).status, 409);
  assert.ok(env.CARDS._m.has(stopKey('t', '0')), 'CONTROL: the stale stop did land in the store');
  assert.equal((await page(env, '/t')).status, 200, "a former owner's stop disabled the next owner's card");
  // CONTROL: a stop in the current lifetime does stop it
  assert.equal((await call(env, 'PUT', '/_api/card/t/stop', {})).status, 200);
  assert.equal((await page(env, '/t')).status, 404);
});

test('🔴 r2#4 a DELETE whose gen: read is a cached negative still ends the lifetime', async () => {
  const env = await reborn();
  const base = (await (await call(env, 'GET', '/_api/card/t')).json()).version;
  const held = holdPut(env, (k) => k.startsWith('card:t:'));
  const pending = call(env, 'PUT', '/_api/card/t',
    { markdown: thinCard(CARD).replace('hello', 'late words'), base_version: base });
  await held.started;
  const before = env.CARDS._m.get(genKey('t'));
  // another location: everything current, except a cached "no such key" for gen:t
  const get = env.CARDS.get.bind(env.CARDS);
  const remote = { ...env, CARDS: { ...env.CARDS, get: async (k) => (k === genKey('t') ? null : get(k)) } };
  await call(remote, 'DELETE', '/_api/card/t');
  assert.notEqual(env.CARDS._m.get(genKey('t')), before, 'the stale read let DELETE skip the new generation');
  held.release();
  await pending;
  const res = await page(env, '/t');
  assert.equal(res.status, 404, 'the save admitted in the deleted lifetime is live after convergence');
  assert.ok(!(await res.text()).includes('late words'));
});

test("🔴 a save paused at ANY of its gen: reads writes only its admitted generation — the next owner's bytes stay", async () => {
  // Not one hand-picked pause: every read of gen:t the save makes after admission, in turn. A key
  // computed from a later read (instead of the one taken at admission) would be the new lifetime's.
  for (let n = 2; ; n++) {
    const env = envWith({ t: CARD });
    const get = env.CARDS.get.bind(env.CARDS);
    const started = deferred(), release = deferred();
    let reads = 0, held = false, mine = true;
    env.CARDS.get = async (k) => {
      if (mine && k === genKey('t') && ++reads === n) { held = true; started.resolve(); await release.promise; }
      return get(k);
    };
    const pending = call(env, 'PUT', '/_api/card/t',
      { markdown: thinCard(CARD).replace('hello', 'former words'), base_version: await cardVersion(CARD) })
      .then((r) => { started.resolve(); return r; });
    await started.promise;
    // tile#209 r2: every generation check after admission is the handle's object's own (commitCard),
    // not a KV read; tile#399: so is the admitted generation itself. So the save reads gen:t not at
    // all, and there is nothing to pause here: this loop stays for a save that starts reading it
    // again. The held-put tests above and below hold the window those checks guard.
    if (!held) { await pending; assert.equal(reads, 0, `the save read gen:t from KV (${reads} reads): its generation is the object's`); break; }
    mine = false;
    await call(env, 'DELETE', '/_api/card/t');
    assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
    const nextBody = await bodyOf(env);
    release.resolve();
    await pending;
    assert.equal(await bodyOf(env), nextBody, `paused at gen:t read #${n}, the old save overwrote the next owner`);
    assert.ok((await (await page(env, '/t')).text()).includes('Next owner'));
  }
});

test('🔴 a DELETE every one of whose reads misses still ends the lifetime (r4: rotation is unconditional)', async () => {
  // Every read can be another location's stale view — gen:, the body, the marker, the listing. Rotation
  // used to hang on "did I see a lifetime"; here the DELETE sees nothing at all, and still ends it.
  const env = await reborn();
  const base = (await (await call(env, 'GET', '/_api/card/t')).json()).version;
  const held = holdPut(env, (k) => k.startsWith('card:t:'));
  const pending = call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'late words'), base_version: base });
  await held.started;
  const before = env.CARDS._m.get(genKey('t'));
  const blind = { ...env, CARDS: { ...env.CARDS, get: async () => null, list: async () => ({ keys: [], list_complete: true }) } };
  assert.deepEqual(await (await call(blind, 'DELETE', '/_api/card/t')).json(), { handle: 't', deleted: false });
  assert.notEqual(env.CARDS._m.get(genKey('t')), before, 'a DELETE that saw nothing skipped the new generation');
  held.release();
  assert.equal((await pending).status, 409);
  const res = await page(env, '/t');
  assert.notEqual(res.status, 200, 'the save admitted in the ended lifetime is live after convergence');
  assert.ok(!(await res.text()).includes('late words'));
});

test('🔴 codex r3#1 a DELETE that sees only a legacy body beside a later generation still ends it', async () => {
  // A legacy handle, deleted and created again (generation G). Another location still caches the bare
  // pre-r3 body and misses card:t:G, gone:t and the listing. The bare body is never SERVED outside
  // generation 0, but it is evidence a card was here: the answer says so, and the lifetime ends.
  const env = envWith({ t: CARD });
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  const G = env.CARDS._m.get(genKey('t'));
  const base = (await (await call(env, 'GET', '/_api/card/t')).json()).version;
  const held = holdPut(env, (k) => k === cardKey('t', G));
  const pending = call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'late words'), base_version: base });
  await held.started;
  const get = env.CARDS.get.bind(env.CARDS);
  const mixed = { ...env, CARDS: { ...env.CARDS,
    get: async (k) => (k === 't' ? CARD : k === cardKey('t', G) || k === goneKey('t') ? null : get(k)),
    list: async () => ({ keys: [], list_complete: true }) } };
  assert.deepEqual(await (await call(mixed, 'DELETE', '/_api/card/t')).json(), { handle: 't', deleted: true });
  assert.notEqual(env.CARDS._m.get(genKey('t')), G, 'the mixed view let DELETE skip the new generation');
  held.release();
  assert.equal((await pending).status, 409);
  const res = await page(env, '/t');
  assert.equal(res.status, 404, 'the save admitted in the ended lifetime is live after convergence');
  assert.ok(!(await res.text()).includes('late words'));
});

test('🔴 codex r3#2 a binding the listings miss is still ended (r8): the former domain never serves the next owner', async () => {
  const env = envWith({ t: CARD });
  await bindVanity(env, 't', 'former.example');
  // CONTROL: bound, the domain serves the card and the canonical address 301s there.
  assert.equal((await host(env, 'former.example', '/')).status, 200);
  assert.equal((await page(env, '/t')).status, 301);
  // a location whose listings do not show the bindings yet (r5: DELETE finds them by listing)
  const list = env.CARDS.list.bind(env.CARDS);
  const stale = { ...env, CARDS: { ...env.CARDS, list: async (o) => (o.prefix.startsWith('vanity') ? { keys: [], list_complete: true } : list(o)) } };
  assert.deepEqual(await (await call(stale, 'DELETE', '/_api/card/t')).json(), { handle: 't', deleted: true });
  // r5–r7 found the hosts by those listings and left all three keys; the hosts now come from CardLifetime
  assert.equal(env.CARDS._m.get(vanityKey('former.example')), undefined, 'the end never reached the host the listings missed');
  assert.equal(env.CARDS._m.get(vanityBindKey('t', '0', 'former.example')), undefined, "the ended lifetime's binding key stayed");
  assert.equal(env.CARDS._m.get(vanityOfKey('t', '0')), undefined);
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  for (const path of ['/', '/t', '/index.md', '/t.md']) {
    const res = await host(env, 'former.example', path);
    assert.equal(res.status, 404, `former.example${path}`);
    assert.ok(!(await res.text()).includes('Next owner'), `former.example${path} served the next owner`);
  }
  const canon = await page(env, '/t');
  assert.equal(canon.status, 200, "the next owner's canonical address 301s to the former owner's domain");
  assert.ok((await canon.text()).includes('Next owner'));
});

test('🔴 a binding is honoured only in its own lifetime — keyed by generation; pre-generation bindings are generation 0', async () => {
  const env = await reborn(NEXT);
  const G = env.CARDS._m.get(genKey('t')), DEAD = 'd'.repeat(24);
  // pre-generation (a pointer and a bare inverse): generation 0's, so inert once the handle has a later one
  env.CARDS._m.set(vanityKey('old.example'), 't');
  env.CARDS._m.set('vanityof:t', 'old.example');
  assert.equal((await host(env, 'old.example', '/')).status, 404, 'a pre-generation binding outlived generation 0');
  assert.equal((await page(env, '/t')).status, 200, 'a pre-generation inverse binding 301d a later lifetime');
  // an ended generation's binding: inert
  env.CARDS._m.set(vanityBindKey('t', DEAD, 'old.example'), 't');
  env.CARDS._m.set(vanityOfKey('t', DEAD), 'old.example');
  assert.equal((await host(env, 'old.example', '/')).status, 404);
  assert.equal((await page(env, '/t')).status, 200);
  // CONTROL: bindVanity writes the current generation's keys and then the pointer, and is honoured
  // (r9: accepted by the host's object, then its redirect published by the handle's)
  assert.deepEqual(await bindVanity(env, 't', 'new.example'), { handle: 't', host: 'new.example', gen: G, accepted: true, redirect: 'published' });
  assert.equal(env.CARDS._m.get(vanityBindKey('t', G, 'new.example')), 't');
  assert.equal(env.CARDS._m.get(vanityOfKey('t', G)), 'new.example');
  assert.equal(env.CARDS._m.get(vanityKey('new.example')), 't');
  const res = await host(env, 'new.example', '/');
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes('Next owner'));
  assert.equal((await page(env, '/t')).headers.get('location'), 'https://new.example/');
  // a forward-only binding (no redirect) writes no inverse; the rotation retires it like any other
  await bindVanity(env, 't', 'side.example', { redirect: false });
  assert.equal(env.CARDS._m.get(vanityOfKey('t', G)), 'new.example', 'a forward-only binding wrote an inverse');
  assert.equal((await host(env, 'side.example', '/')).status, 200);
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  for (const h of ['side.example', 'new.example']) assert.equal((await host(env, h, '/')).status, 404, `${h}'s binding outlived its lifetime`);
  assert.equal((await page(env, '/t')).status, 200);
  assert.equal([...env.CARDS._m.keys()].filter((k) => k.startsWith('vanitybind:') || k.startsWith('vanityof:')).length, 0,
    "DELETE left the ended lifetime's binding keys");
});

test('🔴 a preview in a later lifetime renders, and one held mid-put across the delete is never shown', async () => {
  // API-made, not hand-seeded (codex r2 finding 6): the stamp is what is under test, so it is the
  // API's own stamp. A later lifetime, because generation 0 is also what an absent stamp means.
  const env = await reborn();
  const live = await previewIdOf(env, 't');
  assert.equal((await page(env, `/_preview/${live}`)).status, 200, 'a preview of the live lifetime did not render');
  const held = holdPut(env, (k) => k.startsWith(previewKey('')));
  const pending = call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) });
  const parked = await held.started;
  await call(env, 'DELETE', '/_api/card/t');
  // tile#399 r2: a 409 now removes its draft; that removal fails here, so the stamp alone must hold
  const del = env.CARDS.delete.bind(env.CARDS);
  env.CARDS.delete = async (k) => { if (k === parked) throw new Error('KV delete failed'); return del(k); };
  held.release();
  assert.equal((await pending).status, 409);
  env.CARDS.delete = del;
  assert.ok(env.CARDS._m.has(parked), 'CONTROL: the late preview did land (its TTL removes it)');
  assert.equal((await page(env, '/' + parked.replace(':', '/'))).status, 404);
});

test("🔴 the renderer reads only the current generation's keys — seeded directly, no API involved", async () => {
  const DEAD = 'a'.repeat(24), NOW = 'b'.repeat(24), ID = 'c'.repeat(32);
  const env = envWith({ [cardKey('t', DEAD)]: CARD, 'gen:t': NOW, [previewKey(ID)]: CARD });
  env.CARDS._meta.set(previewKey(ID), { handle: 't', gen: DEAD });
  assert.equal((await page(env, '/t')).status, 404);
  assert.equal((await page(env, '/t.md')).status, 404);
  assert.equal((await page(env, `/_preview/${ID}`)).status, 404);
  env.CARDS._m.set(goneKey('t'), JSON.stringify({ deleted_at: new Date().toISOString() }));
  assert.equal((await page(env, '/t')).status, 404, 'the gone marker changed the public answer (tile-lab#51 r2)');
  // a pre-r3 bare body is generation 0's — never read once the handle has been deleted
  env.CARDS._m.set('t', CARD);
  assert.equal((await page(env, '/t')).status, 404, 'a legacy body was served in a later lifetime');
  // CONTROL: the current generation's body and preview serve
  env.CARDS._m.set(cardKey('t', NOW), CARD);
  env.CARDS._meta.set(previewKey(ID), { handle: 't', gen: NOW });
  assert.equal((await page(env, '/t')).status, 200);
  assert.equal((await page(env, `/_preview/${ID}`)).status, 200);
  // stops: a dead lifetime's is inert, a legacy one is too, the current one stops
  env.CARDS._m.set(stopKey('t', DEAD), '{}');
  env.CARDS._m.set('stop:t', '{}');
  assert.equal((await page(env, '/t')).status, 200, 'a stop from another lifetime stopped this one');
  env.CARDS._m.set(stopKey('t', NOW), '{}');
  assert.equal((await page(env, '/t')).status, 404);
});

test("migration: a pre-r3 body and stop are generation 0's, and the new key wins once written", async () => {
  const env = envWith({ t: CARD, 'stop:t': '{}' });
  assert.equal((await page(env, '/t')).status, 404, 'a legacy stop no longer stops');
  await call(env, 'DELETE', '/_api/card/t/stop');
  assert.equal((await page(env, '/t')).status, 200, 'a legacy body is not served');
  const v = (await (await call(env, 'GET', '/_api/card/t')).json()).version;
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT, base_version: v })).status, 200);
  assert.ok(env.CARDS._m.get(cardKey('t', '0')).includes('Next owner'), 'the first save did not write the new shape');
  assert.equal(env.CARDS._m.has(genKey('t')), false, 'a save wrote gen:');
  assert.ok((await (await page(env, '/t')).text()).includes('Next owner'), 'the legacy body shadowed the new one');
});

test('only DELETE writes gen: — a create, an update and an asset write never do', async () => {
  const env = envWith({});
  const puts = [];
  const put = env.CARDS.put.bind(env.CARDS);
  env.CARDS.put = async (k, v, opts) => { puts.push(k); return put(k, v, opts); };
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  const v = (await (await call(env, 'GET', '/_api/card/t')).json()).version;
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT, base_version: v })).status, 200);
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: GIF, mime: 'image/gif' })).status, 200);
  assert.deepEqual([...new Set(puts)], [cardKey('t', '0')]);
  await call(env, 'DELETE', '/_api/card/t');
  const g1 = env.CARDS._m.get(genKey('t'));
  assert.match(g1, /^[0-9a-f]{24}$/);
  puts.length = 0;
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  assert.deepEqual(puts, [cardKey('t', g1)], 'the create in a later lifetime wrote elsewhere');
  assert.equal(env.CARDS._m.get(genKey('t')), g1);
  await call(env, 'DELETE', '/_api/card/t');
  assert.notEqual(env.CARDS._m.get(genKey('t')), g1);
});

// ── bindings across lifetimes (codex r4, reef#2618 r5) ───────────────────────────────────────────
//
// Ported from the r4 review's rulers (binding-races.mjs, pinning-probe.mjs). The reviewer's barriers
// held one named key; these hold BEFORE EVERY store call in turn, so they assume nothing about which
// keys the code uses, and a pause the code could move into is still covered. Judged on public responses.

const OWNER = 'owner.example';
/**
 * A view of `store` that stops before its n-th call (0-based; any method), counting from the call
 * after the first one `after(method, key)` matches when given. `started` resolves naming the held call.
 */
const holdAt = (store, n, { after, armed } = {}) => {
  const started = deferred(), release = deferred();
  let i = after || armed ? -Infinity : 0;
  const wrap = (method) => async (...a) => {
    const k = typeof a[0] === 'string' ? a[0] : JSON.stringify(a[0]);
    if (i++ === n) { started.resolve(`${method} ${k}`); await release.promise; }
    if (after && i < 0 && after(method, k)) i = 0;
    return store[method](...a);
  };
  const view = {};
  for (const m of ['get', 'getWithMetadata', 'put', 'delete', 'list']) view[m] = wrap(m);
  // `armed`: counting starts at `arm()` instead (r8: a step another object takes, not a call on this store)
  return { store: view, started: started.promise, release: () => release.resolve(), arm: () => { i = 0; } };
};
/** the held call, or null when `pending` finished without reaching it */
const heldOrDone = (held, pending) => Promise.race([held.started, pending.then(() => null)]);

/**
 * holdAt for a bind: a bind's last store calls are made by HostBindings, on the env's own store, so
 * the hold goes ON that store rather than on a view of it. Counts every call from now; the n-th waits
 * for release and the store is put back as it was, so nothing after it is counted or held.
 */
const holdIn = (stores, n) => {
  const started = deferred(), release = deferred(), own = [];
  const methods = ['get', 'getWithMetadata', 'put', 'delete', 'list'];
  for (const [label, store] of stores) {
    const saved = {};
    for (const m of methods) if (store[m]) saved[m] = store[m];
    own.push([store, saved]);
  }
  const restore = () => { for (const [store, saved] of own) Object.assign(store, saved); };
  let i = 0;
  for (const [[label, store], [, saved]] of stores.map((s, j) => [s, own[j]])) {
    for (const m of Object.keys(saved)) store[m] = async (...a) => {
      if (i++ === n) { restore(); started.resolve(`${label}${m} ${typeof a[0] === 'string' ? a[0] : JSON.stringify(a[0])}`); await release.promise; }
      return saved[m].apply(store, a);
    };
  }
  return { started: started.promise, release: () => release.resolve(), restore };
};
/** the stores a bind of `handle` to OWNER touches: KV, the host object's own storage (labelled
 *  `object `) and, since r8, the handle's CardLifetime storage (labelled `lifetime `) */
const bindStores = (env, handle) => [['', env.CARDS], ['object ', env.HOST_BINDINGS.storageOf(OWNER)],
  ['lifetime ', env.CARD_LIFETIMES.storageOf(handle)]];
const settledWithin = (p, ms) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);

/**
 * The cross-lifetime rebind (codex r4#1, r5): bind `stale` held before its n-th store call (n < 0: not
 * held, the sequential control), DELETE `stale`, create `fresh`, bind `fresh` to the same host, release.
 *
 * 🔴 The one change from the reviewers' rulers: held INSIDE HostBindings, `fresh`'s bind cannot finish
 * until the release — that wait is the fix (one writer per host), so the rulers' control "`fresh`
 * serves before the release" becomes "`fresh`'s bind is still waiting". Held before the object, the
 * rulers' order runs as written. → { where, inside, staleResult, freshResult } or null past the last call.
 */
async function rebindRace(env, n, stale, fresh) {
  const held = n < 0 ? null : holdIn(bindStores(env, stale), n);
  const staleBind = bindVanity(env, stale, OWNER);
  const where = held ? await heldOrDone(held, staleBind) : (await staleBind, null);
  if (held && where === null) return null;
  const inside = env.HOST_BINDINGS.busy(OWNER) > 0 || env.CARD_LIFETIMES.busy(stale) > 0;
  // r7: a DELETE that has to end `stale` on OWNER queues behind the held request inside the object,
  // so it finishes only after the release; `fresh` exists only after the DELETE, as in the rulers.
  const deleting = call(env, 'DELETE', `/_api/card/${stale}`);
  const waited = !(await settledWithin(deleting, 50));
  if (waited) {
    assert.ok(inside, `held at ${where}: the DELETE waited on a hold outside the object`);
    held.release();
  }
  assert.equal((await deleting).status, 200);
  assert.equal((await call(env, 'PUT', `/_api/card/${fresh}`, { markdown: NEXT })).status, 200);
  const freshBind = bindVanity(env, fresh, OWNER);
  if (waited) {
    await freshBind;
  } else if (inside) {
    assert.equal(await settledWithin(freshBind, 50), false, `held at ${where}: "${fresh}"'s bind went through while "${stale}"'s was in flight inside the object — two writers for one host`);
  } else {
    await freshBind;
    assert.equal((await host(env, OWNER, '/')).status, 200, `CONTROL (held at ${where}): the replacement binding serves`);
  }
  held?.release();
  const [staleResult, freshResult] = await Promise.all([staleBind, freshBind]);
  assert.ok(!freshResult.stale_generation, `held at ${where}: the replacement's own bind was refused`);
  return { where, inside, waited, staleResult, freshResult };
}
/** after a rebind race: the domain serves `fresh`'s card, and `fresh`'s canonical address 301s there */
async function assertServesFresh(env, fresh, where) {
  for (const read of ['after', 'repeat']) {
    const res = await host(env, OWNER, '/');
    assert.equal(res.status, 200, `held at ${where} (${read}): the ended lifetime's bind undid the replacement binding`);
    const text = await res.text();
    assert.ok(text.includes('Next owner'), `held at ${where} (${read})`);
    assert.ok(!text.includes('Tester'), `held at ${where} (${read}): the former card is served`);
  }
  const canon = await page(env, `/${fresh}`);
  assert.equal(canon.status, 301, `held at ${where}`);
  assert.equal(canon.headers.get('location'), `https://${OWNER}/`, `held at ${where}: the canonical address lost its redirect`);
}

test("🔴 codex r4#1 a bind admitted in an ended lifetime, held before ANY of its store calls, never undoes the next lifetime's binding", async () => {
  const seen = [];
  for (let n = 0; ; n++) {
    const env = envWith({ t: CARD });
    const race = await rebindRace(env, n, 't', 't');
    if (race === null) break;
    seen.push(race);
    await assertServesFresh(env, 't', race.where);
  }
  assert.ok(seen.length >= 4, `CONTROL: the bind was held at only ${seen.length} positions`);
  assert.ok(seen.some((r) => r.inside) && seen.some((r) => !r.inside), 'CONTROL: held both before and inside HostBindings');
});

test('🔴 codex r5 a bind from a deleted handle, held at ANY store call, never undoes another handle\'s binding of the domain (60 rows)', async () => {
  // R/cross-handle-probe.mjs: generation 0 / a later generation, for each handle independently, × the
  // sequential control and every store call after admission. r5 failed the four final-pointer holds.
  // Every row runs and every failing row is named (one failure must not hide the other three).
  const failures = [];
  let rows = 0, pointerHolds = 0;
  for (const oldReborn of [false, true]) for (const newReborn of [false, true]) for (let n = -1; ; n++) {
    const env = envWith({ a: CARD });
    if (oldReborn) { await call(env, 'DELETE', '/_api/card/a'); await call(env, 'PUT', '/_api/card/a', { markdown: CARD }); }
    if (newReborn) await call(env, 'DELETE', '/_api/card/b');
    const race = await rebindRace(env, n, 'a', 'b');
    if (race === null) break;
    rows++;
    const where = `${race.where} [a ${oldReborn ? 'reborn' : 'gen 0'}, b ${newReborn ? 'reborn' : 'gen 0'}]`;
    const isPointer = !!race.where?.startsWith(`put ${vanityKey(OWNER)}`);
    if (isPointer) pointerHolds++;
    try {
      await assertServesFresh(env, 'b', where);
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'b', `${where}: the pointer`);
      if (isPointer) assert.ok(race.inside, `${where}: the pointer was written outside HostBindings`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  // r9: 4 generation pairs × (the control + 14 store calls: admit get/put, gen:, register get/put in
  // CardLifetime's storage, vanitybind:, point get/put, the pointer, point's cache-written put, then —
  // only once accepted (rule A) — confirm get/put, vanityof:, confirm's cache-written put). r8 had 10
  // (44 rows: vanityof: was written before /point), r7 had 8 (36 rows), r5/r6 had 5 (20 rows).
  // r10 adds the adoptions: every pair's first /point reads the legacy pointer once (+1), and a's
  // generation-0 lifetime adopts its bare inverse at /register (bare get, the gen-0 key put, its
  // cache-written put: +3). So 2 × 19 + 2 × 16 = 70. tile#304 r3: a CardLifetime first reads what it
  // owes KV before it answers (wake: `life`, the card record, the language map — reads only), and a's
  // generation-0 object starts inside this bind (+3 in those two pairs): 2 × 22 + 2 × 16 = 76.
  assert.equal(rows, 76);
  assert.equal(pointerHolds, 4, 'CONTROL: the final pointer put was held in all four generation pairs');
});

test("🔴 codex r6 a bind admitted in an ended lifetime never overwrites a later binding, even where the object's KV view of gen: is cached (8 rows)", async () => {
  // R/cached-generation-probe.mjs: generation 0 / a later generation for a and b independently, × a
  // fresh object-side view (the control) and one where HostBindings' location serves gen:a from a cache
  // warmed by a's first bind (a cached miss in generation 0) — within KV's contract. r6 failed the four
  // cached rows 200 → 404 → 404 after convergence. Every row runs; every failing row is named.
  const failures = [];
  let rows = 0;
  for (const oldReborn of [false, true]) for (const newReborn of [false, true]) for (const cached of [false, true]) {
    const env = envWith({ a: CARD });
    const cache = new Map();
    const objectStore = {
      async get(k) {
        if (cached && k === genKey('a')) { if (!cache.has(k)) cache.set(k, await env.CARDS.get(k)); return cache.get(k); }
        return env.CARDS.get(k);
      },
      getWithMetadata: (...a) => env.CARDS.getWithMetadata(...a),
      put: (...a) => env.CARDS.put(...a), delete: (...a) => env.CARDS.delete(...a), list: (...a) => env.CARDS.list(...a),
    };
    env.HOST_BINDINGS = hostBindingsNs(env, { ...env, CARDS: objectStore });
    if (oldReborn) { await call(env, 'DELETE', '/_api/card/a'); await call(env, 'PUT', '/_api/card/a', { markdown: CARD }); }
    if (newReborn) await call(env, 'DELETE', '/_api/card/b');
    await bindVanity(env, 'a', OWNER); // warms the object's view of gen:a
    const admitted = (await env.CARDS.get(genKey('a'))) || '0';
    const started = deferred(), release = deferred();
    // held at the caller's last write before /point. r9: that is the binding key — the inverse is now
    // written after acceptance, by CardLifetime (rule A), so the probe's original hold never fires
    const caller = { ...env, CARDS: { ...objectStore, get: (k) => env.CARDS.get(k), async put(k, v, o) {
      if (k === vanityBindKey('a', admitted, OWNER)) { started.resolve(); await release.promise; }
      return env.CARDS.put(k, v, o);
    } } };
    const stale = bindVanity(caller, 'a', OWNER);
    await started.promise;
    assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200);
    assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: NEXT })).status, 200);
    const freshResult = await bindVanity(env, 'b', OWNER);
    const where = `[a ${oldReborn ? 'reborn' : 'gen 0'}, b ${newReborn ? 'reborn' : 'gen 0'}, ${cached ? 'cached' : 'fresh'} gen:a at the object]`;
    rows++;
    try {
      assert.ok(!freshResult.stale_generation, `${where}: b's own bind was refused`);
      assert.equal((await host(env, OWNER, '/')).status, 200, `${where} CONTROL: b serves before the release`);
      release.resolve();
      const staleResult = await stale;
      assert.equal((await host(env, OWNER, '/')).status, 200, `${where} (before convergence): the ended lifetime's bind undid b's binding`);
      cache.clear(); // every view converges
      await assertServesFresh(env, 'b', `${where} (converged)`);
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'b', `${where}: the pointer`);
      assert.ok(staleResult.stale_generation, `${where}: the ended lifetime's bind reported success`);
    } catch (e) { release.resolve(); failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 8);
});

/** a view of env's KV whose `gen:<handle>` read answers `gen` (a location that cached it), all else current */
const cachedGenView = (env, handle, gen) => ({ ...env, CARDS: {
  get: (k) => (k === genKey(handle) ? Promise.resolve(gen) : env.CARDS.get(k)),
  getWithMetadata: (...a) => env.CARDS.getWithMetadata(...a),
  put: (...a) => env.CARDS.put(...a), delete: (...a) => env.CARDS.delete(...a), list: (...a) => env.CARDS.list(...a),
} });

test('🔴 r7 a bind admitted AFTER the DELETE where gen: is still cached is refused by the end the object was told — order alone would let it through', async () => {
  for (const oldReborn of [false, true]) {
    const env = envWith({ a: CARD });
    if (oldReborn) { await call(env, 'DELETE', '/_api/card/a'); await call(env, 'PUT', '/_api/card/a', { markdown: CARD }); }
    await bindVanity(env, 'a', OWNER);
    const before = await env.CARDS.get(genKey('a'));
    assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200);
    assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: NEXT })).status, 200);
    await bindVanity(env, 'b', OWNER);
    const where = `[a ${oldReborn ? 'reborn' : 'gen 0'}] late admission`;
    assert.equal((await host(env, OWNER, '/')).status, 200, `${where} CONTROL: b serves`);
    // admitted after b's bind (a later ticket), at a location still serving a's pre-DELETE gen:
    const late = await bindVanity(cachedGenView(env, 'a', before), 'a', OWNER);
    await assertServesFresh(env, 'b', where);
    assert.ok(late.stale_generation, `${where}: the ended lifetime's bind reported success`);
  }
});

test("🔴 codex r7 a DELETE whose binding listings have not caught up still ends every bound host: a later bind of the ended lifetime never takes the domain (8 rows)", async () => {
  // R/discovery-probe.mjs: generation 0 / a later generation for a × DELETE's `vanitybind:a:` and
  // `vanityof:a:` listings fresh (the control) / not caught up × redirect off/on. r7 found its hosts by
  // those listings: the four missing-listing rows sent no end, and a's late bind (a newer ticket than
  // b's, from a location still caching a's pre-DELETE gen:) took the domain, 200 → 404 → 404 after
  // convergence while /b 301'd into it. Every row runs; every failing row is named.
  const failures = [];
  let rows = 0;
  for (const oldReborn of [false, true]) for (const missing of [false, true]) for (const redirect of [false, true]) {
    const env = envWith({ a: CARD });
    if (oldReborn) { assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200); assert.equal((await call(env, 'PUT', '/_api/card/a', { markdown: CARD })).status, 200); }
    const before = await env.CARDS.get(genKey('a'));
    await bindVanity(env, 'a', OWNER, { redirect });
    const where = `[a ${oldReborn ? 'reborn' : 'gen 0'}, ${missing ? 'missing' : 'fresh'} listings, redirect:${redirect}]`;
    rows++;
    try {
      assert.equal((await host(env, OWNER, '/')).status, 200, `${where} CONTROL: a serves on its domain`);
      // only the two binding prefix listings lag; every other DELETE read is fresh
      const list = env.CARDS.list.bind(env.CARDS);
      const lagging = { ...env, CARDS: { ...env.CARDS, list: async (o) =>
        (missing && ['vanitybind:a:', 'vanityof:a:'].includes(o.prefix) ? { keys: [], list_complete: true } : list(o)) } };
      assert.equal((await call(lagging, 'DELETE', '/_api/card/a')).status, 200, `${where}: DELETE`);
      // r8: every bound host was told, not every LISTED one — and the late bind below is refused by
      // CardLifetime anyway, so this is the assertion that sees which hosts DELETE reached
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, `${where}: DELETE did not end a host a was bound to`);
      assert.equal(env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').owner, null, `${where}: the host object still names a`);
      assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: NEXT })).status, 200);
      await bindVanity(env, 'b', OWNER);
      assert.equal((await host(env, OWNER, '/')).status, 200, `${where} CONTROL: b serves`);
      // admitted after b's bind (a later ticket), at a location still serving a's pre-DELETE gen:
      const late = await bindVanity(cachedGenView(env, 'a', before), 'a', OWNER, { redirect });
      await assertServesFresh(env, 'b', where);
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'b', `${where}: the pointer`);
      assert.ok(late.stale_generation, `${where}: the ended lifetime's bind reported success`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 8);
});

test('🔴 r8 an end its host does not acknowledge fails the DELETE with the lifetime already ended: KV and the card are untouched, no bind of it registers, and a retry delivers the owed end', async () => {
  const env = await reborn();
  await bindVanity(env, 't', OWNER);
  const gen = await env.CARDS.get(genKey('t'));
  const ns = env.HOST_BINDINGS;
  env.HOST_BINDINGS = { ...ns, get: (id) => ({ fetch: (url, init) =>
    new URL(url).pathname === '/end' ? Promise.resolve(new Response('unavailable', { status: 503 })) : ns.get(id).fetch(url, init) }) };
  const res = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'delete_failed');
  assert.equal(await env.CARDS.get(genKey('t')), gen, 'the gen: cache was written before every end was acknowledged');
  assert.equal(env.CARDS._m.get(vanityBindKey('t', gen, OWNER)), 't', 'the cleanup ran before every end was acknowledged');
  assert.equal((await host(env, OWNER, '/')).status, 200, 'a DELETE that failed took the card off its domain');
  assert.equal((await page(env, '/t')).headers.get('location'), `https://${OWNER}/`);
  // the lifetime did end in its object: a bind of it (KV still names it) is refused before any write
  env.HOST_BINDINGS = ns;
  const late = await bindVanity(env, 't', 'other.example');
  assert.ok(late.stale_generation, 'a bind of a lifetime CardLifetime ended registered');
  assert.equal(env.CARDS._m.get(vanityKey('other.example')), undefined);
  // CONTROL: the host answers again → the retry delivers the owed end, clears the pointer, and rotates
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.notEqual(await env.CARDS.get(genKey('t')), gen);
  assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, 'the retry did not deliver the end the first DELETE owed');
  assert.equal(env.CARDS._m.get(vanityBindKey('t', gen, OWNER)), undefined);
  assert.equal((await host(env, OWNER, '/')).status, 404);
  assert.deepEqual(env.CARD_LIFETIMES.storageOf('t')._m.get('life').pending, {}, 'an end is still owed after it was delivered');
});

test('HostBindings prunes an ended entry only once it is older than the ticket TTL, and never by count', async () => {
  const storage = doStorage(), o = new HostBindings({ storage }, { CARDS: fakeKv({}) });
  const post = async (op, body) => (await o.fetch(new Request(`https://host-bindings.example/${op}`, { method: 'POST', body: JSON.stringify({ host: OWNER, ...body }) }))).json();
  const ended = () => Object.keys(storage._m.get('host').ended);
  const realNow = Date.now;
  try {
    let now = 1_000_000;
    Date.now = () => now;
    assert.equal(ENDED_KEEP_MS, TICKET_TTL_MS);
    await post('end', { handle: 'old', gens: ['g'] });
    const { ticket } = await post('admit', { handle: 'old' });
    assert.ok((await post('point', { handle: 'old', gen: 'g', ticket })).stale_generation, 'CONTROL: an ended lifetime is refused');
    now += ENDED_KEEP_MS - 1;
    await post('end', { handle: 'x', gens: ['1'] });
    assert.deepEqual(ended().sort(), ['old:g', 'x:1'], 'an entry younger than the ticket TTL was dropped');
    now += 1;
    await post('end', { handle: 'x', gens: ['2'] });
    assert.deepEqual(ended().sort(), ['x:1', 'x:2']);
    // r7 capped the set at 512 and dropped the oldest; a cap can drop an entry a live ticket needs
    for (let i = 0; i < 600; i++) await post('end', { handle: `h${i}`, gens: ['g'] });
    assert.equal(ended().length, 602, 'an entry inside the TTL was dropped by count');
  } finally { Date.now = realNow; }
});

test('🔴 r8 a bind paused before its pointer write, across its DELETE and a long wait, never lands: a ticket expires, and an ended entry outlives every live ticket', async () => {
  // A bind of a admitted and registered (so the DELETE ends a on OWNER), then paused before its /point
  // for `pause`. Half the TTL: the ticket is live, so the ended entry must still be there. Past the TTL:
  // the entry may be gone, so the ticket must be refused on its own. Either alone leaves a hole.
  const realNow = Date.now;
  try {
    for (const pause of [TICKET_TTL_MS / 2, TICKET_TTL_MS + 1000]) {
      let now = 5_000_000;
      Date.now = () => now;
      const env = envWith({ a: CARD });
      const ns = env.HOST_BINDINGS, started = deferred(), release = deferred();
      env.HOST_BINDINGS = { ...ns, get: (id) => ({ async fetch(url, init) {
        if (new URL(url).pathname === '/point' && JSON.parse(init.body).handle === 'a') { started.resolve(); await release.promise; }
        return ns.get(id).fetch(url, init);
      } }) };
      const paused = bindVanity(env, 'a', OWNER);
      await started.promise;
      assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200);
      now += pause;
      release.resolve();
      const result = await paused;
      const where = `paused ${pause} ms`;
      assert.ok(result.conflict, `${where}: the ended lifetime's bind reported success`);
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, `${where}: the ended lifetime's bind took the domain`);
      assert.equal(ns.storageOf(OWNER)._m.get('host').owner, null, `${where}: the object's owner`);
    }
  } finally { Date.now = realNow; }
});

test('🔴 r8 a bind registers its host BEFORE it writes anything: a DELETE that runs while the registration is in flight leaves no pointer behind', async () => {
  // Held just before /register reaches the handle's object. The DELETE ends a there first, so the
  // registration is refused and nothing is written; a bind that pointed first and registered after
  // would leave the pointer of a lifetime whose DELETE never knew the host.
  for (const oldReborn of [false, true]) {
    const env = envWith({ a: CARD });
    if (oldReborn) { await call(env, 'DELETE', '/_api/card/a'); await call(env, 'PUT', '/_api/card/a', { markdown: CARD }); }
    const lives = env.CARD_LIFETIMES, started = deferred(), release = deferred();
    env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
      if (new URL(url).pathname === '/register') { started.resolve(); await release.promise; }
      return lives.get(id).fetch(url, init);
    } }) };
    const bind = bindVanity(env, 'a', OWNER);
    const where = `[a ${oldReborn ? 'reborn' : 'gen 0'}]`;
    const reached = await Promise.race([started.promise.then(() => true), bind.then(() => false)]);
    assert.ok(reached, `${where} CONTROL: the bind reached /register`);
    env.CARD_LIFETIMES = lives;
    assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200);
    release.resolve();
    const result = await bind;
    assert.ok(result.stale_generation, `${where}: a bind registered after its lifetime ended reported success`);
    assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, `${where}: a pointer the DELETE never knew about survived it`);
    assert.equal(env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').owner, null, `${where}: the object's owner`);
  }
});

test('🔴 no HostBindings, no binding: the pointer is never written from outside its one writer', async () => {
  const env = envWith({ t: CARD });
  delete env.HOST_BINDINGS;
  await assert.rejects(bindVanity(env, 't', OWNER), /HOST_BINDINGS is not bound/);
  assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined);
  assert.equal((await host(env, OWNER, '/')).status, 404);
  // CONTROL: the same bind with the object serves
  env.HOST_BINDINGS = hostBindingsNs(env);
  await bindVanity(env, 't', OWNER);
  assert.equal((await host(env, OWNER, '/')).status, 200);
});

test('🔴 r8 no CardLifetime, no lifetime change: DELETE answers 503 and touches nothing, and no bind is made', async () => {
  const env = envWith({ t: CARD });
  const lives = env.CARD_LIFETIMES;
  delete env.CARD_LIFETIMES;
  const before = new Map(env.CARDS._m);
  const res = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'delete_failed');
  // r15: the marker follows /end (the fence comes before every write), so not even it is new
  assert.deepEqual(new Map(env.CARDS._m), before, 'a DELETE whose /end never answered wrote a key');
  assert.equal((await page(env, '/t')).status, 200, 'a DELETE without its lifetime authority took the card down');
  await assert.rejects(bindVanity(env, 't', OWNER), /CARD_LIFETIMES is not bound/);
  assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined);
  // CONTROL: bound again, the same DELETE goes through
  env.CARD_LIFETIMES = lives;
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.equal((await page(env, '/t')).status, 404);
});

test("🔴 codex r4#2 a DELETE held before ANY store call after its rotation leaves the next lifetime's binding and preview alone", async () => {
  let positions = 0;
  for (let n = 0; ; n++) {
    const env = envWith({ t: CARD });
    await bindVanity(env, 't', OWNER);
    // r8: the rotation and its `gen:` put are CardLifetime's; the DELETE's own calls after it start
    // once its /settle has answered
    const held = holdAt(env.CARDS, n, { armed: true });
    const lives = env.CARD_LIFETIMES;
    const deleting = { ...env, CARDS: held.store, CARD_LIFETIMES: { ...lives, get: (id) => ({ async fetch(url, init) {
      const res = await lives.get(id).fetch(url, init);
      if (new URL(url).pathname === '/settle') held.arm();
      return res;
    } }) } };
    const pending = call(deleting, 'DELETE', '/_api/card/t');
    const where = await heldOrDone(held, pending);
    if (where === null) break;
    positions++;
    assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
    await bindVanity(env, 't', OWNER);
    const preview = (await (await call(env, 'POST', '/_api/preview', { handle: 't', markdown: NEXT })).json()).url;
    assert.equal((await host(env, OWNER, '/')).status, 200, `CONTROL (held at ${where}): the new binding serves`);
    assert.equal((await worker.fetch(new Request(preview), env)).status, 200, `CONTROL (held at ${where}): the new preview renders`);
    held.release();
    assert.equal((await (await pending).json()).deleted, true);
    const res = await host(env, OWNER, '/');
    assert.equal(res.status, 200, `held at ${where}: DELETE's cleanup removed the next lifetime's binding`);
    assert.ok((await res.text()).includes('Next owner'), `held at ${where}`);
    assert.equal((await page(env, '/t')).headers.get('location'), `https://${OWNER}/`, `held at ${where}: the canonical address lost its redirect`);
    assert.equal((await worker.fetch(new Request(preview), env)).status, 200, `held at ${where}: DELETE's cleanup removed the next lifetime's preview`);
  }
  assert.ok(positions >= 3, `CONTROL: the DELETE was held at only ${positions} positions after its rotation`);
});

test("🔴 codex r4#3 a former domain's generation read held across delete + reuse never serves the next owner", async () => {
  const env = envWith({ t: CARD, 'vanity:former.example': 't', 'vanityof:t': 'former.example' });
  // the renderer's first read of gen:t answers what it read BEFORE the DELETE, after the next owner exists
  const get = env.CARDS.get.bind(env.CARDS), started = deferred(), release = deferred();
  let first = true;
  const reader = { ...env, CARDS: { ...env.CARDS, async get(k) {
    if (first && k === genKey('t')) { first = false; const snapshot = await get(k); started.resolve(); await release.promise; return snapshot; }
    return get(k);
  } } };
  const request = host(reader, 'former.example', '/');
  await started.promise;
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  release.resolve();
  const res = await request;
  assert.ok(!(await res.text()).includes('Next owner'), 'the binding was judged by one generation and the body read from another');
  assert.equal(res.status, 404);
});

// ── publish after accept; the durable owner is the truth (codex r8, reef#2618 r9) ─────────────────

const B_CARD = CARD.replace('Tester', 'Next owner');

test('🔴 codex r8#1 a refused bind publishes nothing: the canonical address keeps the binding that was accepted (4 rows)', async () => {
  // R/refused-bind.mjs: a serves at a.example; a's bind of b.example passes registration and is held
  // before /point; then the ticket expires (to b's domain / to an empty one) or b binds b.example again
  // (superseded); release. r8 wrote `vanityof:a:0 = b.example` in that gap, so /a 301'd to b's content
  // or to a 404 while a.example still served a. The reviewer held the inverse put; r9 no longer makes it
  // there, so the hold is on the binding key, the write that still sits between register and /point.
  const failures = [];
  let rows = 0;
  const realNow = Date.now;
  for (const mode of ['control', 'expired', 'expired-empty', 'superseded']) {
    const env = envWith({ a: CARD, b: B_CARD });
    await bindVanity(env, 'a', 'a.example');
    if (mode !== 'expired-empty') await bindVanity(env, 'b', 'b.example');
    const started = deferred(), release = deferred(), put = env.CARDS.put.bind(env.CARDS);
    let once = true;
    env.CARDS.put = async (k, v, o) => {
      if (once && k === vanityBindKey('a', '0', 'b.example')) { once = false; started.resolve(); await release.promise; }
      return put(k, v, o);
    };
    const pending = bindVanity(env, 'a', 'b.example');
    await started.promise;
    if (mode.startsWith('expired')) Date.now = () => realNow() + TICKET_TTL_MS + 1000;
    if (mode === 'superseded') await bindVanity(env, 'b', 'b.example');
    release.resolve();
    let result;
    try { result = await pending; } finally { Date.now = realNow; }
    rows++;
    const where = `[${mode}]`;
    try {
      const canonA = await page(env, '/a'), canonB = await page(env, '/b');
      const dest = await host(env, 'b.example', '/'), destText = await dest.text();
      if (mode === 'control') {
        assert.ok(!result.conflict, `${where} CONTROL: the bind was accepted`);
        assert.equal(env.CARDS._m.get(vanityKey('b.example')), 'a', `${where} CONTROL: the pointer`);
        assert.equal(canonA.headers.get('location'), 'https://b.example/', `${where} CONTROL: an accepted bind publishes its redirect`);
        assert.ok(destText.includes('Tester'), `${where} CONTROL: b.example serves a`);
        // rule B: b lost b.example, so b's canonical address is its own page again, not a 301 into a's
        assert.equal(canonB.status, 200, `${where}: the handle that lost the host still 301s to it`);
      } else {
        assert.ok(result[mode === 'superseded' ? 'superseded' : 'expired'], `${where}: the bind was not refused`);
        assert.equal(canonA.status, 301, where);
        assert.equal(canonA.headers.get('location'), 'https://a.example/', `${where}: a refused bind replaced the canonical redirect`);
        assert.notEqual(env.CARDS._m.get(vanityOfKey('a', '0')), 'b.example', `${where}: a refused bind published its inverse`);
        const own = await host(env, 'a.example', '/');
        assert.equal(own.status, 200, `${where}: a's accepted binding`);
        assert.ok((await own.text()).includes('Tester'), where);
        if (mode === 'expired-empty') {
          assert.equal(env.CARDS._m.get(vanityKey('b.example')), undefined, `${where}: the pointer`);
          assert.equal(dest.status, 404, where);
        } else {
          assert.equal(env.CARDS._m.get(vanityKey('b.example')), 'b', `${where}: the pointer`);
          assert.ok(destText.includes('Next owner'), `${where}: b.example serves b`);
          assert.equal(canonB.headers.get('location'), 'https://b.example/', `${where}: b's own redirect`);
        }
      }
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 4);
});

test('🔴 codex r8#2 a pointer put that fails after acceptance: the bind IS accepted, the object reconciles KV to its owner, and the handle that lost the host stops redirecting to it', async () => {
  // R/failed-point.mjs: b serves on OWNER; a binds OWNER (redirect:false) and the object's KV pointer
  // put is rejected once. r8 answered 500 while the durable owner already named a, so a later DELETE of
  // a cleared the pointer b was still being served under, and /b 301'd into the 404 for good. r9 rule B:
  // the owner write IS the acceptance, the KV put is write-through, and a failure leaves the cache
  // pending for the object to reconcile (its alarm, or the next request it gets). b lost the host the
  // moment a was accepted, so b's inverse is cleared through b's CardLifetime: /b serves b's own page.
  // Rows: the control; the failure reconciled by the alarm before the DELETE; the failure reconciled by
  // the DELETE's own /end (no alarm has fired).
  const failures = [];
  let rows = 0;
  for (const mode of ['control', 'alarm', 'delete']) {
    const env = envWith({ a: CARD, b: B_CARD });
    await bindVanity(env, 'b', OWNER);
    const put = env.CARDS.put.bind(env.CARDS);
    let once = mode !== 'control';
    env.CARDS.put = async (k, v, o) => {
      if (once && k === vanityKey(OWNER)) { once = false; throw new Error('injected pointer put failure'); }
      return put(k, v, o);
    };
    let result = null, error = null;
    try { result = await bindVanity(env, 'a', OWNER, { redirect: false }); } catch (e) { error = e.message; }
    rows++;
    const where = `[${mode}]`;
    try {
      assert.equal(error, null, `${where}: an accepted bind reported failure`);
      assert.ok(result && !result.conflict, `${where}: the bind was refused`);
      assert.equal(env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').owner.handle, 'a', `${where}: the durable owner`);
      if (mode === 'control') {
        assert.equal(result.cache, undefined, `${where} CONTROL: a written cache reported pending`);
        assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'a', `${where} CONTROL: the pointer`);
      } else {
        assert.equal(result.cache, 'pending', `${where}: the failed write-through was not reported`);
        // the cache is behind (never ahead), and the object has scheduled its own retry
        assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'b', `${where}: the cache`);
        assert.ok(env.HOST_BINDINGS.storageOf(OWNER)._alarm != null, `${where}: no retry was scheduled`);
      }
      if (mode === 'alarm') await env.HOST_BINDINGS.alarm(OWNER);
      if (mode !== 'delete') {
        assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'a', `${where}: KV was not reconciled to the owner`);
        const res = await host(env, OWNER, '/');
        assert.equal(res.status, 200, where);
        assert.ok((await res.text()).includes('Tester'), `${where}: a read of the host does not serve its owner`);
      }
      // b lost the host when a was accepted: its canonical address no longer 301s there
      const canonB = await page(env, '/b');
      assert.equal(canonB.status, 200, `${where}: /b still 301s to the host b lost (${canonB.headers.get('location')})`);
      assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200, where);
      assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, `${where}: the ended owner's pointer survived`);
      assert.equal((await host(env, OWNER, '/')).status, 404, where);
      assert.equal((await page(env, '/b')).status, 200, `${where}: /b 301s to a domain that serves nothing`);
      assert.ok((await (await page(env, '/b')).text()).includes('Next owner'), `${where}: /b serves b's card`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 3);
});

test('🔴 r9 a reader that misses the pointer in KV asks the host\'s object, once: an accepted bind whose write-through failed still serves, and the read reconciles KV', async () => {
  const env = envWith({ a: CARD });
  const put = env.CARDS.put.bind(env.CARDS);
  let once = true;
  env.CARDS.put = async (k, v, o) => {
    if (once && k === vanityKey(OWNER)) { once = false; throw new Error('injected pointer put failure'); }
    return put(k, v, o);
  };
  const result = await bindVanity(env, 'a', OWNER);
  assert.equal(result.cache, 'pending');
  assert.equal(env.CARDS._m.get(vanityKey(OWNER)), undefined, 'CONTROL: the pointer put failed');
  const ns = env.HOST_BINDINGS, asked = [];
  env.HOST_BINDINGS = { ...ns, get: (id) => ({ fetch: (url, init) => { asked.push(`${id.name} ${new URL(url).pathname}`); return ns.get(id).fetch(url, init); } }) };
  const res = await host(env, OWNER, '/');
  assert.equal(res.status, 200, 'an accepted binding 404s while its KV pointer is missing');
  assert.ok((await res.text()).includes('Tester'));
  assert.deepEqual(asked, [`${OWNER} /owner`], 'the miss is answered by one call to the host\'s object');
  assert.equal(env.CARDS._m.get(vanityKey(OWNER)), 'a', 'the object did not reconcile KV on that call');
  // a hit costs no object call
  asked.length = 0;
  assert.equal((await host(env, OWNER, '/')).status, 200);
  assert.deepEqual(asked, []);
  // CONTROL: an unbound creator domain is still 404 after its one call, and writes nothing; our own
  // hosts never ask
  assert.equal((await host(env, 'nobody.example', '/')).status, 404);
  assert.deepEqual(asked, ['nobody.example /owner']);
  assert.equal(env.CARDS._m.has(vanityKey('nobody.example')), false);
  assert.equal(ns.storageOf('nobody.example')._m.size, 0, 'a read of an unbound host stored state');
  asked.length = 0;
  assert.equal((await page(env, '/a')).status, 301);
  assert.deepEqual(asked, []);
});

test('🔴 r9 an accepted bind\'s late redirect never clobbers a newer accepted host, and never points the card at a host it has lost', async () => {
  // rule A's ordering: CardLifetime publishes the inverse only for the newest-registered accepted bind
  // of the lifetime, and only if the host was not taken from the handle after that bind's ticket.
  for (const later of ['own', 'taken']) {
    const env = envWith({ a: CARD, b: B_CARD });
    const lives = env.CARD_LIFETIMES, started = deferred(), release = deferred();
    let once = true;
    env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
      if (once && id.name === 'a' && new URL(url).pathname === '/confirm') { once = false; started.resolve(); await release.promise; }
      return lives.get(id).fetch(url, init);
    } }) };
    const held = bindVanity(env, 'a', 'x.example'); // accepted, its /confirm held
    await started.promise;
    env.CARD_LIFETIMES = lives;
    const where = `[${later}]`;
    if (later === 'own') {
      // a binds y.example after it, start to finish; then x's late confirm arrives
      assert.equal((await bindVanity(env, 'a', 'y.example')).redirect, 'published');
      release.resolve();
      assert.equal((await held).redirect, 'not_published', `${where}: the older bind's redirect was published`);
      assert.equal((await page(env, '/a')).headers.get('location'), 'https://y.example/', `${where}: a late confirm clobbered the newer host`);
      assert.equal((await host(env, 'x.example', '/')).status, 200, `${where} CONTROL: x stays bound (forward)`);
    } else {
      // b takes x.example from a; then a's late confirm arrives
      await bindVanity(env, 'b', 'x.example');
      release.resolve();
      assert.equal((await held).redirect, 'not_published', `${where}: the redirect to a lost host was published`);
      const canon = await page(env, '/a');
      assert.equal(canon.status, 200, `${where}: /a 301s to a host that serves b (${canon.headers.get('location')})`);
      assert.ok((await (await host(env, 'x.example', '/')).text()).includes('Next owner'), `${where} CONTROL: x serves b`);
      // CONTROL: a takes it back with a fresh bind, and its redirect is published again
      assert.equal((await bindVanity(env, 'a', 'x.example')).redirect, 'published');
      assert.equal((await page(env, '/a')).headers.get('location'), 'https://x.example/');
      assert.equal((await page(env, '/b')).status, 200, `${where}: b kept a redirect to the host it lost`);
    }
  }
});

test('🔴 codex r9 a legacy inverse is part of the lifetime: the handle that loses the host stops redirecting, whether it rebound it or never touched it (3 rows)', async () => {
  // R/legacy-loss.mjs: b owns OWNER from before generations (`vanity:<host>` = b, bare `vanityof:b`).
  // a binds OWNER (redirect:false), then a is DELETEd. r9 cleared only `vanityof:b:0` on the loss and
  // the reader fell back to the bare key, so /b 301'd to a's content and then to a 404 for good.
  // Rows: the new-format control; b rebound OWNER through bindVanity first; b never touched it (the
  // host's object has no durable owner, so it adopts b from its pointer before replacing it).
  const failures = [];
  let rows = 0;
  for (const mode of ['new-control', 'legacy-rebound', 'legacy-untouched']) {
    const legacy = mode.startsWith('legacy') ? { [vanityKey(OWNER)]: 'b', 'vanityof:b': OWNER } : {};
    const env = envWith({ a: CARD, b: B_CARD, ...legacy });
    rows++;
    const where = `[${mode}]`;
    try {
      if (mode !== 'legacy-untouched') await bindVanity(env, 'b', OWNER);
      const before = await page(env, '/b');
      assert.equal(before.headers.get('location'), `https://${OWNER}/`, `${where} CONTROL: /b redirects to its domain`);
      assert.ok((await (await host(env, OWNER, '/')).text()).includes('Next owner'), `${where} CONTROL: the domain serves b`);
      const taken = await bindVanity(env, 'a', OWNER, { redirect: false });
      assert.equal(taken.accepted, true, `${where}: a's bind was not accepted`);
      // each check below records its own failure, so a red row shows the whole path, not its first step
      const check = (fn) => { try { fn(); } catch (e) { failures.push(e.message); } };
      const afterTake = await page(env, '/b');
      check(() => assert.equal(afterTake.status, 200, `${where}: after the take /b ${afterTake.status} → ${afterTake.headers.get('location')}`));
      // rule 1: losing the host cleared every inverse that named it, the bare one included
      check(() => assert.equal(env.CARDS._m.get('vanityof:b'), undefined, `${where}: the bare legacy inverse survived the loss`));
      assert.equal((await call(env, 'DELETE', '/_api/card/a')).status, 200, where);
      const canon = await page(env, '/b'), canonText = await canon.text(), domain = await host(env, OWNER, '/');
      check(() => assert.equal(canon.status, 200, `${where}: after a's DELETE /b ${canon.status} → ${canon.headers.get('location')} (domain ${domain.status})`));
      check(() => assert.ok(canonText.includes('Next owner'), `${where}: /b serves b's card`));
      check(() => assert.equal(domain.status, 404, `${where}: the domain`));
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 3);
});

test('🔴 r10 an authoritative "none" is not a missing key: once the lifetime has written its inverse, the bare legacy key is never asked', async () => {
  // a legacy owner loses its host while the bare key's delete fails: the generation-scoped tombstone
  // (empty value) already says "no address", so /b serves its page; the object retries the delete.
  const env = envWith({ a: CARD, b: B_CARD, [vanityKey(OWNER)]: 'b', 'vanityof:b': OWNER });
  const del = env.CARDS.delete.bind(env.CARDS);
  let once = true;
  env.CARDS.delete = async (k) => {
    if (once && k === 'vanityof:b') { once = false; throw new Error('injected bare-inverse delete failure'); }
    return del(k);
  };
  assert.equal((await bindVanity(env, 'a', OWNER, { redirect: false })).accepted, true);
  assert.equal(env.CARDS._m.get('vanityof:b'), OWNER, 'CONTROL: the injected delete failure took effect');
  assert.equal(env.CARDS._m.get(vanityOfKey('b', '0')), '', 'the loss wrote no tombstone');
  const canon = await page(env, '/b');
  assert.equal(canon.status, 200, `a cleared inverse fell back to the bare key: /b ${canon.status} → ${canon.headers.get('location')}`);
  await env.CARD_LIFETIMES.alarm('b');
  assert.equal(env.CARDS._m.get('vanityof:b'), undefined, 'the object did not retry the bare delete');

  // the reader rule, seeded directly: a present gen-0 key is the whole answer, empty means none; the
  // bare key is read only when no lifetime has written one
  const seeded = (rows) => envWith({ b: B_CARD, [vanityKey(OWNER)]: 'b', 'vanityof:b': OWNER, ...rows });
  assert.equal((await page(seeded({ [vanityOfKey('b', '0')]: '' }), '/b')).status, 200, 'a tombstone was read as missing');
  assert.equal((await page(seeded({ [vanityOfKey('b', '0')]: 'other.example' }), '/b')).headers.get('location'), 'https://other.example/');
  assert.equal((await page(seeded({}), '/b')).headers.get('location'), `https://${OWNER}/`, 'CONTROL: no lifetime record, the legacy redirect stands');
});

test('r10 a legacy owner that binds another host without a redirect keeps its legacy redirect (its lifetime adopts the bare inverse)', async () => {
  const env = envWith({ b: B_CARD, [vanityKey(OWNER)]: 'b', 'vanityof:b': OWNER });
  assert.equal((await bindVanity(env, 'b', 'second.example', { redirect: false })).accepted, true);
  assert.equal(env.CARDS._m.get(vanityOfKey('b', '0')), OWNER, 'the lifetime did not adopt the bare inverse');
  assert.equal((await page(env, '/b')).headers.get('location'), `https://${OWNER}/`, 'a redirect:false bind dropped the legacy redirect');
  assert.equal((await host(env, 'second.example', '/')).status, 200, 'CONTROL: the new binding serves');
});

test('🔴 codex r10 a delayed /lost never clears a newer accepted rebind of the same host: a loss names the acceptance it ends (4 rows)', async () => {
  // R/late-loss.mjs: b binds OWNER; a takes it while b's /lost answers 503; b binds it back (published,
  // 301) while the notice still fails; then delivery returns and the host's alarm retries. r10's lost()
  // matched only the host, so the notice about a's OLDER take cleared b's newer inverse: /b 301 → 200
  // while the domain still served b. Rows: generation 0 and a recreated lifetime, each with the notice
  // failing (the regression) and delivered at once (the control).
  const failures = [];
  let rows = 0;
  for (const reborn of [false, true]) for (const fail of [false, true]) {
    const env = envWith({ a: CARD, b: B_CARD });
    const where = `[${reborn ? 'reborn' : 'gen0'}${fail ? ', /lost failing' : ', control'}]`;
    rows++;
    try {
      if (reborn) {
        assert.equal((await call(env, 'DELETE', '/_api/card/b')).status, 200, where);
        assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: B_CARD })).status, 200, where);
      }
      const lives = env.CARD_LIFETIMES;
      let blocked = fail, refused = 0;
      env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
        if (blocked && id.name === 'b' && new URL(url).pathname === '/lost') { refused++; return new Response('unavailable', { status: 503 }); }
        return lives.get(id).fetch(url, init);
      } }) };
      await bindVanity(env, 'b', OWNER);
      await bindVanity(env, 'a', OWNER);
      const rebound = await bindVanity(env, 'b', OWNER);
      assert.equal(rebound.redirect, 'published', `${where}: the rebind was not published`);
      assert.equal((await page(env, '/b')).status, 301, `${where} CONTROL: /b redirects after the rebind`);
      assert.equal(refused > 0, fail, `${where} CONTROL: the injected /lost failure took effect`);
      blocked = false;
      await env.HOST_BINDINGS.alarm(OWNER);
      assert.deepEqual(env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').losers, [], `${where} CONTROL: the retried notices were delivered`);
      const after = await page(env, '/b');
      assert.equal(after.status, 301, `${where}: a delayed loss cleared the newer rebind: /b ${after.status} → ${after.headers.get('location')}`);
      assert.equal(after.headers.get('location'), `https://${OWNER}/`, where);
      assert.ok((await (await host(env, OWNER, '/')).text()).includes('Next owner'), `${where} CONTROL: the domain serves b`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 4);
});

test('🔴 r11 the loss rule at its boundary: a loss carrying the ticket of the acceptance that wrote the inverse is stale, the next ticket clears it', async () => {
  // A /lost carries the ticket of the acceptance that DISPLACED the loser; the inverse keeps the ticket
  // of the acceptance that wrote it, and is cleared only if that ticket < the loss's. Sent to b's object
  // directly, with the accepted ticket read from the host's object (its `landed`), not from b's state.
  for (const delta of [0, 1]) {
    const env = envWith({ b: B_CARD });
    assert.equal((await bindVanity(env, 'b', OWNER)).redirect, 'published');
    const accepted = env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').landed;
    const res = await env.CARD_LIFETIMES.get({ name: 'b' }).fetch('https://card-lifetime.example/lost', {
      method: 'POST', body: JSON.stringify({ handle: 'b', gen: '0', host: OWNER, ticket: accepted + delta }),
    });
    assert.equal(res.status, 200, `[+${delta}] the loss was not acknowledged`);
    const canon = await page(env, '/b');
    if (delta === 0) assert.equal(canon.status, 301, '[+0] a loss about the acceptance that wrote the inverse cleared it');
    else assert.equal(canon.status, 200, `[+1] a later loss left the inverse: /b → ${canon.headers.get('location')}`);
  }
});

test('🔴 codex r11 a late same-owner registration never lowers the inverse\'s ticket: the older loss it would expose keeps the newer rebind (4 rows)', async () => {
  // R/late-register.mjs: b binds OWNER; a second bind of b takes ticket T2 and is held before its
  // /register; a takes OWNER with T3 while b's /lost answers 503; b binds it back with T4 (published,
  // 301). The held bind then registers (a NEWER order than T4's), /point accepts it as a same-owner
  // no-op, and r11's /confirm, which compared only orders, overwrote the inverse's T4 with T2 — so the
  // retried T3 loss cleared it: /b 301 → 200 while the domain still served b. Rows: generation 0 and a
  // recreated lifetime, each with the notice failing (the regression) and delivered at once (control).
  const failures = [];
  let rows = 0;
  for (const reborn of [false, true]) for (const fail of [false, true]) {
    const env = envWith({ a: CARD, b: B_CARD });
    const where = `[${reborn ? 'reborn' : 'gen0'}${fail ? ', /lost failing' : ', control'}]`;
    rows++;
    try {
      if (reborn) {
        assert.equal((await call(env, 'DELETE', '/_api/card/b')).status, 200, where);
        assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: B_CARD })).status, 200, where);
      }
      const lives = env.CARD_LIFETIMES, started = deferred(), release = deferred();
      let blocked = fail, hold = false, refused = 0;
      env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
        const op = new URL(url).pathname;
        if (hold && id.name === 'b' && op === '/register') { hold = false; started.resolve(); await release.promise; }
        if (blocked && id.name === 'b' && op === '/lost') { refused++; return new Response('unavailable', { status: 503 }); }
        return lives.get(id).fetch(url, init);
      } }) };
      const hostState = () => env.HOST_BINDINGS.storageOf(OWNER)._m.get('host');
      await bindVanity(env, 'b', OWNER);
      hold = true;
      const older = bindVanity(env, 'b', OWNER); // T2, held before its /register
      await started.promise;
      const t2 = hostState().seq;
      await bindVanity(env, 'a', OWNER); // T3
      const t3 = hostState().landed;
      const rebound = await bindVanity(env, 'b', OWNER); // T4
      const t4 = hostState().landed;
      assert.ok(t2 < t3 && t3 < t4, `${where} CONTROL: tickets T2 < T3 < T4 (${t2}, ${t3}, ${t4})`);
      assert.equal(rebound.redirect, 'published', `${where}: the rebind was not published`);
      assert.equal((await page(env, '/b')).status, 301, `${where} CONTROL: /b redirects after the rebind`);
      release.resolve();
      const late = await older;
      assert.equal(late.accepted, true, `${where} CONTROL: the late bind is a same-owner no-op`);
      // its host is b's and is the card's address, by the acceptance that owns it: that IS published
      assert.equal(late.redirect, 'published', `${where}: the late no-op of the host b owns reported ${late.redirect}`);
      const inverse = lives.storageOf('b')._m.get('life').inverse;
      // recorded, not thrown, so a red row also shows what the lowered ticket does to /b below
      if (inverse.ticket !== t4) failures.push(`${where}: the late registration lowered the inverse's ticket ${t4} → ${inverse.ticket}`);
      assert.equal(refused > 0, fail, `${where} CONTROL: the injected /lost failure took effect`);
      blocked = false;
      await env.HOST_BINDINGS.alarm(OWNER);
      assert.deepEqual(hostState().losers, [], `${where} CONTROL: the retried notices were delivered`);
      const after = await page(env, '/b');
      assert.equal(after.status, 301, `${where}: the older loss cleared the newer rebind: /b ${after.status} → ${after.headers.get('location')}`);
      assert.equal(after.headers.get('location'), `https://${OWNER}/`, where);
      assert.ok((await (await host(env, OWNER, '/')).text()).includes('Next owner'), `${where} CONTROL: the domain serves b`);
      // CONTROL: a genuinely later take still clears it
      await bindVanity(env, 'a', OWNER);
      assert.equal((await page(env, '/b')).status, 200, `${where} CONTROL: a later take left /b redirecting to a's domain`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 4);
});

test('🔴 r12 a same-owner no-op answers with the ticket that owns the host, never its own: an older bind confirming after a newer one whose confirm never ran writes the newer ticket', async () => {
  // As codex r11, but T4's /confirm fails (503: its binding stands, its redirect is not published), so
  // the inverse still holds T1 when the held T2 confirms. Had /point echoed T2, the inverse would be
  // written with T2 < T3, and the retried T3 loss would clear a redirect to a host b owns.
  const env = envWith({ a: CARD, b: B_CARD });
  const lives = env.CARD_LIFETIMES, started = deferred(), release = deferred();
  let blocked = true, hold = false, failConfirm = false;
  env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
    const op = new URL(url).pathname;
    if (hold && id.name === 'b' && op === '/register') { hold = false; started.resolve(); await release.promise; }
    if (blocked && id.name === 'b' && op === '/lost') return new Response('unavailable', { status: 503 });
    if (failConfirm && id.name === 'b' && op === '/confirm') { failConfirm = false; return new Response('unavailable', { status: 503 }); }
    return lives.get(id).fetch(url, init);
  } }) };
  const hostState = () => env.HOST_BINDINGS.storageOf(OWNER)._m.get('host');
  await bindVanity(env, 'b', OWNER); // T1
  hold = true;
  const older = bindVanity(env, 'b', OWNER); // T2, held before its /register
  await started.promise;
  await bindVanity(env, 'a', OWNER); // T3, b's notice failing
  failConfirm = true;
  await assert.rejects(bindVanity(env, 'b', OWNER), /confirming/, 'CONTROL: the injected /confirm failure took effect'); // T4
  const t4 = hostState().landed;
  assert.equal(hostState().owner.handle, 'b', 'CONTROL: T4 was accepted');
  release.resolve();
  const late = await older, failures = [];
  assert.equal(late.redirect, 'published', 'the late bind of the host b owns was not published');
  const written = lives.storageOf('b')._m.get('life').inverse.ticket;
  if (written !== t4) failures.push(`the no-op confirmed with a ticket that does not own the host: ${written}, owner's ${t4}`);
  blocked = false;
  await env.HOST_BINDINGS.alarm(OWNER);
  assert.deepEqual(hostState().losers, [], 'CONTROL: the retried notice was delivered');
  const after = await page(env, '/b');
  if (after.status !== 301) failures.push(`the older loss cleared the redirect to a host b owns: /b ${after.status} → ${after.headers.get('location')}`);
  assert.deepEqual(failures, []);
});

test('🔴 r12 between two hosts the registration order still decides: a later bind of another host is published even when its ticket ties the first host\'s (two objects, one clock reading)', async () => {
  // Tickets are max(seq + 1, now) of EACH host's own object, so two hosts bound within one millisecond
  // can issue the same ticket, and another host's clock can be behind. Ticket order is the inverse's
  // rule for one host only; with ticket order across hosts, the newer bind below would be refused.
  const realNow = Date.now, frozen = realNow();
  Date.now = () => frozen;
  try {
    const env = envWith({ b: B_CARD });
    assert.equal((await bindVanity(env, 'b', 'x.example')).redirect, 'published');
    const moved = await bindVanity(env, 'b', 'y.example');
    const tx = env.HOST_BINDINGS.storageOf('x.example')._m.get('host').landed, ty = env.HOST_BINDINGS.storageOf('y.example')._m.get('host').landed;
    assert.equal(tx, ty, 'CONTROL: the two hosts issued the same ticket');
    assert.equal(moved.redirect, 'published', 'the later bind of another host was refused on a ticket tie');
    assert.equal((await page(env, '/b')).headers.get('location'), 'https://y.example/', 'the card kept the older host');
  } finally { Date.now = realNow; }
});

test('🔴 r12 an accepted bind\'s late /confirm never lowers the inverse\'s ticket for the same host, whatever its registration order: the loss between them keeps the newer rebind', async () => {
  // Not a no-op this time: the older bind (T1) was ACCEPTED at /point, so the ticket it confirms with is
  // its own and right; only /confirm's ticket rule stands between it and the inverse. Order of events:
  // b-old admits T1 and is held before /register; a admits T2 and is held before /point; b-new admits
  // T3, registers FIRST (order 1) and is held before /point; b-old registers (order 2), points (accepted,
  // landed T1) and is held before /confirm; a points (accepted, landed T2; b's /lost answers 503); b-new
  // points (accepted, landed T3) and confirms; then b-old's /confirm arrives with the NEWER order and the
  // OLDER ticket. Order alone (r11) writes T1 over T3, and the retried T2 loss clears /b.
  const env = envWith({ a: CARD, b: B_CARD });
  const lives = env.CARD_LIFETIMES, ns = env.HOST_BINDINGS;
  const gate = () => ({ reached: deferred(), go: deferred() });
  const reg = gate(), aPoint = gate(), newPoint = gate(), oldConfirm = gate();
  let blocked = true, holdReg = true, holdA = true, holdNew = false, holdConfirm = true;
  env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
    const op = new URL(url).pathname;
    if (holdReg && id.name === 'b' && op === '/register') { holdReg = false; reg.reached.resolve(); await reg.go.promise; }
    if (holdConfirm && id.name === 'b' && op === '/confirm' && JSON.parse(init.body).order === 2) { holdConfirm = false; oldConfirm.reached.resolve(); await oldConfirm.go.promise; }
    if (blocked && id.name === 'b' && op === '/lost') return new Response('unavailable', { status: 503 });
    return lives.get(id).fetch(url, init);
  } }) };
  env.HOST_BINDINGS = { ...ns, get: (id) => ({ async fetch(url, init) {
    if (new URL(url).pathname === '/point') {
      const { handle } = JSON.parse(init.body);
      if (holdA && handle === 'a') { holdA = false; aPoint.reached.resolve(); await aPoint.go.promise; }
      if (holdNew && handle === 'b') { holdNew = false; newPoint.reached.resolve(); await newPoint.go.promise; }
    }
    return ns.get(id).fetch(url, init);
  } }) };
  const hostState = () => ns.storageOf(OWNER)._m.get('host');
  const older = bindVanity(env, 'b', OWNER); // T1
  await reg.reached.promise;
  const t1 = hostState().seq;
  const taker = bindVanity(env, 'a', OWNER); // T2
  await aPoint.reached.promise;
  holdNew = true;
  const newer = bindVanity(env, 'b', OWNER); // T3, order 1
  await newPoint.reached.promise;
  const t3 = hostState().seq;
  reg.go.resolve(); // b-old: order 2, accepted at T1
  await oldConfirm.reached.promise;
  assert.equal(hostState().landed, t1, 'CONTROL: the older bind was accepted with its own ticket');
  aPoint.go.resolve();
  assert.equal((await taker).accepted, true, 'CONTROL: a took the host');
  newPoint.go.resolve();
  assert.equal((await newer).redirect, 'published', 'the newest bind was not published');
  assert.equal(hostState().landed, t3, 'CONTROL: b owns the host with T3');
  const failures = [];
  oldConfirm.go.resolve();
  const late = await older;
  if (late.redirect !== 'not_published') failures.push(`the older acceptance's late redirect was published: ${late.redirect}`);
  const written = lives.storageOf('b')._m.get('life').inverse.ticket;
  if (written !== t3) failures.push(`the late /confirm lowered the inverse's ticket ${t3} → ${written}`);
  blocked = false;
  await ns.alarm(OWNER);
  assert.deepEqual(hostState().losers, [], 'CONTROL: the retried notices were delivered');
  const after = await page(env, '/b');
  if (after.status !== 301) failures.push(`the T2 loss cleared the newer rebind: /b ${after.status} → ${after.headers.get('location')}`);
  assert.ok((await (await host(env, OWNER, '/')).text()).includes('Next owner'), 'CONTROL: the domain serves b');
  assert.deepEqual(failures, []);
});

test('🔴 codex r12 a host published in between never discards the first host\'s ticket: an older acceptance of it stays unpublished, and the loss between them keeps a redirect (8 rows)', async () => {
  // R/cross-host-reset.mjs, four binds of b. b-old admits T1 at X and is held before /register; a admits
  // T2 at X and is held before /point; b-new admits T3 at X, registers (order 1) and is held before
  // /point; [Y] b → Y registers (order 2), is accepted and held before /confirm. b-old then registers
  // (order 3, or 2 without Y), is accepted at X with T1 and held before /confirm; a takes X with T2 (b's
  // /lost answers 503 in the failing rows); b-new takes X back with T3 and is published (301 → X); Y's
  // confirm wins on order (301 → Y). b-old's /confirm arrives last: r12 compared tickets only while the
  // inverse named X, so with Y in between it wrote X/T1, and the retried T2 loss cleared it: /b 301 →
  // 200 while both domains served b. Rows: generation 0 / recreated × loss failing / delivered × with /
  // without the Y bind; the six rows that are not (failing, Y) are controls.
  const Y = 'second.example', failures = [];
  let rows = 0;
  for (const reborn of [false, true]) for (const fail of [false, true]) for (const cross of [false, true]) {
    const env = envWith({ a: CARD, b: B_CARD });
    const where = `[${reborn ? 'reborn' : 'gen0'}, ${fail ? '/lost failing' : 'delivered'}, ${cross ? 'Y in between' : 'X only'}]`;
    rows++;
    try {
      if (reborn) {
        assert.equal((await call(env, 'DELETE', '/_api/card/b')).status, 200, where);
        assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: B_CARD })).status, 200, where);
      }
      const lives = env.CARD_LIFETIMES, ns = env.HOST_BINDINGS;
      const gate = () => ({ reached: deferred(), go: deferred() });
      const reg = gate(), aPoint = gate(), newPoint = gate(), oldConfirm = gate(), yConfirm = gate();
      const oldOrder = cross ? 3 : 2;
      let blocked = fail, holdReg = true, holdA = true, holdNew = false, holdConfirm = true, refused = 0;
      env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
        const op = new URL(url).pathname, data = JSON.parse(init.body);
        if (holdReg && id.name === 'b' && op === '/register') { holdReg = false; reg.reached.resolve(); await reg.go.promise; }
        if (id.name === 'b' && op === '/confirm' && data.host === Y) { yConfirm.reached.resolve(); await yConfirm.go.promise; }
        if (holdConfirm && id.name === 'b' && op === '/confirm' && data.host === OWNER && data.order === oldOrder) { holdConfirm = false; oldConfirm.reached.resolve(); await oldConfirm.go.promise; }
        if (blocked && id.name === 'b' && op === '/lost') { refused++; return new Response('unavailable', { status: 503 }); }
        return lives.get(id).fetch(url, init);
      } }) };
      env.HOST_BINDINGS = { ...ns, get: (id) => ({ async fetch(url, init) {
        if (new URL(url).pathname === '/point' && id.name === OWNER) {
          const { handle } = JSON.parse(init.body);
          if (holdA && handle === 'a') { holdA = false; aPoint.reached.resolve(); await aPoint.go.promise; }
          if (holdNew && handle === 'b') { holdNew = false; newPoint.reached.resolve(); await newPoint.go.promise; }
        }
        return ns.get(id).fetch(url, init);
      } }) };
      const hostState = () => ns.storageOf(OWNER)._m.get('host');
      const inverse = () => structuredClone(lives.storageOf('b')._m.get('life').inverse);
      const older = bindVanity(env, 'b', OWNER); // T1
      await reg.reached.promise;
      const t1 = hostState().seq;
      const taker = bindVanity(env, 'a', OWNER); // T2
      await aPoint.reached.promise;
      const t2 = hostState().seq;
      holdNew = true;
      const newer = bindVanity(env, 'b', OWNER); // T3, order 1
      await newPoint.reached.promise;
      const t3 = hostState().seq;
      let other;
      if (cross) { other = bindVanity(env, 'b', Y); await yConfirm.reached.promise; } // order 2
      reg.go.resolve(); // b-old: order 3 (2 without Y), accepted at X with T1
      await oldConfirm.reached.promise;
      assert.equal(hostState().landed, t1, `${where} CONTROL: the older bind was accepted with its own ticket`);
      assert.ok(t1 < t2 && t2 < t3, `${where} CONTROL: tickets T1 < T2 < T3 (${t1}, ${t2}, ${t3})`);
      aPoint.go.resolve();
      assert.equal((await taker).accepted, true, `${where} CONTROL: a took X`);
      newPoint.go.resolve();
      assert.equal((await newer).redirect, 'published', `${where} CONTROL: b-new was published`);
      assert.equal(inverse().ticket, t3, `${where} CONTROL: the inverse holds X/T3`);
      assert.equal((await page(env, '/b')).headers.get('location'), `https://${OWNER}/`, `${where} CONTROL: /b → X`);
      if (cross) {
        yConfirm.go.resolve();
        assert.equal((await other).redirect, 'published', `${where} CONTROL: Y was published on order`);
        assert.equal((await page(env, '/b')).headers.get('location'), `https://${Y}/`, `${where} CONTROL: /b → Y`);
      }
      const before = inverse();
      oldConfirm.go.resolve();
      const late = await older;
      if (late.redirect !== 'not_published') failures.push(`${where}: the older acceptance's late redirect was published: ${late.redirect}`);
      const afterLate = inverse();
      if (afterLate.host !== before.host || afterLate.ticket !== before.ticket) failures.push(`${where}: the late /confirm rewrote the inverse ${before.host}/${before.ticket} → ${afterLate.host}/${afterLate.ticket}`);
      assert.equal(refused > 0, fail, `${where} CONTROL: the injected /lost failure took effect`);
      blocked = false;
      await ns.alarm(OWNER);
      assert.deepEqual(hostState().losers, [], `${where} CONTROL: the retried notices were delivered`);
      const after = await page(env, '/b'), want = `https://${cross ? Y : OWNER}/`;
      if (after.status !== 301 || after.headers.get('location') !== want) failures.push(`${where}: the T2 loss cleared the card's address: /b ${after.status} → ${after.headers.get('location')}`);
      assert.ok((await (await host(env, OWNER, '/')).text()).includes('Next owner'), `${where} CONTROL: X serves b`);
      if (cross) assert.ok((await (await host(env, Y, '/')).text()).includes('Next owner'), `${where} CONTROL: Y serves b`);
      assert.equal(lives.storageOf('b')._m.get('life').cache, 'written', `${where} CONTROL: the cache was written`);
      await lives.alarm('b');
      assert.equal((await page(env, '/b')).status, after.status, `${where} CONTROL: reconciliation keeps the result`);
    } catch (e) { failures.push(e.message); }
  }
  assert.deepEqual(failures, []);
  assert.equal(rows, 8);
});

test('r13 binding a host again after another host moves the card back: X\'s high water from the first bind never strands the card on Y', async () => {
  // X/T, then Y, then X again. The rebind is a fresh acceptance at X (a newer ticket than T, which is
  // highWater[X]), so it publishes on its ticket and its order. CONTROL for the per-host refusal.
  const env = envWith({ b: B_CARD }), Y = 'second.example';
  assert.equal((await bindVanity(env, 'b', OWNER)).redirect, 'published');
  const tx = env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').landed;
  assert.equal((await bindVanity(env, 'b', Y)).redirect, 'published');
  assert.equal((await page(env, '/b')).headers.get('location'), `https://${Y}/`, 'CONTROL: /b → Y');
  const back = await bindVanity(env, 'b', OWNER);
  assert.ok(env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').landed > tx, 'CONTROL: the rebind of X is a fresh acceptance');
  assert.equal(back.redirect, 'published', 'binding X again after Y was refused');
  assert.equal((await page(env, '/b')).headers.get('location'), `https://${OWNER}/`, 'the card stayed on Y');
});

test('🔴 r13 an acceptance refused on order still raises its host\'s high water: an older acceptance of that host with a newer order stays unpublished', async () => {
  // b-old admits T1 at X, held before /register; a admits T2 at X, held before /point; b-new admits T3,
  // registers (order 1), held before /point; b → Y registers (order 2) and is published. b-old registers
  // (order 3), is accepted with T1 and held before /confirm; a takes X with T2 (b's /lost 503); b-new
  // takes X back with T3, but its /confirm is refused: Y's order 2 is newer. b-old's /confirm then
  // carries the newest order and T1. Had only PUBLISHED tickets counted, X/T1 would be written and the
  // retried T2 loss would clear /b while Y serves b.
  const env = envWith({ a: CARD, b: B_CARD }), Y = 'second.example';
  const lives = env.CARD_LIFETIMES, ns = env.HOST_BINDINGS;
  const gate = () => ({ reached: deferred(), go: deferred() });
  const reg = gate(), aPoint = gate(), newPoint = gate(), oldConfirm = gate();
  let blocked = true, holdReg = true, holdA = true, holdNew = false, holdConfirm = true;
  env.CARD_LIFETIMES = { ...lives, get: (id) => ({ async fetch(url, init) {
    const op = new URL(url).pathname, data = JSON.parse(init.body);
    if (holdReg && id.name === 'b' && op === '/register') { holdReg = false; reg.reached.resolve(); await reg.go.promise; }
    if (holdConfirm && id.name === 'b' && op === '/confirm' && data.host === OWNER && data.order === 3) { holdConfirm = false; oldConfirm.reached.resolve(); await oldConfirm.go.promise; }
    if (blocked && id.name === 'b' && op === '/lost') return new Response('unavailable', { status: 503 });
    return lives.get(id).fetch(url, init);
  } }) };
  env.HOST_BINDINGS = { ...ns, get: (id) => ({ async fetch(url, init) {
    if (new URL(url).pathname === '/point' && id.name === OWNER) {
      const { handle } = JSON.parse(init.body);
      if (holdA && handle === 'a') { holdA = false; aPoint.reached.resolve(); await aPoint.go.promise; }
      if (holdNew && handle === 'b') { holdNew = false; newPoint.reached.resolve(); await newPoint.go.promise; }
    }
    return ns.get(id).fetch(url, init);
  } }) };
  const hostState = () => ns.storageOf(OWNER)._m.get('host');
  const life = () => lives.storageOf('b')._m.get('life');
  const older = bindVanity(env, 'b', OWNER); // T1
  await reg.reached.promise;
  const taker = bindVanity(env, 'a', OWNER); // T2
  await aPoint.reached.promise;
  holdNew = true;
  const newer = bindVanity(env, 'b', OWNER); // T3, order 1
  await newPoint.reached.promise;
  const t3 = hostState().seq;
  assert.equal((await bindVanity(env, 'b', Y)).redirect, 'published', 'CONTROL: Y published (order 2)');
  reg.go.resolve(); // b-old: order 3
  await oldConfirm.reached.promise;
  aPoint.go.resolve();
  assert.equal((await taker).accepted, true, 'CONTROL: a took X');
  newPoint.go.resolve();
  assert.equal((await newer).redirect, 'not_published', 'CONTROL: b-new was refused on order (Y is newer)');
  const failures = [];
  if (life().highWater?.[OWNER] !== t3) failures.push(`the acceptance refused on order did not raise X's high water: ${life().highWater?.[OWNER]}, T3 ${t3}`);
  oldConfirm.go.resolve();
  const late = await older;
  if (late.redirect !== 'not_published') failures.push(`the older acceptance's late redirect was published: ${late.redirect}`);
  blocked = false;
  await ns.alarm(OWNER);
  assert.deepEqual(hostState().losers, [], 'CONTROL: the retried notices were delivered');
  const after = await page(env, '/b');
  if (after.headers.get('location') !== `https://${Y}/`) failures.push(`the T2 loss cleared the card's address: /b ${after.status} → ${after.headers.get('location')}`);
  assert.deepEqual(failures, []);
});

test('🔴 r14 a loss of a host the inverse does not name never clears it, even when the loss ticket is newer: /b keeps its redirect to Y and the loss is still recorded', async () => {
  // codex r13: b → Y (ticket TY) published; b → X with redirect:false (TX1); a takes X (TX2). The /lost
  // for X carries TX2 > TY, so only the host comparison keeps it off Y's inverse. The clock steps one
  // millisecond per reading, so TY < TX1 < TX2 by construction, not by how fast this machine runs.
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => ++now;
  try {
    const env = envWith({ a: CARD, b: B_CARD }), Y = 'second.example';
    const life = () => env.CARD_LIFETIMES.storageOf('b')._m.get('life');
    assert.equal((await bindVanity(env, 'b', Y)).redirect, 'published', 'CONTROL: /b → Y');
    const ty = life().inverse.ticket;
    assert.equal((await bindVanity(env, 'b', OWNER, { redirect: false })).accepted, true, 'CONTROL: b holds X without a redirect');
    assert.equal(life().inverse.host, Y, 'CONTROL: the redirect:false bind left the inverse on Y');
    assert.equal((await bindVanity(env, 'a', OWNER)).accepted, true, 'CONTROL: a took X');
    const loss = env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').landed;
    assert.ok(loss > ty, `CONTROL: the X loss ticket ${loss} is newer than Y's ${ty}`);
    const after = await page(env, '/b');
    assert.equal(after.status, 301, `the loss of X cleared the inverse on Y: /b ${after.status}`);
    assert.equal(after.headers.get('location'), `https://${Y}/`);
    assert.equal(life().lost[OWNER], loss, 'the X loss was not recorded: a delayed X /confirm would be accepted');
  } finally { Date.now = realNow; }
});

test('r13 the per-host high water is bounded by the lifetime: one entry per host bound in it, and a DELETE empties it with the hosts', async () => {
  const env = envWith({ b: B_CARD }), hosts = ['h1.example', 'h2.example', 'h3.example'];
  for (let round = 0; round < 3; round++) for (const h of hosts) assert.equal((await bindVanity(env, 'b', h)).redirect, 'published');
  const life = () => env.CARD_LIFETIMES.storageOf('b')._m.get('life');
  assert.deepEqual(Object.keys(life().highWater).sort(), hosts, 'one entry per bound host, however many binds');
  assert.ok(Object.keys(life().highWater).every((h) => life().hosts.includes(h)), 'an entry for a host the lifetime does not hold');
  assert.equal((await call(env, 'DELETE', '/_api/card/b')).status, 200);
  assert.deepEqual(life().highWater, {}, 'the ended lifetime\'s high water outlived it');
  assert.equal((await call(env, 'PUT', '/_api/card/b', { markdown: B_CARD })).status, 200);
  assert.equal((await bindVanity(env, 'b', 'h1.example')).redirect, 'published', 'CONTROL: the next lifetime binds');
  assert.deepEqual(Object.keys(life().highWater), ['h1.example'], 'CONTROL: the next lifetime keeps its own');
});

test('🔴 r13 the equal ticket is refused once the inverse names another host: the acceptance X already had published does not take the card back from Y', async () => {
  // b → X (T, order 1) published, b → Y (order 2) published. A same-owner no-op of X registered later
  // (order 3) answers X's T, which is highWater[X]: an acceptance this lifetime already confirmed, and
  // one the newer Y replaced. It writes nothing. Sent straight to the object, as bindVanity would.
  const env = envWith({ b: B_CARD }), Y = 'second.example';
  assert.equal((await bindVanity(env, 'b', OWNER)).redirect, 'published');
  const tx = env.HOST_BINDINGS.storageOf(OWNER)._m.get('host').landed;
  assert.equal((await bindVanity(env, 'b', Y)).redirect, 'published');
  const lives = env.CARD_LIFETIMES, life = () => lives.storageOf('b')._m.get('life');
  const confirm = (body) => lives.get(lives.idFromName('b')).fetch('https://card-lifetime.example/confirm', { method: 'POST', body: JSON.stringify({ handle: 'b', gen: life().gen, ...body }) });
  const reg = await (await lives.get(lives.idFromName('b')).fetch('https://card-lifetime.example/register', { method: 'POST', body: JSON.stringify({ handle: 'b', host: OWNER, gen: life().gen }) })).json();
  assert.equal(reg.order, 3, 'CONTROL: a later registration');
  const res = await (await confirm({ host: OWNER, order: reg.order, ticket: tx })).json();
  assert.equal(res.published, false, `the equal ticket of X was published over Y: ${JSON.stringify(res)}`);
  assert.equal(life().inverse.host, Y, 'the inverse left Y');
  assert.equal((await page(env, '/b')).headers.get('location'), `https://${Y}/`);
});

test('🔴 r13 a lifetime stored before highWater existed takes its inverse\'s ticket as that host\'s high water: an older acceptance of it is refused', async () => {
  // r12 storage: inverse { host, order, ticket } and no highWater. Its inverse is an acceptance it
  // confirmed, so the load counts it; without that, the first older /confirm after the upgrade wins.
  const env = envWith({ b: B_CARD });
  assert.equal((await bindVanity(env, 'b', OWNER)).redirect, 'published');
  const lives = env.CARD_LIFETIMES, store = lives.storageOf('b')._m;
  const { highWater, ...r12 } = store.get('life');
  assert.ok(highWater, 'CONTROL: r13 stores highWater');
  store.set('life', structuredClone(r12));
  const tx = r12.inverse.ticket;
  const res = await (await lives.get(lives.idFromName('b')).fetch('https://card-lifetime.example/confirm', { method: 'POST',
    body: JSON.stringify({ handle: 'b', host: OWNER, gen: r12.gen, order: r12.inverse.order + 5, ticket: tx - 1 }) })).json();
  assert.equal(res.published, false, `an older acceptance overwrote an r12 inverse: ${JSON.stringify(res)}`);
  assert.equal(store.get('life').inverse.ticket, tx, 'the r12 inverse\'s ticket went down');
});

// ── the fenced asset delete (tile#209, reef#2600 door 3) ─────────────────────────────────────────
//
// A console delete of an unused picture names the version the site owner's editor READ. Between that
// read and the delete, another editor or agent may `put_asset` the same id — put_asset takes
// caller-chosen ids and replaces one — leaving it still unreferenced. An unfenced delete then removes
// the NEW bytes and nothing says so. The fenced route refuses when the card moved; and because KV has
// no compare-and-set, its check and its removal run in the handle's CardLifetime object, in one
// queue shared by every card write (put_asset, save_cards's base_version, both deletes), so no other
// write can land between the check and the removal.
//
// 🔴 Exact answers: reef's hosted delete_asset (reef PR #2683) reads `fence`, `conflict`,
// `referenced`, `deleted` and `checked_version` by name, and treats a 404/405 WITHOUT `fence` as
// "this Worker has no fenced route" (a refusal, never a fallback).

const AVATAR_OLD = 'T0xEIGJ5dGVz'; // "OLD bytes"
const AVATAR_NEW = 'TkVXIGJ5dGVz'; // "NEW bytes"
/** a card with one referenced picture (`pic`) and one unreferenced (`unused`), as CARD */
const fencedCall = (env, id, ifVersion, { handle = 't', method = 'DELETE' } = {}) => {
  const url = new URL(`https://card.example/_api/card/${handle}/asset/${encodeURIComponent(id)}/fenced`);
  const headers = { authorization: `Bearer ${TOKEN}` };
  if (ifVersion !== undefined) headers['if-version'] = ifVersion;
  return handleApi(new Request(url, { method, headers }), env, url);
};
const versionOf = async (env, handle = 't') => (await (await call(env, 'GET', `/_api/card/${handle}`)).json()).version;
const assetsOf = async (env, handle = 't') => parseCard(await bodyOf(env, handle)).assets;
/** an env whose card `t` has an unreferenced `unused` at OLD bytes, and the version the owner read */
const fencedFixture = async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_OLD, mime: 'image/png' })).status, 200);
  return { env, read: await versionOf(env) };
};
/** let every queued microtask and the fake objects' awaits run */
const settle = () => new Promise((r) => setTimeout(r, 20));
/** a held write that never starts fails the test by name instead of hanging the file (and cancelling every test after it) */
const started = (held, what) => Promise.race([held.started,
  new Promise((_, no) => setTimeout(() => no(new Error(`${what} never reached the store`)), 2000))]);

test('🔴 fenced: a same-id put_asset between the read and the delete → 409 conflict, nothing removed, the NEW bytes survive', async () => {
  const { env, read } = await fencedFixture();
  // the other editor replaces `unused` after the site owner's read
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const res = await fencedCall(env, 'unused', read);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.conflict, true);
  assert.equal(body.expected, read);
  assert.equal(body.current, await versionOf(env));
  assert.equal(body.fence, 'if-version');
  assert.equal(typeof body.why, 'string');
  assert.equal((await assetsOf(env)).unused?.b64, AVATAR_NEW, "the other editor's replacement was removed");
});

test('🔴 fenced: a put_asset IN FLIGHT when the delete arrives — the delete waits for it, then refuses; the NEW bytes survive', async () => {
  // put_asset is held inside its KV write (after its read, inside the object's write queue). The
  // fenced delete, sent with the version read before the put, must not read the card until the put
  // has landed: if it did, its check would pass against the old bytes and its removal would erase
  // the replacement.
  const { env, read } = await fencedFixture();
  const held = holdPut(env, (k) => k === cardKey('t', '0'));
  const putting = call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' });
  await started(held, 'the put_asset');
  let answered = false;
  const deleting = fencedCall(env, 'unused', read).then((r) => { answered = true; return r; });
  await settle();
  assert.equal(answered, false, 'the fenced delete answered while a write to the same card was in flight');
  held.release();
  assert.equal((await putting).status, 200);
  const res = await deleting;
  assert.equal(res.status, 409, 'the delete checked the version before the in-flight put landed');
  assert.equal((await res.json()).fence, 'if-version');
  assert.equal((await assetsOf(env)).unused?.b64, AVATAR_NEW);
});

test('🔴 fenced: a put_asset arriving while the delete is between its check and its removal waits — and lands after it', async () => {
  // The other order: the fenced delete has passed its check and is held inside its write. A put of
  // the same id arriving now must queue behind it, so the replacement is written AFTER the removal
  // (and survives), never computed from the card the delete is about to replace.
  const { env, read } = await fencedFixture();
  const held = holdPut(env, (k) => k === cardKey('t', '0'));
  const deleting = fencedCall(env, 'unused', read);
  await started(held, 'the fenced delete');
  let answered = false;
  const putting = call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })
    .then((r) => { answered = true; return r; });
  await settle();
  assert.equal(answered, false, 'put_asset answered while the fenced delete was between its check and its removal');
  held.release();
  const del = await deleting;
  assert.equal(del.status, 200);
  assert.equal((await putting).status, 200);
  assert.equal((await assetsOf(env)).unused?.b64, AVATAR_NEW, 'the replacement was lost to the delete');
});

test('🔴 fenced: an already-stale card (moved before the call, by any write) → 409, nothing removed', async () => {
  const { env, read } = await fencedFixture();
  const md = thinCard(await bodyOf(env)).replace('hello', 'edited elsewhere');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: md, base_version: read })).status, 200);
  const before = await bodyOf(env);
  const res = await fencedCall(env, 'unused', read);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ['conflict', 'current', 'expected', 'fence', 'why']);
  assert.equal(await bodyOf(env), before, 'a refused delete wrote');
});

test('🔴 fenced: If-Version missing or blank → 400 {error, fence}, nothing removed; CONTROL: the same call with it deletes', async () => {
  const { env, read } = await fencedFixture();
  for (const missing of [undefined, '', '   ']) {
    const res = await fencedCall(env, 'unused', missing);
    assert.equal(res.status, 400, `If-Version ${JSON.stringify(missing)}`);
    const body = await res.json();
    assert.equal(body.fence, 'if-version');
    assert.equal(typeof body.error, 'string');
    assert.ok('unused' in await assetsOf(env), 'a refused delete removed the asset');
  }
  const ok = await fencedCall(env, 'unused', read);
  assert.equal(ok.status, 200);
  assert.equal('unused' in await assetsOf(env), false);
});

test('🔴 fenced: still referenced → 409 {error, referenced, fence}; at the current version, so the reference is what refused it', async () => {
  const env = envWith({ t: CARD });
  const res = await fencedCall(env, 'pic', await versionOf(env));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.referenced, true);
  assert.equal(body.fence, 'if-version');
  assert.equal(typeof body.error, 'string');
  assert.equal(body.conflict, undefined, 'a reference refusal reported as a version conflict');
  assert.ok('pic' in await assetsOf(env));
});

test('fenced: no card, no asset → 404 carrying fence (so reef reads it as the Worker\'s answer, not "no such route")', async () => {
  const env = envWith({ t: CARD });
  const noCard = await fencedCall(env, 'unused', 'v1:0000000000000000', { handle: 'nobody' });
  assert.equal(noCard.status, 404);
  assert.equal((await noCard.json()).fence, 'if-version');
  const noAsset = await fencedCall(env, 'ghost', await versionOf(env));
  assert.equal(noAsset.status, 404);
  const body = await noAsset.json();
  assert.equal(body.fence, 'if-version');
  assert.match(body.error, /No asset "ghost"/);
});

test('fenced: nothing moved → 200 {handle, id, deleted, version, checked_version} — exactly those keys, and version is the card after', async () => {
  const { env, read } = await fencedFixture();
  const res = await fencedCall(env, 'unused', read);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ['checked_version', 'deleted', 'handle', 'id', 'version']);
  assert.deepEqual({ handle: body.handle, id: body.id, deleted: body.deleted, checked_version: body.checked_version },
    { handle: 't', id: 'unused', deleted: true, checked_version: read });
  assert.equal(body.version, await versionOf(env));
  assert.notEqual(body.version, read);
  assert.equal('unused' in await assetsOf(env), false);
});

test('fenced: only DELETE is a fenced route — PUT there is 405 with fence, and writes nothing', async () => {
  const { env } = await fencedFixture();
  const before = await bodyOf(env);
  const res = await fencedCall(env, 'unused', await versionOf(env), { method: 'PUT' });
  assert.equal(res.status, 405);
  assert.equal((await res.json()).fence, 'if-version');
  assert.equal(await bodyOf(env), before);
});

test('🔴 CONTROL — the old route is unchanged: no If-Version needed, no fence in its answers, and it still deletes a card that moved', async () => {
  const { env, read } = await fencedFixture();
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  assert.notEqual(await versionOf(env), read, 'CONTROL: the card moved');
  const res = await call(env, 'DELETE', '/_api/card/t/asset/unused');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ['deleted', 'handle', 'id', 'version']);
  assert.equal('unused' in await assetsOf(env), false, 'the unfenced delete took the replacement — the race the fence exists for');
  const ghost = await (await call(env, 'DELETE', '/_api/card/t/asset/ghost')).json();
  assert.equal(ghost.fence, undefined);
  const ref = await (await call(env, 'DELETE', '/_api/card/t/asset/pic')).json();
  assert.deepEqual(Object.keys(ref).sort(), ['error', 'referenced']);
});

test('🔴 save_cards\'s base_version is checked in the same queue: a save read before an in-flight put_asset is refused, and the picture survives', async () => {
  const env = envWith({ t: CARD });
  const read = await versionOf(env);
  const held = holdPut(env, (k) => k === cardKey('t', '0'));
  const putting = call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' });
  await started(held, 'the put_asset');
  // admitted against the card as it was (the Worker's own check passes: the put has not landed)
  const saving = call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'saved over'), base_version: read });
  await settle();
  held.release();
  assert.equal((await putting).status, 200);
  const res = await saving;
  assert.equal(res.status, 409, 'the save wrote a card assembled before the put landed');
  assert.equal((await res.json()).conflict, true);
  assert.equal((await assetsOf(env)).extra?.b64, AVATAR_NEW, 'the save erased the picture put while it was in flight');
});

test('🔴 two concurrent put_assets of different ids both survive (each reads the card the other wrote)', async () => {
  const env = envWith({ t: CARD });
  const held = holdPut(env, (k) => k === cardKey('t', '0'));
  const first = call(env, 'PUT', '/_api/card/t/asset/one', { base64: AVATAR_OLD, mime: 'image/png' });
  await started(held, 'the first put_asset');
  const second = call(env, 'PUT', '/_api/card/t/asset/two', { base64: AVATAR_NEW, mime: 'image/png' });
  await settle();
  held.release();
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);
  const assets = await assetsOf(env);
  assert.equal(assets.one?.b64, AVATAR_OLD, 'the second put was computed from the card before the first landed');
  assert.equal(assets.two?.b64, AVATAR_NEW);
});

// ── r2: the fence's truth is the object's own storage, never a KV read (tile#209 r2, codex r1 P1) ──
//
// KV is eventually consistent, even at the location that wrote it. Serializing the writes in the
// object did not make its KV READ current: a stale body passed the If-Version check, and the fence
// acknowledged deleting the replacement it exists to protect. So the object keeps the card itself
// (chunked, per generation) and every queued write reads, checks and writes THAT first; KV is written
// through from it, for the pages. These tests make the KV read lag and nothing else.

/**
 * every read of `key` answers `body` — the object's (and the Worker's) KV view is behind. `key` may
 * also be a function of the key read → the value this location still answers for it (null: a miss;
 * undefined: not lagged), so a test can lag `gen:<handle>` beside the body, and deletes (kvAsOfNow).
 */
const lagKv = (env, key, body) => {
  const lagged = typeof key === 'function' ? key : (k) => (k === key ? body : undefined);
  const get = env.CARDS.get.bind(env.CARDS);
  env.CARDS.get = async (k) => { const v = lagged(k); return v === undefined ? get(k) : v; };
  return () => { env.CARDS.get = get; };
};
/**
 * KV as this location saw it NOW, for every key: what is there now (gen:<handle> included) is what it
 * keeps answering, a key deleted later is still answered, and a key written later (or a generation
 * first written later) is still a miss. Take it before a DELETE or any write, then lagKv(env, it) to
 * read through a view that has not seen that write.
 */
const kvAsOfNow = (env) => { const seen = new Map(env.CARDS._m); return (k) => (seen.has(k) ? seen.get(k) : null); };
/** every draft a preview parked, whatever the answer said */
const parkedDrafts = (env) => [...env.CARDS._m].filter(([k]) => k.startsWith(previewKey(''))).map(([, v]) => v);
const keyT = () => cardKey('t', '0');

test('🔴 r2 a STALE KV read after a same-id replacement: the fenced delete → 409 naming the current version, and the NEW bytes survive', async () => {
  const { env, read } = await fencedFixture();
  const atRead = env.CARDS._m.get(keyT());
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  assert.notEqual(put.version, read, 'CONTROL: the replacement moved the version');
  const restore = lagKv(env, keyT(), atRead);
  const res = await fencedCall(env, 'unused', read);
  const body = await res.json();
  restore();
  // the damage first: whatever the answer says, the replacement must still be stored
  assert.ok(env.CARDS._m.get(keyT()).includes(AVATAR_NEW), `the store lost the replacement (answered ${res.status} ${JSON.stringify(body)})`);
  assert.equal((await assetsOf(env)).unused?.b64, AVATAR_NEW);
  assert.equal(res.status, 409, `the fence passed on a stale body: ${JSON.stringify(body)}`);
  assert.equal(body.conflict, true);
  assert.equal(body.current, put.version, 'the conflict did not name the version the object holds');
  assert.equal(body.fence, 'if-version');
});

test('🔴 r2 CONTROL: fresh KV, If-Version = the current version → 200, removed', async () => {
  const { env } = await fencedFixture();
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  const res = await fencedCall(env, 'unused', put.version);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).checked_version, put.version);
  assert.equal('unused' in await assetsOf(env), false);
});

test('🔴 r2 a stale KV read with the CURRENT If-Version: 200, and the removal is made from the object\'s card — a picture KV has not caught up on survives', async () => {
  const { env } = await fencedFixture();
  const before = env.CARDS._m.get(keyT());
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  const restore = lagKv(env, keyT(), before); // KV has not seen `extra` yet
  const res = await fencedCall(env, 'unused', put.version);
  restore();
  assert.equal(res.status, 200, 'the fence compared against the stale KV body, not the object');
  const assets = await assetsOf(env);
  assert.equal('unused' in assets, false);
  assert.equal(assets.extra?.b64, AVATAR_NEW, 'the delete was computed from the stale body and erased `extra`');
});

test('🔴 r2 put_asset under a stale KV read keeps the picture KV has not caught up on', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/one', { base64: AVATAR_OLD, mime: 'image/png' })).status, 200);
  const restore = lagKv(env, keyT(), before);
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/two', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  restore();
  const assets = await assetsOf(env);
  assert.equal(assets.one?.b64, AVATAR_OLD, 'the second put was assembled on the stale body');
  assert.equal(assets.two?.b64, AVATAR_NEW);
});

test('🔴 r2 a save under a stale KV read re-attaches the OBJECT\'s assets lane — a picture put just before survives', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const restore = lagKv(env, keyT(), before);
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'edited') });
  restore();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.assets_carried, 3, 'the answer counted the stale lane');
  const md = await bodyOf(env);
  assert.ok(md.includes('edited'));
  assert.equal(parseCard(md).assets.extra?.b64, AVATAR_NEW, 'the save re-attached the stale KV lane and erased `extra`');
});

// ── the authenticated reads answer the object's card ─────────────────────────────────────────────────
//
// r2 moved every WRITE onto the card the handle's object holds, and left the reads on KV. So an agent
// that put a picture and read the card straight back was answered the card from before the put: no
// such asset, the old version, and a preview assembled without the picture — for as long as this
// location's KV lagged. Nothing in the answers said to wait, and "the upload did not work" is what
// that looks like from outside. These make the KV read lag and nothing else.

test('🔴 a read right after put_asset lists the new picture and its version while KV still answers the older card', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  const restore = lagKv(env, keyT(), before);
  const got = await (await call(env, 'GET', '/_api/card/t')).json();
  restore();
  assert.equal(got.version, put.version, 'the read answered the version from before the put');
  assert.ok(got.assets.some((a) => a.id === 'extra'), 'the read did not list the picture that was just put');
  // KV alone has the same content but no ordered commit or write queue.
  const fresh = await (await call(kvOnly(env), 'GET', '/_api/card/t')).json();
  assert.ok(got.commit && got.commit.serial >= 1, 'the object\'s read answered no commit');
  assert.equal(fresh.commit, null);
  assert.deepEqual(got.capabilities, { remove_languages: true, preview_target: true, language_create: true, delete_language_versions: true, clear_unused_images: true });
  assert.deepEqual(fresh, { ...got, commit: null, capabilities: { remove_languages: false, preview_target: true, language_create: false, delete_language_versions: false, clear_unused_images: false } });
});

test('🔴 a preview right after put_asset is assembled on the picture KV has not caught up on', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const restore = lagKv(env, keyT(), before);
  const res = await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) });
  restore();
  assert.equal(res.status, 200);
  const parked = env.CARDS._m.get(previewKey((await res.json()).url.split('/').pop()));
  assert.equal(parseCard(parked).assets.extra?.b64, AVATAR_NEW, 'the preview was assembled on the stale KV lane');
});

test('🔴 the full owner read right after put_asset carries the new picture while KV lags', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const restore = lagKv(env, keyT(), before);
  const res = await call(env, 'GET', '/_api/card/t/full');
  restore();
  assert.equal(res.status, 200);
  assert.equal(parseCard(await res.text()).assets.extra?.b64, AVATAR_NEW, 'the full read answered the stale KV body');
});

test('🔴 list_cards right after put_asset answers the new version and asset count while KV lags', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  const restore = lagKv(env, keyT(), before);
  const listed = await (await call(env, 'POST', '/_api/cards', { handles: ['t'] })).json();
  restore();
  assert.equal(listed.cards[0]?.version, put.version, 'list_cards answered the version from before the put');
  assert.equal(listed.cards[0].assets, 3, 'list_cards counted the stale KV lane');
  // CONTROL: KV caught up, read from KV alone (no object) — the same answer
  assert.deepEqual(await (await call(kvOnly(env), 'POST', '/_api/cards', { handles: ['t'] })).json(), listed);
  // and the lagged view, read from KV alone, is the stale one: the lag above is real
  const lagged = lagKv(env, keyT(), before);
  const stale = await (await call(kvOnly(env), 'POST', '/_api/cards', { handles: ['t'] })).json();
  lagged();
  assert.notEqual(stale.cards[0]?.version, put.version, 'CONTROL: the lag did not lag');
});

test('🔴 a card just created while KV still misses it: list_cards lists it and its asset route is not a 404', async () => {
  const env = firstContactEnv({});
  const made = await (await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD), create: true })).json();
  const restore = lagKv(env, cardKey('fresh', '0'), null); // this location has not seen the create yet
  const listed = await (await call(env, 'POST', '/_api/cards', { handles: ['fresh'] })).json();
  const asset = await call(env, 'GET', '/_api/card/fresh/asset/x');
  restore();
  assert.deepEqual(listed.cards.map((c) => [c.handle, c.version]), [['fresh', made.version]], 'list_cards took a lagging KV miss as no card');
  assert.equal(asset.status, 405, 'the asset route answered "No card" for a card the object holds');
});

// ── a delete is a write too: what the object says is gone is gone on every authenticated read ──────────
//
// The object answers `held: false` for a lifetime it started with no card, and names that lifetime. If
// the read then asks KV for "the current card" it reads KV's `gen:<handle>` — which may still name the
// deleted lifetime — and answers the deleted body: listed, its asset route a 405, its thin and full
// reads a 200, and a preview assembled on its pictures. When the handle is taken again, that is the
// previous holder's card handed to the next one. These read KV as it was before the delete, gen: too.

/** a card with nothing of CARD's in it: another title, no pictures */
const OTHER_CARD = serializeCard(parseCard(['---', 'card-page: t', 'title: Newcomer', '---', '', '## grid', '',
  '- [ ] %% card: link w=3 %% [Mine](https://example.org)', ''].join('\n')));
/** CARD with a picture only it has, so "the old card's pictures" is one search */
const deletedFixture = async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const seen = kvAsOfNow(env); // this location's view: the old card, under the old generation
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.notEqual(env.CARDS._m.get(genKey('t')), seen(genKey('t')) ?? '0', 'CONTROL: the delete started a new generation');
  return { env, seen };
};
/** nothing a preview parked carries the deleted card: not its pictures, not its title */
const assertNothingOldParked = (env, why) => {
  for (const draft of parkedDrafts(env)) {
    assert.ok(!draft.includes(AVATAR_NEW) && !draft.includes(GIF), `${why}: a parked draft carries the deleted card's pictures`);
    assert.ok(!/^title: Tester$/m.test(draft), `${why}: a parked draft carries the deleted card's title`);
  }
};

test('🔴 a deleted card is gone on every authenticated read while KV still answers it (gen: included)', async () => {
  const { env, seen } = await deletedFixture();
  const restore = lagKv(env, seen);
  const listed = await (await call(env, 'POST', '/_api/cards', { handles: ['t'] })).json();
  const asset = await call(env, 'GET', '/_api/card/t/asset/extra');
  const thin = await call(env, 'GET', '/_api/card/t');
  const full = await call(env, 'GET', '/_api/card/t/full');
  await call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) });
  // CONTROL: the lag is real — KV alone, through the same view, still answers the deleted card
  const kvSays = await call(kvOnly(env), 'GET', '/_api/card/t');
  restore();
  assert.equal(kvSays.status, 200, 'CONTROL: the lagged view did not answer the deleted card');
  // every path at once, so a red run names each one that answered the deleted card
  const parked = parkedDrafts(env);
  assert.equal(parked.length, 1, 'CONTROL: the preview parked one draft');
  assert.deepEqual({
    listed: listed.cards.map((c) => c.title),
    asset: asset.status,
    thin: thin.status,
    full: full.status,
    // the pictures only: this draft's markdown is CARD's own thin text, title included (the reuse test
    // below sends another card's text, and checks the title too)
    parkedOld: parked[0].includes(AVATAR_NEW) || parked[0].includes(GIF) || Object.keys(parseCard(parked[0]).assets).length > 0,
  }, { listed: [], asset: 404, thin: 404, full: 404, parkedOld: false }, 'a read answered the deleted card');
});

/**
 * the subrequests one request makes: every KV get and every call to a handle's object, counted at the
 * Worker (the object's own KV reads are its own request's). Platform cap: 1000 per request.
 */
const countSubrequests = async (env, fn) => {
  let n = 0;
  const get = env.CARDS.get.bind(env.CARDS);
  env.CARDS.get = async (k) => { n++; return get(k); };
  const ns = env.CARD_LIFETIMES, nsGet = ns && ns.get;
  if (ns) ns.get = (id) => { const stub = nsGet(id); return { ...stub, fetch: (...a) => { n++; return stub.fetch(...a); } }; };
  try { await fn(); } finally { env.CARDS.get = get; if (ns) ns.get = nsGet; }
  return n;
};

test('🔴 list_cards of 200 handles stays within the platform\'s 1000 subrequests, whatever the objects hold', async () => {
  const handles = Array.from({ length: 200 }, (_, i) => `h${i}`);
  const seed = Object.fromEntries(handles.map((h) => [h, CARD]));
  const measured = {};
  for (const [state, make] of [
    ['settled', () => envWith(seed)],
    ['first contact', () => envWith(seed, { firstContact: true })],
    ['no object', () => kvOnly(envWith(seed))],
  ]) {
    const env = make();
    let listed;
    measured[state] = await countSubrequests(env, async () => { listed = await (await call(env, 'POST', '/_api/cards', { handles })).json(); });
    assert.equal(listed.cards.length, 200, `CONTROL ${state}: every card listed`);
  }
  // the objects bound but not answering: list_cards stops at the first handle and answers 503
  {
    const env = envWith(seed);
    const restore = failHeld(env, HELD_FAILURES['500']);
    let res;
    measured['object failing'] = await countSubrequests(env, async () => { res = await call(env, 'POST', '/_api/cards', { handles }); });
    restore();
    measured['object failing: status'] = res.status;
  }
  const failingStatus = measured['object failing: status'];
  delete measured['object failing: status'];
  // generation 0 (a card from before generations) is the worst case: its body and its stop are each
  // read under two keys. Measured: settled 600, first contact 1000, no object 1000, object failing 1.
  for (const [state, n] of Object.entries(measured)) assert.ok(n <= 1000, `${state}: ${n} subrequests for one list_cards`);
  assert.equal(failingStatus, 503, 'object failing: list_cards did not answer 503');
});

test('🔴 a handle taken again after a delete: the new holder\'s list and previews never carry the previous card', async () => {
  const { env, seen } = await deletedFixture();
  let restore = lagKv(env, seen);
  // the window between the delete and the new card: nothing of the old one
  await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD });
  const before = await (await call(env, 'POST', '/_api/cards', { handles: ['t'] })).json();
  restore();
  assertNothingOldParked(env, 'preview before the new card');
  assert.deepEqual(before.cards, [], 'list_cards listed the previous holder\'s card');
  const made = await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD });
  assert.equal(made.status, 200);
  const version = (await made.json()).version;
  restore = lagKv(env, seen); // and this location still has not seen the delete or the new card
  const after = await (await call(env, 'POST', '/_api/cards', { handles: ['t'] })).json();
  await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD });
  const thin = await (await call(env, 'GET', '/_api/card/t')).json();
  restore();
  assertNothingOldParked(env, 'preview after the new card');
  assert.deepEqual(after.cards.map((c) => [c.handle, c.title, c.version, c.assets]), [['t', 'Newcomer', version, 0]]);
  assert.equal(thin.version, version);
  assert.deepEqual(thin.assets, []);
});

test('🔴 the read asks the object and changes nothing in it: no key written, no alarm armed — settled or at first contact', async () => {
  for (const firstContact of [false, true]) {
    const env = envWith({ t: CARD }, { firstContact });
    if (!firstContact) await call(env, 'GET', '/_api/card/t'); // the fixture settles the object on its first request
    const storage = env.CARD_LIFETIMES.storageOf('t');
    const before = structuredClone([...storage._m]), kv = structuredClone([...env.CARDS._m]), alarm = storage._alarm;
    const res = await call(env, 'GET', '/_api/card/t');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).version, await cardVersion(CARD));
    assert.deepEqual([...storage._m], before, `firstContact=${firstContact}: the read wrote to the object`);
    assert.equal(storage._alarm, alarm, `firstContact=${firstContact}: the read armed an alarm`);
    assert.deepEqual([...env.CARDS._m], kv, `firstContact=${firstContact}: the read wrote to KV`);
  }
});

test('a Worker with no object bound reads KV as before', async () => {
  const unbound = { CARDS: fakeKv({ t: CARD }), MCP_TOKEN_HASH: TOKEN_HASH };
  assert.equal((await (await call(unbound, 'GET', '/_api/card/t')).json()).version, await cardVersion(CARD));
  assert.equal(await (await call(unbound, 'GET', '/_api/card/t/full')).text(), CARD);
  assert.equal((await call(unbound, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) })).status, 200);
  assert.deepEqual((await (await call(unbound, 'POST', '/_api/cards', { handles: ['t'] })).json()).cards.map((c) => c.handle), ['t']);
  assert.equal((await call(unbound, 'GET', '/_api/card/t/asset/x')).status, 405);
});

/**
 * the handle's object is bound but its `/held` does not answer: it throws, answers non-ok, or answers
 * something that is not an answer. Every other call reaches the real object (the delete went through it).
 */
const HELD_FAILURES = {
  throws: async () => { throw new Error('object unreachable'); },
  '500': async () => new Response('overloaded', { status: 500 }),
  garbage: async () => new Response('{"gen":"not a generation"}', { status: 200 }),
  'not json': async () => new Response('<html>', { status: 200 }),
};
const failHeld = (env, fail) => {
  const ns = env.CARD_LIFETIMES, get = ns.get;
  ns.get = (id) => {
    const stub = get(id);
    return { ...stub, fetch: (url, init) => (new URL(url).pathname === '/held' ? fail() : stub.fetch(url, init)) };
  };
  return () => { ns.get = get; };
};

test('🔴 a bound object that does not answer a read: 503 "read again" on every authenticated read, never KV\'s own gen:', async () => {
  const seen503 = {};
  for (const [mode, fail] of Object.entries(HELD_FAILURES)) {
    const { env, seen } = await deletedFixture();
    const restoreKv = lagKv(env, seen); // this location has not seen the delete, gen: included
    const restoreHeld = failHeld(env, fail);
    const answers = {};
    for (const [route, req] of Object.entries({
      list: ['POST', '/_api/cards', { handles: ['t'] }],
      thin: ['GET', '/_api/card/t'],
      full: ['GET', '/_api/card/t/full'],
      preview: ['POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) }],
      asset: ['GET', '/_api/card/t/asset/extra'],
    })) {
      const res = await call(env, ...req);
      const body = await res.text();
      answers[route] = [res.status, res.status === 503 ? JSON.parse(body).error : body.slice(0, 80)];
    }
    // CONTROL: the lag is real — KV alone, through the same view, still answers the deleted card
    const kvSays = await call(kvOnly(env), 'GET', '/_api/card/t');
    restoreHeld();
    restoreKv();
    assert.equal(kvSays.status, 200, `CONTROL ${mode}: the lagged view did not answer the deleted card`);
    seen503[mode] = { ...answers, parked: parkedDrafts(env).length };
  }
  // every mode at once, so a red run names each one that was answered from KV
  const refused = [503, 'read_failed'];
  const want = { list: refused, thin: refused, full: refused, preview: refused, asset: refused, parked: 0 };
  assert.deepEqual(seen503, Object.fromEntries(Object.keys(HELD_FAILURES).map((m) => [m, want])),
    'a read whose object did not answer was answered from KV');
});

test('the 503 of an unanswered read says which handle and to read again', async () => {
  const env = envWith({ t: CARD });
  const restore = failHeld(env, HELD_FAILURES['500']);
  const res = await call(env, 'GET', '/_api/card/t');
  restore();
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'read_failed', why: '"t" was not read: its write queue did not answer. Read the card again.' });
});

// ── tile#399: the writes that go by the generation take it from the handle's object too ──────────────
//
// #365 moved the authenticated READS onto the generation the handle's object names. A save's admission,
// the serving stop, the exchange state and a preview's re-check still asked KV's `gen:<handle>`. Where
// that key lags a delete: a handle created again was answered 409 `stale_generation` for a lifetime
// change that never happened; a stop, a resume and an exchange state landed on the deleted lifetime's
// keys and answered success; and a write a delete really did overtake was answered success. These
// read KV as it was before the delete, gen: included (kvAsOfNow), and nothing else is changed.

/** the generation t's object names (the authority; KV's `gen:t` is its cache) */
const genOfT = async (env) => (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
const keysOf = (env, prefix) => [...env.CARDS._m.keys()].filter((k) => k.startsWith(prefix)).sort();
const answered = async (res) => [res.status, await res.json()];
const NOT_WRITTEN = { error: 'write_failed', why: '"t" was not written: its write queue did not answer. Read the card again before retrying.' };
const NOT_CONFIRMED = { error: 'write_unconfirmed', why: '"t" was written, but not confirmed: its write queue did not answer. Read the card again before retrying.' };
/**
 * t's object answers its first `answers` calls to `/current` and then fails every later one; every
 * other call reaches the real object. 0: it never names its generation.
 */
const failCurrent = (env, answers = 0) => {
  const ns = env.CARD_LIFETIMES, get = ns.get;
  let asked = 0;
  ns.get = (id) => {
    const stub = get(id);
    return { ...stub, fetch: (url, init) => (new URL(url).pathname === '/current' && ++asked > answers
      ? Promise.resolve(new Response('overloaded', { status: 500 })) : stub.fetch(url, init)) };
  };
  return () => { ns.get = get; };
};

test('🔴 tile#399 delete → create again → write, while KV still names the deleted lifetime: every write lands in the new lifetime and none is answered 409', async () => {
  const { env, seen } = await deletedFixture();
  const gen = await genOfT(env);
  const asked = [];
  let restore = lagKv(env, (k) => { asked.push(k); return seen(k); }); // this location saw neither the delete nor anything after it
  const got = {};
  const made = await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD });
  const madeBody = await made.json();
  got.create = [made.status, madeBody.created === true];
  const edit = await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD.replace('[Mine]', '[Mine too]'), base_version: madeBody.version });
  const editBody = await edit.json();
  got.save = [edit.status, editBody.stale_generation === true];
  got.asset = (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_OLD, mime: 'image/png' })).status;
  const preview = await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD });
  const previewBody = await preview.json();
  const id = previewBody.url ? previewBody.url.split('/').pop() : null;
  // the stamp's lifetime is what this test is about; the base version beside it (the editor's read-back)
  // only has to be one
  const { version: parkedVersion, ...parkedStamp } = (id && env.CARDS._meta.get(previewKey(id))) || {};
  got.preview = [preview.status, id ? parkedStamp : previewBody];
  got.previewVersion = /^v1:[0-9a-f]{16}$/.test(String(parkedVersion));
  got.stop = await answered(await call(env, 'PUT', '/_api/card/t/stop', { reason: 'review' }));
  got.stopKeys = keysOf(env, 'stop:t');
  got.pool = await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true }));
  got.poolKeys = keysOf(env, 'pool:t');
  got.genReadsFromKv = asked.filter((k) => k === genKey('t')).length;
  // CONTROL: the lag is real — KV alone, through the same view, still answers the deleted card
  const kvSays = await (await call(kvOnly(env), 'GET', '/_api/card/t')).json();
  restore();
  assert.ok(String(kvSays.markdown).includes('title: Tester'), 'CONTROL: the lagged view did not answer the deleted card');
  // KV caught up: the stop and the exchange state the caller was told about are the ones the page obeys
  got.servingWhileStopped = (await (await call(env, 'GET', '/_api/card/t')).json()).serving;
  got.pageWhileStopped = (await page(env, '/t')).status;
  // and lifting both, from the location that still has not seen the delete, lifts THOSE
  restore = lagKv(env, seen);
  got.resume = await answered(await call(env, 'DELETE', '/_api/card/t/stop'));
  got.stopKeysAfter = keysOf(env, 'stop:t');
  const pooled = await (await page(kvOnly({ ...env, CARDS: fakeKv(Object.fromEntries(env.CARDS._m)) }), '/t')).text();
  got.pageShowsPool = /data-pool="card"/.test(pooled);
  got.poolCleared = await answered(await call(env, 'DELETE', '/_api/card/t/pool'));
  got.poolKeysAfter = keysOf(env, 'pool:t');
  restore();
  const served = await page(env, '/t');
  const text = await served.text();
  got.page = [served.status, text.includes('Mine too'), text.includes('Tester'), /data-pool/.test(text)];
  // every path at once, so a red run names each one that went by KV's generation
  assert.deepEqual(got, {
    create: [200, true],
    save: [200, false],
    asset: 200,
    preview: [200, { handle: 't', gen, target: 'main' }],
    previewVersion: true,
    stop: [200, { handle: 't', stopped: true }],
    stopKeys: [stopKey('t', gen)],
    pool: [200, { handle: 't', gen, in: true }],
    poolKeys: [poolKey('t', gen)],
    genReadsFromKv: 0,
    servingWhileStopped: { stopped: true },
    pageWhileStopped: 404,
    resume: [200, { handle: 't', stopped: false }],
    stopKeysAfter: [],
    pageShowsPool: true,
    poolCleared: [200, { handle: 't', gen, in: null }],
    poolKeysAfter: [],
    page: [200, true, false, false],
  }, 'a write after delete + create went by the generation KV still names');
  assertNothingOldParked(env, 'preview after the new card');
});

test('🔴 tile#399 delete → a write admitted before it: still 409 while KV names the lifetime it was admitted in, and it reaches neither the deleted card nor the next holder', async () => {
  const version = await cardVersion(CARD);
  const rows = {
    stop: [(k) => k.startsWith('stop:t'), (env) => call(env, 'PUT', '/_api/card/t/stop', { reason: 'former holder' })],
    pool: [(k) => k.startsWith('pool:t'), (env) => call(env, 'PUT', '/_api/card/t/pool', { in: true })],
    preview: [(k) => k.startsWith(previewKey('')), (env) => call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) })],
    // CONTROLS: the card's own writes were already judged by the object (tile#209)
    save: [(k) => k === cardKey('t', '0'), (env) => call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'late words'), base_version: version })],
    asset: [(k) => k === cardKey('t', '0'), (env) => call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })],
  };
  const got = {}, want = {};
  for (const recreate of [false, true]) {
    for (const [name, [match, send]] of Object.entries(rows)) {
      const env = envWith({ t: CARD });
      const seen = kvAsOfNow(env); // this location's view: the lifetime the write is admitted in
      const held = holdPut(env, match);
      const pending = send(env);
      const landed = await held.started;
      assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200, `${name}: CONTROL the delete`);
      const restore = lagKv(env, seen); // from here on KV answers as before the delete: gen:t is still the admitted lifetime
      // the next holder's create is answered before the old write is let go — unless it is queued behind
      // that write (it was, while it went by KV's generation: the same lifetime's queue), so it is not
      // awaited to the end here
      const making = recreate ? call(env, 'PUT', '/_api/card/t', { markdown: NEXT }) : null;
      const madeFirst = making ? await settledWithin(making, 250) : null;
      held.release();
      const late = await pending;
      const lateBody = await late.json();
      const made = await making;
      const madeVersion = made && made.status === 200 ? (await made.json()).version : null;
      restore();
      const gen = await genOfT(env);
      const row = `${name}${recreate ? ', the handle taken again' : ''}`;
      const served = await page(env, '/t');
      const text = await served.text();
      const thin = await call(env, 'GET', '/_api/card/t');
      got[row] = {
        late: [late.status, lateBody.stale_generation === true],
        // what it wrote is on the ended lifetime only: nothing under the generation the object names now
        inTheNewLifetime: [stopKey('t', gen), poolKey('t', gen)].filter((k) => env.CARDS._m.has(k)),
        parkedShown: name === 'preview' ? (await page(env, '/' + landed.replace(':', '/'))).status : null,
        ...(recreate
          ? { made: [made.status, madeFirst], page: [served.status, text.includes('Next owner'), text.includes('late words'), /data-pool/.test(text)],
            thin: [thin.status, (await thin.json()).version === madeVersion] }
          : { page: served.status, thin: thin.status, full: (await call(env, 'GET', '/_api/card/t/full')).status,
            listed: (await (await call(env, 'POST', '/_api/cards', { handles: ['t'] })).json()).cards.length }),
      };
      want[row] = {
        late: [409, true],
        inTheNewLifetime: [],
        parkedShown: name === 'preview' ? 404 : null,
        ...(recreate ? { made: [200, true], page: [200, true, false, false], thin: [200, true] } : { page: 404, thin: 404, full: 404, listed: 0 }),
      };
    }
  }
  assert.deepEqual(got, want, 'a write overtaken by a delete was answered as written, or reached a card it was not admitted for');
});

test('🔴 tile#399 delete → a write that still carries the deleted card\'s version is refused for what is true (no card), and nothing of the deleted card comes back', async () => {
  const { env, seen } = await deletedFixture();
  const old = seen(cardKey('t', '0'));
  const version = await cardVersion(old);
  const restore = lagKv(env, seen);
  const save = await answered(await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(old).replace('hello', 'late words'), base_version: version }));
  const fenced = await fencedCall(env, 'extra', version);
  const asset = await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_OLD, mime: 'image/png' });
  const thin = await call(env, 'GET', '/_api/card/t');
  restore();
  assert.deepEqual(save, [409, { conflict: true, expected: version, current: null,
    why: 'There is no card at this handle, so the version you read is not of this card.' }]);
  assert.deepEqual([fenced.status, asset.status, thin.status], [404, 404, 404]);
  assert.deepEqual(keysOf(env, 'card:t'), [], 'a refused write left a body in the store');
  assert.equal((await page(env, '/t')).status, 404, 'the deleted card is served again');
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 404);
});

test('🔴 tile#399 two creates racing for a handle just deleted, KV still naming the deleted lifetime: one card is made and the other is told so — never stale_generation', async () => {
  const SECOND = OTHER_CARD.replace('Newcomer', 'Second comer');
  // `create: true` (the registry's word that the handle is free): exactly one wins
  {
    const { env, seen } = await deletedFixture();
    const restore = lagKv(env, seen);
    const answers = await Promise.all([OTHER_CARD, SECOND].map(async (markdown) => answered(await call(env, 'PUT', '/_api/card/t', { markdown, create: true }))));
    const thin = await (await call(env, 'GET', '/_api/card/t')).json();
    restore();
    assert.deepEqual(answers.map(([status]) => status).sort(), [200, 409], `a racing create was refused for a delete that did not happen: ${JSON.stringify(answers.map(([s, b]) => [s, b.why || b.created]))}`);
    const won = answers.find(([status]) => status === 200)[1], lost = answers.find(([status]) => status === 409)[1];
    assert.deepEqual(lost, { conflict: true, expected: null, current: won.version,
      why: 'This handle already has a card, so this is not a create. Read it and save with its version.' }, 'the loser was not told about the card that won');
    assert.equal(thin.version, won.version);
    const text = await (await page(env, '/t')).text();
    assert.ok(/Newcomer|Second comer/.test(text) && !text.includes('Tester'), 'the deleted card is in what the race left');
  }
  // without the flag a save with no base_version is unconditional: both are taken, in the object's order
  {
    const { env, seen } = await deletedFixture();
    const gen = await genOfT(env);
    const restore = lagKv(env, seen);
    const [first, second, stop, pool, preview] = await Promise.all([
      call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD }),
      call(env, 'PUT', '/_api/card/t', { markdown: SECOND }),
      // and the new lifetime's other writes, racing the creates
      call(env, 'PUT', '/_api/card/t/stop', {}),
      call(env, 'PUT', '/_api/card/t/pool', { in: false }),
      call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD }),
    ].map(async (res) => answered(await res)));
    const thin = await (await call(env, 'GET', '/_api/card/t')).json();
    restore();
    assert.deepEqual([first[0], second[0], stop[0], pool[0], preview[0]], [200, 200, 200, 200, 200],
      `a write racing the create was refused: ${JSON.stringify([first, second, stop, pool, preview].map(([s, b]) => [s, b.why]))}`);
    assert.deepEqual([first[1].commit.gen, second[1].commit.gen, pool[1].gen], [gen, gen, gen]);
    assert.deepEqual([first[1].created, second[1].created].sort(), [false, true], 'both creates claim to have made the card');
    const last = [first[1], second[1]].sort((a, b) => b.commit.serial - a.commit.serial)[0];
    assert.equal(thin.version, last.version, 'the card is not the last commit\'s');
    assert.deepEqual([keysOf(env, 'stop:t'), keysOf(env, 'pool:t')], [[stopKey('t', gen)], [poolKey('t', gen)]]);
    assertNothingOldParked(env, 'a preview racing the create');
  }
});

/** t deleted and created again, KV caught up: the rows below that need a card and no lag */
const recreatedForFailures = async () => {
  const { env } = await deletedFixture();
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD })).status, 200);
  return { env };
};

test('🔴 tile#399 an object that does not name its generation: the write is refused 503, never keyed by KV\'s own gen:', async () => {
  // before anything is written: nothing lands, least of all on the lifetime KV still names
  {
    const { env, seen } = await deletedFixture();
    const before = new Map(env.CARDS._m);
    const restoreKv = lagKv(env, seen);
    let restore = failCurrent(env);
    const got = {
      stop: await answered(await call(env, 'PUT', '/_api/card/t/stop', { reason: 'review' })),
      resume: await answered(await call(env, 'DELETE', '/_api/card/t/stop')),
      pool: await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true })),
      poolCleared: await answered(await call(env, 'DELETE', '/_api/card/t/pool')),
    };
    restore();
    restore = failHeld(env, HELD_FAILURES['500']);
    got.save = await answered(await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD }));
    restore();
    restoreKv();
    const refused = [503, NOT_WRITTEN];
    assert.deepEqual(got, { stop: refused, resume: refused, pool: refused, poolCleared: refused, save: refused });
    assert.deepEqual(new Map(env.CARDS._m), before, 'a write whose generation was not named wrote to the store');
  }
  // after the write: it is where the object's generation put it, and the answer does not call it confirmed
  {
    const { env } = await recreatedForFailures();
    const gen = await genOfT(env);
    let restore = failCurrent(env, 1);
    const stop = await answered(await call(env, 'PUT', '/_api/card/t/stop', { reason: 'review' }));
    restore();
    restore = failCurrent(env, 1); // the generation, then the check before the put
    const poolBefore = await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true }));
    restore();
    const poolKeysBefore = keysOf(env, 'pool:t');
    restore = failCurrent(env, 2); // …and the check after it
    const poolAfter = await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true }));
    restore();
    assert.deepEqual({ stop, poolBefore, poolKeysBefore, poolAfter }, {
      stop: [503, NOT_CONFIRMED], poolBefore: [503, NOT_WRITTEN], poolKeysBefore: [], poolAfter: [503, NOT_CONFIRMED],
    });
    assert.deepEqual([keysOf(env, 'stop:t'), keysOf(env, 'pool:t')], [[stopKey('t', gen)], [poolKey('t', gen)]]);
    // a preview whose re-check is not answered hands out no URL and parks nothing (on a serving card:
    // a stopped one is refused before any draft is parked)
    assert.deepEqual(await answered(await call(env, 'DELETE', '/_api/card/t/stop')), [200, { handle: 't', stopped: false }]);
    const parkedBefore = parkedDrafts(env).length;
    restore = failCurrent(env);
    const preview = await answered(await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD }));
    restore();
    assert.deepEqual(preview, [503, { error: 'read_failed', why: '"t" was not read: its write queue did not answer. Read the card again.' }]);
    assert.equal(parkedDrafts(env).length, parkedBefore, 'a preview that was not confirmed stayed parked');
    // CONTROL: the same calls, answered
    assert.equal((await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD })).status, 200);
    assert.deepEqual(await answered(await call(env, 'PUT', '/_api/card/t/stop', {})), [200, { handle: 't', stopped: true }]);
    assert.deepEqual(await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: false })), [200, { handle: 't', gen, in: false }]);
  }
});
test('tile#399 CONTROL: with no object bound, the stop and the exchange state go by KV\'s generation as before', async () => {
  const G = 'a'.repeat(24);
  const unbound = { CARDS: fakeKv({ [genKey('t')]: G, [cardKey('t', G)]: CARD }), MCP_TOKEN_HASH: TOKEN_HASH };
  assert.deepEqual(await answered(await call(unbound, 'PUT', '/_api/card/t/stop', {})), [200, { handle: 't', stopped: true }]);
  assert.deepEqual(await answered(await call(unbound, 'PUT', '/_api/card/t/pool', { in: true })), [200, { handle: 't', gen: G, in: true }]);
  assert.deepEqual([keysOf(unbound, 'stop:t'), keysOf(unbound, 'pool:t')], [[stopKey('t', G)], [poolKey('t', G)]]);
  assert.deepEqual(await answered(await call(unbound, 'DELETE', '/_api/card/t/stop')), [200, { handle: 't', stopped: false }]);
  assert.deepEqual(await answered(await call(unbound, 'DELETE', '/_api/card/t/pool')), [200, { handle: 't', gen: G, in: null }]);
  assert.deepEqual([keysOf(unbound, 'stop:t'), keysOf(unbound, 'pool:t')], [[], []]);
});

// ── tile#399 r2: a DELETE that failed halfway (the lifetime ended in its object, KV's `gen:` not moved) ──
//
// The object has rotated to a fresh generation, but `/settle` never ran, so every location's `gen:` still
// names the deleted lifetime and the public pages keep serving the deleted card until the DELETE is
// retried. A write keyed by the object's generation lands where no public page reads: a stop answered
// `stopped: true` with the page still up, and a save was accepted while the page still showed the deleted
// card. Now the object says whether its lifetime is settled; while it is not, the stop is written where
// the public pages read (and the caller is told to retry the DELETE), and every other generation-keyed
// write is refused with the same advice.

const UNFINISHED = { conflict: true, delete_unfinished: true, why: '"t" has a delete that did not finish. Nothing was written; retry the DELETE.' };
const STOPPED_UNFINISHED = { conflict: true, delete_unfinished: true, stopped: true, why: '"t" is stopped: its public page no longer shows it. Its delete did not finish: retry the DELETE.' };
/** what t's object itself says (`/current`, `/held`): the generation, and whether its lifetime is settled */
const lifeSays = async (env, op) => {
  const res = await env.CARD_LIFETIMES.get(env.CARD_LIFETIMES.idFromName('t')).fetch(`https://card-lifetime.invalid/${op}`, { method: 'POST', body: JSON.stringify({ handle: 't' }) });
  const { gen, settled } = await res.json();
  return { gen, settled };
};
/**
 * t, created, deleted, created again, then a DELETE that fails halfway — and `heal()` lets the next
 * DELETE through. `domain`: its own domain is bound and that host does not acknowledge the end (the r8
 * row); otherwise no domain is bound and the object does not answer `/settle` (a Worker that died
 * between /end and /settle: nothing is owed to any host, and still `gen:` never moved).
 */
const halfDeleted = async ({ domain }) => {
  const env = await reborn();
  if (domain) await bindVanity(env, 't', OWNER);
  const hosts = env.HOST_BINDINGS, lifetimes = env.CARD_LIFETIMES, getLife = lifetimes.get;
  if (domain) {
    env.HOST_BINDINGS = { ...hosts, get: (id) => ({ fetch: (url, init) =>
      new URL(url).pathname === '/end' ? Promise.resolve(new Response('unavailable', { status: 503 })) : hosts.get(id).fetch(url, init) }) };
  } else {
    lifetimes.get = (id) => { const stub = getLife(id); return { ...stub, fetch: (url, init) =>
      new URL(url).pathname === '/settle' ? Promise.resolve(new Response('overloaded', { status: 500 })) : stub.fetch(url, init) }; };
  }
  const del = await answered(await call(env, 'DELETE', '/_api/card/t'));
  assert.equal(del[0], 503, `CONTROL: the DELETE did not fail halfway: ${JSON.stringify(del)}`);
  const heal = () => { env.HOST_BINDINGS = hosts; lifetimes.get = getLife; };
  return { env, heal };
};
/** what a visitor gets: the card's own domain (when it has one) and canonical /t */
const publicOf = async (env, domain) => [...(domain ? [(await host(env, OWNER, '/')).status] : []), (await page(env, '/t')).status];

test('🔴 tile#399 r2 a half-failed DELETE: a stop takes the public page down (never 200 with the page still up), every other write is refused "retry the DELETE", and after the retry both work (2 rows)', async () => {
  for (const domain of [true, false]) {
    const row = domain ? 'domain end unacknowledged' : 'settle unanswered, no domain';
    const { env, heal } = await halfDeleted({ domain });
    const kvGen = env.CARDS._m.get(genKey('t'));
    const got = {}, want = {};
    // the state: the object has moved on and says it is not settled; KV and so the pages have not
    got.object = [await lifeSays(env, 'current'), await lifeSays(env, 'held')].map((s) => [s.gen === kvGen, s.settled]);
    want.object = [[false, false], [false, false]];
    got.before = await publicOf(env, domain);
    want.before = domain ? [200, 301] : [200];
    const cardsBefore = keysOf(env, 'card:t');
    const parkedBefore = parkedDrafts(env).length;
    got.stop = await answered(await call(env, 'PUT', '/_api/card/t/stop', { reason: 'take it down' }));
    want.stop = [409, STOPPED_UNFINISHED];
    got.afterStop = await publicOf(env, domain);
    want.afterStop = domain ? [404, 404] : [404];
    got.resume = await answered(await call(env, 'DELETE', '/_api/card/t/stop'));
    want.resume = [409, UNFINISHED];
    got.afterResume = await publicOf(env, domain);
    want.afterResume = want.afterStop;
    got.pool = [await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true })), await answered(await call(env, 'DELETE', '/_api/card/t/pool'))];
    want.pool = [[409, UNFINISHED], [409, UNFINISHED]];
    got.poolKeys = keysOf(env, 'pool:t');
    want.poolKeys = [];
    got.preview = [await answered(await call(env, 'POST', '/_api/preview', { handle: 't', markdown: OTHER_CARD })), parkedDrafts(env).length - parkedBefore];
    want.preview = [[409, UNFINISHED], 0];
    got.save = await answered(await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD }));
    want.save = [409, UNFINISHED];
    got.dryRun = (await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD, dry_run: true })).status;
    want.dryRun = 409;
    got.saved = [keysOf(env, 'card:t').join() === cardsBefore.join(), env.CARDS._m.has(goneKey('t'))];
    want.saved = [true, true];
    // the DELETE retried, with the host / the object answering again: done, and every stop of the handle swept
    heal();
    got.retry = (await call(env, 'DELETE', '/_api/card/t')).status;
    want.retry = 200;
    got.settled = (await lifeSays(env, 'current')).settled;
    want.settled = true;
    got.stopKeysAfterRetry = keysOf(env, 'stop:t');
    want.stopKeysAfterRetry = [];
    got.afterRetry = await publicOf(env, domain);
    want.afterRetry = domain ? [404, 404] : [404];
    // CONTROL: the same writes, now settled, work as they always did
    got.stopAgain = await answered(await call(env, 'PUT', '/_api/card/t/stop', {}));
    want.stopAgain = [200, { handle: 't', stopped: true }];
    got.resumeAgain = await answered(await call(env, 'DELETE', '/_api/card/t/stop'));
    want.resumeAgain = [200, { handle: 't', stopped: false }];
    const made = await call(env, 'PUT', '/_api/card/t', { markdown: OTHER_CARD });
    got.made = [made.status, (await made.json()).created];
    want.made = [200, true];
    const served = await page(env, '/t');
    const text = await served.text();
    got.page = [served.status, text.includes('Newcomer'), text.includes('Tester')];
    want.page = [200, true, false];
    assert.deepEqual(got, want, row);
  }
});

test('tile#399 r2 a preview whose re-check finds the lifetime changed answers 409 and leaves no draft parked', async () => {
  const env = await reborn();
  const parkedBefore = parkedDrafts(env).length;
  // the lifetime ends between the preview's stamp and its re-check: a DELETE runs while the draft's put is held
  const held = holdPut(env, (k) => k.startsWith(previewKey('')));
  const pending = call(env, 'POST', '/_api/preview', { handle: 't', markdown: thinCard(CARD) });
  await held.started;
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200, 'CONTROL: the delete');
  held.release();
  const late = await answered(await pending);
  assert.deepEqual([late[0], late[1].stale_generation], [409, true]);
  assert.equal(parkedDrafts(env).length, parkedBefore, 'a preview answered 409 left its draft parked');
});

test('🔴 a card adopted from KV and not yet settled is not answered from the object: the read stays on KV', async () => {
  const env = envWith({ t: CARD }, { firstContact: true });
  // first contact: the put is refused (unsettled) and leaves the KV body ADOPTED in the object
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).status === 200, false);
  const newer = CARD.replace('hello', 'newer in KV');
  env.CARDS._m.set('t', newer); // another location wrote; the adopted copy is now the stale one
  const got = await (await call(env, 'GET', '/_api/card/t')).json();
  assert.ok(got.markdown.includes('newer in KV'), 'an unsettled adopted copy was answered instead of KV');
});

test('r2 migration: a handle the object has never written takes its card from KV ONCE; after that a KV body is not consulted', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t')._m;
  assert.equal([...life.keys()].some((k) => k.startsWith('card:')), false, 'CONTROL: no record before the first write');
  const v = await versionOf(env);
  // r3: the first write adopts KV's card — and a fenced delete inside KV's window after that is refused
  // (retry), since KV's answer alone is all that vouches for the version
  const first = await fencedCall(env, 'unused', v);
  assert.equal(first.status, 409);
  const fb = await first.json();
  assert.equal(fb.retry, true);
  assert.ok(fb.retry_after_seconds > 0 && fb.retry_after_seconds <= 60, `retry_after_seconds ${fb.retry_after_seconds}`);
  assert.equal(fb.conflict, undefined, 'the retry was dressed as a version conflict');
  assert.ok(life.has('card:0'), 'the object did not keep the card it adopted');
  assert.equal(life.get('card:0').from, 'kv');
  // r4: only the alarm settles it — due, and KV re-read equal to the held card
  const later = skewClock(61000);
  let res;
  try { await env.CARD_LIFETIMES.alarm('t'); res = await fencedCall(env, 'unused', v); } finally { later(); }
  assert.equal(res.status, 200);
  assert.equal(life.get('card:0').from, 'object');
  const after = (await res.json()).version;
  // KV is now overwritten behind the object's back with the pre-delete body (a lagging or foreign write)
  env.CARDS._m.set(keyT(), CARD);
  const again = await fencedCall(env, 'unused', v);
  assert.equal(again.status, 409, 'the fence read KV again instead of the object');
  assert.equal((await again.json()).current, after);
});

test('🔴 r2 DELETE of the card leaves no copy of it in the object (nothing is kept)', async () => {
  const { env } = await fencedFixture();
  const life = env.CARD_LIFETIMES.storageOf('t')._m;
  assert.ok([...life.keys()].some((k) => k.startsWith('card:')), 'CONTROL: the object holds the card');
  assert.equal((await (await call(env, 'DELETE', '/_api/card/t')).json()).deleted, true);
  assert.deepEqual([...life.keys()].filter((k) => k.startsWith('card:')), [], 'the deleted card is still in the object');
});

test('r2 a card larger than one storage chunk is held in order: a write computed from the held card keeps a multi-chunk picture byte for byte', async () => {
  const { env } = await fencedFixture();
  // not uniform: a body joined out of order, or truncated at a chunk edge, must not compare equal
  let x = 0x9e3779b9;
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const big = Array.from({ length: 700 * 1024 }, () => { x = (x * 1103515245 + 12345) >>> 0; return ALPHA[x >>> 26]; }).join('');
  const before = env.CARDS._m.get(keyT());
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/big', { base64: big, mime: 'image/png' })).json();
  const meta = env.CARD_LIFETIMES.storageOf('t')._m.get('card:0');
  assert.ok(meta.n >= 3, `CONTROL: the card spans ${meta.n} chunk(s), not several`);
  const restore = lagKv(env, keyT(), before); // KV has not seen `big`: only the held card has it
  const res = await fencedCall(env, 'unused', put.version);
  restore();
  assert.equal(res.status, 200);
  assert.equal((await assetsOf(env)).big?.b64, big, 'the held card did not come back byte for byte');
});

test('r2 a KV write-through that fails leaves the write done (the object holds it), pending; the alarm writes KV from the held card', async () => {
  const { env } = await fencedFixture();
  const put = env.CARDS.put.bind(env.CARDS);
  let failed = 0;
  env.CARDS.put = async (k, v, o) => { if (k === keyT() && !failed++) throw new Error('kv unavailable'); return put(k, v, o); };
  const res = await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' });
  assert.equal(res.status, 200, 'a write the object holds was reported as failed');
  const { version } = await res.json();
  assert.equal(failed, 1, 'CONTROL: the KV put did fail');
  assert.ok(!env.CARDS._m.get(keyT()).includes(AVATAR_NEW), 'CONTROL: KV does not have it yet');
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal(life._m.get('card:0').cache, 'pending');
  assert.ok(life._alarm, 'no retry was scheduled');
  // the fence answers from the held card, KV notwithstanding
  const del = await fencedCall(env, 'unused', version);
  assert.equal(del.status, 200);
  const after = (await del.json()).version;
  // …and once the alarm runs, KV is the held card
  life._m.get('card:0').cache = 'pending'; // as if the fenced write's own write-through had failed too
  env.CARDS._m.set(keyT(), 'stale');
  await env.CARD_LIFETIMES.alarm('t');
  assert.equal(await cardVersion(env.CARDS._m.get(keyT())), after, 'the alarm did not write the held card through');
  assert.equal(life._m.get('card:0').cache, 'written');
});

test('r2 the object refuses a save whose card is not the one the Worker checked, if what it would write links elsewhere than Web Risk saw', async () => {
  // Today a card's destinations come from its thin part alone, which the object does not change, so
  // this cannot be reached through the API; it is the guard that keeps Web Risk's answer true if a
  // renderer ever links from the assets lane. Sent straight to the object, as the Worker would.
  const env = envWith({ t: CARD });
  const lives = env.CARD_LIFETIMES;
  const save = (body) => lives.get(lives.idFromName('t')).fetch('https://card-lifetime.example/save', { method: 'POST',
    body: JSON.stringify({ handle: 't', gen: '0', markdown: thinCard(CARD), base: null, destBase: 'https://card.example/t/', ...body }) });
  const v = await versionOf(env);
  const moved = await save({ from: 'v1:0000000000000000', dests: ['https://elsewhere.example/'] });
  assert.equal(moved.status, 409);
  assert.match((await moved.json()).why, /links/);
  assert.equal(await versionOf(env), v, 'a refused save wrote');
  // CONTROL: the same card the Worker checked (`from` = the held version) is written whatever `dests` says
  const same = await save({ from: v, dests: ['https://elsewhere.example/'] });
  assert.equal(same.status, 200);
});

// ── r3 (codex r2): first contact, crash leftovers, KV's byte ceiling, a preliminary veto ─────────

/** move the object's clock forward by `ms` (Date.now), until the returned restore is called */
const skewClock = (ms) => { const real = Date.now; Date.now = () => real() + ms; return () => { Date.now = real; }; };
/** CARD with `unused` replaced — the card KV truly holds after a pre-rollout replacement */
const withUnused = (b64) => { const m = parseCard(CARD); m.assets = { ...m.assets, unused: { mime: 'image/gif', b64 } }; return serializeCard(m); };

test('🔴 r3 P1 first contact on a STALE KV read: the fenced delete is refused and the replacement survives (reviewer input)', async () => {
  const NEWER = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: NEWER });  // what KV truly holds
  const restore = lagKv(env, keyT(), CARD);          // what this location still answers
  const vOld = await cardVersion(CARD);
  const res = await fencedCall(env, 'unused', vOld);
  const body = await res.json();
  restore();
  assert.equal(env.CARDS._m.get(keyT()), NEWER, `the replacement was overwritten (answered ${res.status} ${JSON.stringify(body)})`);
  assert.equal(res.status, 409, 'a delete passed on the strength of a first-contact KV read alone');
  assert.equal(body.fence, 'if-version');
  assert.equal(body.deleted, undefined);
  // CONTROL: once the object has settled with KV (r4: its alarm, due, finding KV caught up — which
  // adopts the newer card and restarts the window — and due again, finding KV equal), the same stale
  // If-Version is a plain conflict naming the newer card; the current one deletes.
  const later = skewClock(61000);
  const latest = () => {}; let again = latest;
  try {
    await env.CARD_LIFETIMES.alarm('t');
    later(); again = skewClock(122000);
    await env.CARD_LIFETIMES.alarm('t');
    const stale = await fencedCall(env, 'unused', vOld);
    assert.equal(stale.status, 409);
    const sb = await stale.json();
    assert.equal(sb.conflict, true);
    assert.equal(sb.current, await cardVersion(NEWER), 'the object kept the stale first-contact card past the window');
    const ok = await fencedCall(env, 'unused', await cardVersion(NEWER));
    assert.equal(ok.status, 200);
  } finally { later(); again(); }
});

test('🔴 r3 P1 (r4 rule) within the window no write is made on the adopted card, even once this location\'s KV has caught up', async () => {
  // r3 re-read KV before each write and let non-destructive writes through; r4 (codex r3 P1) refuses
  // every write until the alarm settles the card, so neither a stale nor a caught-up read decides it.
  const NEWER = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: NEWER });
  const restore = lagKv(env, keyT(), CARD);
  assert.equal((await fencedCall(env, 'unused', await cardVersion(CARD))).status, 409, 'CONTROL: first contact refused');
  restore(); // this location's KV has caught up, still inside the window
  const stale = await fencedCall(env, 'unused', await cardVersion(CARD));
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).retry, true, 'a write inside the window was answered from the adopted card');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_OLD, mime: 'image/png' })).status, 409);
  assert.equal(env.CARDS._m.get(keyT()), NEWER, 'the replacement was overwritten');
});

test('🔴 r3 P1 a chunked write that fails leaves no orphan chunks, and /end then leaves no card key at all (reviewer input)', async () => {
  const { env } = await fencedFixture();               // held card: migrated (serial 1) then put (serial 2)
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal(life._m.get('card:0').serial, 2, 'CONTROL: the held card is at serial 2');
  const put = life.put.bind(life);
  let failed = 0;
  life.put = async (k, v) => { if (k === 'card:0' && !failed++) throw new Error('record put failed'); return put(k, v); };
  const big = 'QUJD'.repeat(75 * 1024); // 300 KiB of base64: two new chunks
  const res = await call(env, 'PUT', '/_api/card/t/asset/big', { base64: big, mime: 'image/png' });
  life.put = put;
  assert.equal(failed, 1, 'CONTROL: the record put did fail');
  assert.equal(res.status, 500);
  const cardKeys = () => [...life._m.keys()].filter((k) => k.startsWith('card:')).sort();
  assert.deepEqual(cardKeys().filter((k) => k.startsWith('card:0:3:')), [], 'the failed write left its chunks behind');
  assert.equal((await (await call(env, 'DELETE', '/_api/card/t')).json()).deleted, true);
  assert.deepEqual(cardKeys(), [], 'card bytes survived the delete');
});

test('🔴 r3 P1 /end sweeps every generation and serial, including chunks no record names', async () => {
  const { env } = await fencedFixture();
  const life = env.CARD_LIFETIMES.storageOf('t');
  life._m.set('card:0:9:0', 'a chunk a crash left'); // no record names serial 9
  life._m.set('card:abcdefabcdefabcdefabcdef:1:0', 'a dead generation\'s chunk');
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.deepEqual([...life._m.keys()].filter((k) => k.startsWith('card:')), []);
});

test('🔴 r3 P1 KV\'s ceiling is in UTF-8 BYTES: a card of 9 Mi `中` (28 MB, 9.4 M code units) is refused 413 and nothing is written (reviewer input)', async () => {
  const env = envWith({ t: CARD });
  const before = await versionOf(env);
  const huge = thinCard(CARD).replace('hello', '中'.repeat(9 * 1024 * 1024));
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: huge });
  assert.equal(res.status, 413, 'a card KV cannot hold was accepted');
  assert.equal(await versionOf(env), before);
  const meta = env.CARD_LIFETIMES.storageOf('t')._m.get('card:0');
  assert.ok(!meta || meta.version === before, 'the object took a card KV cannot serve');
});

test('🔴 r3 P1 the object counts bytes too: a save assembled there over the byte ceiling is refused 413', async () => {
  const env = envWith({ t: CARD });
  const lives = env.CARD_LIFETIMES;
  const v = await versionOf(env);
  const res = await lives.get(lives.idFromName('t')).fetch('https://card-lifetime.example/save', { method: 'POST', body: JSON.stringify({
    handle: 't', gen: '0', markdown: thinCard(CARD).replace('hello', '中'.repeat(9 * 1024 * 1024)), base: null,
    from: v, dests: [], destBase: 'https://card.example/t/' }) });
  assert.equal(res.status, 413);
});

test('🔴 r3 P2 a CURRENT base_version is not vetoed by the Worker\'s stale KV read: the object decides (200)', async () => {
  const env = envWith({ t: CARD });
  const before = (await liveCard(env.CARDS, 't')).md;
  const put = await (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).json();
  const restore = lagKv(env, keyT(), before);
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'edited'), base_version: put.version });
  const body = await res.json();
  restore();
  assert.equal(res.status, 200, `a current base_version was refused: ${JSON.stringify(body)}`);
  assert.equal((await assetsOf(env)).extra?.b64, AVATAR_NEW);
  // CONTROL: a stale base_version is still refused — by the object, naming the held version
  const stale = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), base_version: put.version });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).current, body.version);
});

test('🔴 r3 P1 put_asset counts bytes: on a card of CJK text under the ceiling, a picture that crosses it in bytes (not in code units) is refused 413', async () => {
  const cjk = serializeCard(parseCard(CARD.replace('hello', '中'.repeat(8 * 1024 * 1024)))); // ~24 MiB of UTF-8, 8.4 M code units
  const env = envWith({ t: cjk });
  const before = await versionOf(env);
  const res = await call(env, 'PUT', '/_api/card/t/asset/big', { base64: 'QUJD'.repeat(400 * 1024), mime: 'image/png' }); // +1.6 MB
  assert.equal(res.status, 413, 'a card KV cannot hold was accepted');
  assert.equal(await versionOf(env), before);
  // CONTROL: a small picture on the same card fits
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/small', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
});

// ── r4 (codex r3): a dead generation's sweep, a uniform first-contact window, the alarm as its clock ──

/** an env whose objects meet the seeded cards for the FIRST time (no held card: they adopt from KV) */
const firstContactEnv = (seed) => envWith(seed, { firstContact: true });

/** run `fn` with every random byte = `byte`, so a DELETE's new generation is `byte` × 12 in hex (r7) */
const withRandomBytes = async (byte, fn) => {
  const real = crypto.getRandomValues;
  crypto.getRandomValues = (a) => a.fill(byte);
  try { return await fn(); } finally { crypto.getRandomValues = real; }
};
/** the generation a `card:` key belongs to — parsed, never a prefix test ('card:0' prefixes 'card:01…') */
const genOfKey = (k) => k.split(':')[1];

test('🔴 r4 P1 an old generation\'s write, paused before its sweep across delete + a new save, never deletes the new card (reviewer input)', async () => {
  // r7 (codex r6 P3): both generations are fixed and neither is 0 — a random new generation that began
  // with hex 0 used to pass a `startsWith('card:0')` filter and fail this test about 1 run in 16.
  const OLD = '11'.repeat(12), NEW = 'ab'.repeat(12);
  const { env } = await fencedFixture();
  await withRandomBytes(0x11, () => call(env, 'DELETE', '/_api/card/t'));
  assert.equal(env.CARDS._m.get(genKey('t')), OLD, 'CONTROL: the old lifetime is the fixed one');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_OLD, mime: 'image/png' })).status, 200);
  const life = env.CARD_LIFETIMES.storageOf('t');
  const list = life.list.bind(life);
  const started = deferred(), release = deferred();
  let hold = true;
  life.list = async (o) => { if (hold) { hold = false; started.resolve(); await release.promise; } return list(o); };
  const old = call(env, 'PUT', '/_api/card/t/asset/late', { base64: AVATAR_OLD, mime: 'image/png' });
  await Promise.race([started.promise, new Promise((_, no) => setTimeout(() => no(new Error('the old write never reached its sweep')), 2000))]);
  assert.ok(life._m.has(`card:${OLD}`), 'CONTROL: the old write stored its record and is paused before its sweep');
  assert.equal((await withRandomBytes(0xab, () => call(env, 'DELETE', '/_api/card/t'))).status, 200);
  const saved = await call(env, 'PUT', '/_api/card/t', { markdown: NEXT });
  assert.equal(saved.status, 200);
  assert.equal(env.CARDS._m.get(genKey('t')), NEW, 'CONTROL: the new lifetime is the fixed one');
  const nextBody = env.CARDS._m.get(cardKey('t', NEW));
  const keysOf = (g) => [...life._m.keys()].filter((k) => k.startsWith('card:') && genOfKey(k) === g);
  const newKeys = keysOf(NEW);
  assert.ok(newKeys.includes(`card:${NEW}`) && newKeys.length >= 2, `CONTROL: the new card is held (${newKeys})`);
  release.resolve();
  const late = await old;
  assert.equal(late.status, 409, 'a write from the ended lifetime was acknowledged');
  assert.deepEqual(keysOf(NEW), newKeys, 'the old write\'s sweep touched the new generation\'s keys');
  assert.deepEqual(keysOf(OLD), [], 'the dead generation\'s keys stayed');
  // the held new card is whole: a write made from it keeps the next owner's body
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  assert.ok((await bodyOf(env)).includes('Next owner'));
  assert.equal(thinCard(await bodyOf(env)), thinCard(nextBody), 'the new card did not survive byte for byte');
});

test('🔴 r4 P1 inside the first-contact window EVERY write that could overwrite is refused: put_asset, legacy delete, save — and the newer KV bytes survive (reviewer input)', async () => {
  const NEWER = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: NEWER });
  const restore = lagKv(env, keyT(), withUnused(AVATAR_OLD)); // this location still answers the older card
  try {
    const put = await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' });
    const del = await call(env, 'DELETE', '/_api/card/t/asset/unused');
    const save = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'edited') });
    for (const [name, res] of [['put_asset', put], ['delete_asset', del], ['save_cards', save]]) {
      const body = await res.json();
      assert.equal(res.status, 409, `${name} was acknowledged inside the window: ${JSON.stringify(body)}`);
      assert.equal(body.retry, true, name);
      assert.ok(body.retry_after_seconds > 0, name);
      assert.equal(body.conflict, undefined, name);
    }
  } finally { restore(); }
  assert.equal(env.CARDS._m.get(keyT()), NEWER, 'the newer KV body was overwritten');
});

test('🔴 r4 P2 a forward clock jump does not end the window: with KV still stale, the old If-Version is refused and NEW survives (reviewer input)', async () => {
  const NEWER = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: NEWER });
  const restore = lagKv(env, keyT(), CARD);
  const vOld = await cardVersion(CARD);
  try {
    assert.equal((await fencedCall(env, 'unused', vOld)).status, 409, 'CONTROL: refused at first contact');
    const jump = skewClock(61000);
    try {
      const res = await fencedCall(env, 'unused', vOld);
      const body = await res.json();
      assert.equal(env.CARDS._m.get(keyT()), NEWER, `the jump let the stale delete through (answered ${res.status} ${JSON.stringify(body)})`);
      assert.equal(res.status, 409);
      assert.equal(body.retry, true);
    } finally { jump(); }
  } finally { restore(); }
});

test('🔴 r4 the card leaves the window only when the alarm fires AND KV re-read then equals the held card; a newer KV restarts it', async () => {
  const NEWER = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: NEWER });
  const life = env.CARD_LIFETIMES.storageOf('t');
  const restore = lagKv(env, keyT(), CARD);
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' })).status, 409, 'CONTROL: refused at first contact');
  assert.ok(life._alarm, 'adoption did not arm the alarm');
  restore(); // this location catches up with KV
  const jump = skewClock(61000);
  try {
    await env.CARD_LIFETIMES.alarm('t');        // due: KV now differs → the newer body is adopted, window restarts
    assert.equal(life._m.get('card:0').version, await cardVersion(NEWER), 'the alarm did not adopt the newer KV body');
    assert.equal(life._m.get('card:0').from, 'kv', 'a changed KV answer settled the card');
    assert.ok(life._alarm, 'the restarted window has no alarm');
    assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' })).status, 409, 'a write passed in the restarted window');
  } finally { jump(); }
  const later = skewClock(130000);
  try {
    await env.CARD_LIFETIMES.alarm('t');        // due again: KV equals the held card → settled
    assert.equal(life._m.get('card:0').from, 'kv-settled');
    assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' })).status, 200);
    assert.equal((await assetsOf(env)).unused?.b64, AVATAR_NEW, 'the write was made on the stale first-contact card');
    const stale = await fencedCall(env, 'unused', await cardVersion(CARD));
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).conflict, true);
  } finally { later(); }
});

test('r4 an alarm that comes due EARLY (before the window\'s end on its own clock) does not settle the card', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  await env.CARD_LIFETIMES.alarm('t'); // fired at once (a write-through retry, say): not yet due
  assert.equal(life._m.get('card:0').from, 'kv');
  assert.ok(life._alarm, 'the early alarm did not re-arm the window');
});

test('🔴 r4 P1 a first-contact adoption that lands after the DELETE keeps nothing: the dead generation\'s write answers stale_generation and leaves no key', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  const get = env.CARDS.get.bind(env.CARDS);
  const started = deferred(), release = deferred();
  let hold = true;
  env.CARDS.get = async (k) => { if (hold && k === keyT()) { hold = false; started.resolve(); await release.promise; } return get(k); };
  const writing = call(env, 'PUT', '/_api/card/t/asset/extra', { base64: 'QUJD', mime: 'image/png' });
  await Promise.race([started.promise, new Promise((_, no) => setTimeout(() => no(new Error('the write never read KV')), 2000))]);
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200); // the lifetime ends under the adoption
  release.resolve();
  const res = await writing;
  assert.equal(res.status, 409);
  assert.equal((await res.json()).stale_generation, true, 'a write adopted into an ended lifetime was not told so');
  assert.deepEqual([...life._m.keys()].filter((k) => k.startsWith('card:')), [], 'the deleted card was adopted back into the object');
});

// ── r5 (codex r4): a negative first-contact read is UNKNOWN; settlement retries are bounded and seen ──

/** a card with a referenced `pic` and an unreferenced `unused`, bytes the reviewer used */
const twoPictures = () => { const m = parseCard(CARD); m.assets = { pic: { mime: 'image/gif', b64: 'TkVX' }, unused: { mime: 'image/gif', b64: 'QUJD' } }; return serializeCard(m); };
/** an env whose OBJECT's KV view answers `miss(k)` keys with a (cached) miss; the Worker's view is true */
const envWithObjectView = (seed, miss) => {
  const env = { CARDS: fakeKv(seed), MCP_TOKEN_HASH: TOKEN_HASH };
  const view = { ...env.CARDS, get: async (k) => (miss(k) ? null : env.CARDS.get(k)) };
  const objectEnv = { ...env, CARDS: view };
  env.HOST_BINDINGS = hostBindingsNs(env);
  env.CARD_LIFETIMES = cardLifetimesNs(env, objectEnv);
  return { env, view };
};
const logged = async (fn) => {
  const lines = [], real = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try { await fn(); } finally { console.error = real; }
  return lines;
};

test('🔴 r5 P1 a first-contact KV MISS is unknown, not "no card": a save without base_version is refused, and the existing pictures survive (reviewer input)', async () => {
  const body = twoPictures();
  let missing = true;
  const { env } = envWithObjectView({ [keyT()]: body }, (k) => missing && (k === keyT() || k === 't'));
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(body).replace('hello', 'edited') });
  const answer = await res.json();
  assert.equal(env.CARDS._m.get(keyT()), body, `the existing card was overwritten (answered ${res.status} ${JSON.stringify(answer)})`);
  assert.equal(res.status, 409);
  assert.equal(answer.retry, true);
  assert.equal(answer.created, undefined);
  // the asset routes say the same — never a 404 "no card" from a miss
  const put = await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' });
  assert.equal(put.status, 409, 'a put_asset on an unknown card answered as if there were none');
  // CONTROL: once the object's view sees the card and its alarm settles it, the same save carries both pictures
  missing = false;
  const t1 = skewClock(61000);
  try { await env.CARD_LIFETIMES.alarm('t'); } finally { t1(); }      // positive read: adopted, window restarts
  const t2 = skewClock(122000);
  try {
    await env.CARD_LIFETIMES.alarm('t');                                // equal: settled
    const ok = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(body).replace('hello', 'edited') });
    const okBody = await ok.json();
    assert.equal(ok.status, 200, JSON.stringify(okBody));
    assert.equal(okBody.created, false);
    assert.equal(okBody.assets_carried, 2);
  } finally { t2(); }
});

test('🔴 r5 P1 an explicit create (create: true, the registry\'s word) makes a card on a handle the object has never seen; without it a miss is refused', async () => {
  const env = firstContactEnv({});
  const plain = await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD) });
  assert.equal(plain.status, 409, 'a KV miss was taken as proof that no card exists');
  assert.equal((await plain.json()).retry, true);
  const made = await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD), create: true });
  assert.equal(made.status, 200);
  assert.equal((await made.json()).created, true);
});

test('🔴 r5 P1 create: true on a handle that has a card is a conflict, not an overwrite', async () => {
  const env = envWith({ t: CARD });
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: NEXT, create: true });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.conflict, true);
  assert.equal(body.current, await cardVersion(CARD));
  assert.equal(await bodyOf(env), CARD);
});

test('r5 P1 a generation the object itself started (by a DELETE) knows it has no card: a create there needs no flag', async () => {
  const env = firstContactEnv({});
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), create: true })).status, 200);
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  const again = await call(env, 'PUT', '/_api/card/t', { markdown: NEXT });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).created, true);
});

test('🔴 r5 P2 a settlement read that FAILS once re-arms the alarm; the next read settles (reviewer input)', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' })).status, 409, 'CONTROL: first contact');
  const get = env.CARDS.get.bind(env.CARDS);
  let fail = true;
  env.CARDS.get = async (k) => { if (fail && (k === keyT() || k === 't')) { fail = false; throw new Error('kv read failed'); } return get(k); };
  const t1 = skewClock(61000);
  try { await env.CARD_LIFETIMES.alarm('t'); } finally { t1(); }
  assert.ok(life._alarm, 'a failed settlement read left no alarm: every write would retry forever');
  assert.equal(life._m.get('card:0').from, 'kv');
  const t2 = skewClock(400000);
  try { await env.CARD_LIFETIMES.alarm('t'); } finally { t2(); }
  assert.equal(life._m.get('card:0').from, 'kv-settled', 'the good read after a failed one did not settle');
});

test('🔴 r5 P2 an adopted card whose alarm is gone gets one back on the next write', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  life._alarm = null; // consumed without a replacement (a crash, a failed setAlarm)
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  assert.ok(life._alarm, 'the write did not repair the missing alarm');
});

test('🔴 r5 P2 after the cap: an adopted card settles from its last positive read, and says so in a structured log line', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  env.CARDS.get = async () => { throw new Error('kv down'); };
  const lines = await logged(async () => {
    for (let i = 1; i <= 40 && life._m.get('card:0').from === 'kv'; i++) {
      const t = skewClock(i * 3600000);
      try { await env.CARD_LIFETIMES.alarm('t'); } finally { t(); }
    }
  });
  assert.equal(life._m.get('card:0').from, 'kv-settled', 'the retries never ended');
  const events = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.ok(events.some((e) => e.event === 'card_settled_from_last_positive' && e.handle === 't'), `no structured line: ${lines.join(' | ')}`);
});

test('🔴 r5 P2 after the cap with NO positive read: still refusing, never silently — a structured log line each time, and the alarm stays armed', async () => {
  const env = firstContactEnv({});
  const life = env.CARD_LIFETIMES.storageOf('fresh');
  assert.equal((await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD) })).status, 409);
  const lines = await logged(async () => {
    for (let i = 1; i <= 40; i++) {
      const t = skewClock(i * 3600000);
      try { await env.CARD_LIFETIMES.alarm('fresh'); } finally { t(); }
    }
  });
  assert.ok(life._alarm, 'the object stopped trying');
  const events = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.ok(events.some((e) => e.event === 'card_settlement_stuck' && e.handle === 'fresh'), `no structured line: ${lines.join(' | ')}`);
  assert.equal((await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD) })).status, 409, 'an unknown card was taken as empty after the cap');
});

test('🔴 r5 P3 the COMMIT re-checks base_version: a save held at Web Risk after its preflight passed is refused once a put_asset lands, naming the new version', async () => {
  const env = envWith({ t: CARD });
  const read = await versionOf(env);
  const started = deferred(), release = deferred();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { started.resolve(); await release.promise; return new Response('{}', { headers: { 'content-type': 'application/json' } }); };
  try {
    const saving = call({ ...env, WEB_RISK_API_KEY: 'fixture-only' }, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('hello', 'saved over'), base_version: read });
    await started.promise; // past the preflight, waiting on Web Risk
    const put = await (await call(env, 'PUT', '/_api/card/t/asset/extra', { base64: AVATAR_NEW, mime: 'image/png' })).json();
    release.resolve();
    const res = await saving;
    const body = await res.json();
    assert.equal(res.status, 409, `the commit wrote over a put that landed after the preflight: ${JSON.stringify(body)}`);
    assert.equal(body.conflict, true);
    assert.equal(body.current, put.version);
    assert.equal((await assetsOf(env)).extra?.b64, AVATAR_NEW);
  } finally { globalThis.fetch = realFetch; release.resolve(); }
});

// ── r6 (codex r5): create never erases; the publisher can create; the backoff's last delay is waited ──
import { publishCard } from '../publish.mjs';

test('whole-card publishing accepts retained GIF and AVIF originals, including older generic types', async () => {
  const avifHeader = Buffer.alloc(20);
  avifHeader.writeUInt32BE(20);
  avifHeader.write('ftypavif', 4, 'ascii');
  avifHeader.write('avif', 16, 'ascii');
  for (const oldType of [false, true]) {
    const model = parseCard(CARD);
    model.assets = {
      pic: { mime: oldType ? 'application/octet-stream' : 'image/gif', b64: GIF },
      unused: { mime: oldType ? 'application/octet-stream' : 'image/avif', b64: avifHeader.toString('base64') },
    };
    const env = envWith({});
    const api = async (method, path, body) => {
      const res = await call(env, method, path, body);
      return { status: res.status, json: await res.json() };
    };
    const published = await publishCard(api, 't', serializeCard(model), { create: true });
    assert.equal(published.status, 200, JSON.stringify(published.json));
    assert.deepEqual(published.json.uploaded.sort(), ['pic', 'unused']);
    const stored = parseCard(await bodyOf(env));
    assert.equal(stored.assets.pic.mime, 'image/gif');
    assert.equal(stored.assets.unused.mime, 'image/avif');
    assert.equal(stored.assets.pic.b64, GIF);
    assert.equal(stored.assets.unused.b64, model.assets.unused.b64);
  }
});

/** run the object's alarm AT the time it is scheduled for (a fixed clock), and say when that was */
const fireAtSchedule = async (env, name) => {
  const at = env.CARD_LIFETIMES.storageOf(name)._alarm;
  const real = Date.now;
  Date.now = () => at;
  try { await env.CARD_LIFETIMES.alarm(name); } finally { Date.now = real; }
  return at;
};

test('🔴 r6 P1 create: true never erases a card the Worker can see, whatever the object\'s view says (reviewer input)', async () => {
  const body = twoPictures();
  const { env } = envWithObjectView({ [keyT()]: body }, (k) => k === keyT() || k === 't');
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(body).replace('hello', 'edited'), create: true });
  const answer = await res.json();
  assert.equal(env.CARDS._m.get(keyT()), body, `create erased the existing card (answered ${res.status} ${JSON.stringify(answer)})`);
  assert.equal(res.status, 409);
  assert.equal(answer.conflict, true);
  assert.equal(answer.current, await cardVersion(body));
});

test('🔴 r6 P1 create: true reads KV itself, in its own queue slot: a card that appeared since the object\'s miss is adopted and the create refused', async () => {
  const base = fakeKv({});
  const objectEnv = { CARDS: base, MCP_TOKEN_HASH: TOKEN_HASH };
  const workerView = { ...base, get: async (k) => (k === keyT() || k === 't' ? null : base.get(k)) };
  const env = { CARDS: workerView, MCP_TOKEN_HASH: TOKEN_HASH, CARD_LIFETIMES: cardLifetimesNs(objectEnv, objectEnv), HOST_BINDINGS: hostBindingsNs(objectEnv) };
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 409, 'CONTROL: unknown at first contact');
  const body = twoPictures();
  await base.put(keyT(), body); // the card the object's first read missed
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(body).replace('hello', 'edited'), create: true });
  const answer = await res.json();
  assert.equal(base._m.get(keyT()), body, `create erased the card its own read could see (answered ${res.status} ${JSON.stringify(answer)})`);
  assert.equal(res.status, 409);
  assert.equal(answer.current, await cardVersion(body));
  assert.equal(env.CARD_LIFETIMES.storageOf('t')._m.get('card:0').from, 'kv', 'the card the create read was not adopted');
});

test('🔴 r6 P2 the whole-card publisher creates a fresh handle when its caller says it is new (create), pictures and all', async () => {
  const env = firstContactEnv({});
  const api = async (method, path, body) => { const r = await call(env, method, path, body); return { status: r.status, json: await r.json() }; };
  const fat = twoPictures();
  const res = await publishCard(api, 'fresh', fat.replace('card-page: t', 'card-page: fresh'), { create: true });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.uploaded.sort(), ['pic', 'unused']);
  assert.deepEqual(Object.keys(parseCard(await bodyOf(env, 'fresh')).assets).sort(), ['pic', 'unused']);
  // CONTROL: without the caller's word, a 404 is not taken as proof — nothing is written, and it says so
  const env2 = firstContactEnv({});
  const api2 = async (method, path, body) => { const r = await call(env2, method, path, body); return { status: r.status, json: await r.json() }; };
  const refused = await publishCard(api2, 'fresh', fat);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.retry, true);
});

test('🔴 r6 P3 an adopted card waits out EVERY backoff delay, the last 300 s included, before it trusts its last positive read (reviewer timing)', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/x', { base64: 'QUJD', mime: 'image/png' })).status, 409);
  const adoptedAt = life._m.get('card:0').settleAt - CardLifetime.KV_WINDOW_MS;
  env.CARDS.get = async () => null; // every settlement read misses
  const at = [];
  for (let i = 0; i < 20 && life._m.get('card:0').from === 'kv'; i++) at.push(Math.round((await fireAtSchedule(env, 't') - adoptedAt) / 1000));
  assert.deepEqual(at, [60, 65, 75, 95, 135, 215, 375, 675, 975], 'the alarms did not run at the full schedule');
  assert.equal(life._m.get('card:0').from, 'kv-settled');
});

test('🔴 r6 P3 an unknown card logs stuck only after the full schedule, then keeps retrying every 300 s', async () => {
  const env = firstContactEnv({});
  const life = env.CARD_LIFETIMES.storageOf('fresh');
  assert.equal((await call(env, 'PUT', '/_api/card/fresh', { markdown: thinCard(CARD) })).status, 409);
  const adoptedAt = life._m.get('card:0').settleAt - CardLifetime.KV_WINDOW_MS;
  const at = [], stuck = [];
  const lines = await logged(async () => {
    for (let i = 0; i < 11; i++) {
      at.push(Math.round((await fireAtSchedule(env, 'fresh') - adoptedAt) / 1000));
    }
  });
  assert.deepEqual(at, [60, 65, 75, 95, 135, 215, 375, 675, 975, 1275, 1575]);
  const events = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.event === 'card_settlement_stuck');
  assert.deepEqual(events.map((e) => e.attempts), [9, 10, 11], 'stuck was logged before the schedule ran out (or not each time after)');
});

// ── r7 (codex r6): the publisher's create never updates; the preflight's own veto is tested ───────

test('🔴 r7 P1 publishCard with create on a handle that HAS a card is refused — the API\'s own conflict, nothing uploaded, nothing saved (reviewer input)', async () => {
  const env = envWith({ t: twoPictures() });
  const api = async (method, path, body) => { const r = await call(env, method, path, body); return { status: r.status, json: await r.json() }; };
  const before = await bodyOf(env);
  const incoming = (() => { const m = parseCard(twoPictures().replace('hello', 'NEW OWNER CONTENT')); m.assets.extra = { mime: 'image/png', b64: AVATAR_NEW }; return serializeCard(m); })();
  const res = await publishCard(api, 't', incoming, { create: true });
  assert.equal(await bodyOf(env), before, `the publisher updated a card it was told to create (answered ${res.status} ${JSON.stringify(res.json)})`);
  assert.equal(res.status, 409);
  // the same answer the API gives a create on this handle
  const direct = await api('PUT', '/_api/card/t', { markdown: thinCard(incoming), create: true });
  assert.equal(direct.status, 409, 'CONTROL: the API refuses this create');
  assert.deepEqual({ conflict: res.json.conflict, expected: res.json.expected, current: res.json.current },
    { conflict: direct.json.conflict, expected: direct.json.expected, current: direct.json.current });
  assert.equal(res.json.uploaded, undefined);
  // CONTROL: the ordinary update (no create) still publishes over it, as it always has
  assert.equal((await publishCard(api, 't', incoming)).status, 200);
});

test('🔴 r7 P3 the PREFLIGHT carries the Worker\'s seen version: a create dry run on a card only the Worker can see is refused before Web Risk', async () => {
  const body = twoPictures();
  const { env } = envWithObjectView({ [keyT()]: body }, (k) => k === keyT() || k === 't');
  const queried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => { queried.push(String(u)); return new Response('{}', { headers: { 'content-type': 'application/json' } }); };
  try {
    const res = await call({ ...env, WEB_RISK_API_KEY: 'fixture-only' }, 'PUT', '/_api/card/t',
      { markdown: thinCard(body).replace('hello', 'edited'), create: true, dry_run: true });
    const answer = await res.json();
    assert.equal(res.status, 409, `a create dry run over a card the Worker saw validated: ${JSON.stringify(answer)}`);
    assert.equal(answer.conflict, true);
    assert.equal(answer.current, await cardVersion(body));
    assert.deepEqual(queried, [], 'the refusal came after Web Risk — not from the preflight');
  } finally { globalThis.fetch = realFetch; }
});

// reef#2725 — an `embed` is the author's own HTML, and it counts against the card's byte ceiling like
// everything else in the file. When its HTML is why a save is over, the refusal says WHICH embed:
// "the card is too big" alone sends the author to look at their pictures.
test('🔴 reef#2725 a save whose embed blows the byte ceiling is refused 413, naming that embed', async () => {
  const env = envWith({ t: CARD });
  const before = await versionOf(env);
  const html = '<p>' + 'x'.repeat(26 * 1024 * 1024) + '</p>';
  const md = thinCard(CARD).replace(/\n*$/, '\n') + `- [ ] %% card: embed w=6 %% ${html}\n`;
  assert.ok(parseCard(md).cells.some((c) => c.type === 'embed'), 'the fixture did not add an embed cell — this measures nothing');
  const res = await call(env, 'PUT', '/_api/card/t', { markdown: md });
  assert.equal(res.status, 413);
  const { error } = await res.json();
  assert.match(error, /The embed at #\d+ is \d+ bytes of HTML/, `the refusal does not name the embed: ${error}`);
  assert.equal(await versionOf(env), before, 'something was written');
  // CONTROL: over the ceiling for a reason that is NOT the embed, the embed is not blamed
  const other = thinCard(CARD).replace('hello', '中'.repeat(9 * 1024 * 1024)).replace(/\n*$/, '\n') + '- [ ] %% card: embed w=6 %% <p>x</p>\n';
  const res2 = await call(env, 'PUT', '/_api/card/t', { markdown: other });
  assert.equal(res2.status, 413);
  assert.doesNotMatch((await res2.json()).error, /embed/);
});

// ── the two prefixes: `/_api/cards/<handle>…` beside `/_api/card/<handle>…` ───────────────────────
//
// Every route under `/_api/card/<handle>` also answers at `/_api/cards/<handle>` (card-api.mjs
// `resourceOf`; docs/VOCABULARY.md, "Routes"). The table below is every route, each with its
// refusals, and each row is a short story played twice on two stores seeded alike: once as written
// and once on the other prefix. Step by step the two answers must be the same status, the same
// headers and the same bytes, and the two stores must end holding the same keys and values.
//
// These call the API as imported, never through the twin switch above: the comparison is its own
// two runs. (card-api-cards-twin.test.mjs is the other half: every older test in this file, again,
// on the new prefix.)
//
// Three things differ between any two runs and are levelled before comparing, on both sides alike:
// a generation a DELETE starts is random, a stop and a tombstone record the time, and the API
// answers with the path it was called on (asserted exactly, further down).
const level = (text) => String(text)
  .replace(/\b[0-9a-f]{24}\b/g, '<gen>')
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, '<time>')
  .replaceAll('/_api/cards/', '/_api/card/');
const SAVED = thinCard(CARD).replace('hello', 'edited');
const lastVersion = (answers) => answers.findLast((a) => a.json && a.json.version).json.version;

/** [method, path as written for the old prefix, { body, token, headers }] — headers may read the answers so far */
const ROUTE_STORIES = {
  'get_cards: a card, no card, a bad handle, an upper-case handle': [
    ['GET', '/_api/card/t'], ['GET', '/_api/card/nobody'], ['GET', '/_api/card/' + encodeURIComponent('bad handle!')], ['GET', '/_api/card/T'],
  ],
  'auth: no token and a wrong token, on every route': [
    ...['', '/full', '/lifetime', '/stop', '/asset/pic', '/asset/pic/fenced'].flatMap((tail) => [
      ['GET', `/_api/card/t${tail}`, { token: null }], ['PUT', `/_api/card/t${tail}`, { token: 'wrong', body: { markdown: SAVED } }],
      ['DELETE', `/_api/card/t${tail}`, { token: null }],
    ]),
    ['GET', '/_api/card/t'],
  ],
  'auth: no MCP_TOKEN_HASH configured fails closed': { noHash: true, steps: [
    ['GET', '/_api/card/t'], ['PUT', '/_api/card/t', { body: { markdown: SAVED } }], ['DELETE', '/_api/card/t'], ['PUT', '/_api/card/t/stop'],
  ] },
  'full: the bytes, no card, another method, a bad handle, an empty handle': [
    ['GET', '/_api/card/t/full'], ['GET', '/_api/card/nobody/full'], ['POST', '/_api/card/t/full'], ['GET', '/_api/card/bad%20handle/full'], ['GET', '/_api/card//full'],
  ],
  'lifetime: the generation, another method, a bad handle': [
    ['GET', '/_api/card/t/lifetime'], ['POST', '/_api/card/t/lifetime'], ['GET', '/_api/card/-bad/lifetime'], ['GET', '/_api/card//lifetime'],
  ],
  'save_cards: a save, a dry run, a stale base, an empty body, a wrong type, other methods': [
    ['PUT', '/_api/card/t', { body: { markdown: SAVED, dry_run: true } }],
    ['PUT', '/_api/card/t', { body: { markdown: SAVED } }],
    ['GET', '/_api/card/t'],
    ['PUT', '/_api/card/t', { body: { markdown: thinCard(CARD), base_version: 'not-the-version' } }],
    ['PUT', '/_api/card/t', { body: { markdown: '' } }],
    ['PUT', '/_api/card/t', { body: { markdown: SAVED, base_version: 7 } }],
    ['PUT', '/_api/card/t', { body: { markdown: thinCard(CARD) } }],
    ['POST', '/_api/card/t', { body: { markdown: SAVED } }], ['PATCH', '/_api/card/t'],
    ['GET', '/_api/card/t/full'],
  ],
  'save_cards: a new handle needs create, and create over a card is a conflict': [
    ['PUT', '/_api/card/fresh', { body: { markdown: SAVED, base_version: 'anything' } }],
    ['PUT', '/_api/card/fresh', { body: { markdown: SAVED, create: true } }],
    ['PUT', '/_api/card/fresh', { body: { markdown: SAVED, create: true } }],
    ['GET', '/_api/card/fresh'], ['GET', '/_api/card/fresh/lifetime'],
  ],
  'stop: stop, the owner read while stopped, resume, other methods, near misses': [
    ['PUT', '/_api/card/t/stop', { body: { reason: 'owner asked' } }], ['GET', '/_api/card/t/full'], ['GET', '/_api/card/t'],
    ['DELETE', '/_api/card/t/stop'], ['GET', '/_api/card/t/stop'], ['POST', '/_api/card/t/stop'],
    ['PUT', '/_api/card/bad%20handle/stop'], ['PUT', '/_api/card//stop'],
    ['PUT', '/_api/card/t/stopped'], ['PUT', '/_api/card/t/stop/extra'],
  ],
  'put_asset and delete_asset: put, bad input, referenced, unreferenced, missing, no card': [
    ['PUT', '/_api/card/t/asset/fresh', { body: { base64: GIF, mime: 'image/gif' } }],
    ['PUT', '/_api/card/t/asset/fresh', { body: { base64: '!!not base64!!' } }],
    ['PUT', '/_api/card/t/asset/fresh', { body: { base64: 7 } }],
    ['PUT', '/_api/card/t/asset/' + encodeURIComponent('bad id!'), { body: { base64: GIF } }],
    ['DELETE', '/_api/card/t/asset/pic'], ['DELETE', '/_api/card/t/asset/unused'], ['DELETE', '/_api/card/t/asset/nope'],
    ['GET', '/_api/card/t/asset/pic'], ['GET', '/_api/card/nobody/asset/pic'], ['PUT', '/_api/card/nobody/asset/pic', { body: { base64: GIF } }],
    ['PUT', '/_api/card/bad%20handle/asset/pic', { body: { base64: GIF } }], ['PUT', '/_api/card/t/asset/pic/extra', { body: { base64: GIF } }],
    ['GET', '/_api/card/t'],
  ],
  'fenced delete_asset: no If-Version, a stale one, the current one, referenced, other methods': [
    ['GET', '/_api/card/t'],
    ['DELETE', '/_api/card/t/asset/unused/fenced'],
    ['DELETE', '/_api/card/t/asset/unused/fenced', { headers: { 'if-version': '   ' } }],
    ['DELETE', '/_api/card/t/asset/unused/fenced', { headers: { 'if-version': 'stale' } }],
    ['DELETE', '/_api/card/t/asset/pic/fenced', { headers: (answers) => ({ 'if-version': lastVersion(answers) }) }],
    ['DELETE', '/_api/card/t/asset/unused/fenced', { headers: (answers) => ({ 'if-version': lastVersion(answers) }) }],
    ['DELETE', '/_api/card/t/asset/unused/fenced', { headers: (answers) => ({ 'if-version': lastVersion(answers) }) }],
    ['PUT', '/_api/card/t/asset/pic/fenced', { body: { base64: GIF } }], ['GET', '/_api/card/t/asset/pic/fenced'],
    ['DELETE', '/_api/card/nobody/asset/pic/fenced', { headers: { 'if-version': 'x' } }],
    ['DELETE', '/_api/card/t/asset/' + encodeURIComponent('bad id!') + '/fenced', { headers: { 'if-version': 'x' } }],
    ['DELETE', '/_api/card/bad%20handle/asset/pic/fenced', { headers: { 'if-version': 'x' } }],
    ['GET', '/_api/card/t'],
  ],
  'delete_card: a bad If-Generation, a stale one, the current one, again, then the handle is free': [
    ['DELETE', '/_api/card/t', { headers: { 'if-generation': 'abc' } }],
    ['DELETE', '/_api/card/t', { headers: { 'if-generation': '0123456789abcdef01234567' } }],
    ['GET', '/_api/card/t'],
    ['DELETE', '/_api/card/t', { headers: { 'if-generation': '0' } }],
    ['GET', '/_api/card/t'], ['GET', '/_api/card/t/full'], ['GET', '/_api/card/t/lifetime'],
    ['DELETE', '/_api/card/t'],
    ['PUT', '/_api/card/t', { body: { markdown: SAVED, create: true } }],
    ['GET', '/_api/card/t'],
    ['DELETE', '/_api/card/nobody'], ['DELETE', '/_api/card/bad%20handle'],
  ],
  // This Worker keeps no list of reserved handles (the registry that hands names out does), so a
  // word that is also a route's own name is a handle like any other, on both prefixes.
  'a handle that is also a route word (cards, card, try, preview, vanity, report, stop, full, asset)': [
    ...['cards', 'card', 'try', 'preview', 'vanity', 'report', 'stop', 'full', 'asset'].flatMap((word) => [
      ['GET', `/_api/card/${word}`],
      ['PUT', `/_api/card/${word}`, { body: { markdown: SAVED, create: true } }],
      ['GET', `/_api/card/${word}`], ['GET', `/_api/card/${word}/full`], ['GET', `/_api/card/${word}/lifetime`],
      ['PUT', `/_api/card/${word}/asset/fresh`, { body: { base64: GIF, mime: 'image/gif' } }],
      ['PUT', `/_api/card/${word}/stop`], ['DELETE', `/_api/card/${word}/stop`],
    ]),
    ['POST', '/_api/cards', { body: { handles: ['cards', 'card', 'try', 'nobody'] } }],
    ['DELETE', '/_api/card/cards'], ['GET', '/_api/card/cards'], ['GET', '/_api/card/card'],
  ],
  'no handle, and broken percent-encoding': [
    ['GET', '/_api/card/'], ['PUT', '/_api/card/', { body: { markdown: SAVED } }], ['POST', '/_api/card/'], ['DELETE', '/_api/card/'],
    ['GET', '/_api/card//'], ['GET', '/_api/card//asset/pic'], ['GET', '/_api/card/t/'], ['GET', '/_api/card/t/asset/'],
    ['GET', '/_api/card/%E0%A4'], ['GET', '/_api/card/t/asset/%zz'], ['GET', '/_api/card/%/asset/pic'], ['DELETE', '/_api/card/%/asset/pic/fenced', { headers: { 'if-version': 'x' } }],
    ['GET', '/_api/card/%/full'], ['GET', '/_api/card/%/lifetime'], ['PUT', '/_api/card/%/stop'],
  ],
};

const playStory = async (story, prefixed) => {
  const { steps, noHash = false } = Array.isArray(story) ? { steps: story } : story;
  const env = envWith({ t: CARD });
  if (noHash) delete env.MCP_TOKEN_HASH;
  const answers = [];
  for (const [method, path, { body, token = TOKEN, headers = {} } = {}] of steps) {
    const url = new URL('https://card.feelreef.com' + prefixed(path));
    const res = await handleApiAsWritten(new Request(url, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(typeof headers === 'function' ? headers(answers) : headers),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env, url);
    assert.ok(res, `${method} ${url.pathname} was not answered by the API at all`);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* the owner read answers markdown */ }
    answers.push({ step: `${method} ${path}`, status: res.status, headers: [...res.headers].sort(), body: text, json });
  }
  return { answers, store: [...env.CARDS._m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) };
};
const levelled = ({ answers, store }) => ({
  answers: answers.map(({ step, status, headers, body }) => ({ step, status, headers, body: level(body) })),
  store: JSON.parse(level(JSON.stringify(store))),
});

for (const [name, story] of Object.entries(ROUTE_STORIES)) {
  test(`🔴 both prefixes — ${name}: /_api/cards/<handle>… answers what /_api/card/<handle>… answers`, async () => {
    const old = await playStory(story, (p) => p);
    const neu = await playStory(story, onCards);
    assert.deepEqual(levelled(neu), levelled(old));
  });
}

test('🔴 both prefixes — CONTROL: the stories reach every kind of answer, and each route answers 200 somewhere', async () => {
  // what the table above is worth. A table of 404s would compare equal on any two prefixes, so: on
  // the OLD prefix, every refusal class shows up, and every route has a step that succeeds.
  const seen = new Set(), ok = new Set();
  for (const story of Object.values(ROUTE_STORIES)) {
    for (const a of (await playStory(story, (p) => p)).answers) {
      seen.add(a.status);
      if (a.status === 200) ok.add(a.step.replace(/\/_api\/card\/[^/]+/, '/_api/card/<handle>').replace(/\/asset\/[^/]+/, '/asset/<id>'));
    }
  }
  for (const status of [200, 400, 401, 404, 405, 409, 412, 503]) assert.ok(seen.has(status), `no step of any story answers ${status}`);
  for (const route of ['GET /_api/card/<handle>', 'PUT /_api/card/<handle>', 'DELETE /_api/card/<handle>',
    'GET /_api/card/<handle>/full', 'GET /_api/card/<handle>/lifetime', 'PUT /_api/card/<handle>/stop', 'DELETE /_api/card/<handle>/stop',
    'PUT /_api/card/<handle>/asset/<id>', 'DELETE /_api/card/<handle>/asset/<id>', 'DELETE /_api/card/<handle>/asset/<id>/fenced']) {
    assert.ok(ok.has(route), `no story has a ${route} that succeeds`);
  }
});

test('🔴 both prefixes — the list stays where it was: POST /_api/cards is list_cards, and only that exact path', async () => {
  const env = envWith({ t: CARD, other: CARD });
  const list = await call(env, 'POST', '/_api/cards', { handles: ['t', 'other', 'nope'] });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).cards.map((c) => c.handle), ['t', 'other']);
  // no handle is not a handle: neither prefix reads the bare word, or a trailing slash, as one
  for (const [method, path] of [['GET', '/_api/cards'], ['PUT', '/_api/cards'], ['DELETE', '/_api/cards'],
    ['POST', '/_api/cards/'], ['GET', '/_api/cards/'], ['POST', '/_api/card'], ['GET', '/_api/card'], ['GET', '/_api/card/']]) {
    const url = new URL('https://card.feelreef.com' + path);
    const res = await handleApiAsWritten(new Request(url, { method, headers: { authorization: `Bearer ${TOKEN}` } }), env, url);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.deepEqual(await res.json(), { error: `No such endpoint: ${path}` }, `${method} ${path}`);
  }
  // a handle spelled `cards` is one handle on either prefix, and the list still lists
  assert.equal((await call(env, 'PUT', '/_api/card/cards', { markdown: SAVED, create: true })).status, 200);
  for (const path of ['/_api/card/cards', '/_api/cards/cards']) {
    const url = new URL('https://card.feelreef.com' + path);
    const res = await handleApiAsWritten(new Request(url, { headers: { authorization: `Bearer ${TOKEN}` } }), env, url);
    assert.equal(res.status, 200, path);
    assert.equal((await res.json()).handle, 'cards', path);
  }
  assert.deepEqual((await (await call(env, 'POST', '/_api/cards', { handles: ['cards'] })).json()).cards.map((c) => c.handle), ['cards']);
  // POST to a handle is not the list: it is a method the handle's route refuses
  const url = new URL('https://card.feelreef.com/_api/cards/t');
  const post = await handleApiAsWritten(new Request(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: '{"handles":["t"]}' }), env, url);
  assert.equal(post.status, 405);
});

test('🔴 both prefixes — an answer that names a path names the one it was called on', async () => {
  const env = envWith({ t: CARD });
  const ask = async (method, path, headers = {}) => {
    const url = new URL('https://card.feelreef.com' + path);
    return (await handleApiAsWritten(new Request(url, { method, headers: { authorization: `Bearer ${TOKEN}`, ...headers } }), env, url)).json();
  };
  // an unknown endpoint is echoed whole
  assert.deepEqual(await ask('PUT', '/_api/card/t/stopped'), { error: 'No such endpoint: /_api/card/t/stopped' });
  assert.deepEqual(await ask('PUT', '/_api/cards/t/stopped'), { error: 'No such endpoint: /_api/cards/t/stopped' });
  // the DELETE that refuses a malformed If-Generation says where to read a good one: beside the door the caller used
  assert.match((await ask('DELETE', '/_api/card/t', { 'if-generation': 'abc' })).why, /GET \/_api\/card\/t\/lifetime returned/);
  assert.match((await ask('DELETE', '/_api/cards/t', { 'if-generation': 'abc' })).why, /GET \/_api\/cards\/t\/lifetime returned/);
  // nothing else moved: the other routes under /_api/ have one spelling each
  for (const path of ['/_api/previews', '/_api/trys/x', '/_api/vanitys/t', '/_api/cardss/t', '/_api/Cards/t']) {
    assert.deepEqual(await ask('GET', path), { error: `No such endpoint: ${path}` }, path);
  }
});

// ── the exchange state (tile#336) ────────────────────────────────────────────────────────────────
// The platform writes `in` / `out` with the cardtile API bearer, under the current lifetime, and the page
// reads it beside the body. Every write here is paired with the refusal beside it.

test('tile#336 pool: PUT {in:true|false} stores in/out under the current generation; DELETE clears it; nothing else moves', async () => {
  const env = envWith({ t: CARD, 'stop:other:0': '{}' });
  const before = [...env.CARDS._m];
  const writes = [];
  const put = env.CARDS.put.bind(env.CARDS);
  env.CARDS.put = async (k, v, o) => { writes.push(k); await put(k, v, o); };
  const inRes = await call(env, 'PUT', '/_api/card/T/pool', { in: true });
  assert.equal(inRes.status, 200);
  assert.deepEqual(await inRes.json(), { handle: 't', gen: '0', in: true });
  assert.equal(env.CARDS._m.get(poolKey('t', '0')), 'in');
  const outRes = await call(env, 'PUT', '/_api/card/t/pool', { in: false });
  assert.deepEqual(await outRes.json(), { handle: 't', gen: '0', in: false });
  assert.equal(env.CARDS._m.get(poolKey('t', '0')), 'out');
  assert.deepEqual(writes, ['pool:t:0', 'pool:t:0'], 'a pool write touches its own key and nothing else');
  for (let i = 0; i < 2; i++) {
    const cleared = await call(env, 'DELETE', '/_api/card/t/pool');
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { handle: 't', gen: '0', in: null });
  }
  assert.deepEqual([...env.CARDS._m], before, 'DELETE returns the store to absent');
});

test('tile#336 pool: anything but a boolean `in` is refused and writes nothing (control: a boolean is taken)', async () => {
  for (const body of [undefined, {}, { in: 'true' }, { in: 1 }, { in: null }, { in: 'in' }, { pool: true }, [true]]) {
    const env = envWith({ t: CARD });
    const res = await call(env, 'PUT', '/_api/card/t/pool', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: '`in` must be true or false. Nothing was written.' });
    assert.equal(env.CARDS._m.has(poolKey('t', '0')), false, `${JSON.stringify(body)} wrote a pool key`);
  }
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t/pool', { in: true })).status, 200, 'CONTROL');
});

test('tile#336 pool: the cardtile API bearer guards it both ways; bad handles and other methods are refused', async () => {
  for (const method of ['PUT', 'DELETE']) {
    const env = envWith({ t: CARD, [poolKey('t', '0')]: 'out' });
    const before = [...env.CARDS._m];
    assert.equal((await call(env, method, '/_api/card/t/pool', { in: true }, null)).status, 401);
    assert.equal((await call(env, method, '/_api/card/t/pool', { in: true }, 'wrong')).status, 401);
    assert.equal((await call({ ...env, MCP_TOKEN_HASH: null }, method, '/_api/card/t/pool', { in: true })).status, 503);
    assert.deepEqual([...env.CARDS._m], before, 'a refused pool write changed the store');
    assert.equal((await call(env, method, '/_api/card/t/pool', { in: true })).status, 200, 'CONTROL: the bearer is accepted');
    assert.equal(env.CARDS._m.get(poolKey('t', '0')) ?? null, method === 'PUT' ? 'in' : null);
  }
  const env = envWith({ t: CARD });
  for (const method of ['GET', 'POST', 'PATCH']) {
    assert.equal((await call(env, method, '/_api/card/t/pool', method === 'GET' ? undefined : { in: true })).status, 405, method);
  }
  assert.equal((await call(env, 'PUT', '/_api/card/bad%20handle/pool', { in: true })).status, 400);
  assert.equal((await call(env, 'PUT', '/_api/card//pool', { in: true })).status, 400);
  assert.equal((await call(env, 'PUT', '/_api/card/t/pool/extra', { in: true })).status, 404);
  assert.equal([...env.CARDS._m.keys()].some((k) => k.startsWith('pool:')), false);
});

test('🔴 tile#336 pool: a write admitted before delete + reuse is refused (409) and is inert on the next owner', async () => {
  const env = envWith({ t: CARD });
  const held = holdPut(env, (k) => k.startsWith('pool:t'));
  const pending = call(env, 'PUT', '/_api/card/t/pool', { in: true });
  await held.started;
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  held.release();
  const late = await pending;
  assert.equal(late.status, 409);
  assert.equal((await late.json()).stale_generation, true);
  assert.equal(env.CARDS._m.get(poolKey('t', '0')), 'in', 'CONTROL: the stale write did land, on the ended lifetime');
  const fresh = await (await page(env, '/t')).text();
  assert.ok(fresh.includes('Next owner') && !/data-pool|reef\.cards\//.test(fresh), "a former owner's exchange state reached the next owner's page");
  // CONTROL: a write in the current lifetime does reach the page
  const gen = env.CARDS._m.get(genKey('t'));
  assert.deepEqual(await (await call(env, 'PUT', '/_api/card/t/pool', { in: true })).json(), { handle: 't', gen, in: true });
  assert.match(await (await page(env, '/t')).text(), /data-pool="card"/);
});

/**
 * A PUT whose body has not arrived yet: the stream hands over nothing until `release()`, and
 * `started` resolves the first time the handler asks it for bytes — i.e. when it is waiting on
 * `request.json()`. A real stream, not a stubbed `json`, so the twin run (which re-makes the Request
 * on the other prefix and passes the same body along) holds it too.
 */
const heldBodyPut = (env, path, value) => {
  const started = deferred(), release = deferred();
  const body = new ReadableStream({
    async pull(c) {
      started.resolve();
      await release.promise;
      c.enqueue(new TextEncoder().encode(JSON.stringify(value)));
      c.close();
    },
  }, { highWaterMark: 0 });
  const url = new URL('https://card.feelreef.com' + path);
  const req = new Request(url, {
    method: 'PUT',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body,
    duplex: 'half',
  });
  return { pending: handleApi(req, env, url), started: started.promise, release: () => release.resolve() };
};

test('🔴 tile#336 pool: a PUT still reading its body when the handle is deleted and reused is refused (409); the next owner is untouched', async () => {
  // review r1 on #337: the generation was read AFTER the body, so a body held across delete + reuse
  // was written under the NEW owner's generation and answered 200. `in: false` would have overwritten
  // a next owner's `in`, so both values are run, each against a next owner whose state differs from it.
  for (const value of [true, false]) {
    const env = envWith({ t: CARD });
    const held = heldBodyPut(env, '/_api/card/t/pool', { in: value });
    await held.started;
    assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
    assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
    const gen = env.CARDS._m.get(genKey('t'));
    assert.match(gen, /^[0-9a-f]{24}$/);
    // the next owner's own state: absent for the late `in: true`, `in` for the late `in: false`
    if (!value) assert.equal((await call(env, 'PUT', '/_api/card/t/pool', { in: true })).status, 200, 'CONTROL: the next owner joins');
    const own = value ? undefined : 'in';
    const before = [...env.CARDS._m].filter(([k]) => k.startsWith('pool:'));
    held.release();
    const late = await held.pending;
    assert.equal(late.status, 409, `in: ${value}`);
    assert.equal((await late.json()).stale_generation, true);
    assert.equal(env.CARDS._m.get(poolKey('t', gen)), own, `in: ${value} reached the next owner's lifetime`);
    assert.deepEqual([...env.CARDS._m].filter(([k]) => k.startsWith('pool:')), before, `in: ${value} wrote a pool key`);
    const fresh = await (await page(env, '/t')).text();
    assert.ok(fresh.includes('Next owner'));
    assert.equal(/data-pool="card"/.test(fresh), !value, `in: ${value} changed the next owner's page`);
  }
  // CONTROL: the same held body, released with no delete in between, is written and answered 200
  const env = envWith({ t: CARD });
  const held = heldBodyPut(env, '/_api/card/t/pool', { in: true });
  await held.started;
  held.release();
  const ok = await held.pending;
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { handle: 't', gen: '0', in: true });
  assert.equal(env.CARDS._m.get(poolKey('t', '0')), 'in');
});

test("🔴 tile#336 delete sweeps every pool:<handle>:* key — and only that handle's", async () => {
  const env = envWith({ t: CARD, other: CARD, [poolKey('t', '0')]: 'in', [poolKey('t', 'aaaaaaaaaaaaaaaaaaaaaaaa')]: 'out', [poolKey('other', '0')]: 'in' });
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.deepEqual([...env.CARDS._m.keys()].filter((k) => k.startsWith('pool:')), [poolKey('other', '0')]);
  // the next lifetime starts absent: today's page
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  assert.ok(!/data-pool|reef\.cards\//.test(await (await page(env, '/t')).text()));
});

test('tile#336 liveCard: the pool read is opt-in and rides in the same round as body and stop', async () => {
  const store = fakeKv({ [cardKey('t', '0')]: CARD, [poolKey('t', '0')]: 'in' });
  const reads = [];
  const get = store.get.bind(store);
  let release; const gate = new Promise((r) => { release = r; });
  store.get = async (k) => { reads.push(k); if (k === cardKey('t', '0')) await gate; return get(k); };
  const pending = liveCard(store, 't', { stop: true, pool: true, gen: '0' });
  await new Promise((r) => setImmediate(r));
  assert.ok(reads.includes(poolKey('t', '0')), 'the pool read waited for the body');
  assert.ok(reads.includes(stopKey('t', '0')), 'the stop read waited for the body');
  release();
  const got = await pending;
  assert.equal(got.pooled, 'in');
  assert.equal(got.md, CARD);
  // without the option, no pool read and no pooled value (every door but the page)
  reads.length = 0;
  const plain = await liveCard(store, 't', { gen: '0' });
  assert.equal(plain.pooled, null);
  assert.ok(!reads.some((k) => k.startsWith('pool:')));
});

const deleteDownload = (env, gen, version) => {
  const url = new URL('https://card.feelreef.com/_api/card/t/fenced');
  return handleApi(new Request(url, { method: 'DELETE', headers: {
    authorization: `Bearer ${TOKEN}`, 'if-generation': gen, 'if-version': version,
  } }), env, url);
};

test('download fence: use the full file generation and version, even after a same-handle repair', async () => {
  const env = envWith({ t: CARD });
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  assert.equal(gen, '0');
  assert.equal(version, await cardVersion(await full.text()));
  assert.equal((await deleteDownload(env, gen, '')).status, 400);
  assert.equal((await deleteDownload(env, '', version)).status, 400);
  assert.equal((await deleteDownload(env, gen, 'absent')).status, 409);
  const first = await deleteDownload(env, gen, version);
  assert.deepEqual(await first.json(), { handle: 't', deleted: true, checked_version: version });
  const next = (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
  const retry = await deleteDownload(env, next, 'absent');
  assert.deepEqual(await retry.json(), { handle: 't', deleted: false, checked_version: 'absent' });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), create: true })).status, 200);
  const current = (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
  const before = everyKey(env);
  assert.equal((await deleteDownload(env, gen, version)).status, 412);
  assert.equal((await deleteDownload(env, current, 'absent')).status, 409);
  assert.deepEqual(everyKey(env), before);
});

test('download fence: a save ahead of the delete in the write queue survives', async () => {
  const env = envWith({ t: CARD });
  const version = await cardVersion(CARD);
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const put = storage.put.bind(storage), started = deferred(), release = deferred();
  storage.put = async (k, v) => {
    // The edit has the write turn but the old version can still be read.
    if (k === 'card:0') { started.resolve(); await release.promise; }
    return put(k, v);
  };
  const save = call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Updated') });
  await started.promise;
  const entered = deferred(), life = env.CARD_LIFETIMES;
  const view = { ...env, CARD_LIFETIMES: { ...life, get: (id) => ({
    fetch(url, init) {
      if (new URL(url).pathname === '/end-fenced') entered.resolve();
      return life.get(id).fetch(url, init);
    },
  }) } };
  const deletion = deleteDownload(view, '0', version);
  await Promise.race([entered.promise, deletion]);
  await new Promise((resolve) => setImmediate(resolve));
  const inside = life.busy('t');
  release.resolve();
  assert.equal(inside, 2, 'the delete must wait behind the save');
  assert.equal((await save).status, 200);
  const result = await deletion;
  assert.equal(result.status, 409);
  assert.equal((await result.json()).conflict, true);
  assert.match(await bodyOf(env), /Updated/);
});

test('download fence: even an asset-only replacement hidden by stale KV invalidates the download', async () => {
  const env = envWith({ [keyT()]: CARD });
  const full = await call(env, 'GET', '/_api/card/t/full');
  const version = full.headers.get('card-version');
  assert.equal((await call(env, 'PUT', '/_api/card/t/asset/unused', { base64: AVATAR_NEW, mime: 'image/png' })).status, 200);
  const restore = lagKv(env, keyT(), CARD);
  const before = everyKey(env);
  assert.equal((await deleteDownload(env, '0', version)).status, 409);
  assert.deepEqual(everyKey(env), before);
  restore();
  assert.ok((await bodyOf(env)).includes(AVATAR_NEW));
});

test('download fence: a first-contact KV miss does not prove that the card is absent', async () => {
  const env = envWith({}, { firstContact: true });
  const result = await deleteDownload(env, '0', 'absent');
  assert.equal(result.status, 503);
  assert.equal(env.CARDS._m.size, 0);
  // The refusal still made first contact: the object recorded the unknown card and armed its alarm.
  // That write is intended (settlement needs it); KV stays untouched.
  const life = env.CARD_LIFETIMES.storageOf('t');
  assert.equal(life._m.get('card:0').from, 'unknown');
  assert.ok(life._alarm != null, 'first contact did not arm the settlement alarm');
});

test('download fence: a held record with no stored version still deletes on the version /full stamped', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD).replace('Tester', 'Held') })).status, 200);
  const record = env.CARD_LIFETIMES.storageOf('t')._m.get('card:0');
  assert.ok(record.version, 'CONTROL: the held record carried a version');
  delete record.version;
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  assert.equal(version, await cardVersion(await full.text()));
  const wrong = await deleteDownload(env, gen, 'v1:0000000000000000');
  assert.equal(wrong.status, 409, 'CONTROL: a version that is not the held bytes is still refused');
  const done = await deleteDownload(env, gen, version);
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { handle: 't', deleted: true, checked_version: version });
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 404);
});

test('download fence: a retry after a partly failed delete is told the lifetime ended, not that nothing was deleted', async () => {
  const env = envWith({ t: CARD });
  await bindVanity(env, 't', OWNER);
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  const ns = env.HOST_BINDINGS;
  env.HOST_BINDINGS = { ...ns, get: (id) => ({ fetch: (url, init) =>
    new URL(url).pathname === '/end' ? Promise.resolve(new Response('unavailable', { status: 503 })) : ns.get(id).fetch(url, init) }) };
  const first = await deleteDownload(env, gen, version);
  assert.equal(first.status, 503);
  env.HOST_BINDINGS = ns;
  const now = (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
  assert.notEqual(now, gen, 'CONTROL: the failed delete had already ended the lifetime');
  const retry = await deleteDownload(env, gen, version);
  assert.equal(retry.status, 412);
  const body = await retry.json();
  assert.equal(body.error, 'stale_generation');
  assert.doesNotMatch(body.why, /Nothing was deleted/);
  assert.match(body.why, /may already be gone/);
  // what the host does next: read the lifetime again, then clean up with 'absent'
  const cleanup = await deleteDownload(env, now, 'absent');
  assert.equal(cleanup.status, 200);
});

test('download fence: a version conflict says why, and that nothing was deleted', async () => {
  const env = envWith({ t: CARD });
  const gen = (await call(env, 'GET', '/_api/card/t/full')).headers.get('card-generation');
  const before = everyKey(env);
  const conflict = await deleteDownload(env, gen, 'v1:0000000000000000');
  assert.equal(conflict.status, 409);
  const refused = await conflict.json();
  assert.deepEqual([refused.conflict, refused.fence], [true, 'if-version']);
  assert.match(refused.why, /Nothing was deleted/);
  assert.deepEqual(everyKey(env), before);
});

// ── the fenced whole-Cards delete acts only on positive, current evidence ───────────────────────

/** fail every store read of the card body (and nothing else) until the returned restore is called */
const failBodyReads = (env) => {
  const get = env.CARDS.get.bind(env.CARDS);
  env.CARDS.get = async (k) => { if (k === keyT() || k === 't') throw new Error('kv read failed'); return get(k); };
  return () => { env.CARDS.get = get; };
};
/**
 * what the handle's OBJECT reads from the store while it answers the fenced end: `view(key)`, or the
 * truth where that is undefined. The Worker's own reads, and the alarm's, stay true.
 */
const objectSees = (env, view) => {
  const get = env.CARDS.get.bind(env.CARDS), ns = env.CARD_LIFETIMES;
  let inside = 0;
  env.CARDS.get = async (k) => { const v = inside ? view(k) : undefined; return v === undefined ? get(k) : v; };
  env.CARD_LIFETIMES = { ...ns, get: (id) => ({ async fetch(url, init) {
    const fenced = new URL(url).pathname === '/end-fenced';
    if (fenced) inside += 1;
    try { return await ns.get(id).fetch(url, init); } finally { if (fenced) inside -= 1; }
  } }) };
  return () => { env.CARDS.get = get; env.CARD_LIFETIMES = ns; };
};
/** fail the card-body reads the object makes while it answers the fenced end; the Worker's own reads succeed */
const failObjectReads = (env, key = keyT()) => objectSees(env, (k) => { if (k === key || k === 't') throw new Error('kv read failed'); });
const lifetimeNow = async (env) => (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;

test('🔴 download fence: a card settled from its last positive read after nine failed reads cannot authorise the delete; the newer card survives (reviewer input)', async () => {
  const B = withUnused(AVATAR_NEW);                    // differs from CARD only in the bytes of `unused`
  const env = firstContactEnv({ [keyT()]: B });        // what the store truly holds
  const caughtUp = lagKv(env, keyT(), CARD);           // what this location still answers
  const life = env.CARD_LIFETIMES.storageOf('t');
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  assert.deepEqual([gen, version], ['0', await cardVersion(CARD)], 'CONTROL: the download is the stale card');
  assert.equal((await deleteDownload(env, gen, version)).status, 503, 'CONTROL: first contact refuses and adopts');
  assert.equal(life._m.get('card:0').from, 'kv');
  const adoptedAt = life._m.get('card:0').settleAt - 60000;
  caughtUp();
  // only the scheduled settlement reads fail, each alarm fired at the time it asked for
  const readable = failBodyReads(env);
  let fired = 0, last = 0;
  const lines = await logged(async () => {
    while (life._m.get('card:0').from === 'kv' && fired < 20) { last = await fireAtSchedule(env, 't'); fired += 1; }
  });
  readable();
  assert.equal(fired, 9, 'CONTROL: nine scheduled reads');
  assert.equal(Math.round((last - adoptedAt) / 1000), 975, 'CONTROL: promoted 975 s after adoption');
  assert.ok(lines.some((l) => l.includes('card_settled_from_last_positive')), 'CONTROL: promoted from the last positive read');
  assert.equal(life._m.get('card:0').from, 'kv-settled');
  assert.equal(await bodyOf(env), B, 'CONTROL: the store answers the newer card again');
  // the original receipt, retried
  const retry = await deleteDownload(env, gen, version);
  const answer = await retry.json();
  assert.equal(env.CARDS._m.get(keyT()), B, `the newer card was deleted (answered ${retry.status} ${JSON.stringify(answer)})`);
  assert.equal(retry.status, 503);
  assert.deepEqual([answer.error, answer.outcome, answer.retry], ['delete_failed', 'not_deleted', true]);
  assert.equal(await lifetimeNow(env), '0', 'the refusal rotated the lifetime');
  // verification is armed again: the alarm adopts the newer card, then settles it on a second positive read
  assert.equal(life._m.get('card:0').from, 'kv');
  assert.ok(life._alarm != null, 'the refusal did not arm verification again');
  await fireAtSchedule(env, 't');
  await fireAtSchedule(env, 't');
  assert.equal(life._m.get('card:0').from, 'kv-settled');
  const stale = await deleteDownload(env, gen, version);
  assert.equal(stale.status, 409, 'once verified, the stale receipt is a plain version conflict');
  assert.equal(env.CARDS._m.get(keyT()), B);
  const fresh = await call(env, 'GET', '/_api/card/t/full');
  assert.equal(fresh.headers.get('card-version'), await cardVersion(B));
  const done = await deleteDownload(env, '0', fresh.headers.get('card-version'));
  assert.deepEqual([done.status, (await done.json()).deleted], [200, true], 'CONTROL: the current receipt deletes');
});

test('🔴 download fence: a card that failed verification again and was promoted again is still refused', async () => {
  const env = firstContactEnv({ t: CARD });
  const life = env.CARD_LIFETIMES.storageOf('t');
  const version = await cardVersion(CARD);
  assert.equal((await deleteDownload(env, '0', version)).status, 503);
  const promote = async () => {
    const readable = failBodyReads(env); // only the scheduled settlement reads fail
    try { await logged(async () => { for (let i = 0; i < 20 && life._m.get('card:0').from === 'kv'; i++) await fireAtSchedule(env, 't'); }); } finally { readable(); }
  };
  await promote();
  assert.equal(life._m.get('card:0').from, 'kv-settled', 'CONTROL: promoted');
  const before = new Map(env.CARDS._m);
  const refused = await deleteDownload(env, '0', version);
  assert.deepEqual([refused.status, (await refused.json()).outcome], [503, 'not_deleted']);
  await promote();
  assert.equal(life._m.get('card:0').from, 'kv-settled', 'CONTROL: promoted a second time, still unconfirmed');
  assert.equal((await deleteDownload(env, '0', version)).status, 503);
  assert.deepEqual(new Map(env.CARDS._m), before);
  // CONTROL: one good read after the window confirms it, and the same receipt then deletes
  await fireAtSchedule(env, 't');
  assert.deepEqual([life._m.get('card:0').from, life._m.get('card:0').attempts], ['kv-settled', 0]);
  assert.equal((await deleteDownload(env, '0', version)).status, 200);
});

test('🔴 download fence: a second stale positive across the window does not authorise the delete once the store answers the newer card', async () => {
  const B = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: B });
  const caughtUp = lagKv(env, keyT(), CARD);
  const life = env.CARD_LIFETIMES.storageOf('t');
  const version = await cardVersion(CARD);
  assert.equal((await deleteDownload(env, '0', version)).status, 503, 'CONTROL: first contact');
  await fireAtSchedule(env, 't');                      // the same stale answer, a window later
  assert.deepEqual([life._m.get('card:0').from, life._m.get('card:0').attempts], ['kv-settled', 0], 'CONTROL: settled on two stale reads');
  caughtUp();
  const retry = await deleteDownload(env, '0', version);
  const answer = await retry.json();
  assert.equal(env.CARDS._m.get(keyT()), B, `the newer card was deleted (answered ${retry.status} ${JSON.stringify(answer)})`);
  assert.deepEqual([retry.status, answer.outcome, answer.retry], [503, 'not_deleted', true]);
  assert.equal(await lifetimeNow(env), '0');
  await fireAtSchedule(env, 't');
  await fireAtSchedule(env, 't');
  assert.equal((await deleteDownload(env, '0', version)).status, 409);
  assert.equal(env.CARDS._m.get(keyT()), B);
});

test('download fence: an adopted and confirmed card whose store read fails at the delete is refused, nothing changed; a miss does not veto', async () => {
  const env = envWith({ t: CARD });
  const version = await cardVersion(CARD);
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 200); // the fixture settles the object on its first request
  const before = everyKey(env);
  const readable = failObjectReads(env);
  const refused = await deleteDownload(env, '0', version);
  readable();
  assert.deepEqual([refused.status, (await refused.json()).outcome], [503, 'not_deleted']);
  assert.deepEqual(everyKey(env), before);
  const miss = lagKv(env, (k) => (k === keyT() || k === 't' ? null : undefined));
  const done = await deleteDownload(env, '0', version);
  miss();
  assert.deepEqual(await done.json(), { handle: 't', deleted: true, checked_version: version });
});

test("🔴 download fence: 'absent' refuses while the store holds a body under the current generation, and that body survives (reviewer input)", async () => {
  for (const downloadFirst of [true, false]) {
    const env = envWith({ t: CARD });
    assert.equal((await deleteDownload(env, '0', await cardVersion(CARD))).status, 200, 'CONTROL: create, then a fenced delete');
    const gen = await lifetimeNow(env);
    const replacement = thinCard(CARD).replace('Tester', 'Imported');
    env.CARDS._m.set(cardKey('t', gen), replacement);   // the documented direct import: no lifetime key touched
    if (downloadFirst) {
      const full = await call(env, 'GET', '/_api/card/t/full');
      assert.deepEqual([full.headers.get('card-generation'), await full.text()], [gen, replacement], 'CONTROL: /full serves the import in this generation');
      assert.equal((await deleteDownload(env, gen, full.headers.get('card-version'))).status, 409, 'CONTROL: its own receipt is refused (nothing is held)');
    }
    const before = everyKey(env);
    const res = await deleteDownload(env, gen, 'absent');
    const answer = await res.json();
    assert.equal(env.CARDS._m.get(cardKey('t', gen)), replacement, `downloadFirst=${downloadFirst}: 'absent' erased the import (answered ${res.status} ${JSON.stringify(answer)})`);
    assert.equal(res.status, 409);
    assert.deepEqual([answer.conflict, answer.fence], [true, 'if-version']);
    assert.deepEqual(everyKey(env), before);
    assert.equal(await lifetimeNow(env), gen);
    // a failed read is not "no body" either
    const readable = failObjectReads(env, cardKey('t', gen));
    const blind = await deleteDownload(env, gen, 'absent');
    readable();
    assert.deepEqual([blind.status, (await blind.json()).outcome], [503, 'not_deleted']);
    assert.deepEqual(everyKey(env), before);
  }
});

test('🔴 download fence: a failure after the delete was sent says the outcome is unknown, never "was not deleted"', async () => {
  const lifetimes = (env, op, when) => {
    const ns = env.CARD_LIFETIMES;
    env.CARD_LIFETIMES = { ...ns, get: (id) => ({ async fetch(url, init) {
      const res = await ns.get(id).fetch(url, init);
      if (new URL(url).pathname === op && when()) throw new Error('reply lost');
      return res;
    } }) };
    return () => { env.CARD_LIFETIMES = ns; };
  };
  const once = () => { let n = 0; return () => !n++; };
  const cases = {
    'the reply to a successful /settle is lost': (env) => lifetimes(env, '/settle', once()),
    'the reply to the end itself is lost': (env) => lifetimes(env, '/end-fenced', once()),
    'a host does not acknowledge': (env) => {
      const ns = env.HOST_BINDINGS;
      env.HOST_BINDINGS = { ...ns, get: (id) => ({ fetch: (url, init) =>
        (new URL(url).pathname === '/end' ? Promise.resolve(new Response('unavailable', { status: 503 })) : ns.get(id).fetch(url, init)) }) };
      return () => { env.HOST_BINDINGS = ns; };
    },
    'the marker write throws': (env) => {
      const put = env.CARDS.put.bind(env.CARDS);
      env.CARDS.put = async (k, v, o) => { if (k === goneKey('t')) throw new Error('kv put failed'); return put(k, v, o); };
      return () => { env.CARDS.put = put; };
    },
    'a cleanup delete throws': (env) => {
      const del = env.CARDS.delete.bind(env.CARDS);
      env.CARDS.delete = async () => { throw new Error('kv delete failed'); };
      return () => { env.CARDS.delete = del; };
    },
  };
  for (const [name, breakIt] of Object.entries(cases)) {
    const env = envWith({ t: CARD });
    await bindVanity(env, 't', OWNER);
    const full = await call(env, 'GET', '/_api/card/t/full');
    const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
    const mend = breakIt(env);
    const first = await deleteDownload(env, gen, version).then((r) => r, (e) => new Response(JSON.stringify({ threw: String(e && e.message) }), { status: 500 }));
    mend();
    const answer = await first.json();
    assert.equal(first.status, 503, `${name}: ${JSON.stringify(answer)}`);
    assert.deepEqual([answer.error, answer.outcome], ['delete_failed', 'unknown'], name);
    assert.equal(answer.retry, undefined, name);
    assert.doesNotMatch(answer.why, /was not deleted|[Nn]othing was deleted/, name);
    assert.match(answer.why, /unknown/, name);
    // what the answer tells the caller to do works: the lifetime did end, so the old pair is 412 and 'absent' finishes
    const now = await lifetimeNow(env);
    assert.notEqual(now, gen, `${name}: CONTROL: the lifetime had ended`);
    assert.equal((await deleteDownload(env, gen, version)).status, 412, name);
    const cleanup = await deleteDownload(env, now, 'absent');
    assert.equal(cleanup.status, 200, name);
    assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 404, name);
    assert.equal(await bodyOf(env), null, name);
  }
});

test('🔴 download fence: `deleted` reports the card the object removed, even when its store write-through never landed', async () => {
  const env = envWith({});
  const put = env.CARDS.put.bind(env.CARDS);
  let failed = 0;
  env.CARDS.put = async (k, v, o) => { if (k === keyT() && !failed++) throw new Error('kv unavailable'); return put(k, v, o); };
  const saved = await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), create: true });
  assert.deepEqual([saved.status, (await saved.json()).cache], [200, 'pending'], 'CONTROL: saved, write-through pending');
  assert.equal(env.CARDS._m.has(keyT()), false, 'CONTROL: the store never got the body');
  const full = await call(env, 'GET', '/_api/card/t/full');
  assert.equal(full.status, 200, 'CONTROL: /full serves the held card');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  const done = await deleteDownload(env, gen, version);
  assert.equal(done.status, 200);
  assert.deepEqual(await done.json(), { handle: 't', deleted: true, checked_version: version });
  assert.equal((await call(env, 'GET', '/_api/card/t/full')).status, 404);
  assert.ok(env.CARDS._m.has(goneKey('t')), 'a deleted card left no marker');
  // an 'absent' cleanup removed no card, and says so
  const cleanup = await deleteDownload(env, await lifetimeNow(env), 'absent');
  assert.deepEqual(await cleanup.json(), { handle: 't', deleted: false, checked_version: 'absent' });
});

// ── the fenced whole-Cards delete goes ahead only when every source agrees with the receipt ─────

test('🔴 download fence: a newer body the Worker can read vetoes a stale receipt, whatever the object reads (reviewer input)', async () => {
  const B = withUnused(AVATAR_NEW), version = await cardVersion(CARD);
  for (const [name, objectView] of Object.entries({ 'the stale card': CARD, 'a miss': null, 'the newer card': B })) {
    const env = firstContactEnv({ [keyT()]: B });        // the store holds B throughout
    const caughtUp = lagKv(env, keyT(), CARD);           // the download and the adoption see the stale card
    const life = env.CARD_LIFETIMES.storageOf('t');
    const full = await call(env, 'GET', '/_api/card/t/full');
    assert.deepEqual([full.headers.get('card-generation'), full.headers.get('card-version')], ['0', version], 'CONTROL: the download is the stale card');
    assert.equal((await deleteDownload(env, '0', version)).status, 503, 'CONTROL: first contact');
    await fireAtSchedule(env, 't');
    assert.deepEqual([life._m.get('card:0').from, life._m.get('card:0').attempts], ['kv-settled', 0], 'CONTROL: settled with no failed attempt');
    caughtUp();
    // the same receipt, retried: the Worker reads and lists B; the object reads what this case says
    const mend = objectSees(env, (k) => (k === keyT() ? objectView : undefined));
    const retry = await deleteDownload(env, '0', version);
    mend();
    const answer = await retry.json();
    assert.equal(env.CARDS._m.get(keyT()), B, `the object read ${name}: the newer card was deleted (answered ${retry.status} ${JSON.stringify(answer)})`);
    assert.deepEqual([retry.status, answer.outcome, answer.retry], [503, 'not_deleted', true], name);
    assert.equal(await lifetimeNow(env), '0', name);
    // verification is armed again; once it has adopted and settled B, the stale receipt is a plain conflict
    assert.equal(life._m.get('card:0').from, 'kv', name);
    await fireAtSchedule(env, 't');
    await fireAtSchedule(env, 't');
    assert.equal((await deleteDownload(env, '0', version)).status, 409, name);
    const fresh = await call(env, 'GET', '/_api/card/t/full');
    const done = await deleteDownload(env, '0', fresh.headers.get('card-version'));
    assert.deepEqual([done.status, (await done.json()).deleted], [200, true], `${name}: CONTROL: the current receipt deletes`);
  }
});

test('🔴 download fence: a different body in the store vetoes the receipt of a card the object wrote, and nothing changes (reviewer input)', async () => {
  const env = envWith({});
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD), create: true })).status, 200);
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  const key = cardKey('t', gen);
  assert.equal(env.CARD_LIFETIMES.storageOf('t')._m.get(`card:${gen}`).from, 'object', 'CONTROL: the record is the object\'s own');
  const B = thinCard(CARD).replace('Tester', 'Imported');
  env.CARDS._m.set(key, B);                            // a different body under the same generation
  const before = everyKey(env);
  const views = {
    'every read is fresh': () => () => {},
    'only the object reads it': () => { const back = lagKv(env, key, null); const mend = objectSees(env, (k) => (k === key ? B : undefined)); return () => { mend(); back(); }; },
    'only the Worker reads it': () => objectSees(env, (k) => (k === key ? null : undefined)),
  };
  for (const [name, view] of Object.entries(views)) {
    const mend = view();
    const res = await deleteDownload(env, gen, version);
    mend();
    const answer = await res.json();
    assert.equal(env.CARDS._m.get(key), B, `${name}: the store's body was deleted (answered ${res.status} ${JSON.stringify(answer)})`);
    assert.deepEqual([res.status, answer.outcome, answer.retry], [503, 'not_deleted', true], name);
    assert.deepEqual(everyKey(env), before, name);
  }
});

test("🔴 download fence: 'absent' never erases a body of the named generation that the Worker can read or list (reviewer input)", async () => {
  const B = thinCard(CARD).replace('Tester', 'Imported');
  const views = {
    'only the object misses the body': (env, key) => objectSees(env, (k) => (k === key ? null : undefined)),
    'both body reads miss, the listing names the key': (env, key) => lagKv(env, key, null),
  };
  for (const [name, view] of Object.entries(views)) {
    const env = envWith({ t: CARD });
    assert.equal((await deleteDownload(env, '0', await cardVersion(CARD))).status, 200, 'CONTROL: create, then a fenced delete');
    const gen = await lifetimeNow(env), key = cardKey('t', gen);
    env.CARDS._m.set(key, B);
    assert.equal(await (await call(env, 'GET', '/_api/card/t/full')).text(), B, 'CONTROL: /full serves it');
    const before = everyKey(env);
    const mend = view(env, key);
    const res = await deleteDownload(env, gen, 'absent');
    mend();
    const answer = await res.json();
    assert.equal(env.CARDS._m.get(key), B, `${name}: 'absent' erased the body (answered ${res.status} ${JSON.stringify(answer)})`);
    assert.deepEqual([res.status, answer.conflict, answer.fence], [409, true, 'if-version'], name);
    assert.deepEqual(everyKey(env), before, name);
    assert.equal(await lifetimeNow(env), gen, name);
  }
});

test("🔴 download fence: 'absent' after a lost end reply looks at the named generation's key, not the one the store's pointer still names (reviewer input)", async () => {
  const B = thinCard(CARD).replace('Tester', 'Imported');
  const views = {
    'no read is lagged': () => () => {},
    'only the object misses the body': (env, key) => objectSees(env, (k) => (k === key ? null : undefined)),
    'both body reads miss, the listing names the key': (env, key) => lagKv(env, key, null),
    'CONTROL: only ended generations have keys': null,
  };
  for (const [name, view] of Object.entries(views)) {
    const env = envWith({ [keyT()]: CARD });
    const ns = env.CARD_LIFETIMES;
    env.CARD_LIFETIMES = { ...ns, get: (id) => ({ async fetch(url, init) {
      const res = await ns.get(id).fetch(url, init);
      if (new URL(url).pathname === '/end-fenced') throw new Error('reply lost');
      return res;
    } }) };
    assert.equal((await deleteDownload(env, '0', await cardVersion(CARD))).status, 503, 'CONTROL: the end happened, its reply was lost');
    env.CARD_LIFETIMES = ns;
    const gen = await lifetimeNow(env), key = cardKey('t', gen);
    assert.notEqual(gen, '0');
    assert.equal(env.CARDS._m.has(genKey('t')), false, 'CONTROL: the store\'s pointer still names the ended lifetime');
    assert.equal(env.CARDS._m.get(keyT()), CARD, 'CONTROL: the ended generation\'s body is still there');
    if (!view) {
      const cleanup = await deleteDownload(env, gen, 'absent');
      assert.deepEqual([cleanup.status, await cleanup.json()], [200, { handle: 't', deleted: false, checked_version: 'absent' }], name);
      assert.equal(env.CARDS._m.has(keyT()), false, name);
      continue;
    }
    env.CARDS._m.set(key, B);
    const before = everyKey(env);
    const mend = view(env, key);
    const res = await deleteDownload(env, gen, 'absent');
    mend();
    const answer = await res.json();
    assert.equal(env.CARDS._m.get(key), B, `${name}: 'absent' erased the body (answered ${res.status} ${JSON.stringify(answer)})`);
    assert.deepEqual([res.status, answer.conflict], [409, true], name);
    assert.deepEqual(everyKey(env), before, name);
  }
});

test('🔴 download fence: a card no read ever confirmed is verified again before a version mismatch is final (reviewer input)', async () => {
  const B = withUnused(AVATAR_NEW);
  const env = firstContactEnv({ [keyT()]: B });
  const life = env.CARD_LIFETIMES.storageOf('t');
  const full = await call(env, 'GET', '/_api/card/t/full');
  const gen = full.headers.get('card-generation'), version = full.headers.get('card-version');
  assert.deepEqual([gen, version], ['0', await cardVersion(B)], 'CONTROL: the download is the current card');
  // first contact at the object is answered the stale card
  const stale = objectSees(env, (k) => (k === keyT() ? CARD : undefined));
  assert.equal((await deleteDownload(env, gen, version)).status, 503, 'CONTROL: first contact refuses and adopts');
  stale();
  assert.deepEqual([life._m.get('card:0').from, life._m.get('card:0').version], ['kv', await cardVersion(CARD)], 'CONTROL: the object adopted the stale card');
  const adoptedAt = life._m.get('card:0').settleAt - 60000;
  const readable = failBodyReads(env);
  let fired = 0, last = 0;
  await logged(async () => { while (life._m.get('card:0').from === 'kv' && fired < 20) { last = await fireAtSchedule(env, 't'); fired += 1; } });
  readable();
  assert.deepEqual([fired, Math.round((last - adoptedAt) / 1000), life._m.get('card:0').from], [9, 975, 'kv-settled'], 'CONTROL: promoted after nine failed reads, 975 s after adoption');
  // every read answers again; the current receipt is retried, twice
  for (const nth of ['first', 'second']) {
    const retry = await deleteDownload(env, gen, version);
    const answer = await retry.json();
    assert.deepEqual([retry.status, answer.outcome, answer.retry], [503, 'not_deleted', true], `${nth} retry: ${JSON.stringify(answer)}`);
    assert.equal(env.CARDS._m.get(keyT()), B);
    assert.equal(life._m.get('card:0').from, 'kv', 'the refusal did not put the card back in its window');
    assert.ok(life._alarm != null, 'the refusal did not arm verification again');
  }
  await fireAtSchedule(env, 't');
  await fireAtSchedule(env, 't');
  assert.deepEqual([life._m.get('card:0').from, life._m.get('card:0').version], ['kv-settled', version]);
  const done = await deleteDownload(env, gen, version);
  assert.deepEqual([done.status, (await done.json()).deleted], [200, true], 'CONTROL: once verified, the same receipt deletes');
});

test('the unfenced delete answers a stale If-Generation as it always did; the retry warning is the fenced route\'s', async () => {
  const env = envWith({ t: CARD });
  assert.equal((await deleteIn(env, '0')).status, 200);
  const unfenced = await deleteIn(env, '0');
  assert.deepEqual([unfenced.status, await unfenced.json()], [412, { error: 'stale_generation', why: '"t" is no longer in the lifetime this delete was checked against. Nothing was deleted.' }]);
  const fenced = await deleteDownload(env, '0', await cardVersion(CARD));
  assert.equal(fenced.status, 412);
  assert.match((await fenced.json()).why, /may already be gone/);
});
