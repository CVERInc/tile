// tile#304 — a Card in several languages: the store and the write API
//
//   storage   `card:<handle>:<gen>:<tag>:<rev>` beside the main `card:<handle>:<gen>`, whose KV metadata
//             names the live rev of each tag; written by the handle's CardLifetime like the main file,
//             generation-scoped like it (the interleavings: languages-interleave.test.mjs)
//   API       GET/PUT/DELETE `/_api/card/<handle>/lang/<tag>` (+ `/full`), on both prefixes
//   serving   no locale in the path: `?lang=`, then Accept-Language; a listed language with a file is
//             that file over the main file's whole-Card keys and assets; anything else is the main file
//
// The pure rules (tags, matching, keys, the composed file) are in ../languages.test.mjs; the fixtures
// and doubles in languages-harness.mjs. Every gate is asserted with its control beside it.
//
// run: node --test packages/cardtile/serve/languages-api.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { composeLanguage } from '../languages.mjs';
import { literalOf } from './save-tier.mjs';
import { liveCard, previewKey } from './card-api.mjs';
import { cardVersion, thinCard } from '../card-save.mjs';
import { ON_DEMAND_TILES } from './size-tier.mjs';
import { CARD_MAX_BYTES } from '../card-core.js';
import { GIF, MAIN, PLAIN, JA, envWith, call, save, saveLang, visit, langKeys, withMain, withJapanese, deleteReceipt, stored, mainMetadata, kvFails, heldState, storageHolds, within, settled } from './languages-harness.mjs';

// ── the write API ────────────────────────────────────────────────────────────────────────────────

test('PUT then GET a language file: its own version, the main file’s assets, stored thin', async () => {
  const env = await withJapanese();
  const got = await call(env, 'GET', '/_api/card/t/lang/ja-JP');
  assert.equal(got.status, 200);
  assert.equal(got.json.handle, 't');
  assert.equal(got.json.lang, 'ja-JP');
  assert.match(got.json.markdown, /イラストレーター/);
  assert.equal(got.json.version, await cardVersion(got.json.markdown), 'the version is the language file’s own');
  assert.deepEqual(got.json.assets.map((a) => a.id), ['pic'], 'the manifest is the main file’s assets');
  // the KV key: the main file's plus the tag and the file's rev, in the main file's generation; the
  // main file's record names that rev
  const { gen } = await liveCard(env.CARDS, 't');
  const rev = (await mainMetadata(env)).languages['ja-JP'];
  assert.deepEqual(langKeys(env), [`card:t:${gen}:ja-JP:${rev}`]);
  assert.doesNotMatch(env.CARDS._m.get(`card:t:${gen}:ja-JP:${rev}`), /## assets/, 'stored thin');
  // /full: the language file with the main file's assets lane, as a complete file
  const full = await call(env, 'GET', '/_api/card/t/lang/ja-JP/full');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.match(full.text, /イラストレーター/);
  assert.match(full.text, new RegExp(`id=pic mime=image/gif %% ${GIF.replace(/[+/]/g, '\\$&')}`));
  // the main file is untouched by a language write
  assert.equal((await liveCard(env.CARDS, 't')).md, MAIN);
});

test('main GET always advertises exact removal and reports the language files', async () => {
  const env = await withJapanese();
  const main = await call(env, 'GET', '/_api/card/t');
  assert.equal(main.json.capabilities?.remove_languages, true);
  assert.deepEqual(main.json.locales, ['en-US', 'ja-JP', 'zh-TW']);
  assert.deepEqual(Object.keys(main.json.languages), ['ja-JP', 'zh-TW']);
  assert.match(main.json.languages['ja-JP'], /^v1:/);
  assert.equal(main.json.languages['zh-TW'], null, 'listed, no file');
  // the facts every main GET states are stated here too, from the same snapshot
  assert.deepEqual(main.json.serving, { stopped: false });
  assert.deepEqual(Object.keys(main.json.commit), ['gen', 'lifetime', 'serial']);
  const plain = envWith();
  await save(plain, PLAIN, { create: true });
  const p = await call(plain, 'GET', '/_api/card/t');
  assert.deepEqual(p.json.languages, {});
  assert.equal(p.json.capabilities.remove_languages, true);
  assert.equal(p.json.locales, undefined);
  const edit = await save(plain, PLAIN.replace('Illustrator.', 'Painter.'), { base_version: p.json.version });
  assert.equal(edit.status, 200);
  assert.equal(edit.json.languages_removed, undefined);
});

test('main reads advertise preview target and source enforcement independently of removal', async () => {
  for (const env of [await withMain({}, PLAIN), await withJapanese()]) {
    const readOnly = { ...env, CARD_LIFETIMES: undefined };
    for (const api of [env, readOnly]) {
      const main = (await call(api, 'GET', '/_api/cards/t')).json;
      assert.equal(main.capabilities.preview_target, true);
      const parked = await preview(api, main.markdown, { target: 'main', source_version: main.version });
      const read = await handoff(api, parked.json.url.split('/').pop());
      assert.equal(read.json.target, 'main');
      assert.equal(read.json.source_version, main.version);
    }
  }
});

for (const prefix of ['/_api/card', '/_api/cards']) {
  test(`${prefix} advertises language creation and delete fences only with a write queue`, async () => {
    for (const env of [await withMain({}, PLAIN), await withJapanese()]) {
      const path = `${prefix}/t`;
      const readOnly = { ...env, CARD_LIFETIMES: undefined };
      const main = await call(env, 'GET', path);
      const copy = await call(readOnly, 'GET', path);
      assert.equal(main.json.capabilities.delete_language_versions, true);
      assert.equal(copy.json.capabilities.delete_language_versions, false);
      assert.equal(main.json.capabilities.language_create, true);
      assert.equal(copy.json.capabilities.language_create, false);
      const base_version = main.json.languages['ja-JP'];
      if (!base_version) continue;
      const before = stored(env);
      const result = await call(env, 'PUT', path + '/lang/ja-JP', {
        markdown: JA.replace(/^title:.*$/m, 'title: Replacement'), base_version, create: true,
      });
      assert.equal(result.status, 409);
      assert.equal(result.json.error, 'cards_language_exists');
      assert.equal(result.json.current, base_version);
      assert.deepEqual(stored(env), before);
    }
  });
}

test('the internal language commit enforces create even with a matching base', async () => {
  const env = await withJapanese();
  const { gen } = await liveCard(env.CARDS, 't');
  const base = (await mainRead(env)).languages['ja-JP'];
  const ns = env.CARD_LIFETIMES;
  const before = stored(env);
  const result = await ns.get(ns.idFromName('t')).fetch('https://example.com/language', {
    method: 'POST', body: JSON.stringify({ handle: 't', gen, kind: 'put', tag: 'ja-JP', markdown: JA, base, create: true }),
  });
  assert.equal(result.status, 409);
  assert.equal((await result.json()).error, 'cards_language_exists');
  assert.deepEqual(stored(env), before);
});

test('create requires an absent language file even with the current base', async () => {
  const env = await withMain();
  const first = await saveLang(env, 'ja-JP', JA, { create: true });
  assert.equal(first.status, 200);
  assert.equal(first.json.created, true);
  const before = stored(env);
  for (const dry_run of [false, true]) {
    for (const base_version of [undefined, first.json.version]) {
      const r = await saveLang(env, 'ja-JP', JA, { create: true, base_version, dry_run });
      assert.equal(r.status, 409);
      assert.equal(r.json.error, 'cards_language_exists');
      assert.equal(r.json.conflict, true);
      assert.equal(r.json.expected, null);
      assert.equal(r.json.current, first.json.version);
    }
  }
  assert.deepEqual(stored(env), before);
});

test('a whitespace-only language base permits a first save just like an empty base', async () => {
  for (const base_version of ['  \t', '']) {
    const env = await withMain();
    const dry = await saveLang(env, 'ja-JP', JA, { base_version, dry_run: true });
    assert.equal(dry.status, 200);
    assert.equal(dry.json.versions.languages['ja-JP'], null);
    const saved = await saveLang(env, 'ja-JP', JA, { base_version });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.created, true);
    assert.equal((await mainRead(env)).languages['ja-JP'], saved.json.version);
  }
});

test('an existing language file requires a base even for identical bytes', async () => {
  const env = await withJapanese();
  const main = await mainRead(env);
  const before = stored(env);
  for (const dry_run of [false, true]) {
    for (const base_version of [undefined, null, '', '  ']) {
      const r = await saveLang(env, 'ja-JP', JA, { base_version, dry_run });
      assert.equal(r.status, 409);
      assert.equal(r.json.error, 'cards_language_base_required');
      assert.equal(r.json.expected, null);
      assert.equal(r.json.conflict, true);
      assert.equal(r.json.current, main.languages['ja-JP']);
    }
  }
  assert.deepEqual(stored(env), before);
});

