// Local measurement of the cardtile worker's queued save. Run with --expose-gc.
// Store bodies on disk, sample V8 at storage calls, and report process RSS separately.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardLifetime } from '../serve/card-api.mjs';
import { IMAGE_CLEANUP_BYTES } from '../serve/image-use.mjs';
import { CARD_MAX_BYTES } from '../card-core.js';
import { cardVersion } from '../card-save.mjs';
import { languagesOf, MAX_LOCALES } from '../languages.mjs';
import { ON_DEMAND_TILES } from '../serve/size-tier.mjs';
import { literalOf, sendable } from '../serve/save-tier.mjs';
import { offHeapEnv, noNetwork } from './every-number/harness.mjs';

// --matrix runs each sample in a fresh V8 process, with the same heap limit.
if (process.argv.includes('--matrix')) {
  for (const size of [4, 6, 8, 10, 12, 16, 25]) {
    const modes = [[], ['--language']];
    if (size === 6 || size === 25) modes.push(['--single']);
    for (const mode of modes) {
      const run = spawnSync(process.execPath, [...process.execArgv, process.argv[1], '--mib', String(size), ...mode], { stdio: 'inherit' });
      assert.equal(run.status, 0);
    }
  }
  process.exit(0);
}
noNetwork();
const MiB = 1048576;
const limit = process.argv.includes('--mib') ? Number(process.argv[process.argv.indexOf('--mib') + 1]) * MiB : CARD_MAX_BYTES;
assert.ok(limit >= MiB && limit <= CARD_MAX_BYTES);
const skip = limit > IMAGE_CLEANUP_BYTES;
const dir = mkdtempSync(join(tmpdir(), 'images-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const env = offHeapEnv(null, dir);
const store = env.CARD_LIFETIMES.storageOf('t');
const object = new CardLifetime({ storage: store }, env);
const tags = 'de es fr hi it ja ko nl pl pt sv tr'.split(' ');
const head = `---\ntitle: 中文\nlang: en\nlocales: [${tags.join(', ')}]\n---\n\n## grid\n\n`;
assert.equal(languagesOf(head).files.length, MAX_LOCALES);
// Default: retain almost the entire shared lane. --single exercises the
// prefix-only path. --language drops the same references in a language PUT.
const single = process.argv.includes('--single');
const language = process.argv.includes('--language');
assert.ok(!(single && language));
const names = Array.from({ length: single ? 1 : 100 }, (_, i) => 'pic' + String(i).padStart(2, '0'));
const removed = single ? names : [names[0], names[49], names[99]];
const kept = names.filter((id) => !removed.includes(id));
const tile = (id) => '- [ ] %% cardtile: feature img=asset:' + id + ' %% ';
const row = '- [ ] %% cardtile: text %% ';
function full(prefix, suffix, ids) {
  const count = ON_DEMAND_TILES;
  const width = Math.floor((limit - Buffer.byteLength(prefix + suffix)) / count);
  const rows = Array.from({ length: count }, (_, i) => {
    const marker = ids.length ? tile(ids[i % ids.length]) : row;
    return marker.padEnd(width - 1, 'x');
  });
  return (prefix + rows.join('\n')).padEnd(limit - Buffer.byteLength(prefix + suffix) + prefix.length, 'x') + suffix;
}
const grid = (ids) => head + (ids.length ? ids.map((id) => tile(id) + 'x').join('\n') : row + 'x');
const separator = '\n\n\n## assets\n\n';
const marker = (id) => '- [ ] %% cardtile: asset id=' + id + ' mime=image/gif %% ';
const width = 4 * Math.floor(((limit - Buffer.byteLength(grid(names)) - separator.length) / names.length - marker(names[0]).length - 1) / 4);
function lane(ids) {
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return ids.length ? separator + ids.map((id) => marker(id) + (single ? gif : (gif + id.slice(-2)).padEnd(width, 'A')) + '\n').join('') : '\n';
}
const langFile = (tag, ids) => full(`---\ntitle: 中文\nlang: ${tag}\n---\n\n## grid\n\n`, '\n', ids);
async function seed(slot, md) {
  if (slot !== '0' || single) assert.equal(Buffer.byteLength(md), limit);
  const version = await cardVersion(md);
  const n = await object.keepCard('t', '0', md, version, 'written', null, { from: 'object' }, slot);
  return n.version;
}
const stored = () => single ? full(head, lane(names), names) : grid(language ? [] : names) + lane(names);
const fileBytes = Buffer.byteLength(stored());
assert.ok(fileBytes <= limit && fileBytes >= limit - 8192);
const version = await seed('0', stored());
const languages = {};
let base;
for (const tag of tags) {
  languages[tag] = '123456789abc';
  const replacing = language && tag === tags[0];
  const v = await seed('0@' + tag + '@' + languages[tag], langFile(tag, replacing ? names : kept));
  if (replacing) base = v;
}
await store.put('languages:0', { languages, owed: [], langSeq: tags.length });
const draft = () => single ? full(head, lane(names), []).slice(0, -lane(names).length) + '\n' : grid([]) + '\n';
const expected = await cardVersion(draft().slice(0, -1) + lane(skip ? names : kept));
const expectedLanguage = language && await cardVersion(langFile(tags[0], kept));
function request() {
  const fields = { handle: 't', gen: '0' };
  const options = { method: 'POST', duplex: 'half' };
  if (language) {
    // Drop the trailing newline so serialization cannot reuse the input.
    const markdown = langFile(tags[0], kept).slice(0, -1);
    const json = JSON.stringify({ ...fields, tag: tags[0], kind: 'put', base, markdown });
    return new Request('https://example.com/language', { ...options, body: sendable(new TextEncoder().encode(json)) });
  }
  const input = literalOf(draft());
  const header = { ...fields, base: version, from: version, size: input.length, destBase: 'https://example.com/t/', destKey: 'unchanged' };
  return new Request('https://example.com/save-large', { ...options, body: sendable(input),
    headers: { 'x-cards-save': encodeURIComponent(JSON.stringify(header)) } });
}
const input = request();
let finished = false, peak = 0, live = 0, reads = 0, plans = 0, at, atLive;
const sample = () => {
  const m = process.memoryUsage();
  return m.heapUsed + m.external;
};
global.gc();
global.gc();
const baseline = sample();
function measure(where, collect = false) {
  if (finished) return;
  const current = sample();
  if (current > peak) { peak = current; at = where; }
  if (collect) {
    global.gc();
    global.gc();
    const retained = sample();
    if (process.env.TRACE_MEMORY && !where.match(/get|put|list|delete/)) console.log(where, current / 1048576, retained / 1048576);
    if (retained > live) { live = retained; atLive = where; }
  }
}
function observe(target, methods) {
  for (const method of methods) {
    const act = target[method].bind(target);
    target[method] = async (...args) => {
      if (method === 'planImages') plans++;
      const storage = target === store;
      const key = storage ? String(args[0]) : '';
      const where = storage ? method + ' ' + key : method;
      measure('before ' + where, !storage);
      const value = await act(...args);
      if (method === 'get' && /^card:0@.*:\d+:\d+$/.test(key)) reads++;
      measure('after ' + where, !storage || key.endsWith(':0') || key.endsWith(':99') || method === 'list');
      return value;
    };
  }
}
observe(store, ['get', 'put', 'list', 'delete']);
observe(object, ['cardOf', 'langOf', 'planImages', 'keepCard', 'clearImages']);
observe(crypto.subtle, ['digest']);
// Capture synchronous allocations inside joinText and the mixed rewrite.
// At the first write both the source text and destination buffer are live.
const decode = TextDecoder.prototype.decode;
TextDecoder.prototype.decode = function (bytes, ...rest) {
  const text = decode.call(this, bytes, ...rest);
  if (bytes?.length >= MiB) measure('decode', true);
  return text;
};
const encodeInto = TextEncoder.prototype.encodeInto;
TextEncoder.prototype.encodeInto = function (text, dest) {
  if (!dest.byteOffset && dest.length >= MiB) measure('encodeInto', true);
  return encodeInto.call(this, text, dest);
};
const result = await object.fetch(input);
const body = await result.json();
measure('returned', true);
finished = true;
assert.equal(result.status, 200, JSON.stringify(body));
assert.deepEqual(body.images_cleared, skip ? [] : removed);
assert.deepEqual(body.images_not_removed, []);
assert.equal(body.image_cleanup_skipped, skip || undefined);
assert.equal(plans, skip ? 0 : 1);
const chunks = limit / (256 * 1024);
assert.equal(reads, chunks * (skip ? (language ? 2 : 0) : MAX_LOCALES + 2 * Number(language)));
assert.equal(await cardVersion(await env.CARDS.get('card:t:0')), expected);
if (language) assert.equal(body.version, expectedLanguage);
const mib = (bytes) => +(bytes / MiB).toFixed(2);
console.log(JSON.stringify({ operation: language ? 'language' : single ? 'single' : 'main', fileBytes, languageBytes: limit, languages: tags.length, reads, plans,
  cleared: body.images_cleared, skip, at, atLive, baselineMiB: mib(baseline), peakSampleMiB: mib(peak),
  peakLiveSampleMiB: mib(live), liveMarginMiB: mib(128 * MiB - live), processPeakRssMiB: mib(process.resourceUsage().maxRSS * 1024) }));
if (!skip) assert.ok(live > baseline && live <= 88 * MiB, 'less than 40 MiB of live headroom');
