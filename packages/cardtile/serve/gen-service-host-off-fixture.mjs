// What the cardtile worker answered BEFORE the service had a host of its own, as a committed fixture —
// so the rule "with CARDS_SERVICE_HOST and CARDS_HOST_STANDINS unset, every answer is the one the
// Worker gave before" is checked against the Worker that did not have them, not against this tree
// with and without the settings. (A tree compared with itself cannot see what it always does: the
// editor's inline module carries the renderer, so a change to the renderer changes `/try/edit` on
// every host whatever a setting says.)
//
// AFTER A CHANGE TO A MODULE THE RECORD OVERLAYS (the OVERLAID list below: the editor bundle, the
// sandbox locales, the report, the API), refresh it with
//
//   node packages/cardtile/serve/gen-service-host-off-fixture.mjs --refresh [<git ref>]
//
// and read the record's diff. <git ref> is the commit whose modules the tree's record was taken with,
// not one that already holds the change (default: the merge base of HEAD and origin/main). The Worker
// asked is always that commit's, never this tree's: once with that commit's own modules, once with this
// tree's copies of the overlaid ones (and what they import, except the Worker itself). Only a body that
// differs between the two, and that the record holds as the first answer gave it, is moved; the
// overlaid modules' digests are updated. It writes nothing when <git ref>'s overlaid modules are not
// the ones the record names, when a status, a header or a store read moves, or when the record and the
// moved bodies disagree. If the record was already refreshed since <git ref>, restore it from <git ref>
// first.
//
// 🔴 Never re-capture to make a host-role change pass.
//
// THE FIRST CAPTURE. "base" in the record is the commit it was captured from. That commit was a branch
// commit and is no longer reachable, so the record cannot be rebuilt whole from it. The form
// `gen-service-host-off-fixture.mjs <git ref> [<overlay git ref>]` captures every answer anew from
// <git ref>; use it only to give the record a new origin on purpose, from a Worker whose host-role
// code answers as the recorded one does.
// Each overlaid module is recorded by content, so that a squash merge preserves provenance.
//
// 🔴 The clock: these pages carry the year (the footer), and the capture runs once while the test runs
// for years. Both ask under ONE fixed clock (atFixedClock, GRID_NOW).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const DIR = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PATH = join(DIR, 'service-host-off.fixture.json');

// ── the grid: 3 stages × 7 hosts × 43 requests = 903 answers (and the wide grid, further down) ──────────────────────────────────────
// (34 requests, 714 answers, until tile#372 added the 9 embed-address requests at the end of GRID_REQUESTS)
const cardsFile = (title, more = '') => `---\ncard-page: t\ntitle: ${title}\n---\n\n## grid\n\n- [ ] %% card: profile w=6 %% Public bio\n${more}`;
// tile#372: a person's page and the preview hold an `embed` (the one tile whose frame a stage of the page's
// policy can write differently), so the grid compares those pages' bodies with an embed on them
export const GRID_EMBED = '- [ ] %% card: embed w=6 %% <b id="t">x</b><script>t.textContent = "ran"</script>\n';
export const GRID_PREVIEW = 'b'.repeat(32);
/** the hash of GRID_EMBED's document on these files (the theme and accent are the same on both): the address
 *  "enforce" writes for it. cardtile-page-csp.test.mjs checks that this is the address the pages name. */
