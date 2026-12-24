// The save of save.mjs with each side in an isolate of its own, as the runtime runs them: the API in one, the
// handle's object in another, the stores in files, the caller in this one. While they work, each one's heap and the
// buffers it holds outside the heap are read from here (Worker.getHeapStatistics interrupts it, so work that never
// yields is seen too). Garbage not yet collected counts, so a peak is an upper bound of what was needed, and a
// lower cap brings it closer. The cap is node's own flag, which holds for each isolate of the process (a Worker's
// `resourceLimits` did not stop it in Node 22.24).
//
// With --expose-gc each isolate also collects at the steps that hold the most (a long decode, a long digest, every
// 100th batch written, every store) and reports what was still held there: `live`, the largest per step, in MB.
//
//   node [--expose-gc] --max-old-space-size=<MB> --max-semi-space-size=<MB> save-isolates.mjs <file.md> [saves = 2]
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { Worker, isMainThread, parentPort, workerData, MessageChannel } from 'node:worker_threads';
import { requestBody } from './save-body.mjs';

const HANDLE = 'every-number';

// ── the stores, in files: `t` text (UTF-16, as the string it was given), `b` UTF-8, `j` anything else ─────────────
const store = (dir) => {
  const file = (k) => join(dir, encodeURIComponent(k));
  const read = (k, none) => {
    if (existsSync(`${file(k)}~t`)) return readFileSync(`${file(k)}~t`, 'utf16le');
    if (existsSync(`${file(k)}~b`)) return readFileSync(`${file(k)}~b`, 'utf8');
    return existsSync(`${file(k)}~j`) ? JSON.parse(readFileSync(`${file(k)}~j`, 'utf8')) : none;
  };
  const drop = (k) => { for (const x of 'tbj') rmSync(`${file(k)}~${x}`, { force: true }); };
  const keys = (prefix) => readdirSync(dir).map((f) => decodeURIComponent(f.slice(0, -2))).filter((k) => k.startsWith(prefix)).sort();
  const put = (k, v, utf8) => {
    drop(k);
    if (v instanceof Uint8Array || (utf8 && typeof v === 'string')) writeFileSync(`${file(k)}~b`, v);
    else if (typeof v === 'string') writeFileSync(`${file(k)}~t`, v, 'utf16le');
    else writeFileSync(`${file(k)}~j`, JSON.stringify(v));
  };
  return {
    kv: { async get(k) { return read(k, null); }, async put(k, v) { put(k, v, true); }, async delete(k) { drop(k); } },
    storage: {
      async get(k) { return read(k, undefined); }, async put(k, v) { put(k, v); }, async delete(k) { drop(k); },
      // (the object asks for the keys only)
      async list({ prefix = '' } = {}) { return new Map(keys(prefix).map((k) => [k, null])); },
      async setAlarm() {}, async getAlarm() { return null; },
    },
  };
};