for (const create of [true, undefined]) {
  test(`two first saves pass admission but only one commits (create=${create})`, async () => {
    const env = await withMain();
    const ns = env.CARD_LIFETIMES;
    const get = ns.get.bind(ns);
    const turns = [];
    let winner;
    ns.get = (id) => ({
      async fetch(url, init) {
        const response = await get(id).fetch(url, init);
        if (new URL(url).pathname !== '/language') return response;
        const fields = JSON.parse(init.body);
        if (fields.kind !== 'put') return response;
        turns.push([fields.check ? 'check' : 'commit', response.status]);
        if (turns.length === 1) {
          winner = await saveLang(env, 'ja-JP', JA, { create });
        }
        return response;
      },
    });
    const loser = await saveLang(env, 'ja-JP', JA.replace(/^title:.*$/m, 'title: Later'), { create });
    assert.deepEqual(turns, [['check', 200], ['check', 200], ['commit', 200], ['commit', 409]]);
    assert.equal(winner.json.created, true);
    assert.equal(loser.status, 409);
    assert.equal(loser.json.error, create ? 'cards_language_exists' : 'cards_language_base_required');
    assert.equal(loser.json.current, winner.json.version);
    assert.equal((await call(env, 'GET', '/_api/cards/t/lang/ja-JP')).json.markdown, JA);
  });
}

test('base_version of a language file is that file’s version, checked by the handle’s object', async () => {
  const env = await withJapanese();
  const { json: read } = await call(env, 'GET', '/_api/card/t/lang/ja-JP');
  const stale = await saveLang(env, 'ja-JP', JA.replace('ショップ', '店'), { base_version: 'v1:0000000000000000' });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.conflict, true);
  assert.equal(stale.json.current, read.version);
  const ok = await saveLang(env, 'ja-JP', JA.replace('ショップ', '店'), { base_version: read.version });
  assert.equal(ok.status, 200, 'CONTROL: the version just read passes');
  assert.notEqual(ok.json.version, read.version);
  // the MAIN file's version is not this file's
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  assert.equal((await saveLang(env, 'ja-JP', JA, { base_version: main.version })).status, 409);
  // a base_version for a file that does not exist yet is a conflict, like the main file's
  const none = await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW'), { base_version: read.version });
  assert.equal(none.status, 409);
  assert.equal(none.json.current, null);
});

test('dry_run checks a language file and writes nothing', async () => {
  const env = await withJapanese();
  const before = new Map(env.CARDS._m);
  const dry = await saveLang(env, 'ja-JP', JA.replace(/^title:.*$/m, 'title: Updated'), { dry_run: true, base_version: await cardVersion(JA) });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.dry_run, true);
  assert.equal(dry.json.wouldChange, true);
  assert.deepEqual(new Map(env.CARDS._m), before);
});

test('dry_run of an identical language file says what a real save of it does', async () => {
  const env = await withJapanese();
  const rev = async () => (await mainMetadata(env)).languages['ja-JP'];
  const before = await rev(), stored = new Map(env.CARDS._m);
  const dry = await saveLang(env, 'ja-JP', JA, { dry_run: true, base_version: await cardVersion(JA) });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.wouldChange, false);
  assert.deepEqual(new Map(env.CARDS._m), stored, 'CONTROL: the dry run wrote nothing');
  // the real save of the same file: the same version, written again under a new revision and a later commit
  const first = await saveLang(env, 'ja-JP', JA, { base_version: await cardVersion(JA) });
  assert.equal(first.status, 200);
  assert.equal(first.json.wouldChange, false);
  const real = await saveLang(env, 'ja-JP', JA, { base_version: await cardVersion(JA) });
  assert.equal(real.json.version, first.json.version);
  const wrote = (await rev()) !== before && real.json.commit.serial > first.json.commit.serial;
  assert.equal(wrote, true, 'CONTROL: an identical save is written again (if it is ever skipped, the sentence may say so)');
  assert.doesNotMatch(dry.json.message, /no-op/, 'the dry run promised that nothing would happen');
  assert.match(dry.json.message, /identical to the checked file/);
});

test('🔴 the refusals, each with its code, and each beside a call that is accepted', async () => {
  const env = await withJapanese();
  const zh = JA.replace('lang: ja-JP', 'lang: zh-TW');
  const T = [
    // [what, path tag, markdown, status, code, extra check]
    ['unlisted language', 'fr', JA.replace('lang: ja-JP', 'lang: fr'), 409, 'cards_language_not_listed'],
    ['the main file’s own language', 'en-US', JA.replace('lang: ja-JP', 'lang: en-US'), 409, 'cards_language_is_main'],
    ['malformed tag', 'en_US_POSIX!', JA, 400, 'cards_language_tag_invalid'],
    ['wildcard tag', '*', JA, 400, 'cards_language_tag_invalid'],
    ['a whole-Card key', 'zh-TW', zh.replace('lang: zh-TW', 'lang: zh-TW\naccent: #000000'), 422, 'cards_language_key_refused', (j) => assert.equal(j.key, 'accent')],
    ['the claim', 'zh-TW', zh.replace('lang: zh-TW', 'lang: zh-TW\ncard-page: someone'), 422, 'cards_language_key_refused', (j) => assert.equal(j.key, 'card-page')],
    ['views', 'zh-TW', zh.replace('lang: zh-TW', 'lang: zh-TW\nviews: wall'), 422, 'cards_language_key_refused', (j) => assert.equal(j.key, 'views')],
    ['locales', 'zh-TW', zh.replace('lang: zh-TW', 'lang: zh-TW\nlocales: [fr]'), 422, 'cards_language_key_refused', (j) => assert.equal(j.key, 'locales')],
    ['lang: not the tag', 'zh-TW', JA, 422, 'cards_language_lang_mismatch'],
    ['an unsafe link scheme', 'zh-TW', zh.replace('https://example.com/shop', 'javascript:alert(1)'), 422, 'card_url_scheme'],
    ['empty markdown', 'zh-TW', '', 400, null],
  ];
  for (const [what, tag, md, status, code, more] of T) {
    const r = await saveLang(env, tag, md);
    assert.equal(r.status, status, `${what}: ${JSON.stringify(r.json)}`);
    if (code) assert.equal(r.json.error, code, what);
    if (more) more(r.json);
  }
  assert.deepEqual(langKeys(env).map((k) => k.split(':')[3]), ['ja-JP'], 'nothing refused was stored');
  // CONTROL: the same file, written right, is accepted under the listed tag — in any spelling of it
  const ok = await saveLang(env, 'ZH_tw', zh);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.lang, 'zh-TW');
});

test('🔴 no card at the handle: a language file cannot be written, read or deleted', async () => {
  const env = envWith();
  assert.equal((await saveLang(env, 'ja-JP', JA)).json.error, 'cards_language_no_card');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).status, 404);
  assert.equal((await call(env, 'DELETE', '/_api/card/t/lang/ja-JP')).status, 404);
});

test('GET of a language: listed with no file, and unlisted, are two different 404s', async () => {
  const env = await withJapanese();
  const missing = await call(env, 'GET', '/_api/card/t/lang/zh-TW');
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error, 'cards_language_missing');
  assert.match(missing.json.why, /related language/);
  const unlisted = await call(env, 'GET', '/_api/card/t/lang/fr');
  assert.equal(unlisted.status, 404);
  assert.equal(unlisted.json.error, 'cards_language_not_listed');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-jp')).status, 200, 'CONTROL: the tag in another spelling');
});

test('🔴 a size over the per-file ceiling is refused (413), like the main file', async () => {
  const env = await withJapanese();
  const big = JA.replace('イラストレーター。', 'x'.repeat(CARD_MAX_BYTES));
  const r = await saveLang(env, 'ja-JP', big, { base_version: await cardVersion(JA) });
  assert.equal(r.status, 413);
});

test('🔴 `?lang=` on the main routes is refused: a dropped path segment must not become a main write', async () => {
  const env = await withJapanese();
  for (const [method, path, body] of [['PUT', '/_api/card/t?lang=ja-JP', { markdown: JA }], ['DELETE', '/_api/card/t?lang=ja-JP'], ['GET', '/_api/card/t?lang=ja-JP'], ['GET', '/_api/card/t/full?lang=ja-JP']]) {
    const r = await call(env, method, path, body);
    assert.equal(r.status, 400, `${method} ${path}`);
    assert.equal(r.json.error, 'cards_language_use_path');
  }
  assert.equal((await liveCard(env.CARDS, 't')).md, MAIN, 'the main file is untouched');
  assert.equal((await call(env, 'GET', '/_api/card/t')).status, 200, 'CONTROL: without the query');
});