export const GRID_EMBED_HASH = 'bfda080bee9cb1d238bffd30108af9a38539425fbd8a04060b647ab9497d14f7';
export const GRID_SEED = Object.freeze({
  feelreef: cardsFile('Stored platform page'),
  aster: cardsFile('Aster', GRID_EMBED),
  'pool:aster:0': 'in',
  'vanity:own.example': 'aster',
  'vanityof:aster:0': 'own.example',
  'vanitybind:aster:0:own.example': '1',
  [`_preview:${GRID_PREVIEW}`]: cardsFile('A parked draft', GRID_EMBED),
});
export const GRID_TOKEN = 'service-host-off-grid-token';
const TOKEN_HASH = createHash('sha256').update(GRID_TOKEN).digest('hex');
export const GRID_STAGES = Object.freeze({
  dark: {},
  open: { CARDS_HOST_OPEN: 'reef.cards' },
  canonical: { CARD_CANONICAL_HOST: 'reef.cards' },
});
export const GRID_HOSTS = Object.freeze(['reef.cards', 'card.feelreef.com', 'cards.feelreef.com', 'saas.feelreef.com', 'x.workers.dev', 'own.example', 'unbound.example']);
const AUTH = Object.freeze({ authorization: `Bearer ${GRID_TOKEN}` });
/** [name, path, init] — the name is the case's key; a body is always one the route refuses or only reads */
export const GRID_REQUESTS = Object.freeze([
  ...['/', '/?lang=ja', '/?ref=aster', '/aster', '/aster?utm=qr', '/aster.md', '/aster/avatar', '/feelreef', '/feelreef.md', '/index.md',
    '/favicon.ico', '/try/edit', '/try/edit?stay=1', '/try/edit?lang=ja', '/try/edit/', '/try/edit2?lang=ja', '/try/park', '/try', '/edit',
    '/edit?host=https://feelreef.com', '/report', '/.well-known/security.txt', '/robots.txt', '/nope', `/_preview/${GRID_PREVIEW}`,
    '/_api/card/aster'].map((p) => [`GET ${p}`, p, {}]),
  ['GET /_api/card/aster (bearer)', '/_api/card/aster', { headers: AUTH }],
  ['HEAD /', '/', { method: 'HEAD' }],
  ['HEAD /aster', '/aster', { method: 'HEAD' }],
  ['HEAD /try/edit', '/try/edit', { method: 'HEAD' }],
  ['POST /aster', '/aster', { method: 'POST', body: 'x' }],
  ['POST /try/park (not a Cards file)', '/try/park', { method: 'POST', body: 'x' }],
  ['POST /report (text/plain)', '/report', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }],
  ['POST /_api/cards (bearer)', '/_api/cards', { method: 'POST', headers: { ...AUTH, 'content-type': 'application/json' }, body: '{"handles":["aster","nobody"]}' }],
  // tile#372: the address of GRID_EMBED's own document — a person's (`/aster/_embed/…`), the preview's, and the one a
  // person's own domain names (`/_embed/…`; an unknown path on a shared host) — asked as a frame asks it, as a
  // top-level page, and with no Sec-Fetch-Dest at all
  ...[`/aster/_embed/${GRID_EMBED_HASH}`, `/_preview/${GRID_PREVIEW}/_embed/${GRID_EMBED_HASH}`, `/_embed/${GRID_EMBED_HASH}`].flatMap((p) => {
    const short = p.replace(GRID_EMBED_HASH, '<embed>');
    return [[`GET ${short} (iframe)`, p, { headers: { 'sec-fetch-dest': 'iframe' } }], [`GET ${short} (document)`, p, { headers: { 'sec-fetch-dest': 'document' } }],
      [`GET ${short} (no Sec-Fetch-Dest)`, p, {}]];
  }),
]);

export const caseKey = (stage, host, name) => `${stage} ${host} ${name}`;
/** every case of the grid, in a fixed order: { key, stage, host, name, path, init } */
export function gridCases() {
  const out = [];
  for (const stage of Object.keys(GRID_STAGES)) for (const host of GRID_HOSTS) for (const [name, path, init] of GRID_REQUESTS) out.push({ key: caseKey(stage, host, name), stage, host, name, path, init });
  return out;
}

/**
 * One answer, as the fixture keeps it. `extra` is merged over the stage's settings (the new settings,
 * in the values under test; {} for the capture). The body is kept as its size and hash; the headers
 * and the store reads whole, in order. `{ text: true }` keeps the body's text as well (a test's, never the fixture's).
 */
export async function answerOf(worker, { stage, host, path, init }, extra = {}, { text = false } = {}) {
  const reads = [];
  const CARDS = {
    async get(k) { reads.push(k); return Object.hasOwn(GRID_SEED, k) ? GRID_SEED[k] : null; },
    async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; },
  };
  const env = { PREVIEW: 'false', MCP_TOKEN_HASH: TOKEN_HASH, ...GRID_STAGES[stage], ...extra, CARDS };
  const res = await worker.fetch(new Request(`https://${host}${path}`, init), env);
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes: body.length, sha: createHash('sha256').update(body).digest('hex'), headers: [...res.headers], reads, ...(text ? { text: body.toString('utf8') } : {}) };
}

/** the one clock every answer of the grid is asked under */
export const GRID_NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
/** run `fn` with `Date` reading GRID_NOW (and `new Date()` with it); the real clock is put back whatever happens */
export async function atFixedClock(fn) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(GRID_NOW); }
    static now() { return GRID_NOW; }
  };
  try { return await fn(); } finally { globalThis.Date = RealDate; }
}

