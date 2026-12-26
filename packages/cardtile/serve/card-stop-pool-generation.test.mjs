// The optional If-Generation on /stop and /pool.  run: node --test card-stop-pool-generation.test.mjs
//
// A serving stop or an exchange-state write can name the Card lifetime it was prepared for. Absent
// header: today's behaviour, byte for byte (card-api.test.mjs holds those answers). Present: it must be
// a generation (400 bad_generation), it must be the current lifetime (412 stale_generation, nothing
// written), and a lifetime that changes under the write is the same 412 and not the headerless 409.
// While a delete waits for its retry the lifetime the public pages still read is admitted as well.
//
// 🔴 Every refusal here is paired with the same call made with the current generation, so a test that
// only shows "refused" cannot pass for a route that refuses everything.
import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './card-worker.mjs';
import { handleApi, cardKey, stopKey, poolKey, genKey, HostBindings, CardLifetime, _internal } from './card-api.mjs';
import { thinCard, cardVersion } from '../card-save.mjs';
import { parseCard, serializeCard } from '../card-core.js';
import { _internal as drawInternal } from './cardtile-draw.mjs';

const CARD = serializeCard(parseCard([
  '---', 'card-page: t', 'title: Tester', '---', '', '## grid', '',
  '- [ ] %% card: link w=3 %% [Site](https://example.com)', '',
].join('\n')));
const NEXT = thinCard(CARD).replace('Tester', 'Next owner');
const TOKEN = 'stop-pool-generation-fixture-token';
const TOKEN_HASH = await _internal.sha256Hex(TOKEN);

// ── the harness: a Map-backed KV and the real lifetime objects, as card-api.test.mjs builds them ──
const fakeKv = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return {
    _m: m, _meta: new Map(),
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async getWithMetadata(k) { return { value: await this.get(k), metadata: this._meta.has(k) ? this._meta.get(k) : null }; },
    async put(k, v, opts) { m.set(k, v); if (opts?.metadata !== undefined) this._meta.set(k, opts.metadata); else this._meta.delete(k); },
    async delete(k) { m.delete(k); this._meta.delete(k); },
    async list({ prefix = '' } = {}) {
      return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name })), list_complete: true };
    },
  };
};
const doStorage = () => {
  const m = new Map();
  return {
    _m: m, _alarm: null,
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; },
    async put(k, v) { m.set(k, structuredClone(v)); },
    async delete(k) { return m.delete(k); },
    async list({ prefix = '' } = {}) { return new Map([...m.keys()].filter((k) => k.startsWith(prefix)).sort().map((k) => [k, structuredClone(m.get(k))])); },
    async setAlarm(t) { this._alarm = t; },
    async getAlarm() { return this._alarm; },
  };
};
const objectNs = (Class) => (env, { prepare = null } = {}) => {
  const objects = new Map(), storages = new Map(), ready = new Map();
  const storageOf = (name) => { if (!storages.has(name)) storages.set(name, doStorage()); return storages.get(name); };
  return {
    storageOf,
    idFromName: (name) => ({ name }),
    get: ({ name }) => ({
      async fetch(url, init) {
        if (!objects.has(name)) objects.set(name, new Class({ storage: storageOf(name) }, env));
        if (prepare && !ready.has(name)) ready.set(name, prepare(objects.get(name), name, env));
        if (ready.has(name)) await ready.get(name);
        return objects.get(name).fetch(new Request(url, init));
      },
    }),
  };
};
/** a seeded card stands for one the handle's object already holds and has settled (not first contact) */
const presettle = async (object, handle, env) => {
  const real = object.storage._m, kvMap = env.CARDS._m;
  const gen = (real.get('life') || {}).gen || '0';
  if (real.has(`card:${gen}`)) return;
  const md = kvMap.get(cardKey(handle, gen)) ?? (gen === '0' ? kvMap.get(handle) : undefined);
  if (md == null) { real.set('life', { ...(real.get('life') || { gen, hosts: [], pending: {} }), cardless: gen }); return; }
  const scratch = doStorage();
  scratch._m.set('life', { gen, hosts: [], pending: {} });
  await new CardLifetime({ storage: scratch }, env).keepCard(handle, gen, md, await cardVersion(md), 'written', null, { from: 'kv-settled' });
  for (const [k, v] of scratch._m) if (k.startsWith('card:')) real.set(k, v);
};
const envWith = (seed) => {
  const env = { CARDS: fakeKv(seed), MCP_TOKEN_HASH: TOKEN_HASH };
  env.HOST_BINDINGS = objectNs(HostBindings)(env);
  env.CARD_LIFETIMES = objectNs(CardLifetime)(env, { prepare: presettle });
  return env;
};