test('🔴 `?lang=` on the fenced DELETE is refused: the whole Cards and every language file stay', async () => {
  const env = await withJapanese();
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  const { json: life } = await call(env, 'GET', '/_api/card/t/lifetime');
  const fence = { 'if-generation': life.gen, 'if-version': main.version };
  const before = new Map(env.CARDS._m);
  const r = await call(env, 'DELETE', '/_api/card/t/fenced?lang=ja-JP', null, fence);
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.equal(r.json.error, 'cards_language_use_path');
  assert.deepEqual(new Map(env.CARDS._m), before, 'nothing in the store changed');
  assert.equal((await liveCard(env.CARDS, 't')).md, MAIN, 'the main file is there');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).status, 200, 'the Japanese file is there');
  // the pictures are the main file's, for every language: their routes take no language either
  for (const [method, path] of [['DELETE', '/_api/card/t/asset/pic?lang=ja-JP'], ['DELETE', '/_api/card/t/asset/pic/fenced?lang=ja-JP'], ['GET', '/_api/card/t/asset/pic?lang=ja-JP']]) {
    const a = await call(env, method, path, null, fence);
    assert.equal(a.status, 400, `${method} ${path}`);
    assert.equal(a.json.error, 'cards_language_use_path');
  }
  assert.deepEqual(new Map(env.CARDS._m), before, 'nothing in the store changed');
  // CONTROL: the same fenced DELETE without the query deletes the Cards, as it always did
  const gone = await call(env, 'DELETE', '/_api/card/t/fenced', null, fence);
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
  assert.equal(gone.json.deleted, true);
});

test('main save: `locales:` is validated (bad entry, too many) and a Card without it is never asked', async () => {
  const env = envWith();
  const bad = await save(env, MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [en-US, b@d]'), { create: true });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.error, 'cards_locales_invalid');
  const tags = Array.from({ length: 13 }, (_, i) => `x${String.fromCharCode(97 + i)}`);
  const many = await save(env, MAIN.replace('locales: [en-US, ja-JP, zh-TW]', `locales: [${tags.join(', ')}]`), { create: true });
  assert.equal(many.status, 422);
  assert.equal(many.json.error, 'cards_locales_too_many');
  assert.equal((await save(env, PLAIN, { create: true })).status, 200, 'CONTROL');
});

test('DELETE one language file: gone from the object and from KV; the Card and the other files stay', async () => {
  const env = await withJapanese();
  await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW'));
  const del = await call(env, 'DELETE', '/_api/card/t/lang/ja-JP');
  assert.equal(del.status, 200);
  assert.deepEqual(del.json, { handle: 't', lang: 'ja-JP', deleted: true });
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.error, 'cards_language_missing');
  assert.deepEqual(langKeys(env).map((k) => k.split(':')[3]), ['zh-TW']);
  assert.equal((await liveCard(env.CARDS, 't')).md, MAIN);
  assert.equal((await call(env, 'DELETE', '/_api/card/t/lang/ja-JP')).status, 404, 'a second delete finds nothing');
  // If-Version guards it like the fenced asset delete
  const { json: zh } = await call(env, 'GET', '/_api/card/t/lang/zh-TW');
  assert.equal((await call(env, 'DELETE', '/_api/card/t/lang/zh-TW', null, { 'if-version': 'v1:0000000000000000' })).status, 409);
  assert.equal((await call(env, 'DELETE', '/_api/card/t/lang/zh-TW', null, { 'if-version': zh.version })).status, 200, 'CONTROL');
});

const mainRead = async (env) => (await call(env, 'GET', '/_api/card/t')).json;
const deletePath = '/_api/cards/t';
function deleteWith(env, { gen, version }, languages) {
  const headers = { 'If-Generation': gen, 'If-Version': version };
  if (languages === undefined) return call(env, 'DELETE', deletePath + '/fenced', null, headers);
  return call(env, 'DELETE', deletePath + '/fenced-languages', null, {
    ...headers, 'If-Language-Versions': JSON.stringify(languages),
  });
}

async function expectLanguageConflict(env, read) {
  const current = await deleteReceipt(env);
  const before = stored(env);
  const result = await deleteWith(env, read, read.languages);
  assert.equal(result.status, 409);
  assert.equal(result.json.conflict, true);
  assert.equal(result.json.fence, 'if-language-versions');
  assert.deepEqual(result.json.current, current);
  assert.deepEqual(stored(env), before);
}

async function recreatedMain() {
  const env = await withMain();
  const old = await deleteReceipt(env);
  assert.equal((await deleteWith(env, old)).status, 200);
  assert.equal((await save(env, thinCard(MAIN), { create: true })).status, 200);
  assert.equal((await call(env, 'PUT', deletePath + '/asset/pic', { base64: GIF, mime: 'image/gif' })).status, 200);
  assert.notEqual((await deleteReceipt(env)).gen, old.gen);
  // A failed language save leaves the recreated main for cleanup.
  assert.equal((await saveLang(env, 'ja-JP', JA, { base_version: 'missing' })).status, 409);
  return env;
}

for (const [action, setup] of [['delete', withMain], ['cleanup', recreatedMain]]) {
  test(`${action} refuses a language edit after the read even while KV is behind`, async () => {
    const env = await setup();
    assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
    const read = await deleteReceipt(env);
    kvFails(env, 'put', /:ja-JP:/);
    const edit = await saveLang(env, 'ja-JP', JA.replace(/^title:.*$/m, 'title: Revised'), { base_version: read.languages['ja-JP'] });
    assert.equal(edit.status, 200);
    assert.equal(edit.json.cache, 'pending');
    assert.notEqual(edit.json.version, read.languages['ja-JP']);
    await expectLanguageConflict(env, read);
  });

  test(`${action} distinguishes an empty set from an omitted fence after a first language save`, async () => {
    const env = await setup();
    const read = await deleteReceipt(env);
    assert.deepEqual(read.languages, {});
    assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
    await expectLanguageConflict(env, read);
    const legacy = await deleteWith(env, read);
    assert.deepEqual(legacy.json, { handle: 't', deleted: true, checked_version: read.version });
    assert.deepEqual(langKeys(env), []);
  });

  test(`${action} accepts the exact stored set in either order and clears all files`, async () => {
    const env = await setup();
    assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
    assert.equal((await saveLang(env, 'zh-TW', JA.replace('ja-JP', 'zh-TW'))).status, 200);
    const read = await deleteReceipt(env);
    const reversed = Object.fromEntries(Object.entries(read.languages).reverse());
    assert.deepEqual(Object.keys(reversed), ['zh-TW', 'ja-JP']);
    const done = await deleteWith(env, read, reversed);
    assert.equal(done.status, 200);
    assert.deepEqual(done.json, { handle: 't', deleted: true, checked_version: read.version, checked_languages: reversed });
    assert.equal((await call(env, 'GET', deletePath)).status, 404);
    assert.deepEqual(langKeys(env), []);
  });
}

test('a language deletion invalidates the set even if its old KV key is still owed', async () => {
  const env = await withJapanese();
  const read = await deleteReceipt(env);
  const fault = kvFails(env, 'delete', /:ja-JP:/);
  assert.equal((await call(env, 'DELETE', deletePath + '/lang/ja-JP')).status, 200);
  assert.equal(langKeys(env).length, 1);
  fault.heal();
  await expectLanguageConflict(env, read);
  assert.equal((await deleteWith(env, read, {})).status, 200);
});

test('a language fence preserves the main version check and reports the current row', async () => {
  const env = await withJapanese();
  const read = await deleteReceipt(env);
  const edit = await save(env, thinCard(MAIN).replace('Illustrator.', 'Painter.'), { base_version: read.version });
  assert.equal(edit.status, 200);
  const before = stored(env);
  const result = await deleteWith(env, read, read.languages);
  assert.equal(result.status, 409);
  assert.equal(result.json.fence, 'if-version');
  assert.deepEqual(result.json.current, { ...read, version: edit.json.version });
  assert.deepEqual(stored(env), before);
});

test('two deletes with identical language versions end the lifetime once', async () => {
  const env = await withJapanese();
  const read = await deleteReceipt(env);
  const remove = () => deleteWith(env, read, read.languages);
  const results = await Promise.all([remove(), remove()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 412]);
  assert.deepEqual(results.find(r => r.status === 200).json.checked_languages, read.languages);
  assert.equal(results.find(r => r.status === 412).json.error, 'stale_generation');
  assert.deepEqual(langKeys(env), []);
});

test('the delete waits for a language save queued before the live map changes', async () => {
  const env = await withMain();
  const read = await deleteReceipt(env);
  const hold = storageHolds(env, /^languages:/);
  const saving = saveLang(env, 'ja-JP', JA);
  await within(hold.reached, 'language map commit');
  const deleting = deleteWith(env, read, {});
  try { assert.equal(await settled(deleting), false); } finally { hold.release(); }
  assert.equal((await saving).status, 200);
  const refused = await deleting;
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.json.current, await deleteReceipt(env));
});

test('absent cleanup checks the stored set and accepts an explicit empty set', async () => {
  const env = await withJapanese();
  const read = await deleteReceipt(env);
  assert.equal((await deleteWith(env, read)).status, 200);
  const { gen } = (await call(env, 'GET', deletePath + '/lifetime')).json;
  const absent = { handle: 't', gen, version: 'absent', languages: {} };
  const before = stored(env);
  const refused = await deleteWith(env, absent, read.languages);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.json.current, absent);
  assert.deepEqual(stored(env), before);
  const done = await deleteWith(env, absent, {});
  assert.deepEqual(done.json, { handle: 't', deleted: false, checked_version: 'absent', checked_languages: {} });
});