/** what differs between two answers ('' when nothing does) */
export function answerDiff(got, want) {
  const d = [];
  if (got.status !== want.status) d.push(`status ${got.status}, was ${want.status}`);
  if (got.bytes !== want.bytes) d.push(`${got.bytes} bytes, was ${want.bytes}`);
  else if (got.sha !== want.sha) d.push('the body differs (same size)');
  if (JSON.stringify(got.headers) !== JSON.stringify(want.headers)) d.push(`the headers differ: ${JSON.stringify(got.headers)}, were ${JSON.stringify(want.headers)}`);
  if (JSON.stringify(got.reads) !== JSON.stringify(want.reads)) d.push(`store reads ${JSON.stringify(got.reads)}, were ${JSON.stringify(want.reads)}`);
  return d.join('; ');
}

// ── the wide grid: 2 deployments × 3 stages × 18 hosts × 18 paths × 6 methods = 11,664 answers ────
//
// The grid above asks the hosts by their plain names, mostly with GET, in a production deployment.
// This one adds what it lacked (each of these moved an answer once, with the switch "off"):
//
//   · the stand-ins' OWN hostnames, and a host named in CARD_PATH_HOSTS — a stand-in list re-addresses
//     only requests to the names in it, so a grid that never asks them cannot see it run;
//   · a host as a URL may spell it: another case, a port, a trailing dot;
//   · every path under GET, HEAD, POST, PUT, OPTIONS and a method no route knows;
//   · `Host` and `X-Forwarded-Host` headers that contradict the URL (the URL's host is the one read);
//   · paths that try to name another authority;
//   · a deployment that is not production (PREVIEW "true"), where the stand-ins are allowed to run.
//
// It is kept apart from the grid above so their keys and rows stay as they were captured. Its answers repeat
// heavily (most are one of a few refusals), so the fixture keeps each distinct answer once and one
// index per case, in wideCases() order.
export const WIDE_STANDINS = 'service=cards-staging.feelreef.com people=staging.reef.cards legacy=card-staging.feelreef.com';
export const WIDE_PATH_HOST = 'cards-alt.feelreef.com';
export const WIDE_HOSTS = Object.freeze(['reef.cards', 'REEF.CARDS', 'reef.cards.', 'reef.cards:8443', 'card.feelreef.com', 'CARD.FEELREEF.COM:443', 'card.feelreef.com.',
  'cards.feelreef.com', 'cards.feelreef.com.', 'cards.feelreef.com:8443', 'saas.feelreef.com', 'x.workers.dev', WIDE_PATH_HOST,
  'cards-staging.feelreef.com', 'card-staging.feelreef.com', 'staging.reef.cards', 'own.example', 'unbound.example']);
export const WIDE_PATHS = Object.freeze(['/', '/?lang=ja&ref=aster', '/aster', '/aster.md', '/aster/avatar', '/feelreef', '/try/edit', '/try/edit?stay=1', '/try/edit2?lang=ja',
  '/try/park', '/edit?host=https://feelreef.com', '/_api/card/aster', '/_api', `/_preview/${GRID_PREVIEW}`, '/report', '/robots.txt', '//evil.example', '/%2f%2fevil.example']);
export const WIDE_METHODS = Object.freeze(['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS', 'PROPFIND']);
export const WIDE_DEPLOYMENTS = Object.freeze({ production: { PREVIEW: 'false' }, preview: { PREVIEW: 'true' } });
const WIDE_HEADERS = Object.freeze({ host: 'attacker.example', 'x-forwarded-host': 'evil.example' });

/** every case of the wide grid, in a fixed order: { key, deployment, stage, host, path, method, init, settings } */
export function wideCases() {
  const out = [];
  for (const deployment of Object.keys(WIDE_DEPLOYMENTS)) for (const stage of Object.keys(GRID_STAGES)) for (const host of WIDE_HOSTS) for (const path of WIDE_PATHS) for (const method of WIDE_METHODS) {
    out.push({
      key: `${deployment} ${stage} ${host} ${method} ${path}`, deployment, stage, host, path, method,
      init: { method, headers: WIDE_HEADERS, ...(method === 'GET' || method === 'HEAD' ? {} : { body: 'x' }) },
      settings: { ...WIDE_DEPLOYMENTS[deployment], CARD_PATH_HOSTS: WIDE_PATH_HOST },
    });
  }
  return out;
}
/** one wide answer: answerOf under the case's deployment settings, with `extra` (the settings under test) over them */
export const wideAnswerOf = (worker, c, extra = {}) => answerOf(worker, c, { ...c.settings, ...extra });