const call = (env, method, path, body, headers = {}) => {
  const url = new URL('https://card.feelreef.com' + path);
  return handleApi(new Request(url, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env, url);
};
const answered = async (res) => [res.status, await res.json()];
const page = (env, path) => worker.fetch(new Request('https://card.feelreef.com' + path), env);
const everyKey = (env) => {
  const life = env.CARD_LIFETIMES.storageOf('t');
  return { kv: new Map(env.CARDS._m), meta: new Map(env.CARDS._meta), life: new Map(life._m), alarm: life._alarm };
};
const keysOf = (env, prefix) => [...env.CARDS._m.keys()].filter((k) => k.startsWith(prefix)).sort();
const lifetimeOf = async (env) => (await (await call(env, 'GET', '/_api/card/t/lifetime')).json()).gen;
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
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
/** created, deleted, created again: a lifetime that is not the handle's first */
const reborn = async () => {
  const env = envWith({});
  await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) });
  await call(env, 'DELETE', '/_api/card/t');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: thinCard(CARD) })).status, 200);
  assert.match(env.CARDS._m.get(genKey('t')), /^[0-9a-f]{24}$/);
  return env;
};
const fence = (gen) => ({ 'if-generation': gen });

// the four writes this header reaches
const ROUTES = [
  ['PUT', '/_api/card/t/stop', { reason: 'review' }],
  ['DELETE', '/_api/card/t/stop', null],
  ['PUT', '/_api/card/t/pool', { in: true }],
  ['DELETE', '/_api/card/t/pool', null],
];
const label = ([method, path]) => `${method} ${path.split('/').pop()}`;

test('the current generation: each of the four writes is made, and /stop names the generation it wrote under', async () => {
  for (const [row, make] of [['first lifetime', () => envWith({ t: CARD })], ['reborn lifetime', reborn]]) {
    const env = await make();
    const gen = await lifetimeOf(env);
    const got = {}, want = {};
    got.stop = await answered(await call(env, 'PUT', '/_api/card/t/stop', { reason: 'review' }, fence(gen)));
    want.stop = [200, { handle: 't', stopped: true, gen }];
    got.stopKeys = keysOf(env, 'stop:t');
    want.stopKeys = [stopKey('t', gen)];
    got.stopped = (await page(env, '/t')).status;
    want.stopped = 404;
    got.resume = await answered(await call(env, 'DELETE', '/_api/card/t/stop', null, fence(gen)));
    want.resume = [200, { handle: 't', stopped: false, gen }];
    got.resumeKeys = keysOf(env, 'stop:t');
    want.resumeKeys = [];
    got.served = (await page(env, '/t')).status;
    want.served = 200;
    got.pool = await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(gen)));
    want.pool = [200, { handle: 't', gen, in: true }];
    got.poolKeys = keysOf(env, 'pool:t');
    want.poolKeys = [poolKey('t', gen)];
    got.poolCleared = await answered(await call(env, 'DELETE', '/_api/card/t/pool', null, fence(gen)));
    want.poolCleared = [200, { handle: 't', gen, in: null }];
    got.poolKeysAfter = keysOf(env, 'pool:t');
    want.poolKeysAfter = [];
    assert.deepEqual(got, want, row);
  }
});

test('CONTROL: with no header the answers carry no gen, as before', async () => {
  const env = await reborn();
  const gen = await lifetimeOf(env);
  assert.deepEqual(await answered(await call(env, 'PUT', '/_api/card/t/stop', {})), [200, { handle: 't', stopped: true }]);
  assert.deepEqual(await answered(await call(env, 'DELETE', '/_api/card/t/stop')), [200, { handle: 't', stopped: false }]);
  assert.deepEqual(await answered(await call(env, 'PUT', '/_api/card/t/pool', { in: false })), [200, { handle: 't', gen, in: false }]);
});

test('🔴 a generation from an ended lifetime: 412 stale_generation on all four writes, every key unchanged, the new holder keeps serving', async () => {
  for (const [row, make] of [['gen 0 ended', () => envWith({ t: CARD })], ['a rotated gen ended', reborn]]) {
    const env = await make();
    const ended = await lifetimeOf(env);
    await call(env, 'DELETE', '/_api/card/t');
    assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
    const gen = await lifetimeOf(env);
    assert.notEqual(gen, ended);
    // the new holder has an exchange state and serves: that is what a stale request must not touch
    assert.equal((await call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(gen))).status, 200);
    const before = everyKey(env);
    for (const [method, path, body] of ROUTES) {
      const res = await call(env, method, path, body, fence(ended));
      assert.equal(res.status, 412, `${row}: ${label([method, path])}`);
      const json = await res.json();
      assert.equal(json.error, 'stale_generation', `${row}: ${label([method, path])}`);
      assert.deepEqual(everyKey(env), before, `${row}: ${label([method, path])} wrote a key before refusing`);
    }
    const text = await (await page(env, '/t')).text();
    assert.ok(text.includes('Next owner') && /data-pool="card"/.test(text), `${row}: the new holder's page lost its state`);
    // CONTROL: the same four writes, with the current generation, are made
    for (const [method, path, body] of ROUTES) {
      assert.equal((await call(env, method, path, body, fence(gen))).status, 200, `${row} CONTROL: ${label([method, path])}`);
    }
  }
});