for (const view of ['listed only', 'served only']) {
  test(`absent cleanup returns the held row when a store body is ${view}`, async () => {
    const env = await withMain();
    assert.equal((await deleteWith(env, await deleteReceipt(env))).status, 200);
    const { gen } = heldState(env);
    const absent = { handle: 't', gen, version: 'absent', languages: {} };
    env.CARDS._m.set(`card:t:${gen}`, MAIN);
    if (view === 'listed only') {
      env.CARDS.getWithMetadata = async () => ({ value: null, metadata: null });
    } else {
      env.CARDS.list = async () => ({ keys: [], list_complete: true });
    }
    const before = stored(env);
    const result = await deleteWith(env, absent, {});
    assert.equal(result.status, 409);
    assert.equal(result.json.fence, 'if-version');
    assert.deepEqual(result.json.current, absent);
    assert.deepEqual(stored(env), before);
    const legacy = await deleteWith(env, absent);
    assert.equal(legacy.status, 409);
    assert.equal('current' in legacy.json, false);
    assert.deepEqual(stored(env), before);
  });
}

test('a stored set of thirteen files cannot be deleted with the first twelve versions', async () => {
  const env = await withJapanese();
  const read = await deleteReceipt(env);
  // Model an older writer with more live files than the request limit.
  const storage = env.CARD_LIFETIMES.storageOf('t')._m;
  const map = storage.get(`languages:${read.gen}`);
  const body = heldState(env).file('ja-JP');
  const versions = { ...read.languages };
  for (const tag of ['ar', 'de', 'es', 'fr', 'hi', 'it', 'ko', 'nl', 'pl', 'pt', 'sv', 'zh-TW']) {
    const rev = String(++map.langSeq).padStart(12, '0');
    map.languages[tag] = rev;
    const slot = `card:${read.gen}@${tag}@${rev}`;
    const md = body.replace('ja-JP', tag);
    const version = await cardVersion(md);
    versions[tag] = version;
    storage.set(slot, { handle: 't', gen: read.gen, tag, rev, serial: 1, n: 1, version, from: 'object', cache: 'pending' });
    storage.set(`${slot}:1:0`, md);
  }
  const before = stored(env);
  const firstTwelve = Object.fromEntries(Object.entries(versions).slice(0, 12));
  const result = await deleteWith(env, read, firstTwelve);
  assert.equal(result.status, 409);
  assert.equal(result.json.fence, 'if-language-versions');
  assert.deepEqual(result.json.current, { ...read, languages: versions });
  assert.deepEqual(stored(env), before);
  const oversized = await deleteWith(env, read, versions);
  assert.equal(oversized.status, 400);
  assert.equal(oversized.json.error, 'bad_language_versions');
  assert.deepEqual(stored(env), before);
});

for (const prefix of ['/_api/cards', '/_api/card']) {
  test(`${prefix} refuses a language header on the original fenced route`, async () => {
    const env = await withJapanese();
    const { gen, version, languages } = await deleteReceipt(env);
    const before = stored(env);
    const result = await call(env, 'DELETE', prefix + '/t/fenced', null, {
      'If-Generation': gen, 'If-Version': version, 'If-Language-Versions': JSON.stringify(languages),
    });
    assert.equal(result.status, 400);
    assert.equal(result.json.error, 'bad_language_versions');
    assert.deepEqual(stored(env), before);
  });

  test(`${prefix} requires all three headers on the language delete route`, async () => {
    const env = await withJapanese();
    const { gen, version, languages } = await deleteReceipt(env);
    const path = prefix + '/t/fenced-languages';
    const headers = { 'If-Generation': gen, 'If-Version': version, 'If-Language-Versions': JSON.stringify(languages) };
    const before = stored(env);
    for (const name of Object.keys(headers)) {
      const partial = { ...headers };
      delete partial[name];
      assert.equal((await call(env, 'DELETE', path, null, partial)).status, 400, name);
    }
    assert.equal((await call(env, 'DELETE', path + '?lang=ja-JP', null, headers)).status, 400);
    assert.equal((await call(env, 'GET', path)).status, 405);
    assert.deepEqual(stored(env), before);
    const done = await call(env, 'DELETE', path, null, headers);
    assert.equal(done.status, 200);
    assert.deepEqual(done.json, { handle: 't', deleted: true, checked_version: version, checked_languages: languages });
    assert.deepEqual(langKeys(env), []);
  });
}

test('a language fence cannot be silently dropped on the internal delete route', async () => {
  const env = await withJapanese();
  const { handle, gen, version } = await deleteReceipt(env);
  const ns = env.CARD_LIFETIMES;
  const before = stored(env);
  const receipt = { handle, gen, ifVersion: version, seen: { gen, version, listed: true } };
  for (const [path, fields] of [
    ['end-fenced', { ifLanguages: {} }],
    ['end-fenced-languages', {}],
    ['end-fenced-languages', { ifLanguages: null }],
  ]) {
    const result = await ns.get(ns.idFromName(handle)).fetch('https://example.com/' + path, {
      method: 'POST', body: JSON.stringify({ ...receipt, ...fields }),
    });
    assert.equal(result.status, 400);
    assert.deepEqual(stored(env), before);
  }
});

test('a malformed or misplaced language fence never falls back to an unconditional delete', async () => {
  const env = await withMain();
  const { gen, version } = await deleteReceipt(env);
  const before = stored(env);
  for (const raw of ['', '{', 'null', '[]', '{"ja-JP":null}', '{"ja-JP":""}', '{"ja_jp":"v1"}', '{"ja":"a","ja":"b"}']) {
    const result = await call(env, 'DELETE', deletePath + '/fenced-languages', null, {
      'If-Generation': gen, 'If-Version': version, 'If-Language-Versions': raw,
    });
    assert.equal(result.status, 400, JSON.stringify(raw));
    assert.equal(result.json.error, 'bad_language_versions');
  }
  assert.equal((await call(env, 'DELETE', deletePath, null, { 'If-Language-Versions': '{}' })).status, 400);
  assert.deepEqual(stored(env), before);
});

const preview = (env, markdown, fields = {}) => call(env, 'POST', '/_api/preview', { handle: 't', markdown, ...fields });
const handoff = (env, id) => call(env, 'GET', `/_api/preview/${id}`);
const translation = (main) => composeLanguage(main.markdown, JA.replace('lang: ja-JP\n', ''), 'ja-JP');

test('a language preview keeps its target and source after a main edit drops the list', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  assert.equal(first.languages['ja-JP'], null);
  const draft = translation(first);
  const parked = await preview(env, draft, { target: 'ja_jp', source_version: first.version });
  assert.equal(parked.status, 200);
  const id = parked.json.url.split('/').pop();
  const second = await save(env, PLAIN.replace('Illustrator.', 'Updated profile.'), { base_version: first.version });
  assert.equal(second.status, 200);
  assert.notEqual(second.json.version, first.version);
  const before = stored(env);
  const read = await handoff(env, id);
  assert.equal(read.status, 409);
  assert.equal(read.json.error, 'cards_preview_language_file');
  assert.equal(read.json.target, 'ja-JP');
  assert.equal(read.json.source_version, first.version);
  assert.equal(read.json.base_version, first.version);
  assert.equal(Object.hasOwn(read.json, 'markdown'), false);
  assert.equal(env.CARDS._meta.get(previewKey(id)).target, 'ja-JP');
  assert.deepEqual(stored(env), before);
  assert.equal((await mainRead(env)).version, second.json.version);
});

test('a main save cannot use a language preview even with a current base and edited text', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const parked = await preview(env, translation(first), { target: 'ja-JP', source_version: first.version });
  const preview_id = parked.json.url.split('/').pop();
  const before = stored(env);
  for (const dry_run of [true, false]) {
    const reply = await save(env, PLAIN, { preview_id, base_version: first.version, dry_run });
    assert.equal(reply.status, 409);
    assert.equal(reply.json.error, 'cards_preview_language_file');
    assert.deepEqual(stored(env), before);
  }
});

test('a main edit between composition and POST cannot give an older draft a fresh base', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const draft = translation(first);
  const second = await save(env, PLAIN.replace('Illustrator.', 'Updated profile.'), { base_version: first.version });
  assert.equal(second.status, 200);
  const before = stored(env);
  for (const target of ['ja_jp', 'main']) {
    const reply = await preview(env, draft, { target, source_version: first.version });
    assert.equal(reply.status, 409);
    assert.equal(reply.json.error, 'cards_preview_stale_source');
    assert.equal(reply.json.current, second.json.version);
    assert.deepEqual(stored(env), before);
  }
  assert.equal((await preview(env, draft)).status, 400);
  assert.deepEqual(stored(env), before);
});

test('invalid preview fields leave both stores untouched', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const draft = translation(first);
  const before = stored(env);
  for (const fields of [{ target: '*' }, { target: null }, { target: 'ja-JP' }, { source_version: 1 }]) {
    assert.equal((await preview(env, draft, fields)).status, 400);
  }
  assert.deepEqual(stored(env), before);
});

