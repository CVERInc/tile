// Local measurement of the cardtile worker's queued save. Run with --expose-gc.
// Store bodies on disk, sample V8 at storage calls, and report process RSS separately.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardLifetime } from '../serve/card-api.mjs';
import { CARD_MAX_BYTES } from '../card-core.js';
import { cardVersion } from '../card-save.mjs';
import { languagesOf, MAX_LOCALES } from '../languages.mjs';
import { ON_DEMAND_TILES } from '../serve/size-tier.mjs';
import { literalOf, sendable } from '../serve/save-tier.mjs';
import { offHeapEnv, noNetwork } from './every-number/harness.mjs';

noNetwork();
const dir = mkdtempSync(join(tmpdir(), 'images-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const env = offHeapEnv(null, dir);
const store = env.CARD_LIFETIMES.storageOf('t');
const object = new CardLifetime({ storage: store }, env);
const tags = 'de es fr hi it ja ko nl pl pt sv tr'.split(' ');
const head = `---\nlang: en\nlocales: [${tags.join(', ')}]\n---\n\n## grid\n\n`;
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
  const width = Math.floor((CARD_MAX_BYTES - prefix.length - suffix.length) / count);
  const rows = Array.from({ length: count }, (_, i) => {
    const marker = ids.length ? tile(ids[i % ids.length]) : row;
    return marker.padEnd(width - 1, 'x');
  });
  return (prefix + rows.join('\n')).padEnd(CARD_MAX_BYTES - suffix.length, 'x') + suffix;
}
const grid = (ids) => head + (ids.length ? ids.map((id) => tile(id) + 'x').join('\n') : row + 'x');
const separator = '\n\n\n## assets\n\n';
const marker = (id) => '- [ ] %% cardtile: asset id=' + id + ' mime=image/gif %% ';
const width = 4 * Math.floor(((CARD_MAX_BYTES - grid(names).length - separator.length) / names.length - marker(names[0]).length - 1) / 4);
function lane(ids) {
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return ids.length ? separator + ids.map((id) => marker(id) + (single ? gif : (gif + id.slice(-2)).padEnd(width, 'A')) + '\n').join('') : '\n';
}
const langFile = (tag, ids) => full(`---\nlang: ${tag}\n---\n\n## grid\n\n`, '\n', ids);
async function seed(slot, md) {
  if (slot !== '0' || single) assert.equal(Buffer.byteLength(md), CARD_MAX_BYTES);
  const version = await cardVersion(md);
  const n = await object.keepCard('t', '0', md, version, 'written', null, { from: 'object' }, slot);
  return n.version;
}
const stored = () => single ? full(head, lane(names), names) : grid(language ? [] : names) + lane(names);
const fileBytes = Buffer.byteLength(stored());
assert.equal(Math.floor(fileBytes / 1048576), single ? 25 : 24);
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
const expected = await cardVersion(draft().slice(0, -1) + lane(kept));
function request() {
  if (language) return { handle: 't', gen: '0', tag: tags[0], kind: 'put', base, markdown: langFile(tags[0], kept) };
  const input = literalOf(draft());
  return { handle: 't', gen: '0', base: version, from: version, stream: sendable(input), size: input.length, destBase: 'https://example.com/t/' };
}
const args = request();
let finished = false, peak = 0, live = 0, reads = 0, at, atLive;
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
      const storage = target === store;
      const key = storage ? String(args[0]) : '';
      const where = storage ? method + ' ' + key : method;
      measure('before ' + where);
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
const result = await (language ? object.languageWrite(args) : object.saveCard(args));
measure('returned', true);
finished = true;
assert.equal(result.status, 200);
assert.deepEqual(result.body.images_cleared, removed);
assert.deepEqual(result.body.images_not_removed, []);
assert.equal(reads, 100 * (MAX_LOCALES + Number(language)));
assert.equal(await cardVersion(await env.CARDS.get('card:t:0')), expected);
const mib = (bytes) => +(bytes / 1048576).toFixed(2);
console.log(JSON.stringify({ operation: language ? 'language' : 'main', fileBytes, languages: tags.length, reads,
  kept: kept.length, cleared: removed, at, atLive, baselineMiB: mib(baseline), peakSampleMiB: mib(peak),
  peakLiveSampleMiB: mib(live), marginMiB: mib(128 * 1048576 - peak), processPeakRssMiB: mib(process.resourceUsage().maxRSS * 1024) }));
assert.ok(peak < 128 * 1048576, 'sampled peak exceeds the 128 MiB budget');