test('🔴 a header that is present but not a generation is 400 bad_generation, every key unchanged', async () => {
  const env = await reborn();
  const gen = await lifetimeOf(env);
  await call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(gen));
  const before = everyKey(env);
  for (const bad of ['', '   ', 'x', 'a'.repeat(25), 'A'.repeat(24), 'a'.repeat(23), '00', '-1']) {
    for (const [method, path, body] of ROUTES) {
      const res = await call(env, method, path, body, fence(bad));
      assert.equal(res.status, 400, `${JSON.stringify(bad)} ${label([method, path])}`);
      assert.equal((await res.json()).error, 'bad_generation', `${JSON.stringify(bad)} ${label([method, path])}`);
      assert.deepEqual(everyKey(env), before, `${JSON.stringify(bad)} ${label([method, path])} wrote a key`);
    }
  }
});

test('🔴 the lifetime changes between admission and the write\'s check: 412 with the header, the headerless 409 without it', async () => {
  for (const [route, prefix, body] of [['stop', 'stop:t', { reason: 'former owner' }], ['pool', 'pool:t', { in: true }]]) {
    for (const header of [true, false]) {
      const env = envWith({ t: CARD });
      const held = holdPut(env, (k) => k.startsWith(prefix));
      const pending = call(env, 'PUT', `/_api/card/t/${route}`, body, header ? fence('0') : {});
      await held.started;
      await call(env, 'DELETE', '/_api/card/t');
      assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
      held.release();
      const late = await pending;
      const json = await late.json();
      const row = `${route} ${header ? 'with' : 'without'} the header`;
      if (header) {
        assert.equal(late.status, 412, row);
        assert.equal(json.error, 'stale_generation', row);
      } else {
        assert.equal(late.status, 409, row);
        assert.equal(json.stale_generation, true, row);
      }
      // either way, what landed is on the ended lifetime's key, which nothing reads
      const fresh = await (await page(env, '/t')).text();
      assert.ok(fresh.includes('Next owner') && !/data-pool/.test(fresh), `${row}: the next owner's page was touched`);
    }
  }
});

// ── a DELETE that failed halfway: the object has a new generation, the pages still read the old one ──
const halfDeleted = async (before = async () => {}) => {
  const env = await reborn();
  await before(env);
  const served = await lifetimeOf(env);
  const lifetimes = env.CARD_LIFETIMES, getLife = lifetimes.get;
  lifetimes.get = (id) => { const stub = getLife(id); return { ...stub, fetch: (url, init) =>
    new URL(url).pathname === '/settle' ? Promise.resolve(new Response('overloaded', { status: 500 })) : stub.fetch(url, init) }; };
  const del = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(del.status, 503, 'CONTROL: the DELETE did not fail halfway');
  const next = await lifetimeOf(env);
  assert.notEqual(next, served);
  return { env, served, next };
};
/** an answer and the keys, with the two generations named, so two runs of the same shape compare */
const shaped = async (env, res, names) => {
  let text = JSON.stringify([res.status, await res.json(), [...env.CARDS._m.keys()].sort()]);
  for (const [gen, name] of names) text = text.split(gen).join(name);
  return text;
};

test('🔴 an unfinished delete: the served and the new generation get today\'s answers and writes, any other is 412 with nothing written', async () => {
  const a = await halfDeleted();
  const b = await halfDeleted();
  const names = (h) => [[h.served, 'SERVED'], [h.next, 'NEXT']];
  for (const [which, pick] of [['served', (h) => h.served], ['new', (h) => h.next]]) {
    for (const [method, path, body] of ROUTES) {
      // two identical half-deleted handles, one asked without the header and one with it
      const plain = await shaped(a.env, await call(a.env, method, path, body), names(a));
      const fenced = await shaped(b.env, await call(b.env, method, path, body, fence(pick(b))), names(b));
      assert.equal(fenced, plain, `${which} generation, ${label([method, path])}`);
    }
  }
  // CONTROL: the headerless answer is the unfinished-delete one, so the comparison above is not empty
  assert.equal((await call(a.env, 'PUT', '/_api/card/t/stop', {})).status, 409);
  assert.ok(keysOf(a.env, 'stop:t').includes(stopKey('t', a.served)), 'CONTROL: the stop was written where the pages read');
  // any other generation, valid in format: refused, nothing written
  const c = await halfDeleted();
  const before = everyKey(c.env);
  for (const other of ['0', 'b'.repeat(24)]) {
    for (const [method, path, body] of ROUTES) {
      const res = await call(c.env, method, path, body, fence(other));
      assert.equal(res.status, 412, `${other} ${label([method, path])}`);
      assert.equal((await res.json()).error, 'stale_generation');
      assert.deepEqual(everyKey(c.env), before, `${other} ${label([method, path])} wrote a key`);
    }
  }
});