test('a language preview dry run returns the canonical target without parking a draft', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const draft = translation(first);
  const before = stored(env);
  const dry = await preview(env, draft, { target: 'JA_jp', source_version: first.version, dry_run: true });
  assert.equal(dry.status, 200);
  assert.equal(dry.json.target, 'ja-JP');
  assert.equal(dry.json.source_version, first.version);
  assert.equal(dry.json.url, undefined);
  assert.deepEqual(stored(env), before);
});

test('the target gives a draft without a language line its language and shared settings', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const parked = await preview(env, JA.replace('lang: ja-JP\n', ''), { target: 'ja_jp', source_version: first.version });
  const md = await env.CARDS.get(previewKey(parked.json.url.split('/').pop()));
  assert.match(md, /lang: ja-JP/);
  assert.match(md, /accent: #c0392b/);
  assert.ok(md.includes(GIF));
});

test('a main save with a language target is refused without a preview ID too', async () => {
  const env = await withMain();
  const before = stored(env);
  const result = await save(env, PLAIN, { target: 'ja-JP' });
  assert.equal(result.status, 409);
  assert.equal(result.json.error, 'cards_preview_language_file');
  assert.deepEqual(stored(env), before);
});

test('a main preview can be saved but cannot authorize a different handle or a fresh base', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const parked = await preview(env, PLAIN);
  const preview_id = parked.json.url.split('/').pop();
  assert.equal((await call(env, 'PUT', '/_api/cards/other', { markdown: PLAIN, preview_id, create: true })).status, 404);
  assert.equal((await save(env, PLAIN, { preview_id: 'broken' })).status, 404);
  const saved = await save(env, PLAIN, { preview_id });
  assert.equal(saved.status, 200);
  assert.notEqual(saved.json.version, first.version);
  assert.equal((await save(env, MAIN, { preview_id })).status, 409);
});

test('an explicit main preview can switch languages but cannot replace a later edit', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const draft = first.markdown.replace('lang: en-US', 'lang: ja-JP');
  const parked = await preview(env, draft, { target: 'main', source_version: first.version });
  const preview_id = parked.json.url.split('/').pop();
  const read = await handoff(env, preview_id);
  assert.equal(read.status, 200);
  assert.equal(read.json.target, 'main');
  assert.equal(read.json.source_version, first.version);
  assert.match(read.json.markdown, /lang: ja-JP/);
  assert.equal((await save(env, draft, { preview_id, dry_run: true })).status, 200);
  const second = await save(env, PLAIN);
  assert.equal(second.status, 200);
  const before = stored(env);
  for (const base_version of [undefined, second.json.version]) {
    assert.equal((await save(env, draft, { preview_id, base_version })).status, 409);
  }
  assert.deepEqual(stored(env), before);
});

test('a targetless preview can only be handed to the main editor', async () => {
  const env = await withMain();
  const main = await mainRead(env);
  const id = 'b'.repeat(32);
  await env.CARDS.put(previewKey(id), main.markdown, {
    metadata: { handle: 't', gen: main.commit.gen, version: main.version },
  });
  const before = stored(env);
  for (const query of ['target=ja-JP', 'lang=ja-JP', 'target=main&target=ja-JP']) {
    const read = await handoff(env, id + '?' + query);
    assert.equal(read.status, 409);
    assert.equal(read.json.error, 'cards_preview_language_file');
    assert.equal(read.json.markdown, undefined);
  }
  assert.deepEqual(stored(env), before);
  const read = await handoff(env, id + '?target=main');
  assert.equal(read.status, 200);
  assert.equal(read.json.source_version, null);
  assert.equal(read.json.base_version, main.version);
  assert.equal((await save(env, main.markdown, { preview_id: id })).status, 200);
});

test('a language save cannot use a targetless preview as a handoff', async () => {
  const env = await withMain();
  const main = await mainRead(env);
  const id = 'c'.repeat(32);
  await env.CARDS.put(previewKey(id), JA, { metadata: { handle: 't', version: main.version } });
  const before = stored(env);
  const reply = await saveLang(env, 'ja-JP', JA, { preview_id: id, create: true });
  assert.equal(reply.status, 409);
  assert.equal(reply.json.error, 'cards_preview_language_file');
  assert.deepEqual(stored(env), before);
});

test('a targetless draft with a different language stays blocked without either list', async () => {
  const env = await withMain({}, PLAIN);
  const main = await mainRead(env);
  const id = 'd'.repeat(32);
  await env.CARDS.put(previewKey(id), JA, { metadata: { handle: 't', gen: main.commit.gen, version: main.version } });
  const before = stored(env);
  const read = await handoff(env, id);
  assert.equal(read.status, 409);
  assert.equal(read.json.markdown, undefined);
  assert.equal((await save(env, JA, { preview_id: id })).status, 409);
  assert.deepEqual(stored(env), before);
});

test('older previews use evidence in the draft even after the list disappears', async () => {
  const env = await withMain();
  const first = await mainRead(env);
  const second = await save(env, PLAIN);
  assert.equal(second.status, 200);
  const id = 'a'.repeat(32);
  const parkOld = (md) => env.CARDS.put(previewKey(id), md, {
    metadata: { handle: 't', gen: second.json.commit.gen, version: second.json.version },
  });
  await parkOld(translation(first));
  const before = stored(env);
  const refused = await handoff(env, id);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error, 'cards_preview_language_file');
  assert.equal(refused.json.target, null);
  assert.equal((await save(env, PLAIN, { preview_id: id })).status, 409);
  assert.deepEqual(stored(env), before);
  for (const md of [first.markdown, PLAIN.replace('lang: en-US\n', '')]) {
    await parkOld(md);
    const read = await handoff(env, id);
    assert.equal(read.status, 200);
    assert.equal(read.json.target, null);
    assert.equal(read.json.source_version, null);
    assert.equal(read.json.markdown, md);
  }
});

test('a read-only main read resolves the content version of the named revision', async () => {
  const env = await withJapanese();
  const main = await mainRead(env);
  const readOnly = { ...env, CARD_LIFETIMES: undefined };
  const before = stored(env);
  const read = await mainRead(readOnly);
  assert.equal(read.capabilities.remove_languages, false);
  assert.deepEqual(read.languages, { 'ja-JP': main.languages['ja-JP'], 'zh-TW': null });
  assert.deepEqual(stored(env), before);
});

test('a named revision missing from the read-only store is never reported as an empty slot', async () => {
  const env = await withJapanese();
  const readOnly = { ...env, CARD_LIFETIMES: undefined };
  await env.CARDS.delete(langKeys(env)[0]);
  assert.equal((await call(readOnly, 'GET', '/_api/card/t')).status, 503);
});

for (const path of ['/language', '/save', '/save-large']) {
  test(`${path} accepts only boolean or null snapshot values`, async () => {
    const env = await withMain();
    const { gen } = await liveCard(env.CARDS, 't');
    const ns = env.CARD_LIFETIMES;
    const before = stored(env);
    for (const snapshot of [true, false, null, 'false', 0, {}]) {
      const fields = { handle: 't', gen, check: true, snapshot };
      const literal = literalOf(MAIN);
      const init = path === '/save-large'
        ? { body: literal, headers: { 'x-cards-save': encodeURIComponent(JSON.stringify({
            ...fields, size: literal.length, destBase: 'https://example.com/t/',
          })) } }
        : { body: JSON.stringify(path === '/save' ? { ...fields, markdown: MAIN }
          : { ...fields, kind: 'put', tag: 'ja-JP', markdown: JA }) };
      const result = await ns.get(ns.idFromName('t')).fetch('https://example.com' + path, { method: 'POST', ...init });
      if (snapshot === null || typeof snapshot === 'boolean') {
        assert.equal(result.status, 200);
        const body = await result.json();
        assert.equal(body.checked, true);
        assert.equal(Object.hasOwn(body, 'versions'), snapshot === true);
      } else {
        assert.equal(result.status, 400);
        assert.deepEqual(await result.json(), { error: 'bad_request' });
      }
      assert.deepEqual(stored(env), before);
    }
  });
}

for (const path of ['/save', '/save-large']) {
  test(`${path} rejects a non-array removal list before writing`, async () => {
    const env = await withJapanese();
    const ns = env.CARD_LIFETIMES;
    const before = stored(env);
    const { gen } = await liveCard(env.CARDS, 't');
    const destBase = 'https://example.com/t/';
    for (const removeLanguages of [{}, null, 'ja-JP']) {
      const fields = { handle: 't', gen, destBase, from: null, removeLanguages };
      const literal = literalOf(PLAIN);
      const init = path === '/save'
        ? { body: JSON.stringify({ ...fields, markdown: PLAIN, dests: [] }) }
        : { body: literal, headers: { 'x-cards-save': encodeURIComponent(JSON.stringify({ ...fields, size: literal.length, destKey: 'key' })) } };
      const result = await ns.get(ns.idFromName('t')).fetch('https://example.com' + path, { method: 'POST', ...init });
      assert.equal(result.status, 400);
      assert.deepEqual(await result.json(), { error: 'bad_request' });
      assert.deepEqual(stored(env), before);
    }
  });
}