if (!isMainThread) {
  const { side, dir, port, tokenHash } = workerData;
  const { handleApi, CardLifetime } = await import('../../serve/card-api.mjs');
  const env = { CARDS: store(join(dir, 'kv')).kv, MCP_TOKEN_HASH: tokenHash };
  // what is held at the steps worth naming
  const live = {};
  const mark = (step) => {
    if (!globalThis.gc) return;
    gc();
    const m = process.memoryUsage();
    const total = Math.round((v8.getHeapStatistics().used_heap_size + m.external) / 1048576);
    if (!(live[step]?.totalMB >= total)) live[step] = { totalMB: total, heapMB: Math.round(v8.getHeapStatistics().used_heap_size / 1048576) };
  };
  const around = (target, name, label, when = () => true) => {
    const was = target[name];
    target[name] = function (...args) {
      if (!when(...args)) return was.apply(this, args);
      const out = was.apply(this, args);
      mark(label);
      return out;
    };
  };
  const long = (v) => v && v.byteLength > 1 << 23;
  let batches = 0;
  around(TextDecoder.prototype, 'decode', 'the text made from its bytes', long);
  around(crypto.subtle, 'digest', 'hashing the result', (_, v) => long(v));
  around(TextEncoder.prototype, 'encodeInto', 'batches written', (v) => v.length > 1000 && ++batches % 100 === 0);
  around(env.CARDS, 'put', 'the KV copy', (_, v) => long(v));
  const next = (p) => new Promise((r) => { p.once('message', r); });
  globalThis.gc?.();
  if (side === 'object') {
    const { storage } = store(join(dir, 'object'));
    around(storage, 'put', 'the chunks stored', (_, v) => typeof v === 'string');
    const object = new CardLifetime({ storage }, env);
    port.on('message', async ({ url, init, stream, reply }) => {
      const body = stream && new ReadableStream({
        async pull(c) { const got = next(stream); stream.postMessage(0); const v = await got; if (v) c.enqueue(v); else { stream.close(); c.close(); } },
      }, { highWaterMark: 0 });
      const res = await object.fetch(new Request(url, body ? { ...init, body, duplex: 'half' } : init));
      reply.postMessage({ status: res.status, text: await res.text() });
      parentPort.postMessage({ live });
      reply.close();
    });
  } else {
    env.CARD_LIFETIMES = {
      idFromName: (name) => name,
      get: () => ({
        async fetch(url, { body, duplex, ...init }) {
          const answer = new MessageChannel();
          const got = next(answer.port1);
          mark(typeof body === 'string' ? 'asking the object' : 'sending the file');
          if (typeof body === 'string') port.postMessage({ url, init: { ...init, body }, reply: answer.port2 }, [answer.port2]);
          else {
            const pipe = new MessageChannel();
            const reader = body.getReader();
            pipe.port1.on('message', async () => { const { value } = await reader.read(); pipe.port1.postMessage(value ? value.slice() : null); });
            port.postMessage({ url, init, stream: pipe.port2, reply: answer.port2 }, [pipe.port2, answer.port2]);
          }
          const { status, text } = await got;
          return new Response(text, { status });
        },
      }),
    };
    parentPort.on('message', async (body) => {
      const url = new URL(`https://card.feelreef.com/_api/cards/${HANDLE}`);
      const res = await handleApi(new Request(url, { method: 'PUT', headers: { authorization: 'Bearer bench' }, body: new Blob([body]).stream(), duplex: 'half' }), env, url);
      parentPort.postMessage({ status: res.status, text: await res.text(), live });
    });
  }
  parentPort.postMessage('ready');
} else {
  const [path, saves = '2'] = process.argv.slice(2);
  const flags = process.execArgv.join(' ');
  const dir = mkdtempSync(join(tmpdir(), 'every-number-save-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const { mkdirSync } = await import('node:fs');
  for (const d of ['kv', 'object']) mkdirSync(join(dir, d));
  // the object knows this handle has never had Cards (a lifetime it started), so the first save is a create
  writeFileSync(join(dir, 'object', 'life~j'), JSON.stringify({ gen: '0', hosts: [], pending: {}, cardless: '0' }));
  const tokenHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bench'))).toString('hex');
  const { port1, port2 } = new MessageChannel();
  const MB = (b) => Math.round(b / 1048576);
  const sides = {};
  for (const [side, port] of [['api', port1], ['object', port2]]) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { side, dir, port, tokenHash }, transferList: [port] });
    w.on('error', (e) => { console.log(JSON.stringify({ side, flags, error: e.code || e.message })); process.exit(1); });
    await new Promise((r) => { w.once('message', r); });
    sides[side] = { w };
    if (side === 'object') w.on('message', (m) => { sides.object.live = m.live; });
  }
  let watching = true;
  const watch = async (side) => {
    while (watching) {
      const h = await side.w.getHeapStatistics();
      const now = { totalMB: MB(h.used_heap_size + h.external_memory), heapMB: MB(h.used_heap_size), outsideMB: MB(h.external_memory) };
      if (!side.peak || now.totalMB > side.peak.totalMB) side.peak = now;
      side.idle ??= now;
      await new Promise((r) => { setTimeout(r, 5); });
    }
  };
  let version;
  for (let i = 0; i < Number(saves); i++) {
    const body = requestBody(path, i ? { base_version: version } : { create: true }, i > 0);
    for (const s of Object.values(sides)) s.peak = s.idle = null;
    watching = true;
    const watches = Object.values(sides).map(watch);
    const t0 = performance.now();
    const got = new Promise((r) => { sides.api.w.once('message', r); });
    sides.api.w.postMessage(body, [body.buffer]);
    const { status, text, live } = await got;
    watching = false;
    await Promise.all(watches);
    ({ version } = JSON.parse(text));
    console.log(JSON.stringify({ save: i + 1, flags, status, version, wallMs: Math.round(performance.now() - t0),
      api: { idle: sides.api.idle, peak: sides.api.peak }, object: { idle: sides.object.idle, peak: sides.object.peak },
      ...(globalThis.gc ? { live: { api: live, object: sides.object.live } } : {}) }));
  }
  process.exit(0);
}