// ── /draw (cardtile-draw.mjs) follows these writes ───────────────────────────────────────────────
/** whose tile /draw shows while the platform's list names `t` at every visit: the name on it, or null for the 503 */
const drawnName = async (env) => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ cards: [{ handle: 't' }] });
  try {
    const res = await worker.fetch(new Request('https://reef.cards/draw'), { ...env, PREVIEW: 'false', CARD_CANONICAL_HOST: 'reef.cards', CARDS_DRAW: 'on' });
    const text = await res.text();
    if (res.status === 503) return null;
    assert.equal(res.status, 200);
    return /<article class="st-tile-solo"[^>]* aria-label="([^"]*)"/.exec(text)[1];
  } finally { globalThis.fetch = real; }
};
const poolIn = async (env, gen) => assert.equal((await call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(gen))).status, 200);

test('🔴 /draw: a fenced stop, a fenced opt-out and a cleared state each take the tile away on the next visit, a kept one too', async () => {
  drawInternal.kept.clear();
  const env = await reborn();
  const gen = await lifetimeOf(env);
  assert.equal(await drawnName(env), null, 'no state is not in');
  await poolIn(env, gen);
  for (const [away, back] of [
    [['PUT', '/_api/card/t/stop', {}], ['DELETE', '/_api/card/t/stop', null]],
    [['PUT', '/_api/card/t/pool', { in: false }], ['PUT', '/_api/card/t/pool', { in: true }]],
    [['DELETE', '/_api/card/t/pool', null], ['PUT', '/_api/card/t/pool', { in: true }]],
  ]) {
    assert.equal(await drawnName(env), 'Tester', `CONTROL before ${label(away)}`);
    assert.ok(drawInternal.kept.has('t'), 'CONTROL: the tile is kept in the isolate');
    assert.equal((await call(env, ...away, fence(gen))).status, 200);
    assert.equal(await drawnName(env), null, label(away));
    assert.equal((await call(env, ...back, fence(gen))).status, 200);
  }
  assert.equal(await drawnName(env), 'Tester');
});

test('🔴 /draw: a deleted Cards is gone, and no write naming its lifetime puts it, or the next holder, on the page', async () => {
  drawInternal.kept.clear();
  const env = await reborn();
  const ended = await lifetimeOf(env);
  await poolIn(env, ended);
  assert.equal(await drawnName(env), 'Tester', 'CONTROL');
  // an `in` for this lifetime, still on its way when the lifetime ends
  const held = holdPut(env, (k) => k.startsWith('pool:t'));
  const late = call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(ended));
  await held.started;
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.equal(await drawnName(env), null, 'deleted');
  assert.equal((await call(env, 'PUT', '/_api/card/t', { markdown: NEXT })).status, 200);
  held.release();
  assert.equal((await late).status, 412);
  assert.equal((await call(env, 'PUT', '/_api/card/t/pool', { in: true }, fence(ended))).status, 412);
  assert.equal(await drawnName(env), null, 'the next holder never said `in`');
  await poolIn(env, await lifetimeOf(env));
  assert.equal(await drawnName(env), 'Next owner');
  assert.equal((await call(env, 'PUT', '/_api/card/t/stop', {}, fence(ended))).status, 412);
  assert.equal(await drawnName(env), 'Next owner', 'a stop for the ended lifetime is not the next holder\'s');
});

test('🔴 /draw: while a delete waits for its retry, a stop naming either lifetime takes the tile away', async () => {
  for (const pick of ['served', 'next']) {
    drawInternal.kept.clear();
    const h = await halfDeleted(async (env) => poolIn(env, await lifetimeOf(env)));
    // the public page still shows it, and so does /draw: the delete was answered as failed
    assert.deepEqual([(await page(h.env, '/t')).status, await drawnName(h.env)], [200, 'Tester'], 'CONTROL');
    assert.equal((await call(h.env, 'PUT', '/_api/card/t/stop', {}, fence(h[pick]))).status, 409);
    assert.deepEqual([(await page(h.env, '/t')).status, await drawnName(h.env)], [404, null], pick);
  }
});