function refusedRemoval(reply, would_remove, missing, extra) {
  assert.equal(reply.status, 409);
  assert.equal(reply.json.error, 'cards_language_removal_mismatch');
  assert.equal(reply.json.conflict, undefined);
  assert.deepEqual(reply.json.would_remove, would_remove);
  assert.deepEqual(reply.json.missing, missing);
  assert.deepEqual(reply.json.extra, extra);
}

test('omitting locales or making a translation the main language requires explicit removal', async () => {
  const env = await withJapanese();
  const before = stored(env);
  for (const md of [PLAIN, MAIN.replace('lang: en-US', 'lang: ja-JP')]) {
    refusedRemoval(await save(env, md), ['ja-JP'], ['ja-JP'], []);
    assert.deepEqual(stored(env), before);
  }
});

test('the removal set excludes empty slots and kept files, even when nothing would go', async () => {
  const env = await withJapanese();
  const before = stored(env);
  refusedRemoval(await save(env, PLAIN, { remove_languages: ['ja-JP', 'zh-TW'] }), ['ja-JP'], [], ['zh-TW']);
  refusedRemoval(await save(env, MAIN, { remove_languages: ['JA_jp'] }), [], [], ['ja-JP']);
  assert.deepEqual(stored(env), before);
});

test('partial and swapped sets fail, then the exact normalized set deletes both files', async () => {
  const env = await withJapanese();
  assert.equal((await saveLang(env, 'zh-TW', JA.replace('ja-JP', 'zh-TW'))).status, 200);
  const before = stored(env);
  const both = ['ja-JP', 'zh-TW'];
  refusedRemoval(await save(env, PLAIN, { remove_languages: ['JA_jp'] }), both, ['zh-TW'], []);
  refusedRemoval(await save(env, PLAIN, { remove_languages: ['ja-JP', 'fr'] }), both, ['zh-TW'], ['fr']);
  assert.deepEqual(stored(env), before);
  const saved = await save(env, PLAIN, { remove_languages: ['zh_tw', 'JA-jp', 'ja-JP'] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.languages_removed, both);
  assert.deepEqual(langKeys(env), []);
  assert.deepEqual((await call(env, 'GET', '/_api/card/t')).json.languages, {});
});

test('dry runs report stored bases for main and language saves, including removal mismatches', async () => {
  const env = await withJapanese();
  const { version, languages } = await mainRead(env);
  const before = stored(env);
  const versions = { main: version, languages };
  const draft = PLAIN.replace('Illustrator.', 'Painter.');
  const dry = await save(env, draft, { dry_run: true });
  assert.deepEqual(dry.json.versions, versions);
  assert.deepEqual(dry.json.languages_removed, ['ja-JP']);
  const mismatch = await save(env, draft, { dry_run: true, remove_languages: [] });
  assert.equal(mismatch.status, 409);
  assert.deepEqual(mismatch.json.versions, versions);
  const edit = JA.replace(/^title:.*$/m, 'title: Edited');
  const check = await saveLang(env, 'ja-JP', edit, { dry_run: true, base_version: languages['ja-JP'] });
  assert.deepEqual(check.json.versions, versions);
  assert.deepEqual(stored(env), before);
  assert.equal((await saveLang(env, 'ja-JP', edit, { base_version: check.json.versions.languages['ja-JP'] })).status, 200);
  assert.equal((await save(env, MAIN, { base_version: dry.json.versions.main })).status, 200);
});

test('dry runs distinguish empty language slots and an absent main file', async () => {
  const env = envWith();
  const first = await save(env, MAIN, { create: true, dry_run: true });
  assert.deepEqual(first.json.versions, { main: null, languages: {} });
  const main = await save(env, MAIN, { create: true });
  const dry = await saveLang(env, 'ja-JP', JA, { create: true, dry_run: true });
  assert.deepEqual(dry.json.versions, { main: main.json.version, languages: { 'ja-JP': null, 'zh-TW': null } });
});

async function raceMainSave(path, markdown, dry_run = false) {
  const env = await withMain();
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  assert.equal(main.languages['ja-JP'], null);
  const ns = env.CARD_LIFETIMES;
  const get = ns.get.bind(ns);
  const turns = [];
  let after;
  ns.get = (id) => ({
    async fetch(url, init) {
      const result = await get(id).fetch(url, init);
      if (new URL(url).pathname !== path) return result;
      const fields = path === '/save' ? JSON.parse(init.body) : JSON.parse(decodeURIComponent(init.headers['x-cards-save']));
      turns.push(fields.check ? 'check' : 'commit');
      if (fields.check) {
        assert.equal(result.status, 200);
        assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
        after = stored(env);
      }
      return result;
    },
  });
  const reply = await save(env, markdown, { base_version: main.version, dry_run });
  if (dry_run) {
    assert.deepEqual(turns, ['check']);
    assert.equal(reply.status, 200);
    assert.equal(reply.json.languages_removed, undefined);
    assert.deepEqual(reply.json.versions, { main: main.version, languages: main.languages });
    assert.deepEqual(stored(env), after);
    assert.equal((await mainRead(env)).languages['ja-JP'], await cardVersion(JA));
    return;
  }
  assert.deepEqual(turns, ['check', 'commit']);
  refusedRemoval(reply, ['ja-JP'], ['ja-JP'], []);
  assert.deepEqual(stored(env), after);
  assert.equal((await call(env, 'GET', '/_api/card/t')).json.version, main.version);
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.markdown, JA);
}

test('a streamed dry run reports the snapshot before a concurrent first save', () => {
  const tiles = '- [ ] %% cardtile: text %% Example\n'.repeat(ON_DEMAND_TILES + 1);
  return raceMainSave('/save-large', PLAIN.replace('## grid\n', '## grid\n' + tiles), true);
});

test('a language created after the main save check survives the final queued write', () => raceMainSave('/save', PLAIN));

test('a language created after streamed admission survives the queued write', () => {
  const tiles = '- [ ] %% cardtile: text %% Example\n'.repeat(ON_DEMAND_TILES + 1);
  return raceMainSave('/save-large', PLAIN.replace('## grid\n', '## grid\n' + tiles));
});

test('a dry run checks an explicit removal set against the same files as a real save', async () => {
  const env = await withJapanese();
  const before = stored(env);
  for (const [markdown, remove_languages] of [[PLAIN, ['zh-TW']], [PLAIN, []], [MAIN, ['ja-JP']]]) {
    const dry = await save(env, markdown, { dry_run: true, remove_languages });
    const real = await save(env, markdown, { remove_languages });
    assert.equal(dry.json.valid, false);
    assert.equal(dry.json.dry_run, true);
    assert.equal(real.status, 409);
    refusedRemoval(dry, real.json.would_remove, real.json.missing, real.json.extra);
    if (real.json.would_remove.length) assert.deepEqual(dry.json.languages_removed, real.json.would_remove);
    else assert.equal(Object.hasOwn(dry.json, 'languages_removed'), false);
    assert.deepEqual(stored(env), before);
  }
  const exact = await save(env, PLAIN, { dry_run: true, remove_languages: ['JA_jp'] });
  assert.equal(exact.status, 200);
  assert.equal(exact.json.valid, true);
  assert.deepEqual(exact.json.languages_removed, ['ja-JP']);
  assert.deepEqual(stored(env), before);
});

async function firstContact(t, options) {
  const env = envWith();
  env.CARDS._m.set('card:t:0', MAIN);
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const base_version = await cardVersion(MAIN);
  const attempt = () => save(env, thinCard(PLAIN), { base_version, ...options });
  const retries = [];
  for (const elapsed of [0, 70000, 140000]) {
    now = start + elapsed;
    const reply = await attempt();
    retries.push([reply.status, reply.json.retry_after_seconds]);
  }
  assert.deepEqual(retries, [[409, 60], [409, 1], [409, 1]]);
  assert.equal(await storage.getAlarm(), start + 60000);
  assert.equal(heldState(env).main, MAIN);
  assert.equal(await env.CARD_LIFETIMES.tick('t'), true);
  const settled = stored(env);
  const reply = await attempt();
  assert.deepEqual(stored(env), settled);
  assert.equal(heldState(env).main, MAIN);
  assert.deepEqual(env.CARDS._m, new Map([['card:t:0', MAIN]]));
  assert.deepEqual(env.CARDS.puts, []);
  return reply;
}

test('first-contact dry runs share one settlement window and validate after the alarm', async (t) => {
  const reply = await firstContact(t, { dry_run: true });
  assert.equal(reply.status, 200);
  assert.equal(reply.json.valid, true);
  assert.equal(reply.json.wouldChange, true);
});

test('first-contact named removals reach the refusal after settlement', async (t) => {
  const reply = await firstContact(t, { remove_languages: ['ja-JP'] });
  refusedRemoval(reply, [], [], ['ja-JP']);
});

