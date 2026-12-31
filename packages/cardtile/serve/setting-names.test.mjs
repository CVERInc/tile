// The settings with two names: the `CARDS_` name is read when it is set, the `CARD_` name otherwise.
//   run: node --test setting-names.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import worker, { canonicalHost, noindexAll } from './card-worker.mjs';
import { pathHosts } from './card-vanity.mjs';
import { OLDER_NAMES, setting } from './setting-names.mjs';
import { envWith, call, save, deleteReceipt, MAIN, PLAIN } from './languages-harness.mjs';

test('the pairs', () => {
  assert.deepEqual(OLDER_NAMES, {
    CARDS_LIFETIMES: 'CARD_LIFETIMES',
    CARDS_CANONICAL_HOST: 'CARD_CANONICAL_HOST',
    CARDS_PATH_HOSTS: 'CARD_PATH_HOSTS',
    CARDS_EDITOR_PARENT: 'CARD_EDITOR_PARENT',
    CARDS_NOINDEX_ALL: 'CARD_NOINDEX_ALL',
  });
});

for (const [name, older] of Object.entries(OLDER_NAMES)) {
  test(`${name}: which of the two names is read, its value unchanged`, () => {
    const bound = { idFromName() {} };
    assert.equal(setting({ [name]: ' new ' }, name), ' new ');
    assert.equal(setting({ [name]: bound }, name), bound);
    assert.equal(setting({ [name]: 'new', [older]: 'old' }, name), 'new');
    assert.equal(setting({ [name]: false, [older]: 'old' }, name), false);
    for (const blank of [undefined, null, '', ' \t\n']) {
      assert.equal(setting({ [name]: blank, [older]: ' old ' }, name), ' old ', JSON.stringify(blank));
    }
    assert.equal(setting({ [older]: '  ' }, name), '  ');
    assert.equal(setting({}, name), undefined);
    assert.equal(setting(undefined, name), undefined);
  });
}

// ── each reader ──────────────────────────────────────────────────────────────────────────────────

/** the four ways the two names can be set, and the value a reader must act on */
const ways = (name, value, other) => {
  const older = OLDER_NAMES[name];
  return [
    ['only the new name', { [name]: value }, value],
    ['both, the new one wins', { [name]: value, [older]: other }, value],
    ['the new one blank, the old one is used', { [name]: '  ', [older]: value }, value],
    ['neither', {}, undefined],
  ];
};

test('CARDS_CANONICAL_HOST', () => {
  for (const [way, vars, want] of ways('CARDS_CANONICAL_HOST', 'reef.cards', 'off')) {
    assert.equal(canonicalHost(vars), want ?? 'card.feelreef.com', way);
  }
});

test('CARDS_NOINDEX_ALL', () => {
  for (const [way, vars, want] of ways('CARDS_NOINDEX_ALL', '1', '0')) {
    assert.equal(noindexAll(vars), want === '1', way);
  }
});

test('CARDS_PATH_HOSTS', () => {
  for (const [way, vars, want] of ways('CARDS_PATH_HOSTS', 'x.reef.cards', 'y.reef.cards')) {
    assert.deepEqual([...pathHosts(vars)], want ? [want] : [], way);
  }
});

test('CARDS_EDITOR_PARENT', async () => {
  const parent = 'https://cards-alt.feelreef.com';
  for (const [way, vars, want] of ways('CARDS_EDITOR_PARENT', parent, 'https://other.example')) {
    const res = await worker.fetch(new Request(`https://card.feelreef.com/edit?host=${encodeURIComponent(parent)}`), { PREVIEW: 'true', ...vars });
    assert.equal(res.status, want ? 200 : 400, way);
    if (want) assert.equal(res.headers.get('content-security-policy'), `frame-ancestors ${parent}`, way);
  }
});

/** an env whose lifetime namespace is bound under `name` alone */
const lifetimesAs = (name) => {
  const env = envWith();
  const { CARD_LIFETIMES: ns } = env;
  delete env.CARD_LIFETIMES;
  env[name] = ns;
  return env;
};

test('CARDS_LIFETIMES alone lets a save and a delete through', async () => {
  const env = lifetimesAs('CARDS_LIFETIMES');
  assert.equal((await save(env, MAIN, { create: true })).status, 200);
  assert.equal(env.CARD_LIFETIMES, undefined);
  assert.equal((await call(env, 'GET', '/_api/cards/t')).json.capabilities.language_create, true);
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.equal(env.CARDS._m.has('card:t'), false);
});