// ── the capture (only when this file is run, never when it is imported) ───────────────────────────
const git = (args, opts = {}) => execFileSync('git', args, { cwd: DIR, timeout: 120000, maxBuffer: 1 << 20, ...opts });

const OVERLAID = [
  'packages/cardtile/serve/edit3-assets.mjs',
  'packages/cardtile/serve/card-report.mjs',
  'packages/cardtile/serve/card-api.mjs',
  // The worker reads the page title directly from the locale table before the editor starts.
  'packages/cardtile/w/sandbox-i18n.mjs',
];

export async function captureGrid(worker, cases) {
  const answers = {};
  await atFixedClock(async () => {
    for (const c of cases) answers[c.key] = await answerOf(worker, c);
  });
  return answers;
}

function exportPackages(ref, dest, top) {
  fs.mkdirSync(dest, { recursive: true });
  const tar = join(dest, 'tree.tar');
  git(['archive', '--format=tar', '-o', tar, ref, 'packages'], { cwd: top });
  execFileSync('tar', ['-xf', tar, '-C', dest], { timeout: 120000 });
}

/** both grids asked of one Worker: { answers: key → answer, wide: [answer per wideCases() case] } */
async function askAll(worker) {
  const answers = await captureGrid(worker, gridCases());
  const wide = [];
  await atFixedClock(async () => {
    for (const c of wideCases()) wide.push(await wideAnswerOf(worker, c));
  });
  return { answers, wide };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const workerOf = async (tree) => (await import(pathToFileURL(join(tree, 'packages/cardtile/serve/card-worker.mjs')).href)).default;
/** make the exported tree's Worker load the overlaid modules from the copy under <tree>/overlay */
function overlayModules(tree) {
  // The API imports modules that did not exist in the baseline.
  for (const path of OVERLAID) fs.writeFileSync(join(tree, path), `export * from '../../../overlay/${path}';\n`);
}

async function capture(ref, overlayRef) {
  const sha = git(['rev-parse', '--verify', `${ref}^{commit}`]).toString().trim();
  const tmp = fs.mkdtempSync(join(os.tmpdir(), 'service-host-off-'));
  try {
    const top = git(['rev-parse', '--show-toplevel']).toString().trim();
    exportPackages(sha, tmp, top);
    const overlay = [];
    if (overlayRef) {
      const tree = git(['rev-parse', '--verify', `${overlayRef}^{tree}`]).toString().trim();
      exportPackages(tree, join(tmp, 'overlay'), top);
      for (const path of OVERLAID) overlay.push({ path, sha256: sha256(fs.readFileSync(join(tmp, 'overlay', path))) });
      overlayModules(tmp);
    }
    const cases = gridCases();
    const { answers, wide: wideResults } = await askAll(await workerOf(tmp));
    // headers repeat across cases: each distinct list is written once
    const headerSets = []; const at = new Map();
    const rows = {};
    for (const c of cases) {
      const a = answers[c.key];
      const h = JSON.stringify(a.headers);
      if (!at.has(h)) { at.set(h, headerSets.length); headerSets.push(a.headers); }
      rows[c.key] = [a.status, a.bytes, a.sha, at.get(h), a.reads];
    }
    // the wide grid: each distinct answer once, then one index per case
    const wideAnswers = []; const wideAt = new Map(); const wideRows = [];
    for (const a of wideResults) {
      const k = JSON.stringify(a);
      if (!wideAt.has(k)) { wideAt.set(k, wideAnswers.length); wideAnswers.push([a.status, a.bytes, a.sha, a.headers, a.reads]); }
      wideRows.push(wideAt.get(k));
    }
    const lines = [
      '{',
      `"about": ${JSON.stringify('GENERATED by gen-service-host-off-fixture.mjs — do not edit. What the cardtile worker answered before the service had a host of its own. "base" is the commit of the first capture, no longer reachable. After a change to a module in "overlay", refresh with: node packages/cardtile/serve/gen-service-host-off-fixture.mjs --refresh. Never re-capture to make a host-role change pass.')},`,
      `"base": ${JSON.stringify(sha)},`,
      ...(overlay.length ? [`"overlay": ${JSON.stringify(overlay)},`] : []),
      '"row": ["status", "body bytes", "body sha256", "index into headerSets", "store keys read, in order"],',
      '"headerSets": [',
      headerSets.map((h) => JSON.stringify(h)).join(',\n'),
      '],',
      '"answers": {',
      cases.map((c) => `${JSON.stringify(c.key)}: ${JSON.stringify(rows[c.key])}`).join(',\n'),
      '},',
      `"wide": ${JSON.stringify('the wide grid (wideCases(), in order): "wideAnswers" holds each distinct answer once as [status, body bytes, body sha256, headers, store keys read]; "wideRows" holds one index into it per case')},`,
      '"wideAnswers": [',
      wideAnswers.map((a) => JSON.stringify(a)).join(',\n'),
      '],',
      `"wideRows": ${JSON.stringify(wideRows)}`,
      '}',
      '',
    ];
    fs.writeFileSync(FIXTURE_PATH, lines.join('\n'));
    console.log(`service-host-off.fixture.json: ${cases.length} answers of ${sha}, ${headerSets.length} distinct header lists; wide grid ${wideRows.length} answers, ${wideAnswers.length} distinct`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// These captured non-handle paths now finish without store reads. Keep every captured
// response byte and header, and the lookup schedule of every well-formed handle, unchanged.
const NO_HANDLE = new Set(['gen:robots.txt', 'gen:favicon.ico', 'gen:_api', 'gen:%2f%2fevil.example']);
const currentReads = (a) => ({ ...a, reads: NO_HANDLE.has(a.reads[0]) ? [] : a.reads });
/** Both spellings of the open mirror use the reef.cards response for the same deployment, method
 *  and path, including headers and store reads. */
function mirrored(wide) {
  const cases = wideCases();
  const byKey = new Map(cases.map((c, i) => [c.key, wide[i]]));
  return wide.map((a, i) => (cases[i].stage === 'open' && cases[i].host === 'reef.cards.' ? byKey.get(cases[i].key.replace('reef.cards.', 'reef.cards')) : a));
}
/** answers as the record's reader compares them */
const asRead = ({ answers, wide }) => ({
  answers: Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, currentReads(a)])),
  wide: mirrored(wide.map(currentReads)),
});

/** the committed fixture: { base, answers: key → { status, bytes, sha, headers, reads }, wide: [answer per wideCases() case] } */
export function readFixture(path = FIXTURE_PATH) {
  const f = JSON.parse(fs.readFileSync(path, 'utf8'));
  const answers = Object.fromEntries(Object.entries(f.answers).map(([k, [status, bytes, sha, h, reads]]) => [k, { status, bytes, sha, headers: f.headerSets[h], reads }]));
  const distinct = (f.wideAnswers || []).map(([status, bytes, sha, headers, reads]) => ({ status, bytes, sha, headers, reads }));
  const wide = (f.wideRows || []).map((i) => distinct[i]);
  return { base: f.base, overlay: f.overlay, ...asRead({ answers, wide }) };
}

// ── --refresh: move the bodies that a change of the overlaid modules moved, and nothing else ─────
/** Throws unless `old` (path → sha256 of each overlaid module at the ref) is what the record names. */
export function requireRecordedModules(record, old) {
  const other = record.overlay.filter(({ path, sha256: held }) => old[path] !== held).map(({ path }) => path);
  if (other.length) {
    throw new Error(`the record was not taken with the ref's ${other.join(', ')}: the <git ref> is the wrong one, or the record was not restored from it`);
  }
}

/**
 * The record's text with the moved bodies and the new digests. `record` is readFixture() of that text,
 * `before` and `after` are askAll() of the old commit's Worker without and with the new modules, and
 * `digests` is path → sha256 of each overlaid module now. Throws, naming the cases, when anything but
 * a recorded body moved.
 */
export function refreshedRecord(text, record, before, after, digests) {
  const was = asRead(before), now = asRead(after);
  const wideKeys = wideCases().map((c) => c.key);
  const rows = [
    ...Object.keys(record.answers).map((k) => [k, record.answers[k], was.answers[k], now.answers[k]]),
    ...record.wide.map((a, i) => [wideKeys[i], a, was.wide[i], now.wide[i]]),
  ];
  const body = (a) => `${a.bytes},"${a.sha}"`;
  const stop = (why, keys) => {
    if (keys.length) throw new Error(`${why} (${keys.length}): ${keys.slice(0, 5).join(' | ')}`);
  };
  const rest = (a) => JSON.stringify([a.status, a.headers, a.reads]);
  stop('a status, a header or a store read moved', rows.filter(([, , o, n]) => rest(o) !== rest(n)).map(([k]) => k));
  const changed = rows.filter(([, , o, n]) => body(o) !== body(n));
  stop('a body moved that the record does not hold', changed.filter(([, r, o]) => body(r) !== body(o)).map(([k]) => k));
  const moved = new Map();
  for (const [k, , o, n] of changed) {
    const m = moved.get(body(o)) ?? { to: body(n), count: 0, example: k };
    stop('one recorded body moved to two different ones', m.to === body(n) ? [] : [m.example, k]);
    m.count += 1;
    moved.set(body(o), m);
  }
  stop('the record holds an old body where the change did not move it', rows.filter(([, r, o, n]) => moved.has(body(r)) && body(o) === body(n)).map(([k]) => k));
  // one pass, so that a new body is never moved a second time
  let out = text.replace(/\d+,"[0-9a-f]{64}"/g, (m) => moved.get(m)?.to ?? m);
  for (const { path, sha256: old } of record.overlay) {
    out = out.replace(`{"path":"${path}","sha256":"${old}"}`, `{"path":"${path}","sha256":"${digests[path]}"}`);
  }
  return { text: out, answers: changed.length, moved };
}

/** copy this tree's files under packages/ (tracked and new, never ignored ones) to `dest` */
function copyWorkingPackages(dest, top) {
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'packages'], { cwd: top, maxBuffer: 1 << 24 }).toString().split('\0');
  for (const path of files) {
    if (!path || !fs.existsSync(join(top, path))) continue;
    fs.mkdirSync(dirname(join(dest, path)), { recursive: true });
    fs.cpSync(join(top, path), join(dest, path), { recursive: true });
  }
}