test('approval by tag removes a language edited after review', async () => {
  const env = await withJapanese();
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  const reviewed = main.languages['ja-JP'];
  const edited = await saveLang(env, 'ja-JP', JA.replace(/^title:.*$/m, 'title: Updated'), { base_version: reviewed });
  assert.equal(edited.status, 200);
  assert.notEqual(edited.json.version, reviewed);
  const path = '/_api/card/t/lang/ja-JP';
  assert.equal((await call(env, 'DELETE', path, null, { 'if-version': reviewed })).status, 409);
  const saved = await save(env, PLAIN, { base_version: main.version, remove_languages: ['ja-JP'] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.languages_removed, ['ja-JP']);
  assert.deepEqual(langKeys(env), []);
  assert.deepEqual(heldState(env).languages, {});
});

test('malformed removal requests never authorize a deletion', async () => {
  const env = await withJapanese();
  const before = stored(env);
  for (const remove_languages of [null, 'ja-JP', {}, ['ja-JP', '*'], ['ja-JP', 1]]) {
    const reply = await save(env, PLAIN, { remove_languages });
    assert.equal(reply.status, 400);
    assert.equal(reply.json.error, 'cards_language_removal_invalid');
  }
  assert.deepEqual(stored(env), before);
});

test('a dry run and an overnamed create leave an empty handle untouched', async () => {
  for (const options of [{ dry_run: true }, { remove_languages: ['ja-JP'] }]) {
    const env = envWith();
    const before = stored(env);
    const reply = await save(env, PLAIN, { create: true, ...options });
    if (options.dry_run) assert.equal(reply.status, 200);
    else refusedRemoval(reply, [], [], ['ja-JP']);
    assert.deepEqual(stored(env), before);
    assert.equal(env.CARD_LIFETIMES.storageOf('t')._alarm, null);
  }
});

test('a main tag refusal directs edits to a versioned merge', async () => {
  const env = await withMain();
  const reply = await saveLang(env, 'en-US', JA.replace('ja-JP', 'en-US'));
  assert.equal(reply.json.error, 'cards_language_is_main');
  assert.match(reply.json.why, /merge.*version/);
});

test('a stale version still conflicts first and a dry run reports the live files without writing', async () => {
  const env = await withJapanese();
  const before = stored(env);
  const stale = await save(env, PLAIN, { base_version: 'v1:0000000000000000' });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.conflict, true);
  assert.equal(stale.json.current, await cardVersion(MAIN));
  const dry = await save(env, PLAIN, { dry_run: true });
  assert.equal(dry.status, 200);
  assert.deepEqual(dry.json.languages_removed, ['ja-JP']);
  assert.match(dry.json.message, /permanent/i);
  assert.deepEqual(stored(env), before);
});

test('a confirmed removal deletes both copies in the same save', async () => {
  const env = await withJapanese();
  const dropped = await save(env, MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [en-US, zh-TW]'), { remove_languages: ['ja-JP'] });
  assert.equal(dropped.status, 200);
  assert.deepEqual(dropped.json.languages_removed, ['ja-JP']);
  assert.deepEqual(langKeys(env), []);
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  assert.deepEqual([...store.keys()].filter((k) => k.includes('@')), [], 'the object holds none of it');
  // listing it again does not bring it back
  await save(env, MAIN);
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.error, 'cards_language_missing');
  // CONTROL: a save that keeps the language keeps its file, and says nothing about removal
  await saveLang(env, 'ja-JP', JA);
  const kept = await save(env, MAIN.replace('Illustrator.', 'Illustrator and printer.'));
  assert.equal(kept.json.languages_removed, undefined);
  assert.equal(langKeys(env).length, 1);
  // a dry run says what a save would remove, and removes nothing
  const dry = await save(env, PLAIN, { dry_run: true });
  assert.deepEqual(dry.json.languages_removed, ['ja-JP']);
  assert.equal(langKeys(env).length, 1);
});

test('🔴 deleting the Card removes every language file, from KV and from the object', async () => {
  const env = await withJapanese();
  await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW'));
  assert.equal(langKeys(env).length, 2);
  const del = await call(env, 'DELETE', '/_api/card/t');
  assert.equal(del.status, 200);
  assert.equal(del.json.deleted, true);
  assert.deepEqual(langKeys(env), []);
  assert.deepEqual([...env.CARDS._m.keys()].filter((k) => k.startsWith('card:t:')), []);
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  assert.deepEqual([...store.keys()].filter((k) => k.startsWith('card:')), []);
});

test('🔴 a deletion whose KV listing lags still removes the language files the object held', async () => {
  const env = await withJapanese();
  const realList = env.CARDS.list.bind(env.CARDS);
  // the listing has not caught up on any language key (KV list is eventually consistent)
  env.CARDS.list = async (opts) => { const r = await realList(opts); return { ...r, keys: r.keys.filter((k) => !/^card:t:[^:]+:/.test(k.name)) }; };
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.deepEqual(langKeys(env), []);
});

test('🔴 a reused handle is never served a previous owner’s language file', async () => {
  const env = await withJapanese();
  const { gen: first } = await liveCard(env.CARDS, 't');
  const rev = (await mainMetadata(env)).languages['ja-JP'];
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  // a write-through of the ended lifetime that lands AFTER the delete's sweep (KV has no CAS): the
  // previous owner's Japanese file is back in the store under the ended generation's key
  env.CARDS._m.set(`card:t:${first}:ja-JP:${rev}`, JA.replace('イラストレーター。', 'PREVIOUS OWNER'));
  // the next owner makes a Card listing Japanese, and writes no Japanese file
  assert.equal((await save(env, MAIN.replace('Illustrator.', 'NEW OWNER'), { create: true })).status, 200);
  const { gen: second } = await liveCard(env.CARDS, 't');
  assert.notEqual(second, first);
  for (const [path, headers] of [['/t?lang=ja-JP', {}], ['/t', { 'accept-language': 'ja' }], ['/t.md?lang=ja-JP', {}], ['/t?lang=ja-JP', { accept: 'text/markdown' }]]) {
    const v = await visit(env, path, headers);
    assert.equal(v.status, 200, path);
    assert.doesNotMatch(v.body, /PREVIOUS OWNER/, `${path} ${JSON.stringify(headers)}`);
    assert.match(v.body, /NEW OWNER/, `${path}: the new owner’s main file`);
  }
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.error, 'cards_language_missing');
  // and a write admitted in the ended lifetime is refused by the object (it names the old generation)
  const late = await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://card-lifetime.example/language', {
    method: 'POST', body: JSON.stringify({ handle: 't', gen: first, tag: 'ja-JP', kind: 'put', markdown: JA }),
  });
  assert.equal(late.status, 409);
  assert.equal((await late.json()).stale_generation, true);
});

// ── an asset is in use while ANY current file of the Card refers to it (review r1 #1) ──────────────

const NO_PIC = MAIN.replace(' avatar="asset:pic"', '');

test('🔴 review r1 #1: an asset only a language file uses cannot be deleted, on either route (port of asset-only-in-language.mjs)', async () => {
  const env = await withJapanese();
  const saved = await save(env, NO_PIC);
  assert.equal(saved.status, 200);
  const before = await visit(env, '/t?lang=ja-JP');
  assert.ok(before.body.includes('data:image/gif;base64,'), 'the Japanese page shows the picture');
  const plain = await call(env, 'DELETE', '/_api/card/t/asset/pic');
  assert.equal(plain.status, 409, JSON.stringify(plain.json));
  assert.equal(plain.json.referenced, true);
  assert.deepEqual(plain.json.used_by, ['ja-JP']);
  assert.match(plain.json.error, /ja-JP/);
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  const fenced = await call(env, 'DELETE', '/_api/card/t/asset/pic/fenced', null, { 'if-version': main.version });
  assert.equal(fenced.status, 409, JSON.stringify(fenced.json));
  assert.equal(fenced.json.fence, 'if-version');
  assert.deepEqual(fenced.json.used_by, ['ja-JP']);
  const after = await visit(env, '/t?lang=ja-JP');
  assert.ok(after.body.includes('data:image/gif;base64,'), 'the Japanese page still shows it');
  // the main file and a language file both: both are named, the main file first
  await save(env, MAIN);
  assert.deepEqual((await call(env, 'DELETE', '/_api/card/t/asset/pic')).json.used_by, ['main', 'ja-JP']);
  // CONTROL: once no current file refers to it, it goes
  await save(env, NO_PIC);
  assert.equal((await call(env, 'DELETE', '/_api/card/t/lang/ja-JP')).status, 200);
  const gone = await call(env, 'DELETE', '/_api/card/t/asset/pic');
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
});

test('a Card with no language file answers a referenced delete exactly as before (no new field)', async () => {
  const env = await withMain({}, PLAIN);
  const r = await call(env, 'DELETE', '/_api/card/t/asset/pic');
  assert.equal(r.status, 409);
  assert.deepEqual(Object.keys(r.json).sort(), ['error', 'referenced']);
  assert.equal(r.json.error, '"pic" is still used by this card. Remove the reference first, then delete the asset.');
});