test('CARDS_LIFETIMES alone serves the delete receipt and the vanity route', async () => {
  const env = lifetimesAs('CARDS_LIFETIMES');
  assert.equal((await save(env, PLAIN, { create: true })).status, 200);
  env.CARD_LIFETIMES = env.CARDS_LIFETIMES; // the shared receipt helper reads nothing through it
  const receipt = await deleteReceipt(env);
  delete env.CARD_LIFETIMES;
  assert.equal(receipt.handle, 't');
  assert.equal((await call(env, 'GET', '/_api/vanity/t')).status, 200);
});

test('both lifetime names bound: the new one is the one asked', async () => {
  const env = lifetimesAs('CARDS_LIFETIMES');
  env.CARD_LIFETIMES = { idFromName() { throw new Error('the older binding was asked'); } };
  assert.equal((await save(env, PLAIN, { create: true })).status, 200);
});

test('no lifetime binding: a save is refused and the vanity route is unavailable', async () => {
  const env = envWith();
  delete env.CARD_LIFETIMES;
  let status = 500;
  try { status = (await save(env, PLAIN, { create: true })).status; } catch (e) { assert.match(e.message, /is not bound/); }
  assert.ok(status >= 500, `a save answered ${status}`);
  assert.equal(env.CARDS._m.has('card:t'), false);
  assert.equal((await call(env, 'GET', '/_api/vanity/t')).status, 503);
});

// ── one place reads the older names ──────────────────────────────────────────────────────────────

const OLD = `(?:${Object.values(OLDER_NAMES).join('|')})(?![A-Za-z0-9_])`;
const READS = [
  new RegExp(`\\.\\s*${OLD}`), //                                      env.X, env?.X, process.env.X
  new RegExp(`\\[\\s*(['"\`])${OLD}\\1\\s*\\]`), //                    env['X']
  new RegExp(`\\{[^{}]*(?<![A-Za-z0-9_'"\`])${OLD}[^{}]*\\}\\s*=(?![=>])`), // const { X } = env
  new RegExp(`\\(\\s*\\{[^{}:]*(?<![A-Za-z0-9_'"\`])${OLD}[^{}:]*\\}\\s*[,)]\\s*(?:=>|\\{)`), // ({ X }) => …
];
// comments that take whole lines do not count
const code = (source) => source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '').replace(/^[ \t]*\/\/.*$/gm, '');
const readsOld = (source) => READS.some((re) => re.test(code(source)));

test('CONTROL: the scan sees each way of reading, and neither comments nor other names', () => {
  for (const read of [
    'env.CARD_LIFETIMES', 'env?.CARD_PATH_HOSTS', 'process.env.CARD_NOINDEX_ALL', "env['CARD_EDITOR_PARENT']",
    'env["CARD_CANONICAL_HOST"]', 'const { CARD_LIFETIMES } = env;', 'const { CARD_LIFETIMES: ns, KV } = env;',
    'function f({ CARD_LIFETIMES }) {}',
  ]) assert.ok(readsOld(read), read);
  for (const other of [
    '// env.CARD_LIFETIMES', ' /** `env.CARD_LIFETIMES`. */', 'env.CARDS_LIFETIMES', 'env.CARD_LIFETIMES_X',
    "setting(env, 'CARDS_LIFETIMES')", "throw new Error('CARD_LIFETIMES is not bound');",
  ]) assert.ok(!readsOld(other), other);
});

test('no file here reads an older name from an environment, except through setting()', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const leftOut = new Set([
    'setting-names.mjs',
    'languages-harness.mjs', // test support
    'fixtures/pre-change-router-d5dd348dfa.mjs', // a frozen copy of an older router
    'gen-service-host-off-fixture.mjs', // builds the environments an older router is asked under
  ]);
  const files = readdirSync(here, { recursive: true })
    .map((f) => f.split('\\').join('/'))
    .filter((f) => /\.(m?js|ts)$/.test(f) && !/\.test\.m?js$/.test(f) && !leftOut.has(f));
  for (const f of ['card-api.mjs', 'card-vanity.mjs', 'card-worker.mjs']) assert.ok(files.includes(f), f);
  assert.deepEqual(files.filter((f) => readsOld(readFileSync(here + f, 'utf8'))), []);
});
