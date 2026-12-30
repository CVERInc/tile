// Pre-change router and lifetime object from packages/cardtile/serve/card-api.mjs
// at d5dd348dfa7ac02405ccefdae3f2ed18ae3c6738. Keep this snapshot independent of the live routes.
// Comments removed, relative imports adjusted and link validation copy updated to use Cards.
import { parseCard, serializeCard, mergeAssets, CARD_MAX_BYTES, embedsOverCeiling } from '../../card-core.js';
import { cardDestinations, cardLinkReport } from '../card-destinations.mjs';
import { destControlCharacter } from '../../../sitetile/site-core.js';
import { checkUrls, tooManyLinks, MAX_URLS } from '../url-risk.mjs';
import { ON_DEMAND_TILES, scanCard } from '../size-tier.mjs';
import { assembleSave, thinCard, assetManifest, cardVersion, checkBaseVersion, referencedAssets, cardWriteError } from '../../card-save.mjs';
import { SAVE_UNITS, pastTier, readSave, literalOf, sendable, joinText, storedPart, assembleArriving, linkKey } from '../save-tier.mjs';
import { handleVanity } from '../card-vanity.mjs';

import { cardsHostStage, CARDS_HOST } from '../card-worker.mjs';
import { composeLanguage, normaliseTag, mainLangOf, languagesOf, localesRefusal, languageFileRefusal, storedLanguageFile } from '../../languages.mjs';

const API_PREFIX = '/_api/';

export const VALID_HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const VALID_ASSET_ID = /^[A-Za-z0-9_.\-]{1,128}$/;

const ASSET_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']);
const validAssetMime = (mime) => typeof mime === 'string' && ASSET_MIMES.has(mime.toLowerCase());

const KV_MAX_BYTES = CARD_MAX_BYTES;

export const PREVIEW_TTL = 3600;

export const goneKey = (handle) => `gone:${handle}`;

export const genKey = (handle) => `gen:${handle}`;
export const cardKey = (handle, gen) => `card:${handle}:${gen}`;

export const languageKey = (handle, gen, tag, rev) => `card:${handle}:${gen}:${tag}:${rev}`;

const VALID_REV = /^[0-9a-f]{12}$/;
const newRev = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function languageRevsOf(metadata) {
  const out = {};
  const named = metadata && typeof metadata === 'object' ? metadata.languages : null;
  if (!named || typeof named !== 'object') return out;
  for (const [tag, rev] of Object.entries(named)) {
    if (normaliseTag(tag) === tag && typeof rev === 'string' && VALID_REV.test(rev)) out[tag] = rev;
  }
  return out;
}
export const stopKey = (handle, gen) => `stop:${handle}:${gen}`;

export const poolKey = (handle, gen) => `pool:${handle}:${gen}`;
export const POOL_IN = 'in';
export const POOL_OUT = 'out';
export const GEN0 = '0';

const legacyCardKey = (handle) => handle;
const legacyStopKey = (handle) => `stop:${handle}`;
const newGen = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

const VALID_GEN = /^(?:0|[0-9a-f]{24})$/;

export const generationOf = async (store, handle) => (await store.get(genKey(handle))) || GEN0;

export const isCurrentGen = (metadata, gen) => String((metadata && metadata.gen) || GEN0) === String(gen || GEN0);

export const vanityKey = (host) => `vanity:${host}`;
const vanityBindPrefix = (handle) => `vanitybind:${handle}:`;
export const vanityBindKey = (handle, gen, host) => `${vanityBindPrefix(handle)}${gen}:${host}`;
export const vanityOfKey = (handle, gen) => `vanityof:${handle}:${gen}`;

export const legacyVanityOfKey = (handle) => `vanityof:${handle}`;
export async function bindVanity(env, handle, host, { redirect = true, gen: meant, take = true } = {}) {
  const store = env.CARDS, writer = hostWriter(env, host), life = lifetimeOf(env, handle);

  const admitted = await writer.fetch('https://host-bindings/admit', { method: 'POST', body: JSON.stringify({ handle, host }) });
  if (!admitted.ok) throw new Error(`HostBindings answered ${admitted.status} for ${host}`);
  const { ticket } = await admitted.json();

  const expected = meant != null ? String(meant) : await generationOf(store, handle);
  const registered = await life.fetch('https://card-lifetime/register', { method: 'POST', body: JSON.stringify({ handle, host, gen: expected }) });
  if (!registered.ok) throw new Error(`CardLifetime answered ${registered.status} for ${handle}`);
  const reg = await registered.json();
  if (reg.stale_generation) return { handle, host, gen: expected, ...reg };
  const { gen, order } = reg;

  await store.put(vanityBindKey(handle, gen, host), handle);
  const pointed = await writer.fetch('https://host-bindings/point', {
    method: 'POST', body: JSON.stringify({ handle, gen, host, ticket, ...(take ? {} : { take: false }) }),
  });
  if (!pointed.ok) throw new Error(`HostBindings answered ${pointed.status} for ${host}`);

  const { ticket: owning, ...point } = await pointed.json();

  if (point.conflict) return { handle, host, gen, ...point };
  if (!redirect) {

    if (owning !== ticket) return { handle, host, gen, ...point, redirect: 'not_withdrawn' };
    await askLifetimeOrThrow(life, 'lost', { handle, host, gen, ticket });
    return { handle, host, gen, ...point };
  }
  const confirmed = await life.fetch('https://card-lifetime/confirm', {
    method: 'POST', body: JSON.stringify({ handle, host, gen, order, ticket: owning }),
  });
  if (!confirmed.ok) throw new Error(`CardLifetime answered ${confirmed.status} confirming ${host} for ${handle}: the binding stands, its redirect is not published; bind again`);
  const inverse = await confirmed.json();
  return { handle, host, gen, ...point, redirect: inverse.published ? 'published' : 'not_published',
    ...(inverse.cache === 'pending' ? { redirect_cache: 'pending' } : {}) };
}