test('🔴 the main save’s orphans, and the manifests, count what the language files use', async () => {
  const env = await withJapanese();
  const saved = await save(env, NO_PIC);
  assert.deepEqual(saved.json.orphans, [], 'pic is used by the Japanese file: not an orphan');
  const dry = await save(env, NO_PIC, { dry_run: true });
  assert.deepEqual(dry.json.orphans, []);
  const { json: main } = await call(env, 'GET', '/_api/card/t');
  assert.equal(main.assets.find((a) => a.id === 'pic').referenced, true);
  const { json: ja } = await call(env, 'GET', '/_api/card/t/lang/ja-JP');
  assert.equal(ja.assets.find((a) => a.id === 'pic').referenced, true);
  // a save that removes the only language using it clears the image — while
  // another language file, which does not use it, stays
  assert.equal((await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW').replace(' avatar="asset:pic"', ''))).status, 200);
  const drop = await save(env, NO_PIC.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [en-US, zh-TW]'), { remove_languages: ['ja-JP'] });
  assert.deepEqual(drop.json.languages_removed, ['ja-JP']);
  assert.deepEqual(drop.json.orphans, []);
  assert.deepEqual(drop.json.images_cleared, ['pic']);
});

test('a language file that refers to an asset the Card does not hold is treated as a main save treats one', async () => {
  // a main save stores such a reference (the renderer draws nothing for it) and refuses nothing; a
  // language file gets the same answer, so the two doors never disagree about one Card
  const env = await withJapanese();
  const mainSave = await save(env, MAIN.replace('avatar="asset:pic"', 'avatar="asset:nope"'));
  const langSave = await saveLang(env, 'ja-JP', JA.replace('avatar="asset:pic"', 'avatar="asset:nope"'), { base_version: await cardVersion(JA) });
  assert.equal(mainSave.status, 200);
  assert.equal(langSave.status, mainSave.status);
});

test('a language write-through that fails is retried by the alarm (the object is the truth)', async () => {
  const env = await withJapanese();
  const realPut = env.CARDS.put.bind(env.CARDS);
  env.CARDS.put = async (k, v, o) => { if (/^card:t:[^:]+:zh-TW:/.test(k)) throw new Error('kv down'); return realPut(k, v, o); };
  const r = await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW'));
  assert.equal(r.status, 200);
  assert.equal(r.json.cache, 'pending');
  assert.equal(langKeys(env).filter((k) => k.includes(':zh-TW:')).length, 0);
  env.CARDS.put = realPut;
  await env.CARD_LIFETIMES.alarm('t');
  assert.equal(langKeys(env).filter((k) => k.includes(':zh-TW:')).length, 1);
});

// ── review r2 #3: a read that combines the main file and a language file takes both from one snapshot ──

test('🔴 review r2 #3 — while the main file\'s KV put is pending, every read that combines it with a language file answers the object\'s main file (port of language-full-stale-main.mjs)', async () => {
  const env = await withJapanese();
  const replacement = Buffer.from('replacement asset bytes').toString('base64');
  const bytes = Math.floor(replacement.replace(/=+$/, '').length * 3 / 4);
  const fault = kvFails(env, 'put', /^card:t:[^:]+$/);
  const put = await call(env, 'PUT', '/_api/card/t/asset/pic', { base64: replacement, mime: 'image/gif' });
  assert.equal(put.status, 200);
  assert.equal(fault.hits.length, 1, 'the main put failed: KV still holds the previous main file');
  assert.equal((await liveCard(env.CARDS, 't')).md.includes(replacement), false);
  // /full: the language file with the object's assets lane
  const full = await call(env, 'GET', '/_api/card/t/lang/ja-JP/full');
  assert.equal(full.status, 200);
  assert.ok(full.text.includes(replacement), '/full carries the asset the object holds');
  assert.match(full.text, /イラストレーター/);
  // the language GET's manifest, and the main GET's (a Card with `locales:`), are the object's too
  const lang = await call(env, 'GET', '/_api/card/t/lang/ja-JP');
  assert.deepEqual(lang.json.assets.find((a) => a.id === 'pic'), { id: 'pic', mime: 'image/gif', bytes, referenced: true });
  const main = await call(env, 'GET', '/_api/card/t');
  assert.equal(main.json.version, put.json.version, 'the main GET answers the version the write answered');
  assert.deepEqual(main.json.assets.find((a) => a.id === 'pic'), { id: 'pic', mime: 'image/gif', bytes, referenced: true });
  assert.match(main.json.languages['ja-JP'], /^v1:/);
  // after the alarm, the same answers (KV caught up)
  fault.heal();
  await env.CARD_LIFETIMES.alarm('t');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP/full')).text, full.text);
  assert.deepEqual((await call(env, 'GET', '/_api/card/t')).json, main.json);
});

test('a main GET of a Card with `locales:` that the object does not hold yet answers from KV, every language without a file', async () => {
  const env = envWith();
  // a Card written before the object existed: in KV only, never written through this Worker
  env.CARDS._m.set('card:t:0', MAIN);
  const main = await call(env, 'GET', '/_api/card/t');
  assert.equal(main.status, 200);
  assert.deepEqual(main.json.languages, { 'ja-JP': null, 'zh-TW': null });
  assert.equal(main.json.markdown.includes('Illustrator.'), true);
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.error, 'cards_language_missing');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/en-US')).json.error, 'cards_language_is_main');
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/fr-FR')).json.error, 'cards_language_not_listed');
});

// ── a language file is written and read by the rules every write and read of a Card follows ───────

test('a language file saved while this location’s `gen:` still names a deleted lifetime is saved', async () => {
  const env = await withMain();
  assert.equal((await call(env, 'DELETE', '/_api/card/t')).status, 200);
  assert.equal((await save(env, thinCard(MAIN), { create: true })).status, 200);
  const now = env.CARDS._m.get('gen:t');
  env.CARDS._m.set('gen:t', '0'); // KV may answer the generation from before the DELETE
  const r = await saveLang(env, 'ja-JP', JA);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.commit.gen, now);
});

test('a read the handle’s object does not answer is a failed READ: 503 read_failed, on every language read', async () => {
  const env = await withJapanese();
  const live = env.CARD_LIFETIMES;
  // the object answers every other request, and not the language read
  env.CARD_LIFETIMES = { ...live, get: (id) => ({ fetch: async (url, init) => { if (String(url).endsWith('/language')) throw new Error('gone'); return live.get(id).fetch(url, init); } }) };
  for (const path of ['/_api/card/t', '/_api/card/t/lang/ja-JP', '/_api/card/t/lang/ja-JP/full']) {
    const r = await call(env, 'GET', path);
    assert.equal(r.status, 503, path);
    assert.equal(r.json.error, 'read_failed', path);
  }
  const w = await saveLang(env, 'ja-JP', JA);
  assert.equal(w.json.error, 'write_failed', 'CONTROL: a write still says it was not written');
});

test('with no object bound, a Card that lists languages is still read, from KV, with no language file', async () => {
  const env = await withMain();
  delete env.CARD_LIFETIMES;
  const r = await call(env, 'GET', '/_api/card/t');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.languages, { 'ja-JP': null, 'zh-TW': null });
  assert.equal((await call(env, 'GET', '/_api/card/t/lang/ja-JP')).json.error, 'cards_language_missing');
});

test('a language file is refused for what a main file is refused for: a broken marker, a control character in a link', async () => {
  const env = await withMain();
  const main = await save(env, thinCard(MAIN).replace('card: link w=6 %%', 'card: link\n\tw=6 %%'));
  assert.equal(main.status, 400, 'CONTROL: the main file');
  const r = await saveLang(env, 'ja-JP', JA.replace('card: link w=6 %%', 'card: link\n\tw=6 %%'));
  assert.equal(r.status, 400, r.text);
  assert.equal(r.json.error, main.json.error);
  const ctl = await saveLang(env, 'ja-JP', JA.replace('https://example.com/shop', 'https://example.com/a\u0001b'));
  assert.equal(ctl.status, 422, ctl.text);
  assert.equal(ctl.json.error, 'card_url_control_character');
  const ctlMain = await save(env, thinCard(MAIN).replace('https://example.com/shop', 'https://example.com/a\u0001b'));
  assert.deepEqual([ctl.json.error, ctl.json.character, ctl.json.message], [ctlMain.json.error, ctlMain.json.character, ctlMain.json.message]);
});

test('a language file past the size tier is refused by name; one at the tier is not', async () => {
  const env = await withMain();
  const of = (n) => `## grid\n\n${Array.from({ length: n }, (_, i) => `- [ ] n${i}`).join('\n')}\n`;
  const r = await saveLang(env, 'ja-JP', of(ON_DEMAND_TILES + 1));
  assert.equal(r.status, 413, r.text);
  assert.equal(r.json.error, 'cards_language_too_large');
  assert.equal((await saveLang(env, 'ja-JP', of(ON_DEMAND_TILES))).status, 200, 'CONTROL');
});

test('a main save that lists languages names its own', async () => {
  const env = envWith();
  const r = await save(env, thinCard(MAIN).replace('lang: en-US\n', ''), { create: true });
  assert.equal(r.status, 422, r.text);
  assert.equal(r.json.error, 'cards_locales_no_lang');
  assert.equal((await save(env, thinCard(MAIN).replace('lang: en-US\n', '').replace(/^locales:.*\n/m, ''), { create: true })).status, 200, 'CONTROL: a Card in one language need not');
});
