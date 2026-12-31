// The stand-ins the measurements run the real cardtile worker against, in Node, with no network.
//
// Same shapes as serve/card-api.test.mjs (fakeKv, doStorage, objectNs): a Map-backed KV, and a
// Durable Object namespace holding the REAL CardLifetime class with a Map behind `state.storage`.
// 🔴 What they cannot model, and what therefore no number in README.md says anything about: KV's
// value-size refusal (the Map takes any size), the Durable Object storage's per-value limit, the
// runtime's CPU and memory limits, and the time a real KV read of 25 MiB takes over the network.
// Those are named as limits in README.md, not measured.
import { closeSync, openSync, readSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CardLifetime, HostBindings } from '../../serve/card-api.mjs';

export const fakeKv = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  const meta = new Map();
  return {
    _m: m,
    puts: [],
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async getWithMetadata(k) { return { value: await this.get(k), metadata: meta.has(k) ? meta.get(k) : null }; },
    async put(k, v, opts) {
      this.puts.push({ key: k, chars: typeof v === 'string' ? v.length : null });
      m.set(k, v);
      if (opts?.metadata !== undefined) meta.set(k, opts.metadata); else meta.delete(k);
    },
    async delete(k) { m.delete(k); meta.delete(k); },
    async list({ prefix = '' } = {}) {
      const names = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { keys: names.map((name) => ({ name })), list_complete: true };
    },
  };
};

export const doStorage = () => {
  const m = new Map();
  return {
    _m: m,
    puts: [],
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; },
    async put(k, v) {
      this.puts.push({ key: k, chars: typeof v === 'string' ? v.length : null });
      m.set(k, structuredClone(v));
    },
    async delete(k) { return m.delete(k); },
    async list({ prefix = '', startAfter = '', limit = m.size } = {}) {
      const keys = [...m.keys()].filter((k) => k.startsWith(prefix) && k > startAfter).sort().slice(0, limit);
      return new Map(keys.map((k) => [k, structuredClone(m.get(k))]));
    },
    _alarm: null,
    async setAlarm(t) { this._alarm = t; },
    async getAlarm() { return this._alarm; },
  };
};

const objectNs = (Class, env, storage = doStorage) => {
  const objects = new Map(), storages = new Map();
  const storageOf = (name) => { if (!storages.has(name)) storages.set(name, storage()); return storages.get(name); };
  return {
    storageOf,
    idFromName: (name) => ({ name }),
    get: ({ name }) => ({
      async fetch(url, init) {
        if (!objects.has(name)) objects.set(name, new Class({ storage: storageOf(name) }, env));
        return objects.get(name).fetch(new Request(url, init));
      },
    }),
  };
};

/** an env for the cardtile worker: empty KV, both Durable Object namespaces, the bearer's hash */
export const envFor = (tokenHash, seed = {}) => {
  const env = { CARDS: fakeKv(seed), MCP_TOKEN_HASH: tokenHash };
  env.HOST_BINDINGS = objectNs(HostBindings, env);
  env.CARD_LIFETIMES = objectNs(CardLifetime, env);
  return env;
};

/**
 * envFor, with every long value in a file under `dir` instead of in this process: a store is not in a
 * Worker's memory. KV keeps UTF-8 whether it is handed a string or bytes and answers a string, as the
 * real one does. The object's storage keeps a string as the string it was given.
 */
export const offHeapEnv = (tokenHash, dir) => {
  let files = 0;
  const offHeap = (store, encoding) => {
    const m = store._m, { get, put, list } = store;
    const inFile = (v) => typeof v === 'string' && v.length > 4096 || v instanceof Uint8Array;
    // Node's UTF-16 file helpers allocate a fresh native buffer per chunk.
    // Reuse one for disk I/O. Every get still returns a new JS string.
    const scratch = encoding === 'utf16le' ? Buffer.alloc(512 * 1024) : null;
    const read = (v) => {
      if (!v?.file) return v;
      if (v.size == null) return readFileSync(v.file, encoding);
      const fd = openSync(v.file, 'r');
      try {
        let at = 0;
        while (at < v.size) {
          const n = readSync(fd, scratch, at, v.size - at, null);
          if (!n) throw new Error('incomplete storage chunk');
          at += n;
        }
        return scratch.toString(encoding, 0, at);
      } finally { closeSync(fd); }
    };
    const drop = (k) => { const v = m.get(k); if (v && v.file) rmSync(v.file, { force: true }); };
    return Object.assign(store, {
      async get(k) { return read(await get.call(store, k)); },
      async put(k, v, opts) {
        drop(k);
        if (!inFile(v)) return put.call(store, k, v, opts);
        const file = join(dir, `v${files++}`);
        if (scratch && typeof v === 'string' && v.length * 2 <= scratch.length) {
          const size = scratch.write(v, encoding);
          writeFileSync(file, scratch.subarray(0, size));
          return put.call(store, k, { file, size }, opts);
        }
        writeFileSync(file, v, encoding);
        return put.call(store, k, { file }, opts);
      },
      async delete(k) { drop(k); return m.delete(k); },
      async list(options) {
        const page = await list.call(store, options);
        if (page instanceof Map) for (const [k, value] of page) page.set(k, read(value));
        return page;
      },
    });
  };
  const env = { CARDS: offHeap(fakeKv(), 'utf8'), MCP_TOKEN_HASH: tokenHash };
  env.HOST_BINDINGS = objectNs(HostBindings, env);
  env.CARD_LIFETIMES = objectNs(CardLifetime, env, () => offHeap(doStorage(), 'utf16le'));
  return env;
};

/** every outbound fetch is refused and counted: a measurement must never reach the network */
export const noNetwork = () => {
  const tried = [];
  globalThis.fetch = async (u) => { tried.push(String(u)); throw new Error('bench: no network'); };
  return tried;
};

export const sha256Hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');