async function askLifetimeOrThrow(life, op, body) {
  const res = await life.fetch(`https://card-lifetime/${op}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`CardLifetime answered ${res.status} to ${op} of "${body.handle}"`);
  return res.json();
}

export async function releaseVanity(env, handle, host, { gen } = {}) {
  const writer = hostWriter(env, host), life = lifetimeOf(env, handle);
  const admitted = await writer.fetch('https://host-bindings/admit', { method: 'POST', body: JSON.stringify({ handle, host }) });
  if (!admitted.ok) throw new Error(`HostBindings answered ${admitted.status} for ${host}`);
  const { ticket } = await admitted.json();
  const current = gen != null ? String(gen) : (await askLifetimeOrThrow(life, 'current', { handle })).gen;
  await askLifetimeOrThrow(life, 'lost', { handle, host, gen: current, ticket });
  const unbound = await writer.fetch('https://host-bindings/unbind', { method: 'POST', body: JSON.stringify({ handle, host, ticket }) });
  if (!unbound.ok) throw new Error(`HostBindings answered ${unbound.status} releasing ${host}`);
  return { handle, host, ...(await unbound.json()) };
}

export async function hostOwnerOf(env, host) {
  const res = await hostWriter(env, host).fetch('https://host-bindings/owner', { method: 'POST', body: JSON.stringify({ host }) });
  if (!res.ok) throw new Error(`HostBindings answered ${res.status} for ${host}`);
  return res.json();
}
export const lifetimeBinding = (env, handle) => askLifetimeOrThrow(lifetimeOf(env, handle), 'binding', { handle });

export async function hostOwner(env, host) {
  const ns = env && env.HOST_BINDINGS;
  if (!ns) return null;
  try {
    const res = await ns.get(ns.idFromName(host)).fetch('https://host-bindings/owner', { method: 'POST', body: JSON.stringify({ host }) });
    if (!res.ok) return null;
    const { handle } = await res.json();
    return typeof handle === 'string' && VALID_HANDLE.test(handle) ? handle : null;
  } catch { return null; }
}

function hostWriter(env, host) {
  const ns = env.HOST_BINDINGS;
  if (!ns) throw new Error('HOST_BINDINGS is not bound: a domain pointer has one writer per host (wrangler.example.toml)');
  return ns.get(ns.idFromName(host));
}

function lifetimeOf(env, handle) {
  const ns = env.CARD_LIFETIMES;
  if (!ns) throw new Error('CARD_LIFETIMES is not bound: a handle\'s lifetime has one authority (wrangler.example.toml)');
  return ns.get(ns.idFromName(handle));
}

class EndNotAcknowledged extends Error {}

class StaleLifetime extends Error {}

class StaleVersion extends Error {}

class FenceUnconfirmed extends Error {}

class OutcomeUnknown extends Error {}
async function endOnHost(env, handle, gens, host) {
  let res;
  try {
    res = await hostWriter(env, host).fetch('https://host-bindings/end', {
      method: 'POST', body: JSON.stringify({ handle, gens, host }),
    });
  } catch (e) { throw new EndNotAcknowledged(`ending "${handle}" on ${host}: ${e && e.message}`); }
  if (!res.ok) throw new EndNotAcknowledged(`HostBindings answered ${res.status} ending "${handle}" on ${host}`);
}

async function askLifetime(env, handle, op, body) {
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch(`https://card-lifetime/${op}`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) { throw new EndNotAcknowledged(`${op} of "${handle}": ${e && e.message}`); }
  if (!res.ok) throw new EndNotAcknowledged(`CardLifetime answered ${res.status} to ${op} of "${handle}"`);
  return res.json();
}

export const TICKET_TTL_MS = 60000;
export const ENDED_KEEP_MS = TICKET_TTL_MS;

export const CACHE_RETRY_MS = 5000;

function inTurn(object, step) {
  const turn = object.tail.then(step);
  object.tail = turn.catch(() => {});
  return turn.then((r) => Response.json(r), () => Response.json({ error: 'store_failed' }, { status: 500 }));
}

function enqueueWrite(object, gen, step) {
  const turn = (object.writes.get(gen) || Promise.resolve()).then(step);
  const tail = turn.catch(() => {});
  object.writes.set(gen, tail);
  tail.then(() => { if (object.writes.get(gen) === tail) object.writes.delete(gen); });
  return turn;
}
function inWriteTurn(object, gen, step) {

  return enqueueWrite(object, gen, step).then(({ status, body, raw }) => (raw != null
    ? new Response(raw, { status, headers: { 'Content-Type': 'text/markdown; charset=utf-8' } })
    : Response.json(body, { status })),
    () => Response.json({ error: 'store_failed', why: 'The card store failed during this write. Read the card again before retrying.' }, { status: 500 }));
}

async function retryLater(storage) {
  if (storage && typeof storage.setAlarm === 'function') await storage.setAlarm(Date.now() + CACHE_RETRY_MS);
}

export class HostBindings {
  constructor(state, env) { this.storage = state && state.storage; this.env = env; this.tail = Promise.resolve(); }
  async fetch(request) {
    const op = new URL(request.url).pathname;
    const body = (await request.json().catch(() => null)) || {};
    const { handle, host, ticket } = body;
    const gens = op === '/end' ? body.gens : op === '/point' ? [body.gen] : ['-'];
    if (!['/admit', '/point', '/unbind', '/end', '/owner'].includes(op) || (op !== '/owner' && !VALID_HANDLE.test(String(handle)))
      || typeof host !== 'string' || !host
      || !Array.isArray(gens) || !gens.length || gens.some((g) => typeof g !== 'string' || !g)
      || ((op === '/point' || op === '/unbind') && !Number.isSafeInteger(ticket))
      || (op === '/point' && body.take != null && typeof body.take !== 'boolean')) {
      return Response.json({ error: 'bad_request' }, { status: 400 });
    }
    if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
    return inTurn(this, op === '/admit' ? () => this.admit(host) : op === '/owner' ? () => this.owner(host)
      : op === '/point' ? () => this.point(handle, gens[0], host, ticket, body.take !== false)
        : op === '/unbind' ? () => this.unbind(handle, host, ticket) : () => this.end(handle, gens, host));
  }

  async alarm() { await inTurn(this, async () => { const s = await this.storage.get('host'); if (s) await this.flush(s); return {}; }); }

  async load(host) {
    const s = (await this.storage.get('host')) || { seq: 0, landed: 0, owner: null, ended: {} }, now = Date.now();
    s.ended = Object.fromEntries(Object.entries(s.ended).filter(([, t]) => now - t < ENDED_KEEP_MS));

    s.released = Object.fromEntries(Object.entries(s.released || {}).filter(([, t]) => now - t < TICKET_TTL_MS));
    s.host = host;
    s.cache = s.cache || 'written';
    s.losers = s.losers || [];
    await this.flush(s);
    return s;
  }

  async flush(s) {
    let changed = false;
    if (s.cache === 'pending') {
      try {
        if (s.owner) await this.env.CARDS.put(vanityKey(s.host), s.owner.handle);
        else await this.env.CARDS.delete(vanityKey(s.host));
        s.cache = 'written';
        changed = true;
      } catch {  }
    }
    if (s.losers && s.losers.length) {
      const left = [];
      for (const l of s.losers) {
        try {
          const res = await lifetimeOf(this.env, l.handle).fetch('https://card-lifetime/lost', {
            method: 'POST', body: JSON.stringify({ handle: l.handle, gen: l.gen, host: s.host, ticket: l.ticket }),
          });
          if (!res.ok) left.push(l);
        } catch { left.push(l); }
      }
      if (left.length !== s.losers.length) { s.losers = left; changed = true; }
    }
    if (changed) await this.storage.put('host', s);
    if (s.cache === 'pending' || s.losers.length) await retryLater(this.storage);
  }
  async admit(host) {
    const s = await this.load(host);
    s.seq = Math.max(s.seq + 1, Date.now());
    await this.storage.put('host', s);
    return { ticket: s.seq };
  }
  async owner(host) {
    const s = await this.load(host);

    return { handle: s.owner ? s.owner.handle : null, gen: s.owner ? s.owner.gen : null, adopted: !!s.adopted };
  }
  async point(handle, gen, host, ticket, take = true) {
    const s = await this.load(host);
    if (Date.now() - ticket >= TICKET_TTL_MS) return expired(host);
    if (s.ended[`${handle}:${gen}`] != null) return staleWrite(handle);

    if (s.released[handle] != null && ticket < s.released[handle]) return superseded(host);

    if (!take) {
      if (!s.adopted) {
        if (!s.owner) s.owner = await this.adoptLegacy(host);
        s.adopted = true;
        await this.storage.put('host', s);
      }
      if (s.owner && s.owner.handle !== handle) return taken(host, s.owner.handle);
    }

    if (ticket < s.landed) return s.owner && s.owner.handle === handle && s.owner.gen === gen ? { accepted: true, ticket: s.landed } : superseded(host);

    if (!s.adopted) {
      if (!s.owner) s.owner = await this.adoptLegacy(host);
      s.adopted = true;
    }
    const lost = s.owner && (s.owner.handle !== handle || s.owner.gen !== gen) ? s.owner : null;
    if (lost) s.losers.push({ handle: lost.handle, gen: lost.gen, ticket });
    s.owner = { handle, gen };
    s.landed = ticket;
    s.cache = 'pending';
    await this.storage.put('host', s);
    await this.flush(s);
    return { accepted: true, ticket, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }

  async adoptLegacy(host) {
    const legacy = await this.env.CARDS.get(vanityKey(host));
    return typeof legacy === 'string' && VALID_HANDLE.test(legacy) ? { handle: legacy, gen: GEN0 } : null;
  }

  async unbind(handle, host, ticket) {
    const s = await this.load(host);
    if (Date.now() - ticket >= TICKET_TTL_MS) return expired(host);

    if (!s.adopted) {
      if (!s.owner) s.owner = await this.adoptLegacy(host);
      s.adopted = true;
    }
    s.released[handle] = Math.max(s.released[handle] || 0, ticket);
    const mine = !!s.owner && s.owner.handle === handle;
    if (mine && ticket < s.landed) { await this.storage.put('host', s); return superseded(host); }
    if (mine) { s.owner = null; s.cache = 'pending'; }
    await this.storage.put('host', s);
    if (mine) await this.flush(s);
    return { released: mine, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
  async end(handle, gens, host) {

    const s = await this.load(host), at = Math.max(Date.now(), s.seq);
    for (const g of gens) s.ended[`${handle}:${g}`] = at;
    const cleared = !!s.owner && s.owner.handle === handle && gens.includes(s.owner.gen);
    if (cleared) { s.owner = null; s.cache = 'pending'; }
    await this.storage.put('host', s);
    if (cleared) await this.flush(s);
    return { cleared, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
}

const settlement = (s) => {
  const settled = !Object.keys(s.pending || {}).length && (s.kvGen == null || s.kvGen === s.gen);
  return settled ? { settled: true } : { settled: false, served: s.kvGen != null ? s.kvGen : null };
};

export class CardLifetime {
  constructor(state, env) {
    this.storage = state && state.storage; this.env = env;
    this.tail = Promise.resolve(); this.writes = new Map();
  }
  async fetch(request) {
    const op = new URL(request.url).pathname;
    if (op === '/save-large') {
      let fields = null;
      try { fields = JSON.parse(decodeURIComponent(request.headers.get(SAVE_FIELDS))); } catch {  }
      if (!fields || !request.body || !cardWriteOk(op, fields)) return Response.json({ error: 'bad_request' }, { status: 400 });
      if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
      await this.awake();
      return inWriteTurn(this, fields.gen, () => this.saveCard({ ...fields, stream: request.body })
        .catch((e) => { if (e instanceof EndedDuringWrite) return { status: 409, body: staleWrite(fields.handle) }; throw e; }));
    }
    const body = (await request.json().catch(() => null)) || {};

    if (this.storage) await this.awake();
    if (op === '/save' || op === '/asset' || op === '/language') {
      if (!cardWriteOk(op, body)) return Response.json({ error: 'bad_request' }, { status: 400 });
      const fieldError = op === '/save' ? cardWriteError(body.markdown) : null;
      if (fieldError) return Response.json({ error: fieldError }, { status: 400 });
      if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });

      const gen = body.gen != null ? body.gen : (await this.read(body.handle)).gen;
      const fence = op === '/asset' && body.kind === 'fenced' ? { fence: 'if-version' } : {};

      const write = op === '/save' ? () => this.saveCard({ ...body, gen })
        : op === '/asset' ? () => this.assetWrite({ ...body, gen })
          : body.kind === 'get' ? () => this.languageRead({ ...body, gen })
            : body.kind === 'republish' ? () => this.republish({ ...body, gen }) : () => this.languageWrite({ ...body, gen });
      return inWriteTurn(this, gen, () => write()
        .catch((e) => { if (e instanceof EndedDuringWrite) return { status: 409, body: { ...staleWrite(body.handle), ...fence } }; throw e; }));
    }
    const { handle, host, gen, delivered, order, ticket } = body;

    if (op === '/end-fenced') {
      if (typeof handle !== 'string' || !VALID_HANDLE.test(handle) || typeof gen !== 'string' || !VALID_GEN.test(gen)
        || typeof body.ifVersion !== 'string' || !body.ifVersion.trim()) {
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }

      const { seen } = body;
      if (!seen || seen.gen !== gen || typeof seen.listed !== 'boolean' || !(seen.version === null || typeof seen.version === 'string')) {
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }
      return enqueueWrite(this, gen, () => inTurn(this, () => this.end(handle, gen, body.ifVersion, seen)));
    }
    const hostList = (v) => Array.isArray(v) && v.every((h) => typeof h === 'string' && h);
    const hostGen = typeof host === 'string' && host && typeof gen === 'string' && gen;
    if (!['/register', '/confirm', '/lost', '/end', '/settle', '/current', '/binding', '/held'].includes(op) || !VALID_HANDLE.test(String(handle))
      || (['/register', '/confirm', '/lost'].includes(op) && !hostGen)
      || (op === '/confirm' && !(Number.isSafeInteger(order) && Number.isSafeInteger(ticket)))
      || (op === '/lost' && !Number.isSafeInteger(ticket))
      || (op === '/end' && gen != null && !(typeof gen === 'string' && gen))
      || (op === '/settle' && !(delivered && typeof delivered === 'object' && Object.values(delivered).every(hostList)))) {
      return Response.json({ error: 'bad_request' }, { status: 400 });
    }
    if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
    return inTurn(this, op === '/register' ? () => this.register(handle, host, gen)
      : op === '/confirm' ? () => this.confirm(handle, host, gen, order, ticket)
        : op === '/lost' ? () => this.lost(handle, host, gen, ticket)
          : op === '/end' ? () => this.end(handle, gen)
            : op === '/current' ? async () => { const s = await this.read(handle); return { gen: s.gen, ...settlement(s) }; }
              : op === '/binding' ? () => this.binding(handle)
                : op === '/held' ? () => this.held(handle, body.lean === true) : () => this.settle(handle, delivered));
  }

  async alarm() {
    await inTurn(this, async () => { const s = await this.storage.get('life'); if (s && s.handle) await this.flush(s); return {}; });

    const gen = ((await this.storage.get('life')) || {}).gen || GEN0;

    await enqueueWrite(this, gen, async () => {
      await this.flushLanguages(gen); await this.flushCard(gen); await this.settleCard(gen); await this.dropOwed(gen); await this.tidyLanguages(gen);
    }).catch(() => {});
  }

  awake() {
    if (!this.waking) this.waking = this.wake().catch(() => { this.waking = null; });
    return this.waking;
  }
  async wake() {
    const life = await this.storage.get('life');
    const gen = (life && life.gen) || GEN0;

    const owes = await this.owesKv(gen, true);
    if ((life && life.cache === 'pending') || owes) await this.armAlarm(Date.now());
  }

  async checkKvMap(gen, record, map, arm) {
    if (this.kvChecked === gen || record.from === 'unknown' || !Object.keys(map.languages || {}).length) return map;
    let named = null;
    try { named = languageRevsOf((await this.env.CARDS.getWithMetadata(cardKey(record.handle, gen))).metadata); } catch {  }
    if ((named && sameRevs(named, map.languages)) || !map.published) { this.kvChecked = gen; return map; }

    const now = await this.storage.get(langRecordKey(gen));
    if (!now) { this.kvChecked = gen; return map; }
    const owed = { ...now, published: null };
    if (arm) await this.commitPending({ [langRecordKey(gen)]: owed }, Date.now());
    else await this.putEntries({ [langRecordKey(gen)]: owed });
    this.kvChecked = gen;
    return owed;
  }

  async load(handle) {
    const s = await this.read(handle);
    await this.flush(s);
    return s;
  }

  async read(handle) {
    const s = (await this.storage.get('life')) || { gen: GEN0, hosts: [], pending: {} };
    s.handle = handle;
    s.seq = s.seq || 0;

    s.lifetime = s.lifetime || 0;
    s.inverse = s.inverse || null;
    s.lost = s.lost || {};
    s.highWater = s.highWater || {};

    if (s.inverse && s.inverse.host && s.inverse.ticket != null && !(s.highWater[s.inverse.host] >= s.inverse.ticket)) s.highWater[s.inverse.host] = s.inverse.ticket;
    s.cache = s.cache || 'written';
    return s;
  }

  async flush(s) {
    if (s.cache !== 'pending') return;
    try {
      const key = vanityOfKey(s.handle, s.gen);
      if (s.inverse && s.inverse.host) await this.env.CARDS.put(key, s.inverse.host);
      else if (s.gen === GEN0) await this.env.CARDS.put(key, '');
      else await this.env.CARDS.delete(key);
      if (s.dropLegacy) { await this.env.CARDS.delete(legacyVanityOfKey(s.handle)); s.dropLegacy = false; }
      s.cache = 'written';
      await this.storage.put('life', s);
    } catch { await retryLater(this.storage); }
  }

  async adopt(s) {
    if (s.adopted || s.gen !== GEN0) return;
    const bare = await this.env.CARDS.get(legacyVanityOfKey(s.handle));
    s.legacy = typeof bare === 'string' && bare ? bare : null;
    if (!s.inverse) s.inverse = { host: s.legacy, order: 0 };
    s.adopted = true;
    s.cache = 'pending';
  }
  async register(handle, host, gen) {
    const s = await this.load(handle);
    if (gen !== s.gen) return staleWrite(handle);
    await this.adopt(s);
    if (!s.hosts.includes(host)) s.hosts.push(host);
    s.seq += 1;
    await this.putLife(s);
    await this.flush(s);
    return { gen: s.gen, order: s.seq };
  }

  async confirm(handle, host, gen, order, ticket) {
    const s = await this.load(handle);
    if (gen !== s.gen || !s.hosts.includes(host)) return staleWrite(handle);
    await this.adopt(s);
    if (s.lost[host] != null && s.lost[host] > ticket) return { published: false, why: `${host} was bound to another card after this bind.` };

    const high = s.highWater[host], same = !!s.inverse && s.inverse.host === host;
    if (high != null && ticket <= high) {
      return same && s.inverse.ticket === ticket ? { published: true, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) }
        : { published: false, why: 'A newer bind of this address already set it.' };
    }
    s.highWater[host] = ticket;

    if (!same && s.inverse && s.inverse.order > order) {
      await this.putLife(s);
      return { published: false, why: 'A bind that started later already set this card\'s address.' };
    }

    s.inverse = { host, order: same ? Math.max(order, s.inverse.order) : order, ticket };
    s.cache = 'pending';
    await this.putLife(s);
    await this.flush(s);
    return { published: true, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }

  async lost(handle, host, gen, ticket) {
    const s = await this.load(handle);
    if (gen !== s.gen) return {};
    await this.adopt(s);
    s.lost[host] = Math.max(s.lost[host] || 0, ticket);
    if (s.inverse && s.inverse.host === host && (s.inverse.ticket || 0) < ticket) {
      s.inverse = { host: null, order: s.inverse.order };
      s.cache = 'pending';
    }

    if (s.legacy === host) { s.legacy = null; s.dropLegacy = true; s.cache = 'pending'; }
    await this.putLife(s);
    await this.flush(s);
    return {};
  }
  async end(handle, meant, ifVersion = null, seen = null) {
    const s = await this.read(handle), ended = s.gen;
    let removed;

    if (meant != null && meant !== s.gen) return { stale_generation: true };
    if (ifVersion != null) {
      const refusal = await this.fenceRefusal(handle, s.gen, ifVersion, seen);
      if (refusal) return refusal;
      removed = ifVersion !== 'absent';
    }
    await this.flush(s);

    if (s.kvGen == null) s.kvGen = ended;
    if (s.hosts.length) s.pending[ended] = [...new Set([...(s.pending[ended] || []), ...s.hosts])];
    s.gen = newGen();
    s.lifetime += 1;
    s.hosts = [];

    s.inverse = null;
    s.lost = {};
    s.highWater = {};
    s.legacy = null;
    s.dropLegacy = false;
    s.cache = 'written';
    s.cardless = s.gen;
    await this.storage.put('life', s);

    const endedLang = langState(await this.storage.get(langRecordKey(ended)));
    const languages = [...Object.entries(endedLang.languages), ...endedLang.owed];

    await this.sweepCards((g) => g === s.gen);

    for (const k of (await this.storage.list({ prefix: 'languages:' })).keys()) if (k !== langRecordKey(s.gen)) await this.storage.delete(k);
    return { ended, gen: s.gen, pending: s.pending, languages, ...(removed === undefined ? {} : { removed }) };
  }

  async fenceRefusal(handle, gen, ifVersion, seen) {
    const current = await this.heldCard(handle, gen);
    if (current?.unsettled) return { unsettled: true };

    const held = current ? (current.version || await cardVersion(current.md)) : 'absent';
    let own = null, failed = false;
    try {
      const { md } = await liveCard(this.env.CARDS, handle, { gen });
      if (md != null) own = await cardVersion(md);
    } catch { failed = true; }
    const contradicted = [seen.version, own].some((v) => v != null && v !== held);
    if (current && current.meta.from === 'kv-settled' && (contradicted || (current.meta.attempts || 0) > 0)) {
      const settleAt = Date.now() + CardLifetime.KV_WINDOW_MS;
      await this.storage.put(cardMetaKey(gen), { ...current.meta, from: 'kv', attempts: 0, settleAt });
      await this.armAlarm(settleAt);
      return { unconfirmed: true };
    }
    if (ifVersion !== held) return { conflict: true };
    if (failed) return { unconfirmed: true };
    if (!current && (contradicted || seen.listed)) return { conflict: true };
    return contradicted ? { unconfirmed: true } : null;
  }

  async binding(handle) {
    const s = await this.read(handle);
    return { gen: s.gen, hosts: s.hosts, inverse: s.inverse && s.inverse.host ? s.inverse.host : null, adopted: !!s.adopted };
  }
  async settle(handle, delivered) {
    const s = await this.load(handle);
    for (const [g, hosts] of Object.entries(delivered)) {
      const left = (s.pending[g] || []).filter((h) => !hosts.includes(h));
      if (left.length) s.pending[g] = left; else delete s.pending[g];
    }
    await this.putLife(s);
    await this.env.CARDS.put(genKey(handle), s.gen);

    s.kvGen = s.gen;
    await this.storage.put('life', s);
    return { gen: s.gen };
  }

  static KV_WINDOW_MS = 60000;

  static SETTLE_BACKOFF_MS = [5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000];

  async cardOf(handle, gen, deferMiss = false) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (meta && meta.from === 'unknown') return { unknown: true, meta };
    if (meta) {
      const { storage } = this;
      const parts = async function* () {
        for (let i = 0; i < meta.n; i++) {
          const part = await storage.get(cardChunkKey(gen, meta.serial, i));
          if (typeof part !== 'string') throw new Error(`card:${gen} is missing a chunk`);
          yield part;
        }
      };

      let md = meta.n > 1 ? await joinText(parts(), Math.min(KV_MAX_BYTES, meta.n * 786432)) : null;
      if (md == null) { md = ''; for await (const part of parts()) md += part; }
      return { md, version: meta.version, meta };
    }

    if ((await this.read(handle)).cardless === gen) return null;
    const { md } = await liveCard(this.env.CARDS, handle, { gen });
    if (md != null) return this.adoptCard(handle, gen, md, null);
    if (deferMiss) return null;
    const unknown = { handle, gen, serial: 0, n: 0, version: null, from: 'unknown', settleAt: Date.now() + CardLifetime.KV_WINDOW_MS, attempts: 0 };
    if ((await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
    await this.commitPending({ [cardMetaKey(gen)]: unknown }, unknown.settleAt);
    return { unknown: true, meta: unknown };
  }

  async held(handle, lean = false) {
    const s = await this.read(handle), { gen } = s, settled = settlement(s);
    for (let i = 0; i < 3; i++) {
      const meta = await this.storage.get(cardMetaKey(gen));
      if (!meta || (meta.from !== 'object' && meta.from !== 'kv-settled')) return { gen, held: false, ...settled };
      const parts = [];
      let tiles = 0, units = 0;
      const large = () => tiles > ON_DEMAND_TILES || units > SAVE_UNITS;
      for (let c = 0; c < meta.n && !large(); c++) {
        const part = await this.storage.get(cardChunkKey(gen, meta.serial, c));
        parts.push(part);
        if (lean && typeof part === 'string') { tiles += tileLines(part); units += part.length; }
      }
      if (parts.every((part) => typeof part === 'string')) {
        const file = large() ? { large: true } : { md: parts.join('') };
        return { gen, held: true, ...file, version: meta.version, commit: { gen, lifetime: s.lifetime, serial: meta.serial }, ...settled };
      }
    }
    return { gen, held: false, ...settled };
  }

  async adoptCard(handle, gen, md, prev) {
    const version = await cardVersion(md);
    const settleAt = Date.now() + CardLifetime.KV_WINDOW_MS;

    const kept = await this.keepCard(handle, gen, md, version, 'written', prev, { from: 'kv', settleAt, attempts: 0 });
    return { md, version, meta: kept };
  }

  async armAlarm(t) {
    if (!this.storage || typeof this.storage.setAlarm !== 'function') return;
    const due = typeof this.storage.getAlarm === 'function' ? await this.storage.getAlarm() : null;
    if (due == null || t < due) await this.storage.setAlarm(t);
  }

  async commitPending(entries, at = Date.now() + CACHE_RETRY_MS) {
    const due = typeof this.storage.getAlarm === 'function' ? await this.storage.getAlarm() : null;
    const writes = [];
    if (typeof this.storage.setAlarm === 'function' && (due == null || at < due)) writes.push(this.storage.setAlarm(at));
    writes.push(this.putEntries(entries));
    await Promise.all(writes);
  }

  putLife(s) { return s.cache === 'pending' ? this.commitPending({ life: s }) : this.storage.put('life', s); }

  async heldCard(handle, gen, deferMiss = false) {
    const cur = await this.cardOf(handle, gen, deferMiss);
    if (!cur || (cur.meta.from !== 'kv' && cur.meta.from !== 'unknown')) return cur;
    if (typeof this.storage.getAlarm === 'function' && (await this.storage.getAlarm()) == null) {
      await this.armAlarm(Math.max(cur.meta.settleAt, Date.now() + 1000));
    }
    return { ...cur, unsettled: Math.max(1, Math.ceil((cur.meta.settleAt - Date.now()) / 1000)) };
  }

  async settleCard(gen) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (!meta || (meta.from !== 'kv' && meta.from !== 'unknown') || (await this.read(meta.handle)).gen !== gen) return;
    if (Date.now() < meta.settleAt) { await this.armAlarm(meta.settleAt); return; }
    let md = null, reason = 'miss';
    try { ({ md } = await liveCard(this.env.CARDS, meta.handle, { gen })); } catch { md = null; reason = 'read_failed'; }
    if (md != null) {
      const version = await cardVersion(md);
      if (meta.from === 'kv' && version === meta.version) {
        await this.storage.put(cardMetaKey(gen), { ...meta, from: 'kv-settled', attempts: 0 });
        return;
      }
      await this.adoptCard(meta.handle, gen, md, meta);
      return;
    }
    const backoff = CardLifetime.SETTLE_BACKOFF_MS;
    const attempts = (meta.attempts || 0) + 1;
    const line = (event) => console.error(JSON.stringify({ event, handle: meta.handle, gen, attempts, reason, held: meta.from }));

    if (attempts > backoff.length && meta.from === 'kv') {
      await this.storage.put(cardMetaKey(gen), { ...meta, from: 'kv-settled', attempts });
      line('card_settled_from_last_positive');
      return;
    }
    if (attempts > backoff.length) line('card_settlement_stuck');
    const settleAt = Date.now() + backoff[Math.min(attempts, backoff.length) - 1];
    await this.commitPending({ [cardMetaKey(gen)]: { ...meta, attempts, settleAt } }, settleAt);
  }

  async keepCard(handle, gen, md, version, cache, prev, provenance = { from: 'object' }, slot = gen) {

    const CARD_CHUNK = 256 * 1024;
    const serial = (prev ? prev.serial : 0) + 1;
    const chunks = typeof md === 'string' ? null : textCuts(md.bytes, CARD_CHUNK);
    const n = chunks ? chunks.length - 1 : Math.max(1, Math.ceil(md.length / CARD_CHUNK));
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const chunk = (i) => (chunks ? decoder.decode(md.bytes.subarray(chunks[i], chunks[i + 1])) : md.slice(i * CARD_CHUNK, (i + 1) * CARD_CHUNK));

    const { lang, ...origin } = provenance;
    const meta = { handle, gen, serial, n, version, cache, ...origin };
    const entries = { [cardMetaKey(slot)]: meta, ...(lang !== undefined ? { [langRecordKey(gen)]: lang } : {}) };
    try {
      for (let i = 0; i < n; i++) await this.storage.put(cardChunkKey(slot, serial, i), chunk(i));

      const at = cache === 'pending' ? Date.now() + CACHE_RETRY_MS : origin.settleAt;
      if (at != null) await this.commitPending(entries, at); else await this.putEntries(entries);
    } catch (e) {

      await this.sweepCards((g, sl) => g !== slot || sl === null || (prev != null && sl === prev.serial)).catch(() => {});
      throw e;
    }

    if ((await this.read(handle)).gen !== gen) {
      await this.sweepCards((g) => g !== slot);
      throw new EndedDuringWrite();
    }
    await this.sweepCards((g, sl) => g !== slot || sl === null || sl === serial);
    return meta;
  }

  async putEntries(entries) {
    const keys = Object.keys(entries);
    if (keys.length === 1) await this.storage.put(keys[0], entries[keys[0]]);
    else await this.storage.put(entries);
  }

  async sweepCards(keep) {
    const listed = await this.storage.list({ prefix: 'card:' });
    for (const k of listed.keys()) {
      const [, g, sl] = k.split(':');
      if (!keep(g, sl === undefined ? null : Number(sl))) await this.storage.delete(k);
    }
  }

  async writeThrough(handle, gen, md, meta) {

    const bytes = md.bytes ? md.bytes.length : utf8Bytes(md);
    const lang = await this.storage.get(langRecordKey(gen));
    const live = lang && Object.keys(lang.languages || {}).length ? { languages: lang.languages } : {};
    try { await this.env.CARDS.put(cardKey(handle, gen), md.bytes || md, { metadata: { bytes, ...live } }); } catch { await retryLater(this.storage); return 'pending'; }
    const now = await this.storage.get(cardMetaKey(gen));
    if (now && now.serial === meta.serial && now.cache !== 'written') { now.cache = 'written'; await this.storage.put(cardMetaKey(gen), now); }
    if (lang && now && now.serial === meta.serial && unpublished(lang, now)) {
      await this.storage.put(langRecordKey(gen), { ...lang, published: { serial: meta.serial, languages: lang.languages } });
    }
    return 'written';
  }

  async flushCard(gen) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (!meta || meta.from === 'unknown' || (await this.read(meta.handle)).gen !== gen) return;

    if (meta.cache !== 'pending' && (meta.from === 'kv' || !unpublished(await this.storage.get(langRecordKey(gen)), meta))) return;
    const held = await this.cardOf(meta.handle, gen);
    await this.writeThrough(meta.handle, gen, held.md, held.meta);
  }

  async commitCard(handle, gen, md, prev, lang) {
    const version = await cardVersion(md.bytes || md);
    if ((await this.read(handle)).gen !== gen) return staleWrite(handle);

    if ((md.bytes ? md.bytes.length : utf8Bytes(md)) > KV_MAX_BYTES) throw new Error('commitCard: a card over the KV byte ceiling reached the commit');

    const meta = await this.keepCard(handle, gen, md, version, 'pending', prev && prev.meta, { from: 'object', ...(lang !== undefined ? { lang } : {}) });
    if ((await this.read(handle)).gen !== gen) { await this.sweepCards((g) => g !== gen); return staleWrite(handle); }
    const cache = await this.writeThrough(handle, gen, md, meta);
    const life = await this.read(handle);
    if (life.gen !== gen) return staleWrite(handle);

    return { version, bytes: md.bytes ? md.units : md.length, commit: { gen, lifetime: life.lifetime, serial: meta.serial }, ...(cache === 'pending' ? { cache: 'pending' } : {}) };
  }

  async saveCard({ handle, gen, markdown, stream, size, base, from, dests, destKey, destBase, check, snapshot, create, deferMiss, removeLanguages = [] }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    let cur = await this.heldCard(handle, gen, check && create && deferMiss);

    if (create === true) {
      const exists = (current) => ({ status: 409, body: { conflict: true, expected: null, current,
        why: 'This handle already has a card, so this is not a create. Read it and save with its version.' } });
      if (cur && !cur.unknown) return exists(cur.version);
      if (from != null) return exists(from);
      const { md: seen } = await liveCard(this.env.CARDS, handle, { gen });
      if (seen != null) return exists((await this.adoptCard(handle, gen, seen, cur ? cur.meta : null)).version);
      cur = null;
    }
    if (cur && cur.unsettled) return { status: 409, body: windowRefusal(cur.unsettled, 'Nothing was saved') };
    if (base != null && base !== '') {
      const conflict = cur == null
        ? { conflict: true, expected: String(base), current: null, why: 'There is no card at this handle, so the version you read is not of this card.' }
        : await checkBaseVersion(base, cur.md, cur.version);
      if (conflict) return { status: 409, body: conflict };
    }

    const storedTags = check && snapshot && cur ? languagesOf(cur.md).files : [];
    const moved = (cur ? cur.version : null) !== from;
    let made;
    if (stream) {
      const stored = cur ? storedPart(cur.md) : null;
      if (cur) cur = { version: cur.version, meta: cur.meta };
      made = await assembleArriving(stream, size, stored, { base: check || moved ? destBase : null });
      if (made.fieldError) return { status: 400, body: { error: made.fieldError } };
      if (made.badLocales) return { status: 422, body: made.badLocales };
    } else made = assembleSave(markdown, cur && cur.md);
    const { md, orphans, advice, diff, carried } = made;
    const bytes = stream ? made.bytes : utf8Bytes(md);
    if (bytes > KV_MAX_BYTES) {

      const named = stream ? made.named : embedsOverCeiling(parseCard(md), bytes, KV_MAX_BYTES);
      return { status: 413, body: { error: [`That would make the card ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.`, ...named].join(' ') } };
    }
    const wouldChange = !cur || (stream ? await cardVersion(md.bytes) !== cur.version : md !== cur.md);

    const map = cur ? await this.storage.get(langRecordKey(gen)) : null;
    const held = Object.keys((map && map.languages) || {});
    const allowed = (stream ? made.languages : languagesOf(md)).files;
    const removed = held.filter((t) => !allowed.includes(t));
    if (!check) {
      const refusal = removalRefusal(removed, removeLanguages);
      if (refusal) return { status: 409, body: refusal };
    }
    const removal = removed.length ? { languages_removed: removed } : {};

    if (orphans.length && held.length > removed.length) {
      const used = await this.assetUse(gen, null, map, removed);
      for (let i = orphans.length - 1; i >= 0; i--) if (used.has(orphans[i])) orphans.splice(i, 1);
    }

    if (check) {
      const version = cur?.version ?? null;
      return { status: 200, body: {
        checked: true, version, wouldChange, diff, orphans, advice, carried, ...removal,
        ...(snapshot ? { versions: await this.saveVersions(gen, version, storedTags, map) } : {}),
        ...(stream ? await linksChecked(made.links) : {}),
      } };
    }
    if (moved) {
      const now = stream ? made.links.destinations : cardDestinations(md, { base: destBase });
      if (stream ? await linkKey(now) !== destKey : now.length !== dests.length || now.some((u) => !dests.includes(u))) {
        return { status: 409, body: { conflict: true, expected: from, current: cur ? cur.version : null,
          why: 'The card changed while this save was being checked, and the change alters what it links to. Read the card again and save.' } };
      }
    }

    const lang = removed.length ? changeLanguages(langState(map), Object.fromEntries(removed.map((t) => [t, null]))) : undefined;
    const res = await this.commitCard(handle, gen, md, cur, lang);
    if (res.conflict) return { status: 409, body: res };

    if (removed.length) {
      await this.tidyLanguages(gen);
      await this.dropOwed(gen);
    }
    return { status: 200, body: { ...res, created: !cur, wouldChange, diff, orphans, advice, carried, ...removal } };
  }

  async langMap(gen) { return langState(await this.storage.get(langRecordKey(gen))); }

  async saveVersions(gen, main, tags, map) {
    const languages = Object.fromEntries(tags.map((tag) => [tag, null]));
    for (const [tag, rev] of Object.entries(map?.languages ?? {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta?.version) throw new Error('Missing language file version');
      languages[tag] = meta.version;
    }
    return { main, languages };
  }

  async langOf(gen, tag, map) {
    const held = map !== undefined ? map : await this.storage.get(langRecordKey(gen));
    const rev = held && held.languages && held.languages[tag];
    if (!rev) return null;
    const slot = langSlot(gen, tag, rev);
    const meta = await this.storage.get(cardMetaKey(slot));
    if (!meta) throw new Error(`card:${slot} is named by the language map and is not held`);
    const parts = [];
    for (let i = 0; i < meta.n; i++) parts.push(await this.storage.get(cardChunkKey(slot, meta.serial, i)));
    if (parts.some((p) => typeof p !== 'string')) throw new Error(`card:${slot} is missing a chunk`);
    return { md: parts.join(''), version: meta.version, rev, meta };
  }

  async nameLanguages(handle, gen, changes, seq) {
    if (!(await this.storage.get(cardMetaKey(gen))) || (await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
    const state = changeLanguages(await this.langMap(gen), changes);
    if (seq != null) state.langSeq = Math.max(state.langSeq, seq);
    await this.commitPending({ [langRecordKey(gen)]: state });
    if ((await this.read(handle)).gen !== gen) {
      await this.sweepCards((g) => g !== gen && !g.startsWith(`${gen}@`));
      await this.storage.delete(langRecordKey(gen));
      throw new EndedDuringWrite();
    }
    return state;
  }

  async tidyLanguages(gen) {
    const live = (await this.langMap(gen)).languages;
    const listed = await this.storage.list({ prefix: `card:${gen}@` });
    for (const k of listed.keys()) {
      const [, tag, rev] = k.split(':')[1].split('@');
      if (!(rev && live[tag] === rev)) await this.storage.delete(k);
    }
  }

  async langWriteThrough(handle, gen, tag, rev, md) {
    try { await this.env.CARDS.put(languageKey(handle, gen, tag, rev), md); } catch { await retryLater(this.storage); return 'pending'; }
    const slot = langSlot(gen, tag, rev), now = await this.storage.get(cardMetaKey(slot));
    if (now && now.cache !== 'written') { now.cache = 'written'; await this.storage.put(cardMetaKey(slot), now); }
    return 'written';
  }

  async flushLanguages(gen) {
    const record = await this.storage.get(cardMetaKey(gen));
    let map = await this.storage.get(langRecordKey(gen));
    if (!record || !map || (await this.read(record.handle)).gen !== gen) return;
    map = await this.checkKvMap(gen, record, map, false);
    for (const [tag, rev] of Object.entries(map.languages || {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta || meta.cache === 'written') continue;
      const file = await this.langOf(gen, tag, map);
      await this.langWriteThrough(record.handle, gen, tag, rev, file.md);
    }
  }

  async dropOwed(gen) {
    const map = await this.storage.get(langRecordKey(gen));
    if (!map || !map.owed || !map.owed.length) return 'written';
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record || record.cache !== 'written' || unpublished(map, record) || (await this.read(record.handle)).gen !== gen) return 'pending';
    const left = [];
    for (const [tag, rev] of map.owed) {
      try { await this.env.CARDS.delete(languageKey(record.handle, gen, tag, rev)); } catch { left.push([tag, rev]); }
    }
    if (!left.length) { await this.storage.put(langRecordKey(gen), { ...map, owed: left }); return 'written'; }
    await this.commitPending({ [langRecordKey(gen)]: { ...map, owed: left } });
    return 'pending';
  }

  async owesKv(gen, check = false) {
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record) return false;
    if (record.cache === 'pending' && !check) return true;
    let map = await this.storage.get(langRecordKey(gen));
    if (check && map) map = await this.checkKvMap(gen, record, map, true);
    if (record.cache === 'pending') return true;
    if (!map) return false;
    if ((map.owed || []).length || (record.from !== 'kv' && unpublished(map, record))) return true;
    for (const [tag, rev] of Object.entries(map.languages || {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta || meta.cache !== 'written') return true;
    }
    return false;
  }

  async publish(gen) {
    await this.flushLanguages(gen);
    await this.flushCard(gen);
    const dropped = await this.dropOwed(gen);
    return dropped === 'pending' || (await this.owesKv(gen)) ? 'pending' : 'written';
  }

  async languageWrite({ handle, gen, tag, kind, markdown, base, create, check, snapshot, ifVersion }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    const main = await this.heldCard(handle, gen);
    if (!main || main.unknown) {
      return { status: 404, body: { error: 'cards_language_no_card', why: `There is no card at "${handle}", so it has no languages. Save the main file first.` } };
    }
    if (main.unsettled) return { status: 409, body: windowRefusal(main.unsettled, kind === 'put' ? 'Nothing was saved' : 'Nothing was deleted') };
    const map = await this.langMap(gen);
    const cur = await this.langOf(gen, tag, map);
    if (kind === 'delete') {
      if (!cur) return { status: 404, body: { error: 'cards_language_missing', lang: tag, why: `"${handle}" has no ${tag} file.` } };
      if (ifVersion != null && ifVersion.trim() !== cur.version) {
        return { status: 409, body: { conflict: true, expected: ifVersion.trim(), current: cur.version, why: `The ${tag} file changed after you read it. Nothing was deleted.` } };
      }
      await this.nameLanguages(handle, gen, { [tag]: null });
      await this.tidyLanguages(gen);
      const cache = await this.publish(gen);
      return { status: 200, body: { handle, lang: tag, deleted: true, ...(cache === 'pending' ? { cache } : {}) } };
    }
    const { listed, main: mainLang, files } = languagesOf(main.md);
    if (tag === mainLang) {
      return { status: 409, body: { error: 'cards_language_is_main', lang: tag, why: `${tag} is the main language. Read the main file and merge any changes into it using its version.` } };
    }
    if (!listed.includes(tag)) {
      return { status: 409, body: { error: 'cards_language_not_listed', lang: tag, locales: listed,
        why: `The main file does not list ${tag} in \`locales:\`. Add it there first, then save this file. Nothing was saved.` } };
    }

    const hasBase = !!base?.trim();
    if (cur && (create || !hasBase)) {
      return { status: 409, body: {
        error: create ? 'cards_language_exists' : 'cards_language_base_required',
        lang: tag, conflict: true, expected: null, current: cur.version,
        why: `The ${tag} file already exists. Read it, merge your changes and send its version as \`base_version\`.`,
      } };
    }
    if (hasBase) {
      const conflict = cur == null
        ? { conflict: true, expected: String(base), current: null, why: `There is no ${tag} file yet, so the version you read is not of this file.` }
        : await checkBaseVersion(base, cur.md, cur.version);
      if (conflict) return { status: 409, body: conflict };
    }
    const md = storedLanguageFile(markdown);
    const bytes = utf8Bytes(md);
    if (bytes > KV_MAX_BYTES) return { status: 413, body: { error: `That would make the ${tag} file ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.` } };
    const wouldChange = !cur || md !== cur.md;
    if (check) return { status: 200, body: {
      checked: true, version: cur?.version ?? null, wouldChange,
      ...(snapshot ? { versions: await this.saveVersions(gen, main.version, files, map) } : {}),
    } };

    const version = await cardVersion(md);
    const seq = map.langSeq + 1;
    const taken = new Set([...Object.values(map.languages), ...map.owed.map(([, r]) => r)]);
    let rev = newRev();
    while (taken.has(rev)) rev = newRev();
    await this.keepCard(handle, gen, md, version, 'pending', null, { from: 'object', tag, rev }, langSlot(gen, tag, rev));
    await this.nameLanguages(handle, gen, { [tag]: rev }, seq);
    await this.tidyLanguages(gen);
    const cache = await this.publish(gen);
    const life = await this.read(handle);
    if (life.gen !== gen) return { status: 409, body: staleWrite(handle) };

    return { status: 200, body: { handle, lang: tag, version, bytes: md.length, created: !cur, wouldChange,
      commit: { gen, lifetime: life.lifetime, serial: seq }, ...(cache === 'pending' ? { cache } : {}) } };
  }

  async republish({ handle, gen }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    const main = await this.heldCard(handle, gen);
    if (!main || main.unknown) {
      return { status: 404, body: { error: 'cards_language_no_card', why: `There is no card at "${handle}", so it has no languages to republish.` } };
    }
    if (main.unsettled) return { status: 409, body: windowRefusal(main.unsettled, 'Nothing was republished') };
    await this.commitPending({ [cardMetaKey(gen)]: { ...main.meta, cache: 'pending' } });
    const cache = await this.publish(gen);
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    return { status: 200, body: { handle, republished: true, languages: Object.keys((await this.langMap(gen)).languages), ...(cache === 'pending' ? { cache } : {}) } };
  }

  async languageRead({ handle, gen, tag, full }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record || record.from === 'unknown') return { status: 200, body: { held: false } };
    const main = await this.cardOf(handle, gen);
    const map = await this.langMap(gen);
    if (tag == null) {
      const { listed, files } = languagesOf(main.md);
      const languages = {}, alsoUsed = new Set();
      for (const t of files) {
        const file = await this.langOf(gen, t, map);
        languages[t] = file ? file.version : null;

        if (file) for (const id of referencedAssets(thinCard(file.md))) alsoUsed.add(id);
      }

      const ordered = main.meta.from === 'object' || main.meta.from === 'kv-settled';
      const commit = ordered ? { gen, lifetime: (await this.read(handle)).lifetime, serial: main.meta.serial } : null;
      return { status: 200, body: { ...mainAnswer(handle, main.md, main.version, listed, languages, alsoUsed), commit } };
    }
    const refused = languageRefusal(tag, main.md);
    if (refused) return { status: 404, body: refused };
    const file = await this.langOf(gen, tag, map);
    if (!file) return { status: 404, body: languageMissing(handle, tag) };

    const withAssets = serializeCard({ ...parseCard(file.md), assets: parseCard(main.md).assets });
    if (full) return { status: 200, raw: withAssets };
    const used = await this.assetUse(gen, main.md, map);
    return { status: 200, body: { handle, lang: tag, version: file.version, markdown: thinCard(file.md), assets: assetManifest(withAssets, new Set(used.keys())), total_bytes: file.md.length } };
  }

  async assetUse(gen, mainMd, map, except = []) {
    const used = new Map();
    const add = (file, md) => {
      for (const id of referencedAssets(thinCard(md))) { if (!used.has(id)) used.set(id, []); if (!used.get(id).includes(file)) used.get(id).push(file); }
    };
    if (mainMd != null) add('main', mainMd);
    for (const tag of Object.keys((map && map.languages) || {})) {
      if (except.includes(tag)) continue;
      add(tag, (await this.langOf(gen, tag, map)).md);
    }
    return used;
  }

  async assetWrite({ handle, gen, kind, id, b64, mime, ifVersion }) {
    const fence = kind === 'fenced' ? { fence: 'if-version' } : {};
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: { ...staleWrite(handle), ...fence } };
    const cur = await this.heldCard(handle, gen);
    if (!cur) return { status: 404, body: { error: `No card at "${handle}".`, ...fence } };

    if (cur.unsettled && kind !== 'put') return { status: 409, body: { ...windowRefusal(cur.unsettled, 'Nothing was deleted'), ...fence } };
    if (cur.unsettled && kind === 'put') {
      if (!b64) return { status: 400, body: { error: 'put_asset needs `base64`.' } };
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { status: 400, body: { error: '`base64` is not base64.' } };
      return { status: 409, body: windowRefusal(cur.unsettled, 'Nothing was stored') };
    }
    if (kind === 'fenced') {
      const conflict = await checkBaseVersion(ifVersion, cur.md);
      if (conflict) return { status: 409, body: { ...conflict, why: `${conflict.why} Nothing was deleted.`, ...fence } };
    }
    const model = parseCard(cur.md);
    if (kind === 'put') {

      if (!b64) return { status: 400, body: { error: 'put_asset needs `base64`.' } };
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { status: 400, body: { error: '`base64` is not base64.' } };

      model.assets = mergeAssets(model.assets, { [id]: { mime: mime.toLowerCase(), b64 } });
      const md = serializeCard(model);
      const bytes = utf8Bytes(md);
      if (bytes > KV_MAX_BYTES) {
        return { status: 413, body: { error: `That would make the card ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.` } };
      }
      const res = await this.commitCard(handle, gen, md, cur);
      if (res.conflict) return { status: 409, body: res };
      return { status: 200, body: { handle, id, bytes: Math.floor(b64.replace(/=+$/, '').length * 3 / 4), version: res.version } };
    }

    const map = await this.storage.get(langRecordKey(gen));
    const live = Object.keys((map && map.languages) || {});
    const used = await this.assetUse(gen, cur.md, map);
    if (used.has(id)) {
      const by = used.get(id);
      return { status: 409, body: !live.length ? {
        error: `"${id}" is still used by this card. Remove the reference first, then delete the asset.`,
        referenced: true, ...fence,
      } : {
        error: `"${id}" is still used by this card's ${by.map((f) => (f === 'main' ? 'main file' : `${f} file`)).join(' and ')}. Remove the reference${by.length > 1 ? 's' : ''} first, then delete the asset.`,
        referenced: true, used_by: by, ...fence,
      } };
    }
    if (!(id in model.assets)) return { status: 404, body: { error: `No asset "${id}" on "${handle}".`, ...fence } };
    delete model.assets[id];
    const res = await this.commitCard(handle, gen, serializeCard(model), cur);
    if (res.conflict) return { status: 409, body: { ...res, ...fence } };
    return { status: 200, body: { handle, id, deleted: true, version: res.version, ...(kind === 'fenced' ? { checked_version: ifVersion } : {}) } };
  }
}

class EndedDuringWrite extends Error {}

const windowRefusal = (seconds, nothing) => ({
  error: `This card was only just taken over from the store, and its contents cannot be confirmed for another ${seconds} s. ${nothing}; try again then.`,
  retry: true, retry_after_seconds: seconds,
});

const SAVE_FIELDS = 'x-cards-save';

const linksChecked = async ({ destinations, refused }) => ({
  dests: destinations.slice(0, MAX_URLS + 1), destCount: destinations.length, destKey: await linkKey(destinations), refused,
});

const tileLines = (text) => (text.match(/^- \[.\]/gm) || []).length;

const textCuts = (bytes, size) => {
  const cuts = [0];
  for (let a = size; a < bytes.length; a += size) {
    while ((bytes[a] & 0xc0) === 0x80) a--;
    cuts.push(a);
  }
  return [...cuts, bytes.length];
};
const cardMetaKey = (gen) => `card:${gen}`;
const cardChunkKey = (gen, serial, i) => `card:${gen}:${serial}:${i}`;

const langSlot = (gen, tag, rev) => `${gen}@${tag}@${rev}`;

const langRecordKey = (gen) => `languages:${gen}`;

const langState = (map) => ({
  languages: { ...((map && map.languages) || {}) },
  owed: [...((map && map.owed) || [])],
  langSeq: (map && map.langSeq) || 0,
  published: (map && map.published) || null,
});

const unpublished = (map, record) => !!map && !!record
  && !(map.published && map.published.serial === record.serial && sameRevs(map.published.languages, map.languages));

function changeLanguages(state, changes) {
  for (const [tag, rev] of Object.entries(changes)) {
    const was = state.languages[tag];
    if (was && was !== rev) state.owed.push([tag, was]);
    if (rev) state.languages[tag] = rev; else delete state.languages[tag];
  }
  return state;
}

const sameRevs = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());

function utf8Bytes(str) {
  if (str.length * 3 <= KV_MAX_BYTES) return str.length;
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

function cardWriteOk(op, b) {
  const str = (v) => typeof v === 'string' && v.length > 0;
  if (!VALID_HANDLE.test(String(b.handle)) || !(b.gen == null || str(b.gen))) return false;
  if ((op === '/language' || op === '/save' || op === '/save-large')
    && b.snapshot != null && typeof b.snapshot !== 'boolean') return false;
  if (op === '/language') {
    if (b.kind === 'republish') return b.tag == null;
    if (b.kind === 'get' && b.tag == null) return b.full == null;

    if (!(str(b.tag) && normaliseTag(b.tag) === b.tag)) return false;
    if (b.kind === 'get') return b.full == null || typeof b.full === 'boolean';
    if (b.kind === 'delete') return b.ifVersion == null || (str(b.ifVersion) && b.ifVersion.trim().length > 0);
    return b.kind === 'put' && str(b.gen) && str(b.markdown) && (b.base == null || typeof b.base === 'string')
      && (b.create == null || typeof b.create === 'boolean') && (b.check == null || typeof b.check === 'boolean');
  }
  if (op === '/save' || op === '/save-large') {
    if (b.removeLanguages !== undefined && !Array.isArray(b.removeLanguages)) return false;
    const file = op === '/save' ? str(b.markdown) : true;
    if (!(str(b.gen) && file && (b.base == null || typeof b.base === 'string') && (b.create == null || typeof b.create === 'boolean'))) return false;
    if (op === '/save-large') return Number.isSafeInteger(b.size) && b.size > 0 && (b.from == null || str(b.from)) && str(b.destBase) && (b.check === true || str(b.destKey));
    if (b.check === true) return b.from == null || str(b.from);
    return (b.from === null || str(b.from)) && Array.isArray(b.dests) && b.dests.every((u) => typeof u === 'string') && str(b.destBase);
  }
  if (!['put', 'delete', 'fenced'].includes(b.kind) || !VALID_ASSET_ID.test(String(b.id))) return false;
  if (b.kind === 'put') return typeof b.b64 === 'string' && validAssetMime(b.mime);
  if (b.kind === 'fenced') return str(b.ifVersion) && b.ifVersion.trim().length > 0;
  return true;
}

const notWritten = (handle) => ({
  error: 'write_failed',
  why: `"${handle}" was not written: its write queue did not answer. Read the card again before retrying.`,
});

async function cardWrite(env, handle, op, body, extra = {}, literal = null) {
  let res;
  const fields = JSON.stringify({ handle, ...body, ...(literal ? { size: literal.length } : {}) });
  try {
    res = await lifetimeOf(env, handle).fetch(`https://card-lifetime/${op}`, literal
      ? { method: 'POST', headers: { [SAVE_FIELDS]: encodeURIComponent(fields) }, body: sendable(literal), duplex: 'half' }
      : { method: 'POST', body: fields });
  } catch (e) {
    if (e && /is not bound/.test(e.message)) throw e;
    return json({ ...notWritten(handle), ...extra }, 503);
  }

  if (res.ok && /^text\/markdown/.test(res.headers.get('content-type') || '')) {
    return new Response(res.body, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  const answer = await res.json().catch(() => ({ error: 'write_failed', why: 'The write queue answered without a body. Read the card again before retrying.' }));

  return json(res.ok ? answer : { ...answer, ...extra }, res.status);
}

async function readGen(store, key, legacy, gen) {
  const [v, old] = await Promise.all([store.get(key), gen === GEN0 ? store.get(legacy) : null]);
  return v != null ? v : (old != null ? old : null);
}

export const isBound = async (store, handle, gen, host) =>
  gen === GEN0 || (await store.get(vanityBindKey(handle, gen, host))) != null;

export async function boundHostOf(store, handle, gen) {
  const v = await readGen(store, vanityOfKey(handle, gen), legacyVanityOfKey(handle), gen);
  return v || null;
}

export async function liveCard(store, handle, { stop = false, pool = false, gen: read } = {}) {

  const gen = read != null ? read : await generationOf(store, handle);
  const [{ md, languages }, stopped, pooled] = await Promise.all([
    readMain(store, handle, gen),
    stop ? readGen(store, stopKey(handle, gen), legacyStopKey(handle), gen) : null,
    pool ? store.get(poolKey(handle, gen)) : null,
  ]);
  return { md, gen, stopped, pooled, languages };
}

async function readMain(store, handle, gen) {
  const [row, old] = await Promise.all([store.getWithMetadata(cardKey(handle, gen)), gen === GEN0 ? store.get(legacyCardKey(handle)) : null]);
  if (row && row.value != null) return { md: row.value, languages: languageRevsOf(row.metadata) };
  return { md: old != null ? old : null, languages: {} };
}

export async function unreadCard(store, handle, gen) {
  let row = await store.getWithMetadata(cardKey(handle, gen), 'stream');
  if (row.value == null && gen === GEN0) row = await store.getWithMetadata(legacyCardKey(handle), 'stream');
  return row.value == null ? null : { body: row.value, bytes: row.metadata?.bytes ?? null };
}

export async function liveStop(store, handle, { gen: read } = {}) {
  const gen = read != null ? read : await generationOf(store, handle);
  return { gen, stopped: await readGen(store, stopKey(handle, gen), legacyStopKey(handle), gen) };
}

const superseded = (host) => ({
  conflict: true,
  superseded: true,
  why: `${host} was bound again by a bind that started after this one. That later binding stands; bind again to take the domain.`,
});

const taken = (host, holder) => ({
  conflict: true,
  taken: true,
  held_by: holder,
  why: `${host} is bound to another card. Nothing was pointed.`,
});

const expired = (host) => ({
  conflict: true,
  expired: true,
  why: `This bind of ${host} took too long to finish, so nothing was pointed. Bind again.`,
});

const badGeneration = (handle) => ({
  error: 'bad_generation',
  why: `If-Generation must be the "gen" GET /_api/card/${handle}/lifetime returned (or be left out). Nothing was written.`,
});

const staleGeneration = (handle) => ({
  error: 'stale_generation',
  why: `"${handle}" is no longer in the lifetime this request named (If-Generation). Nothing it wrote is served; read the lifetime again.`,
});

const namesLifetime = (meant, life) => meant === life.gen || (!life.settled && meant === life.served);

const staleWrite = (handle) => ({
  conflict: true,
  stale_generation: true,
  why: `"${handle}" was deleted or created again while this write was in flight. Nothing it wrote is served; read the card again.`,
});

export const previewKey = (id) => `_preview:${id}`;

export const tryKey = (id) => `try:${id}`;

export const TRY_TTL = 3600;

export const TRY_MAX_BYTES = 1500 * 1024;

export const TRY_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bearer(request) {
  const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim());
  return m ? m[1].trim() : null;
}

async function authorize(request, env) {
  const expected = env && env.MCP_TOKEN_HASH;
  if (!expected) return json({ error: 'This deployment has no MCP_TOKEN_HASH — the write API is closed.' }, 503);
  const token = bearer(request);
  if (!token) return json({ error: 'Unauthorized.' }, 401);
  if (!timingSafeEqualHex(await sha256Hex(token), String(expected).trim().toLowerCase())) {

    return json({ error: 'Unauthorized.' }, 401);
  }
  return null;
}

const decodeSegment = (seg) => {
  try { return decodeURIComponent(seg); } catch { return null; }
};

const readJson = async (request) => {
  try {
    return await request.json();
  } catch {
    return null;
  }
};

function possibleLanguageDraft(markdown, currentMd) {
  const draft = languagesOf(markdown);
  if (!draft.main || currentMd == null) return null;
  const current = languagesOf(currentMd);
  if (draft.main === current.main) return null;
  return draft.listed.includes(draft.main) || current.files.includes(draft.main) ? draft.main : null;
}

const languagePreviewRefusal = (fields) => json({ error: 'cards_preview_language_file', ...fields }, 409);

async function previewForMain(env, store, id, handle, gen) {
  const expired = () => ({ refusal: json({ error: 'preview_expired' }, 404) });
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return expired();
  const row = await store.getWithMetadata(previewKey(id));
  const meta = row?.metadata;
  if (row?.value == null || typeof meta?.handle !== 'string' || !VALID_HANDLE.test(meta.handle)) return expired();
  if (handle != null && handle !== meta.handle) return expired();
  if (!isCurrentGen(meta, gen ?? await currentGen(env, store, meta.handle))) return expired();

  const target = meta.target ?? null;
  const version = typeof meta.version === 'string' && meta.version ? meta.version : null;
  const fields = {
    handle: meta.handle, gen: meta.gen ?? GEN0, target, base_version: version,

    source_version: target == null ? null : version,
  };
  if (target == null) {
    const current = await currentCard(env, store, meta.handle, { stop: false });
    if (!isCurrentGen(meta, current.gen)) return expired();

    const lang = mainLangOf(row.value);
    if (lang && current.md != null && lang !== mainLangOf(current.md)) {
      return { refusal: languagePreviewRefusal(fields) };
    }
  } else if (target !== 'main') {
    return { refusal: languagePreviewRefusal(fields) };
  }
  return { draft: { ...fields, markdown: row.value } };
}

function removalRefusal(removed, named) {
  const missing = removed.filter((tag) => !named.includes(tag));
  const extra = named.filter((tag) => !removed.includes(tag));
  if (!missing.length && !extra.length) return null;
  return {
    error: 'cards_language_removal_mismatch', would_remove: removed, missing, extra,
    why: 'Nothing was saved. Review the files in `would_remove` and back them up before permanent removal. To proceed, name exactly those tags in `remove_languages`.',
  };
}

const mainAnswer = (handle, md, version, listed, languages, alsoUsed) => ({
  handle,
  version,
  markdown: thinCard(md),
  assets: assetManifest(md, alsoUsed.size ? alsoUsed : null),
  total_bytes: md.length,
  ...(listed.length ? { locales: listed } : {}),
  languages,
});

function languageRefusal(tag, mainMd) {
  const { listed, main, files } = languagesOf(mainMd);
  if (tag === main) return { error: 'cards_language_is_main', lang: tag, why: `${tag} is the main file's own language: read the main file.` };
  if (!files.includes(tag)) return { error: 'cards_language_not_listed', lang: tag, locales: listed, why: `The main file does not list ${tag} in \`locales:\`.` };
  return null;
}
const languageMissing = (handle, tag) => ({ error: 'cards_language_missing', lang: tag, why: `"${handle}" lists ${tag} but has no ${tag} file. Visitors may get a related language or the main file.` });

async function readCard(env, store, handle) {
  const { md, gen, stopped, version } = await currentCard(env, store, handle);
  if (md == null) return null;
  return { md, version: version || await cardVersion(md), gen, stopped: stopped != null };
}

async function readLanguage(env, store, handle, tag, full) {
  const held = await languageHeld(env, handle, { tag, ...(full ? { full: true } : {}) });
  if (held.status !== 200 || !/^application\/json/.test(held.headers.get('content-type') || '')) return held;
  const answer = await held.json();
  if (answer.held !== false) return json(answer);
  const { md: main } = await currentCard(env, store, handle, { stop: false });
  if (main == null) return json({ error: 'cards_language_no_card', why: `No card at "${handle}".` }, 404);
  return json(languageRefusal(tag, main) || languageMissing(handle, tag), 404);
}

async function languageHeld(env, handle, fields = {}) {
  if (!env.CARD_LIFETIMES) return json({ held: false });
  const res = await cardWrite(env, handle, 'language', { kind: 'get', ...fields });
  if (res.status >= 500) throw new ReadUnanswered(handle, `answered ${res.status}`, '/language');
  return res;
}

function refusedLinks(refused) {

  const character = destControlCharacter(refused[0]);
  if (character) {
    return {
      error: 'card_url_control_character', url: refused[0], refused, character,
      message: `Links and pictures in Cards cannot contain a control character. ${JSON.stringify(refused[0])} contains ${character}. Remove it and save again.`,
    };
  }
  return {
    error: 'card_url_scheme', url: refused[0], refused,
    message: `Cards link destinations accept only safe URL schemes (http, https, mailto, tel; pictures also a raster data:image). ${JSON.stringify(refused[0])} is not one of them. Change or remove it and save again.`,
  };
}

class ReadUnanswered extends Error {
  constructor(handle, why, op = '/held') { super(`CardLifetime did not answer ${op} for "${handle}": ${why}`); this.handle = handle; }
}

class WriteUnanswered extends Error {
  constructor(handle, wrote) {
    super(`CardLifetime did not name the generation of "${handle}" ${wrote ? 'after' : 'before'} a write`);
    this.handle = handle; this.wrote = wrote;
  }
}

async function objectCard(env, handle, lean = false) {
  if (!env.CARD_LIFETIMES) return null;
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch('https://card-lifetime/held', { method: 'POST', body: JSON.stringify({ handle, ...(lean ? { lean } : {}) }) });
  } catch (e) {
    throw new ReadUnanswered(handle, e && e.message);
  }
  if (!res.ok) throw new ReadUnanswered(handle, `answered ${res.status}`);
  const held = await res.json().catch(() => null);
  if (!held || typeof held.gen !== 'string' || !VALID_GEN.test(held.gen)) throw new ReadUnanswered(handle, 'no generation in the answer');
  const settled = settledOf(held);
  if (held.held === true) {
    if (typeof held.md !== 'string' && !(lean && held.large === true)) throw new ReadUnanswered(handle, 'held, with no card in the answer');
    return { ...held, commit: commitOf(held), ...settled };
  }
  return { gen: held.gen, held: false, commit: null, ...settled };
}

const commitOf = (held) => {
  const c = held.commit;
  return c && typeof c === 'object' && c.gen === held.gen
    && Number.isSafeInteger(c.lifetime) && c.lifetime >= 0 && Number.isSafeInteger(c.serial) && c.serial >= 1
    ? { gen: c.gen, lifetime: c.lifetime, serial: c.serial } : null;
};

const settledOf = (answer) => (answer.settled === false
  ? { settled: false, served: typeof answer.served === 'string' && VALID_GEN.test(answer.served) ? answer.served : null }
  : { settled: true });

async function currentCard(env, store, handle, { stop = true, lean = false } = {}) {
  const held = await objectCard(env, handle, lean);

  if (!held) return { ...(await liveCard(store, handle, { stop })), settled: true, commit: null };
  const settled = { settled: held.settled, ...(held.settled ? {} : { served: held.served }) };
  if (!held.held) return { ...(await liveCard(store, handle, { stop, gen: held.gen })), ...settled, commit: null };
  const stopped = stop ? await readGen(store, stopKey(handle, held.gen), legacyStopKey(handle), held.gen) : null;
  return { md: held.md, ...(held.large ? { large: true } : {}), gen: held.gen, stopped, version: held.version, commit: held.commit, ...settled };
}

async function currentGen(env, store, handle) {
  return (await currentLife(env, store, handle)).gen;
}

async function currentLife(env, store, handle) {
  if (!env.CARD_LIFETIMES) return { gen: await generationOf(store, handle), settled: true };
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch('https://card-lifetime/current', { method: 'POST', body: JSON.stringify({ handle }) });
  } catch (e) {
    throw new ReadUnanswered(handle, e && e.message, '/current');
  }
  if (!res.ok) throw new ReadUnanswered(handle, `answered ${res.status}`, '/current');
  const current = await res.json().catch(() => null);
  if (!current || typeof current.gen !== 'string' || !VALID_GEN.test(current.gen)) throw new ReadUnanswered(handle, 'no generation in the answer', '/current');
  return { gen: current.gen, ...settledOf(current) };
}

const asWrite = (handle, wrote = false) => (e) => { throw e instanceof ReadUnanswered ? new WriteUnanswered(handle, wrote) : e; };

const writeGen = (env, store, handle, { wrote = false } = {}) => currentGen(env, store, handle).catch(asWrite(handle, wrote));

const writeLife = (env, store, handle) => currentLife(env, store, handle).catch(asWrite(handle, false));

const unfinishedDelete = (handle) => ({
  conflict: true,
  delete_unfinished: true,
  why: `"${handle}" has a delete that did not finish. Nothing was written; retry the DELETE.`,
});

const servingOf = (row) => ({ stopped: row.stopped });

const SERVING_HEADER = 'X-Cards-Serving';

async function deleteCard(env, handle, meant = null, ifVersion = null) {
  const store = env.CARDS;

  const { md, gen } = await liveCard(store, handle);

  const listed = async (prefix, keep = () => true) => {
    const names = [];
    let cursor;
    do {
      const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
      for (const k of page.keys) if (keep(k)) names.push(k.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return names;
  };

  const [bodies, stops, pools, bindings, inverses, drafts, marked, bare] = await Promise.all([
    listed(cardKey(handle, '')), listed(stopKey(handle, '')), listed(poolKey(handle, '')),
    listed(vanityBindPrefix(handle)), listed(vanityOfKey(handle, '')),
    listed(previewKey(''), (k) => k.metadata && k.metadata.handle === handle),
    store.get(goneKey(handle)).then((v) => v != null), store.get(legacyCardKey(handle)),
  ]);
  const had = md != null || bodies.length > 0 || bare != null;

  const fenced = ifVersion != null;

  let seen;
  if (fenced) {
    const body = gen === meant ? md : (await liveCard(store, handle, { gen: meant })).md;
    seen = { gen: meant, version: body == null ? null : await cardVersion(body), listed: bodies.includes(cardKey(handle, meant)) };
  }

  const ending = !fenced
    ? await askLifetime(env, handle, 'end', { handle, ...(meant != null ? { gen: meant } : {}) })
    : await askLifetime(env, handle, 'end-fenced', { handle, gen: meant, ifVersion, seen })
      .catch((e) => { throw new OutcomeUnknown(e && e.message); });
  if (ending.conflict) throw new StaleVersion();
  if (ending.unsettled || ending.unconfirmed) throw new FenceUnconfirmed();
  if (ending.stale_generation) throw new StaleLifetime();

  const { ended, pending, languages = [] } = ending;

  const removed = fenced && ending.removed === true;
  try {

    if ((had || removed) && !marked) await store.put(goneKey(handle), JSON.stringify({ deleted_at: new Date().toISOString() }));
    const gensOf = new Map();
    for (const [g, hosts] of Object.entries(pending)) for (const h of hosts) gensOf.set(h, [...(gensOf.get(h) || []), g]);
    await Promise.all([...gensOf].map(([h, gens]) => endOnHost(env, handle, gens, h)));
    await askLifetime(env, handle, 'settle', { handle, delivered: pending });

    const owed = Object.entries(pending).flatMap(([g, hosts]) => [vanityOfKey(handle, g), ...hosts.map((h) => vanityBindKey(handle, g, h))]);
    const doomed = new Set([
      ...bodies, ...stops, cardKey(handle, gen), stopKey(handle, gen), cardKey(handle, ended), stopKey(handle, ended),
      ...pools, poolKey(handle, gen), poolKey(handle, ended),
      ...(Array.isArray(languages) ? languages : []).filter((p) => Array.isArray(p) && normaliseTag(p[0]) === p[0] && VALID_REV.test(String(p[1]))).map(([t, r]) => languageKey(handle, ended, t, r)),
      legacyCardKey(handle), legacyStopKey(handle), ...bindings, ...inverses, ...owed, legacyVanityOfKey(handle), ...drafts,
    ]);

    for (const k of doomed) await store.delete(k);
  } catch (e) {
    if (fenced) throw new OutcomeUnknown(e && e.message);
    throw e;
  }
  return fenced ? removed : had;
}

export function resourceOf(afterPrefix) {
  const path = String(afterPrefix);
  return path.startsWith('cards/')
    ? { resource: 'cards', rest: 'card/' + path.slice('cards/'.length) }
    : { resource: 'card', rest: path };
}

export async function handleApi(request, env, url) {
  try {
    return await routeApi(request, env, url);
  } catch (e) {

    if (e instanceof ReadUnanswered) return json({ error: 'read_failed', why: `"${e.handle}" was not read: its write queue did not answer. Read the card again.` }, 503);

    if (e instanceof WriteUnanswered) {
      return json(e.wrote
        ? { error: 'write_unconfirmed', why: `"${e.handle}" was written, but not confirmed: its write queue did not answer. Read the card again before retrying.` }
        : notWritten(e.handle), 503);
    }
    throw e;
  }
}

async function routeApi(request, env, url) {
  if (!url.pathname.startsWith(API_PREFIX)) return null;

  const denied = await authorize(request, env);
  if (denied) return denied;

  const store = env && env.CARDS;
  if (!store) return json({ error: 'card store not bound' }, 500);

  const { resource, rest } = resourceOf(url.pathname.slice(API_PREFIX.length));
  const method = request.method.toUpperCase();

  if (rest === 'cards' && method === 'POST') {
    const body = (await readJson(request)) || {};
    const handles = Array.isArray(body.handles) ? body.handles.slice(0, 200) : [];
    const out = [];
    for (const h of handles) {

      if (typeof h !== 'string') continue;
      const handle = h.trim().toLowerCase();
      if (!VALID_HANDLE.test(handle)) continue;
      const row = await readCard(env, store, handle);
      if (!row) continue;
      out.push({
        handle,
        title: /^title:\s*(.+)$/m.exec(row.md)?.[1]?.trim() || handle,
        version: row.version,
        bytes: row.md.length,
        assets: assetManifest(row.md).length,
        serving: servingOf(row),
      });
    }
    return json({ cards: out });
  }

  if (rest === 'preview' && method === 'POST') {
    const body = (await readJson(request)) || {};
    const handle = typeof body.handle === 'string' ? body.handle.trim().toLowerCase() : '';
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(body.handle)}.` }, 400);
    if (typeof body.markdown !== 'string' || !body.markdown.length) return json({ error: 'preview needs `markdown`.' }, 400);

    const { md: currentMd, gen, settled, stopped, version: heldVersion } = await currentCard(env, store, handle);

    if (!settled) return json(unfinishedDelete(handle), 409);

    if (stopped != null) return json({ error: `Bad handle ${JSON.stringify(body.handle)}.` }, 400);

    const version = currentMd == null ? null : (heldVersion || await cardVersion(currentMd));
    const requested = body.target === undefined ? possibleLanguageDraft(body.markdown, currentMd) || 'main' : body.target;
    const target = requested === 'main' ? 'main' : normaliseTag(requested);
    if (!target) return json({ error: 'cards_preview_invalid_target' }, 400);
    const source = body.source_version;
    if ((target !== 'main' || source !== undefined) && (typeof source !== 'string' || !source.trim())) {
      return json({ error: 'cards_preview_invalid_source' }, 400);
    }
    if (source !== undefined && source !== version) {
      return json({ error: 'cards_preview_stale_source', conflict: true, expected: source, current: version }, 409);
    }
    let markdown = body.markdown;
    if (target !== 'main') {
      const refusal = languageRefusal(target, currentMd);
      if (refusal) return json(refusal, 409);
      const lang = languagesOf(markdown).main;
      if (lang && lang !== target) return json({ error: 'cards_preview_invalid_target' }, 400);

      markdown = composeLanguage(currentMd, markdown, target, {});
    }
    const { md, advice } = assembleSave(markdown, currentMd);
    if (body.dry_run) return json({ dry_run: true, valid: true, target, source_version: version, advice });
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

    await store.put(previewKey(id), md, { expirationTtl: PREVIEW_TTL, metadata: { handle, gen, target, version } });

    const unpark = () => store.delete(previewKey(id)).catch(() => {});
    const now = await currentGen(env, store, handle).catch(async (e) => {
      await unpark();
      throw e;
    });
    if (now !== gen) {
      await unpark();
      return json(staleWrite(handle), 409);
    }
    return json({

      url: `https://${cardsHostStage(env) === 'canonical' ? CARDS_HOST : url.host}/_preview/${id}`,
      expires_in_seconds: PREVIEW_TTL,
      note: 'Not indexed, not linked, and gone within the hour. It is not the card.',

      advice,
    });
  }

  const parkedPreview = /^preview\/([^/]+)$/.exec(rest);
  if (parkedPreview) {
    if (method !== 'GET') return json({ error: 'A parked preview is read-only.' }, 405);
    const query = url.searchParams;
    if (query.has('lang') || query.getAll('target').some((target) => target !== 'main')) {
      return languagePreviewRefusal({});
    }
    const { draft, refusal } = await previewForMain(env, store, parkedPreview[1]);
    return refusal || json(draft);
  }

  const parked = /^try\/(.+)$/.exec(rest);
  if (parked) {
    if (method !== 'GET') return json({ error: 'A parked draft is read-only.' }, 405);
    const id = decodeSegment(parked[1]);
    if (id === null || !TRY_ID_RE.test(id)) return json({ error: 'Bad draft id.' }, 400);
    const draft = await store.get(tryKey(id));
    if (draft == null) return json({ error: 'That draft has expired.' }, 404);
    return new Response(draft, {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const vanity = /^vanity\/([^/]+)$/.exec(rest);
  if (vanity) {
    const decoded = decodeSegment(vanity[1]);
    const handle = decoded === null ? '' : decoded.toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: 'handle_invalid' }, 400);
    const r = await handleVanity({ method, handle, env, readJson: () => readJson(request) });
    return json(r.body, r.status);
  }

  const language = /^card\/([^/]+)\/lang\/([^/]+?)(\/full)?$/.exec(rest);
  if (language) {
    const handle = (decodeSegment(language[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(language[1])}.` }, 400);
    const asked = decodeSegment(language[2]);
    const tag = asked === null ? null : normaliseTag(asked);
    if (!tag) {
      return json({ error: 'cards_language_tag_invalid', lang: asked ?? language[2],
        why: 'That is not a language tag this engine takes (letters, then hyphen-separated subtags, such as en-US or zh-Hant-TW).' }, 400);
    }
    const wantFull = !!language[3];
    if (method === 'GET') return readLanguage(env, store, handle, tag, wantFull);
    if (wantFull) return json({ error: `${method} not allowed here.` }, 405);
    if (method === 'DELETE') {
      const ifVersion = request.headers.get('if-version');
      if (ifVersion != null && !ifVersion.trim()) return json({ error: 'An If-Version header, when sent, must be the version you read. Nothing was deleted.' }, 400);
      return cardWrite(env, handle, 'language', { kind: 'delete', tag, ...(ifVersion != null ? { ifVersion } : {}) });
    }
    if (method !== 'PUT') return json({ error: `${method} not allowed here.` }, 405);
    const body = (await readJson(request)) || {};
    if (typeof body.markdown !== 'string' || !body.markdown.length) {
      return json({ error: 'A language file needs `markdown` — refusing to write an empty file.' }, 400);
    }
    if (body.base_version != null && typeof body.base_version !== 'string') {
      return json({ error: '`base_version` must be a string — the version of this language file you read.' }, 400);
    }

    if (scanCard(body.markdown, { limit: ON_DEMAND_TILES }).above) {
      return json({ error: 'cards_language_too_large', lang: tag, limit: ON_DEMAND_TILES,
        why: `A language file can hold at most ${ON_DEMAND_TILES} tiles. Nothing was saved.` }, 413);
    }

    const fieldError = cardWriteError(body.markdown);
    if (fieldError) return json({ error: fieldError }, 400);

    const refusal = languageFileRefusal(body.markdown, tag);
    if (refusal) return json(refusal, 422);
    if (body.preview_id !== undefined) return languagePreviewRefusal({ handle, target: tag });
    const base = body.base_version ?? null;

    const { gen, settled } = await writeLife(env, store, handle);
    if (!settled) return json(unfinishedDelete(handle), 409);
    const write = { gen, tag, kind: 'put', markdown: body.markdown, base, create: body.create === true };
    const pre = await cardWrite(env, handle, 'language', { ...write, check: true, snapshot: !!body.dry_run });
    const checked = await pre.json();
    if (pre.status !== 200) return json(checked, pre.status);

    const destBase = `${url.origin}/${handle}/`;
    const { destinations: dests, refused } = cardLinkReport(storedLanguageFile(body.markdown), { base: destBase });
    if (refused.length) return json(refusedLinks(refused), 422);
    const many = tooManyLinks(dests, env);
    if (many) return json(many, 422);
    const unsafe = await checkUrls(dests, env);
    if (unsafe) return json({ error: 'card_url_unsafe', url: unsafe.url, threat: unsafe.threat }, 422);
    if (body.dry_run) {
      return json({
        handle, lang: tag, dry_run: true, valid: true, versions: checked.versions, wouldChange: checked.wouldChange,
        message: checked.wouldChange
          ? 'The draft passed checks against the reported versions. Nothing was saved.'
          : 'The draft is identical to the checked file. Saving it again creates a new revision.',
      });
    }
    return cardWrite(env, handle, 'language', write);
  }

  const republishRoute = /^card\/([^/]+)\/lang$/.exec(rest);
  if (republishRoute && method === 'POST') {
    const handle = (decodeSegment(republishRoute[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(republishRoute[1])}.` }, 400);
    return cardWrite(env, handle, 'language', { kind: 'republish' });
  }

  const mainRoute = /^card\/[^/]+(?:\/full|\/fenced|\/asset\/[^/]+(?:\/fenced)?)?$/.test(rest);
  if (mainRoute && url.searchParams.has('lang')) {
    return json({ error: 'cards_language_use_path',
      why: `A language file has its own address: /_api/${resource}/<handle>/lang/<tag>. This route is the main file's, and takes no ?lang=. Nothing was done.` }, 400);
  }

  const asset = /^card\/([^/]+)\/asset\/([^/]+)$/.exec(rest);
  const fenced = /^card\/([^/]+)\/asset\/([^/]+)\/fenced$/.exec(rest);
  const card = /^card\/([^/]+)(\/fenced)?$/.exec(rest);
  if (card?.[2] && method !== 'DELETE') return json({ error: 'The fenced route only deletes.' }, 405);
  const stop = /^card\/([^/]*)\/stop$/.exec(rest);
  const pool = /^card\/([^/]*)\/pool$/.exec(rest);
  const full = /^card\/([^/]*)\/full$/.exec(rest);
  const lifetime = /^card\/([^/]*)\/lifetime$/.exec(rest);

  if (lifetime) {
    let handle;
    try { handle = decodeURIComponent(lifetime[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(lifetime[1])}.` }, 400);
    if (method !== 'GET') return json({ error: `${method} not allowed here.` }, 405);
    const { gen } = await askLifetime(env, handle, 'current', { handle });
    return json({ handle, gen });
  }

  if (full) {
    let handle;
    try { handle = decodeURIComponent(full[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(full[1])}.` }, 400);
    if (method !== 'GET') return json({ error: `${method} not allowed here.` }, 405);

    const { md, stopped, gen, version } = await currentCard(env, store, handle);
    if (md == null) return json({ error: `No card at "${handle}".` }, 404);
    return new Response(md, {
      headers: {
        'Card-Generation': gen, 'Card-Version': version || await cardVersion(md),
        'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store',
        [SERVING_HEADER]: stopped != null ? 'stopped' : 'serving',
      },
    });
  }

  if (stop) {
    let handle;
    try { handle = decodeURIComponent(stop[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(stop[1])}.` }, 400);

    if (method !== 'PUT' && method !== 'DELETE') return json({ error: `${method} not allowed here.` }, 405);
    const meant = request.headers.get('if-generation');
    if (meant != null && !VALID_GEN.test(meant)) return json(badGeneration(handle), 400);
    const life = await writeLife(env, store, handle);
    if (meant != null && !namesLifetime(meant, life)) return json(staleGeneration(handle), 412);
    const { gen } = life;
    const key = stopKey(handle, gen);

    if (!life.settled && method === 'DELETE') return json(unfinishedDelete(handle), 409);
    if (method === 'PUT') {
      const body = (await readJson(request)) || {};
      const stopValue = JSON.stringify({
        stopped_at: new Date().toISOString(),
        reason: typeof body.reason === 'string' ? body.reason : '',
      });
      if (!life.settled) {
        const read = new Set([life.served, await generationOf(store, handle)].filter((g) => g != null));
        for (const g of read) await store.put(stopKey(handle, g), stopValue);
        return json({ ...unfinishedDelete(handle), stopped: true,
          why: `"${handle}" is stopped: its public page no longer shows it. Its delete did not finish: retry the DELETE.` }, 409);
      }
      await store.put(key, stopValue);
      if ((await writeGen(env, store, handle, { wrote: true })) !== gen) {
        return meant != null ? json(staleGeneration(handle), 412) : json(staleWrite(handle), 409);
      }
      return json(meant != null ? { handle, stopped: true, gen } : { handle, stopped: true });
    }
    await store.delete(key);
    if (gen === GEN0) await store.delete(legacyStopKey(handle));
    return json(meant != null ? { handle, stopped: false, gen } : { handle, stopped: false });
  }

  if (pool) {
    let handle;
    try { handle = decodeURIComponent(pool[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(pool[1])}.` }, 400);
    if (method !== 'PUT' && method !== 'DELETE') return json({ error: `${method} not allowed here.` }, 405);

    const meant = request.headers.get('if-generation');
    if (meant != null && !VALID_GEN.test(meant)) return json(badGeneration(handle), 400);
    const life = await writeLife(env, store, handle);
    if (meant != null && !namesLifetime(meant, life)) return json(staleGeneration(handle), 412);
    if (!life.settled) return json(unfinishedDelete(handle), 409);
    const { gen } = life;
    const key = poolKey(handle, gen);

    const changed = () => (meant != null ? json(staleGeneration(handle), 412) : json(staleWrite(handle), 409));
    if (method === 'PUT') {
      const body = await readJson(request);
      const inPool = body && typeof body === 'object' ? body.in : undefined;
      if (typeof inPool !== 'boolean') return json({ error: '`in` must be true or false. Nothing was written.' }, 400);
      if ((await writeGen(env, store, handle)) !== gen) return changed();
      await store.put(key, inPool ? POOL_IN : POOL_OUT);
      if ((await writeGen(env, store, handle, { wrote: true })) !== gen) return changed();
      return json({ handle, gen, in: inPool });
    }
    await store.delete(key);
    return json({ handle, gen, in: null });
  }

  if (fenced) {
    const fence = { fence: 'if-version' };
    let handle, id;
    try { handle = decodeURIComponent(fenced[1]).toLowerCase(); id = decodeURIComponent(fenced[2]); } catch { handle = ''; id = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(fenced[1])}.`, ...fence }, 400);
    if (!VALID_ASSET_ID.test(id)) return json({ error: `Bad asset id ${JSON.stringify(fenced[2])}.`, ...fence }, 400);
    if (method !== 'DELETE') return json({ error: `${method} not allowed here; the fenced route only deletes.`, ...fence }, 405);
    const ifVersion = request.headers.get('if-version');
    if (ifVersion == null || !ifVersion.trim()) {
      return json({ error: 'The fenced delete needs an If-Version header: the version get_cards returned. Nothing was deleted.', ...fence }, 400);
    }
    return cardWrite(env, handle, 'asset', { kind: 'fenced', id, ifVersion }, fence);
  }

  if (asset) {
    const handle = (decodeSegment(asset[1]) ?? '').toLowerCase();
    const id = decodeSegment(asset[2]) ?? '';
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(asset[1])}.` }, 400);
    if (!VALID_ASSET_ID.test(id)) return json({ error: `Bad asset id ${JSON.stringify(asset[2])}.` }, 400);

    if (method === 'PUT') {
      const body = (await readJson(request)) || {};

      if (body.base64 != null && typeof body.base64 !== 'string') return json({ error: '`base64` is not base64.' }, 400);
      if (body.mime != null && typeof body.mime !== 'string') return json({ error: '`mime` must be a string.' }, 400);
      const mime = body.mime || 'image/webp';
      if (!validAssetMime(mime)) return json({ error: '`mime` must be a supported image media type.' }, 400);
      const b64 = (body.base64 || '').replace(/\s+/g, '');

      return cardWrite(env, handle, 'asset', { kind: 'put', id, b64, mime });
    }
    if (method === 'DELETE') return cardWrite(env, handle, 'asset', { kind: 'delete', id });
    if (!(await readCard(env, store, handle))) return json({ error: `No card at "${handle}".` }, 404);
    return json({ error: `${method} not allowed here.` }, 405);
  }

  if (card) {
    const handle = (decodeSegment(card[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(card[1])}.` }, 400);

    if (method === 'GET') {
      const cur = await currentCard(env, store, handle);
      if (cur.md == null) return json({ error: `No card at "${handle}".` }, 404);
      const row = { md: cur.md, version: cur.version || await cardVersion(cur.md), stopped: cur.stopped != null };

      const writable = !!env.CARD_LIFETIMES;
      const capabilities = { remove_languages: writable, preview_target: true, language_create: writable };
      const facts = { capabilities, serving: servingOf(row), commit: cur.commit || null };

      const { listed, files } = languagesOf(row.md);
      if (!listed.length) return json({ ...mainAnswer(handle, row.md, row.version, listed, {}, new Set()), ...facts });

      const held = await languageHeld(env, handle);
      if (held.status !== 200) return held;
      const answer = await held.json();

      if (answer.held !== false) {
        const { commit, ...file } = answer;
        return json({ serving: facts.serving, commit: commitOf({ gen: commit?.gen, commit }), ...file, capabilities });
      }

      const languages = {}, alsoUsed = new Set();
      for (const tag of files) {
        const rev = cur.languages?.[tag];
        languages[tag] = null;
        if (!rev) continue;
        const md = await store.get(languageKey(handle, cur.gen, tag, rev));
        if (md == null) return json({ error: 'read_failed' }, 503);
        languages[tag] = await cardVersion(md);
        for (const id of referencedAssets(thinCard(md))) alsoUsed.add(id);
      }
      return json({ ...mainAnswer(handle, row.md, row.version, listed, languages, alsoUsed), ...facts });
    }

    if (method === 'PUT') {
      const body = (await readSave(request)) || {};
      if (body.target !== undefined && body.target !== 'main') {
        const target = normaliseTag(body.target);
        return target ? languagePreviewRefusal({ handle, target }) : json({ error: 'cards_preview_invalid_target' }, 400);
      }
      const { remove_languages = [] } = body;
      const removeLanguages = Array.isArray(remove_languages) ? [...new Set(remove_languages.map(normaliseTag))] : null;
      if (!removeLanguages || removeLanguages.includes(null)) {
        return json({ error: 'cards_language_removal_invalid', why: 'Use an array of language tags for `remove_languages`.' }, 400);
      }

      let literal = body.literal instanceof Uint8Array ? body.literal : null;
      if (!literal && (typeof body.markdown !== 'string' || !body.markdown.length)) {
        return json({ error: 'save_cards needs `markdown` — refusing to write an empty card.' }, 400);
      }

      const fieldError = literal ? null : cardWriteError(body.markdown);
      if (fieldError) return json({ error: fieldError }, 400);

      const badLocales = literal ? null : localesRefusal(body.markdown);
      if (badLocales) return json(badLocales, 422);

      const live = await currentCard(env, store, handle, { stop: false, lean: true }).catch(asWrite(handle));

      if (!live.settled) return json(unfinishedDelete(handle), 409);
      const current = live.md == null && !live.large ? null : { md: live.md, version: live.version || await cardVersion(live.md) };

      if (!literal && (live.large || (live.md != null && pastTier(live.md)))) literal = literalOf(body.markdown);
      const saveOp = literal ? 'save-large' : 'save';
      const markdown = literal ? {} : { markdown: body.markdown };
      const destBase = `${url.origin}/${handle}/`;

      if (body.base_version != null && typeof body.base_version !== 'string') {
        return json({ error: '`base_version` must be a string — the version you read.' }, 400);
      }
      let base = body.base_version ?? null;
      let create = body.create === true;
      if (body.preview_id !== undefined) {
        const { draft, refusal } = await previewForMain(env, store, body.preview_id, handle, live.gen);
        if (refusal) return refusal;

        if (base != null && base !== draft.base_version) return json({ error: 'cards_preview_stale_source' }, 409);
        base = draft.base_version;
        if (base == null) create = true;
      }

      const pre = await cardWrite(env, handle, saveOp, {
        gen: live.gen, ...markdown, base, create, check: true, snapshot: !!body.dry_run,

        deferMiss: create && (!!body.dry_run || removeLanguages.length !== 0),
        from: current ? current.version : null, ...(literal ? { destBase } : {}),
      }, {}, literal);
      const checked = await pre.json();
      if (pre.status !== 200) return json(checked, pre.status);

      if (!body.dry_run || Object.hasOwn(body, 'remove_languages')) {
        const removed = checked.languages_removed || [];
        const refusal = removalRefusal(removed, removeLanguages);
        if (refusal) return json(body.dry_run
          ? { ...refusal, handle, dry_run: true, valid: false, versions: checked.versions, ...(removed.length ? { languages_removed: removed } : {}) }
          : refusal, 409);
      }

      const { destinations: dests, refused } = literal ? { destinations: checked.dests, refused: checked.refused }
        : cardLinkReport(assembleSave(body.markdown, current && current.md).md, { base: destBase });

      if (refused.length) return json(refusedLinks(refused), 422);
      const many = tooManyLinks(dests, env, checked.destCount);
      if (many) return json(many, 422);
      const unsafe = await checkUrls(dests, env);
      if (unsafe) return json({ error: 'card_url_unsafe', url: unsafe.url, threat: unsafe.threat }, 422);

      if (body.dry_run) {
        return json({
          handle, dry_run: true, valid: true, versions: checked.versions, wouldChange: checked.wouldChange, diff: checked.diff, orphans: checked.orphans,
          advice: checked.advice,
          assets_carried: checked.carried,
          ...(checked.languages_removed ? { languages_removed: checked.languages_removed } : {}),
          message: checked.languages_removed
            ? 'Nothing was written. Removal is permanent. Back up the files in `languages_removed` before naming them in `remove_languages` to save.'
            : checked.wouldChange
              ? 'The draft passed checks against the reported versions. Nothing was saved.'
              : 'The draft is identical to the checked main file. Nothing was saved.',
        });
      }

      const written = await cardWrite(env, handle, saveOp, {
        gen: live.gen, ...markdown, base, create, destBase, removeLanguages,
        ...(literal ? { from: checked.version, destKey: checked.destKey } : { from: current ? current.version : null, dests }),
      }, {}, literal);
      const res = await written.json();
      if (written.status !== 200) return json(res, written.status);

      if (res.created && (await store.get(goneKey(handle))) != null) await store.delete(goneKey(handle));
      return json({
        handle,
        version: res.version,

        ...(res.commit ? { commit: res.commit } : {}),
        bytes: res.bytes,
        created: res.created,
        wouldChange: res.wouldChange,
        diff: res.diff,
        assets_carried: res.carried,
        ...(res.cache ? { cache: res.cache } : {}),

        ...(res.languages_removed ? { languages_removed: res.languages_removed } : {}),

        orphans: res.orphans,

        advice: res.advice,
      });
    }

    if (method === 'DELETE') {
      let deleted;

      const meant = request.headers.get('if-generation');
      if (meant != null && !VALID_GEN.test(meant)) {
        return json({ error: 'bad_generation', why: `If-Generation must be the "gen" GET /_api/${resource}/${handle}/lifetime returned (or be left out). Nothing was deleted.` }, 400);
      }
      const ifVersion = card[2] ? request.headers.get('if-version') : null;
      if (card[2] && (!meant || !ifVersion?.trim())) {
        return json({ error: 'The fenced delete needs If-Generation and If-Version.' }, 400);
      }
      try { deleted = await deleteCard(env, handle, meant, ifVersion); } catch (e) {
        if (e instanceof StaleVersion) {
          return json({ conflict: true, fence: 'if-version', why: `"${handle}" is not at the version this delete named (If-Version). Nothing was deleted.` }, 409);
        }
        if (e instanceof StaleLifetime) {
          if (!card[2]) return json({ error: 'stale_generation', why: `"${handle}" is no longer in the lifetime this delete was checked against. Nothing was deleted.` }, 412);
          return json({ error: 'stale_generation', why: `"${handle}" is no longer in the lifetime this delete named (If-Generation): that lifetime has ended, by another delete or by an earlier try of this one that did not finish. This request deleted nothing, but the card it named may already be gone. Read the lifetime again before treating the card as intact.` }, 412);
        }
        if (e instanceof FenceUnconfirmed) {
          return json({ error: 'delete_failed', outcome: 'not_deleted', retry: true, why: `"${handle}" was not deleted: the card held for it could not be confirmed against the store just now. Nothing was deleted. Try again in a minute.` }, 503);
        }
        if (e instanceof OutcomeUnknown) {
          return json({ error: 'delete_failed', outcome: 'unknown', why: `The outcome of deleting "${handle}" is unknown: the delete was sent and a later step did not finish. The lifetime may already have ended and the card may already be gone. Read the lifetime again: if the generation changed, finish with If-Version 'absent'; if it did not, try again.` }, 503);
        }
        if (!(e instanceof EndNotAcknowledged)) throw e;

        return json({ error: 'delete_failed', why: `"${handle}" was not deleted: its domain binding could not be ended. Try again.` }, 503);
      }
      return json({ handle, deleted, ...(ifVersion ? { checked_version: ifVersion } : {}) });
    }
    return json({ error: `${method} not allowed here.` }, 405);
  }

  return json({ error: `No such endpoint: ${url.pathname}` }, 404);
}

export const _internal = { sha256Hex, timingSafeEqualHex, VALID_HANDLE, VALID_ASSET_ID };
