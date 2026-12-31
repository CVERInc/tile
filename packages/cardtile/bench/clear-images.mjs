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
const row = '- [ ] %% cardtile: text %% ';
const asset = '\n\n\n## assets\n\n- [ ] %% cardtile: asset id=pic mime=image/gif %% R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7\n';
const full = (prefix, suffix) => {
  const count = ON_DEMAND_TILES - 1;
  const width = Math.floor((CARD_MAX_BYTES - prefix.length - suffix.length) / count);
  const md = prefix + (row.padEnd(width - 1, 'x') + '\n').repeat(count - 1);
  return (md + row).padEnd(CARD_MAX_BYTES - suffix.length, 'x') + suffix;
};
async function seed(slot, md) {
  assert.equal(Buffer.byteLength(md), CARD_MAX_BYTES);
  const version = await cardVersion(md);
  const n = await object.keepCard('t', '0', md, version, 'written', null, { from: 'object' }, slot);
  return n.version;
}
const version = await seed('0', full(head + '- [ ] %% cardtile: feature img=asset:pic %%\n', asset));
const languages = {};
for (const tag of tags) {
  languages[tag] = '123456789abc';
  await seed('0@' + tag + '@' + languages[tag], full(`---\nlang: ${tag}\n---\n\n## grid\n\n${row}a\n`, '\n'));
}
await store.put('languages:0', { languages, owed: [], langSeq: tags.length });
let input = literalOf(full(head + row + 'a\n', asset).slice(0, -asset.length) + '\n');
const stream = sendable(input), size = input.length;
input = null;
let peak = 0, live = 0, reads = 0, at, atLive;
const read = store.get.bind(store);
store.list = async ({ prefix, limit, startAfter = '' }) => {
  const keys = [...store._m.keys()].filter((k) => k.startsWith(prefix) && k > startAfter).sort().slice(0, limit);
  return new Map(await Promise.all(keys.map(async (k) => [k, await read(k)])));
};
const sample = () => {
  const m = process.memoryUsage();
  return m.heapUsed + m.external;
};
global.gc();
global.gc();
const baseline = sample();
for (const method of ['get', 'put', 'list', 'delete']) {
  const act = store[method].bind(store);
  store[method] = async (...args) => {
    const value = await act(...args);
    if (sample() > peak) { peak = sample(); at = method + ' ' + args[0]; }
    const key = String(args[0]);
    if (method === 'get' && /^card:0@.*:\d+:\d+$/.test(key)) reads++;
    if (key.endsWith(':0') || key.endsWith(':99') || method === 'list') {
      global.gc();
      global.gc();
      if (sample() > live) { live = sample(); atLive = method + ' ' + key; }
    }
    return value;
  };
}
const result = await object.saveCard({ handle: 't', gen: '0', base: version, from: version,
  stream, size, destBase: 'https://example.com/t/' });
assert.equal(result.status, 200);
assert.deepEqual(result.body.images_cleared, ['pic']);
assert.equal(reads, 100 * MAX_LOCALES);
assert.equal(result.body.bytes, CARD_MAX_BYTES - asset.length + 1);
const mib = (bytes) => +(bytes / 1048576).toFixed(2);
console.log(JSON.stringify({ fileBytes: CARD_MAX_BYTES, languages: tags.length, reads, result: result.body.images_cleared,
  at, atLive, baselineMiB: mib(baseline), peakSampleMiB: mib(peak), peakLiveSampleMiB: mib(live),
  processPeakRssMiB: mib(process.resourceUsage().maxRSS * 1024) }));
