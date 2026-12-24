// The save path past the size tier: PUT /_api/cards/<handle> through the worker's API and the real CardLifetime.
// One process, prints one JSON line per save (STEP4.md has the numbers).
//
//   node --expose-gc [--max-old-space-size=128] save.mjs <file.md> [saves=2]
//
// The first save creates the Cards; each one after it changes the first tile and names the version it read.
//
// The stores keep their values in files (offHeapEnv): KV and the object's storage are not in a Worker's memory,
// so they must not be in this process's heap either. What is in it is more than one Worker holds: the API and the
// object run in two isolates in the runtime and share this one, and the caller's request body is here too.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi, cardKey } from '../../serve/card-api.mjs';
import { requestBody } from './save-body.mjs';
import { offHeapEnv, noNetwork, sha256Hex } from './harness.mjs';

const [path, saves = '2'] = process.argv.slice(2);
const HANDLE = 'every-number';
const dir = mkdtempSync(join(tmpdir(), 'every-number-save-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
noNetwork();
const env = offHeapEnv(await sha256Hex('bench'), dir);
const MB = (b) => Math.round((b / 1048576) * 10) / 10;

let version = null;
for (let i = 0; i < Number(saves); i++) {
  let body = requestBody(path, i ? { base_version: version } : { create: true }, i > 0);
  const url = new URL(`https://card.feelreef.com/_api/cards/${HANDLE}`);
  const request = new Request(url, { method: 'PUT', headers: { authorization: 'Bearer bench', 'content-type': 'application/json' }, body });
  body = null;
  globalThis.gc?.();
  const c0 = process.cpuUsage(), t0 = performance.now();
  const res = await handleApi(request, env, url);
  const answer = await res.json();
  const c = process.cpuUsage(c0);
  version = answer.version;
  console.log(JSON.stringify({ save: i + 1, status: res.status, version, bytes: answer.bytes, cells: answer.diff?.cells,
    wallMs: Math.round(performance.now() - t0), cpuMs: Math.round((c.user + c.system) / 1000),
    storedSha256: await sha256Hex(await env.CARDS.get(cardKey(HANDLE, '0')) ?? ''),
    peakRssMB: MB(process.resourceUsage().maxRSS * 1024), ...(answer.error ? { error: answer.error } : {}) }));
}