async function refresh(ref) {
  const sha = git(['rev-parse', '--verify', `${ref}^{commit}`]).toString().trim();
  const text = fs.readFileSync(FIXTURE_PATH, 'utf8');
  const tmp = fs.mkdtempSync(join(os.tmpdir(), 'service-host-off-'));
  try {
    const top = git(['rev-parse', '--show-toplevel']).toString().trim();
    const oldTree = join(tmp, 'old'), newTree = join(tmp, 'new');
    exportPackages(sha, oldTree, top);
    const record = readFixture();
    requireRecordedModules(record, Object.fromEntries(OVERLAID.map((path) => [path, sha256(fs.readFileSync(join(oldTree, path)))])));
    exportPackages(sha, newTree, top);
    copyWorkingPackages(join(newTree, 'overlay'), top);
    // The Worker stays the old commit's, also for a module that imports it back.
    fs.writeFileSync(join(newTree, 'overlay/packages/cardtile/serve/card-worker.mjs'), "export * from '../../../../packages/cardtile/serve/card-worker.mjs';\n");
    overlayModules(newTree);
    const digests = Object.fromEntries(OVERLAID.map((path) => [path, sha256(fs.readFileSync(join(top, path)))]));
    const before = await askAll(await workerOf(oldTree));
    const after = await askAll(await workerOf(newTree));
    const result = refreshedRecord(text, record, before, after, digests);
    if (result.text !== text) fs.writeFileSync(FIXTURE_PATH, result.text);
    console.log(`service-host-off.fixture.json: ${result.answers} answers moved, ${result.moved.size} distinct bodies (Worker of ${sha})`);
    const short = (b) => b.replace(/,"(.{12}).*"/, ' bytes $1');
    for (const [from, m] of result.moved) console.log(`  ${short(from)} -> ${short(m.to)}: ${m.count} answers, e.g. ${m.example}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const mergeBase = () => {
    try {
      return git(['merge-base', 'HEAD', 'origin/main'], { stdio: 'pipe' }).toString().trim();
    } catch {
      throw new Error('there is no merge base of HEAD and origin/main here: name the <git ref>');
    }
  };
  try {
    if (process.argv[2] === '--refresh') await refresh(process.argv[3] || mergeBase());
    else await capture(process.argv[2] || mergeBase(), process.argv[3]);
  } catch (e) {
    console.error(`service-host-off.fixture.json not written: ${e.message}`);
    process.exitCode = 1;
  }
}
