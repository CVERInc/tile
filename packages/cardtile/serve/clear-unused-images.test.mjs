import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCard, serializeCard } from '../card-core.js';
import { cardVersion, thinCard } from '../card-save.mjs';
import { renderCardHTML } from './card-worker.mjs';
import { withMain, save, saveLang, heldState, call, GIF, MAIN, within } from './languages-harness.mjs';

const plain = thinCard(MAIN).replace(' avatar="asset:pic"', '');
const tile = (params, body = '') => `- [ ] %% cardtile: ${params} %% ${body}\n`;
const feature = tile('feature img=asset:pic');
const language = (tag, body = feature) => `---\nlang: ${tag}\n---\n\n## grid\n\n${body}`;
const assets = (env) => Object.keys(parseCard(heldState(env).main).assets).sort();
const storeFailure = { error: 'store_failed', why: 'The Cards store failed during this write. Read your Cards again before retrying.' };
const upload = async (env, name, base64 = GIF, mime = 'image/gif') => {
  assert.equal((await call(env, 'PUT', '/_api/cards/t/asset/' + name, { base64, mime })).status, 200);
};

test('a save removes the last use, returns the final version and leaves no stored copy', async () => {
  const env = await withMain();
  const before = heldState(env).main;
  const dry = await save(env, plain, { dry_run: true });
  assert.equal(dry.status, 200);
  assert.equal(heldState(env).main, before);
  const { status, json } = await save(env, plain, { base_version: await cardVersion(before) });
  assert.equal(status, 200);
  assert.deepEqual(assets(env), []);
  assert.deepEqual(json.images_cleared, ['pic']);
  assert.deepEqual(json.images_not_removed, []);
  assert.deepEqual([json.orphans, json.assets_carried], [[], 0]);
  assert.equal(json.version, await cardVersion(heldState(env).main));
  assert.equal(json.bytes, heldState(env).main.length);
  assert.equal(json.commit.serial, env.CARD_LIFETIMES.storageOf('t')._m.get('card:0').serial);
  for (const store of [env.CARDS, env.CARD_LIFETIMES.storageOf('t')]) {
    assert.equal(JSON.stringify([...store._m]).includes(GIF), false);
  }
  assert.equal((await call(env, 'GET', '/_api/cards/t')).json.capabilities.clear_unused_images, true);
});

test('never-placed uploads survive, including a mention in prose and a similarly named PNG', async () => {
  const env = await withMain();
  await upload(env, 'new');
  await upload(env, 'extra');
  await upload(env, 'extra.png');
  await save(env, thinCard(MAIN) + tile('feature img=asset:extra') + tile('text', 'asset:new'));
  const { json } = await save(env, plain);
  assert.deepEqual(assets(env), ['extra.png', 'new']);
  assert.deepEqual(json.images_cleared, ['extra', 'pic']);
});

test('the last language to drop its reference clears the shared image', async () => {
  const env = await withMain();
  const put = (tag, base_version) => saveLang(env, tag, language(tag, base_version ? tile('text', 'x') : feature), { base_version });
  const a = await put('ja-JP'), b = await put('zh-TW');
  assert.equal((await save(env, plain)).status, 200);
  assert.equal((await put('ja-JP', a.json.version)).status, 200);
  assert.deepEqual(assets(env), ['pic']);
  const last = await put('zh-TW', b.json.version);
  assert.equal(last.status, 200);
  assert.deepEqual(assets(env), []);
  assert.deepEqual(last.json.images_cleared, ['pic']);
  assert.equal(last.json.version, await cardVersion(heldState(env).file('zh-TW')));
  assert.equal(env.CARDS._m.get('card:t:0'), heldState(env).main);
});

test('a hidden language still protects its image until a main save removes the file', async () => {
  const env = await withMain();
  const ja = await saveLang(env, 'ja-JP', language('ja-JP'));
  await saveLang(env, 'zh-TW', language('zh-TW'));
  await save(env, plain);
  // A rollback can change the list without changing the map.
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  const meta = store.get('card:0');
  const hidden = heldState(env).main.replace(', zh-TW', '');
  store.set(`card:0:${meta.serial}:0`, hidden);
  meta.version = await cardVersion(hidden);
  const first = await saveLang(env, 'ja-JP', language('ja-JP', tile('text', 'x')), { base_version: ja.json.version });
  assert.equal(first.status, 200);
  assert.deepEqual(assets(env), ['pic']);
  const last = await save(env, thinCard(hidden), { remove_languages: ['zh-TW'] });
  assert.deepEqual(last.json.images_cleared, ['pic']);
  assert.deepEqual(assets(env), []);
});

for (const [name, md] of [
  ['profile', plain + tile('profile avatar=" asset: pic "')],
  ['feature', plain + feature],
  ['link icon', plain + tile('link iconimg="asset: pic"', '[x](https://example.com)')],
  ['video poster', plain + tile('video yt=abcdefghijk poster=asset:pic')],
  ['slide list', plain + tile('slides images="asset:missing, asset: pic"')],
  ['legacy slides', plain + tile('embed kind=slider images=asset:pic').replace('cardtile:', 'card:')],
  ['legacy bubble background', plain + tile('embed kind=bubbles images=https://example.com/a.png bg=asset:pic').replace('cardtile:', 'card:')],
  ['bubble background', plain + tile('slides kind=bubbles images=https://example.com/a.png bg="asset: pic"')],
  ['backdrop', plain.replace('title:', "backdrop: 'asset: pic'\ntitle:")],
  ['later section', plain + '\n## More\n' + feature],
  ['back', plain + '\n## back: details\n' + feature],
  ['legacy drawer', plain + '\n## drawer: details\n' + feature],
]) test(`renderer reference survives a move and clears on removal: ${name}`, async () => {
  const env = await withMain();
  const moved = await save(env, md);
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual(assets(env), ['pic']);
  assert.ok(renderCardHTML(heldState(env).main).includes('data:image/gif;base64,' + GIF), name);
  const removed = await save(env, plain);
  assert.deepEqual(assets(env), []);
  assert.deepEqual(removed.json.images_cleared, ['pic']);
});

test('the implicit avatar raster is kept until its last use too', async () => {
  const env = await withMain();
  await upload(env, 'pic.png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'image/png');
  await save(env, MAIN.replace('asset:pic', 'asset: pic'));
  assert.deepEqual(assets(env), ['pic', 'pic.png']);
  assert.deepEqual((await save(env, plain)).json.images_cleared, ['pic', 'pic.png']);
  assert.deepEqual(assets(env), []);
});

for (const failAt of [1, 2]) test(failAt === 1 ? 'failed content commit leaves every image alone' : 'failed clearing keeps the successful content and reports names without retrying', async () => {
  const env = await withMain();
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const put = storage.put.bind(storage);
  const old = heldState(env).main;
  const attempts = [];
  storage.put = async (key, value) => {
    if (/^card:0:\d+:0$/.test(key)) {
      attempts.push([thinCard(heldState(env).main), Object.keys(parseCard(value).assets)]);
      if (attempts.length === failAt) throw new Error('write failed');
    }
    return put(key, value);
  };
  const saved = await save(env, plain);
  assert.deepEqual(assets(env), ['pic']);
  assert.deepEqual(attempts[0], [thinCard(old), ['pic']]);
  if (failAt === 1) {
    assert.equal(saved.status, 500);
    assert.deepEqual(saved.json, storeFailure);
    assert.equal(heldState(env).main, old);
    assert.equal(attempts.length, 1);
    storage.put = put;
    assert.deepEqual((await save(env, plain)).json.images_cleared, ['pic']);
  } else {
    assert.equal(saved.status, 200);
    assert.deepEqual(attempts[1], [plain, []]);
    assert.deepEqual(saved.json.images_not_removed, ['pic']);
    assert.deepEqual(saved.json.images_cleared, []);
    assert.equal(saved.json.version, await cardVersion(heldState(env).main));
    assert.deepEqual((await save(env, plain)).json.images_cleared, []);
    assert.deepEqual(assets(env), ['pic']);
  }
});

test('a failed mixed rewrite keeps all bytes and reports only the dropped references', async () => {
  const env = await withMain();
  await upload(env, 'keep');
  await upload(env, 'two');
  await upload(env, 'staged');
  const after = plain + tile('feature img=asset:keep');
  assert.equal((await save(env, after + feature + tile('feature img=asset:two'))).status, 200);
  const before = parseCard(heldState(env).main).assets;
  const store = env.CARD_LIFETIMES.storageOf('t');
  const put = store.put.bind(store);
  const writes = [];
  store.put = async (key, value) => {
    if (/^card:0:\d+:0$/.test(key)) {
      writes.push(Object.keys(parseCard(value).assets).sort());
      if (writes.length === 2) throw new Error('rewrite failed');
    }
    return put(key, value);
  };
  const saved = await save(env, after);
  assert.equal(saved.status, 200);
  assert.deepEqual(writes, [['keep', 'pic', 'staged', 'two'], ['keep', 'staged']]);
  assert.deepEqual(saved.json.images_not_removed, ['pic', 'two']);
  assert.deepEqual(saved.json.images_cleared, []);
  const expected = serializeCard({ ...parseCard(after), assets: before });
  assert.equal(heldState(env).main, expected);
  assert.equal(env.CARDS._m.get('card:t:0'), expected);
  assert.equal(saved.json.version, await cardVersion(expected));
});

test('a language PUT still succeeds when cleanup cannot verify a failed image write', async () => {
  const env = await withMain();
  const ja = await saveLang(env, 'ja-JP', language('ja-JP'));
  await save(env, plain);
  const before = heldState(env).main;
  const store = env.CARD_LIFETIMES.storageOf('t');
  const put = store.put.bind(store), get = store.get.bind(store);
  let fault = 'write';
  store.put = async (key, value) => {
    if (fault === 'write' && key === 'card:0') {
      fault = 'verify';
      throw new Error('image write failed');
    }
    return put(key, value);
  };
  store.get = async (key) => {
    if (fault === 'verify' && key === 'card:0') {
      fault = 'done';
      throw new Error('verification failed');
    }
    return get(key);
  };
  const next = language('ja-JP', tile('text', 'changed'));
  const saved = await saveLang(env, 'ja-JP', next, { base_version: ja.json.version });
  assert.equal(fault, 'done');
  assert.equal(heldState(env).file('ja-JP'), serializeCard(parseCard(next)));
  assert.equal(saved.status, 200);
  assert.equal(saved.json.image_cleanup_skipped, true);
  assert.deepEqual([saved.json.images_cleared, saved.json.images_not_removed], [[], []]);
  assert.equal(saved.json.version, await cardVersion(heldState(env).file('ja-JP')));
  assert.equal(heldState(env).main, before);
  assert.equal(env.CARDS._m.get('card:t:0'), before);
  assert.deepEqual(env.CARDS._meta.get('card:t:0').languages, heldState(env).languages);
});

test('a language write between main admission and commit protects its new reference', async () => {
  const env = await withMain();
  const ns = env.CARD_LIFETIMES, get = ns.get;
  const ready = Promise.withResolvers(), resume = Promise.withResolvers();
  ns.get = (id) => ({ async fetch(url, init) {
    if (url.endsWith('/save') && !JSON.parse(init.body).check) {
      ready.resolve();
      await resume.promise;
    }
    return get(id).fetch(url, init);
  } });
  const pending = save(env, plain, { base_version: await cardVersion(heldState(env).main) });
  await within(ready.promise, 'main admission');
  const ja = await saveLang(env, 'ja-JP', language('ja-JP'));
  resume.resolve();
  const main = await pending;
  assert.deepEqual([ja.status, main.status, assets(env)], [200, 200, ['pic']]);
  assert.deepEqual(main.json.images_cleared, []);
  const last = await saveLang(env, 'ja-JP', language('ja-JP', tile('text', 'x')), { base_version: ja.json.version });
  assert.deepEqual(last.json.images_cleared, ['pic']);
});

for (const broken of [undefined, 'not a stored file']) test(`unreadable language skips all clearing (${broken ? 'malformed' : 'missing'})`, async () => {
  const env = await withMain();
  await saveLang(env, 'ja-JP', language('ja-JP', tile('text', 'x')));
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  const key = `card:0@ja-JP@${heldState(env).languages['ja-JP']}:1:0`;
  assert.ok(store.has(key));
  store.set(key, broken);
  const result = await save(env, plain);
  assert.equal(result.status, 200);
  assert.equal(result.json.image_cleanup_skipped, true);
  assert.deepEqual(result.json.images_cleared, []);
  assert.deepEqual(assets(env), ['pic']);
});

test('streamed saves clear only the removed image and preserve the rest byte for byte', async () => {
  const env = await withMain();
  await upload(env, 'keep');
  const large = plain + feature.repeat(5001);
  assert.equal((await save(env, large)).status, 200);
  const after = large.replaceAll('asset:pic', 'asset:keep');
  const expected = parseCard(heldState(env).main);
  delete expected.assets.pic;
  const result = await save(env, after);
  assert.deepEqual(result.json.images_cleared, ['pic']);
  assert.equal(heldState(env).main, serializeCard({ ...parseCard(after), assets: expected.assets }));
});

test('saving the main file never lists every language body into memory', async () => {
  const env = await withMain();
  await saveLang(env, 'ja-JP', language('ja-JP'));
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const list = storage.list.bind(storage);
  const scopes = [];
  storage.list = async (options) => {
    scopes.push(options.prefix);
    return list(options);
  };
  assert.equal((await save(env, plain)).status, 200);
  assert.deepEqual(scopes, ['card:0:']);
});

test('a missing previous main chunk refuses the save and signals skipped clearing', async () => {
  const env = await withMain();
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  const key = `card:0:${store.get('card:0').serial}:0`;
  assert.equal(store.delete(key), true);
  const old = env.CARDS._m.get('card:t:0');
  const result = await save(env, plain);
  assert.equal(result.status, 500);
  assert.deepEqual(result.json, { ...storeFailure, image_cleanup_skipped: true });
  assert.equal(env.CARDS._m.get('card:t:0'), old);
});

test('a failed language commit does not clear anything, a failed image write reports the batch', async () => {
  const env = await withMain();
  await upload(env, 'two');
  const ja = await saveLang(env, 'ja-JP', language('ja-JP', feature + tile('feature img=asset:two')));
  await save(env, plain);
  const write = () => saveLang(env, 'ja-JP', language('ja-JP', tile('text', 'x')), { base_version: ja.json.version });
  const store = env.CARD_LIFETIMES.storageOf('t');
  const put = store.put.bind(store);
  let fail = 'languages:0';
  store.put = (key, value) => {
    if (key === fail) throw new Error('storage error');
    return put(key, value);
  };
  assert.equal((await write()).status, 500);
  assert.deepEqual(assets(env), ['pic', 'two']);
  fail = 'card:0';
  const saved = await write();
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.images_not_removed, ['pic', 'two']);
  assert.deepEqual(saved.json.images_cleared, []);
  assert.equal(saved.json.version, await cardVersion(heldState(env).file('ja-JP')));
  assert.deepEqual(assets(env), ['pic', 'two']);
});

test('clearing preserves empty section formatting and the exact stored main version', async () => {
  const env = await withMain();
  const md = plain + '\n## More\n';
  const saved = await save(env, md);
  assert.deepEqual(saved.json.images_cleared, ['pic']);
  assert.equal(heldState(env).main, thinCard(md));
  assert.equal(saved.json.version, await cardVersion(thinCard(md)));
});

test('a language marker split across storage chunks still protects the shared image', async () => {
  const env = await withMain();
  const before = language('ja-JP', tile('text', 'x') + tile('feature img="asset: pic"'));
  const padding = 256 * 1024 - before.indexOf('asset:') - 3;
  const md = before.replace('%% x', '%% ' + 'x'.repeat(padding + 1));
  assert.equal((await saveLang(env, 'ja-JP', md)).status, 200);
  assert.equal(heldState(env).file('ja-JP').indexOf('asset:'), 256 * 1024 - 3);
  assert.deepEqual((await save(env, plain)).json.images_cleared, []);
  assert.deepEqual(assets(env), ['pic']);
  const base_version = await cardVersion(heldState(env).file('ja-JP'));
  const check = (draft) => saveLang(env, 'ja-JP', draft, { base_version, dry_run: true });
  assert.equal((await check(md)).json.wouldChange, false);
  assert.equal((await check(md.replace('%% x', '%% y'))).json.wouldChange, true);
  assert.equal((await check(md + tile('text', 'extra'))).json.wouldChange, true);
  const last = await saveLang(env, 'ja-JP', language('ja-JP', tile('text', 'changed')), { base_version });
  assert.deepEqual(last.json.images_cleared, ['pic']);
  assert.deepEqual(assets(env), []);
});

test('a damaged stored marker cannot nominate or release an image', async () => {
  const env = await withMain();
  await saveLang(env, 'ja-JP', language('ja-JP'));
  const store = env.CARD_LIFETIMES.storageOf('t')._m;
  const key = `card:0@ja-JP@${heldState(env).languages['ja-JP']}:1:0`;
  store.set(key, store.get(key).replace('pic %%', 'pic'));
  const result = await save(env, plain);
  assert.equal(result.json.image_cleanup_skipped, true);
  assert.deepEqual(assets(env), ['pic']);
});

const budget = 6 * 1024 * 1024;
const titled = plain.replace('Aster', '中文');
function padded(md, bytes) {
  const size = bytes - Buffer.byteLength(md + tile('text', ''));
  return md + tile('text', 'x'.repeat(size));
}

for (const delta of [-1, 0, 1]) {
  const skip = delta > 0;
  test(`CJK main save at cleanup limit ${delta >= 0 ? '+' : ''}${delta} bytes including carried images`, async () => {
    const env = await withMain();
    const lane = MAIN.slice(thinCard(MAIN).length);
    const draft = padded(titled, budget + delta - Buffer.byteLength(lane));
    const saved = await save(env, draft);
    assert.equal(saved.status, 200);
    assert.equal(saved.json.image_cleanup_skipped, skip || undefined);
    assert.deepEqual([saved.json.images_cleared, saved.json.images_not_removed], [skip ? [] : ['pic'], []]);
    const expected = await cardVersion(draft + (skip ? lane : ''));
    assert.equal(await cardVersion(heldState(env).main), expected);
    assert.equal(await cardVersion(env.CARDS._m.get('card:t:0')), expected);
    assert.equal(saved.json.version, expected);
    if (skip) {
      // Neither shrinking the main file nor another small save retries the removal.
      assert.equal((await save(env, plain)).json.image_cleanup_skipped, true);
      assert.deepEqual((await save(env, plain)).json.images_cleared, []);
      assert.deepEqual(assets(env), ['pic']);
      await save(env, thinCard(MAIN));
      assert.deepEqual((await save(env, plain)).json.images_cleared, ['pic']);
    }
  });

  test(`CJK language PUT without final newline at stored limit ${delta >= 0 ? '+' : ''}${delta} bytes`, async () => {
    const env = await withMain();
    const ja = await saveLang(env, 'ja-JP', language('ja-JP'));
    assert.equal((await save(env, titled)).status, 200);
    const next = padded(language('ja-JP', '').replace('lang:', 'title: 中文\nlang:'), budget + delta);
    const saved = await saveLang(env, 'ja-JP', next.slice(0, -1), { base_version: ja.json.version });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.image_cleanup_skipped, skip || undefined);
    assert.deepEqual([saved.json.images_cleared, saved.json.images_not_removed], [skip ? [] : ['pic'], []]);
    assert.deepEqual(assets(env), skip ? ['pic'] : []);
    assert.equal(await cardVersion(heldState(env).file('ja-JP')), await cardVersion(next));
    assert.equal(saved.json.version, await cardVersion(next));
    assert.equal(env.CARDS._m.get('card:t:0'), heldState(env).main);
  });
}

test('a small language PUT skips cleanup when the shared main is too large', async () => {
  const env = await withMain();
  const ja = await saveLang(env, 'ja-JP', language('ja-JP'));
  assert.equal((await save(env, padded(titled, budget))).status, 200);
  const next = language('ja-JP', tile('text', 'changed'));
  const saved = await saveLang(env, 'ja-JP', next.trimEnd(), { base_version: ja.json.version });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.image_cleanup_skipped, true);
  assert.equal(heldState(env).file('ja-JP'), next);
  assert.deepEqual(assets(env), ['pic']);
});

test('a large held language prevents removal even on a small main save', async () => {
  const env = await withMain();
  assert.equal((await saveLang(env, 'ja-JP', padded(language('ja-JP', ''), budget + 1))).status, 200);
  const saved = await save(env, titled);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.image_cleanup_skipped, true);
  assert.deepEqual(assets(env), ['pic']);
  assert.equal(thinCard(heldState(env).main), titled);
});

for (const kind of ['main', 'language']) test(`${kind} save survives failed sweep and verification after the image record switched`, async () => {
  const env = await withMain();
  const ja = kind === 'language' && await saveLang(env, 'ja-JP', language('ja-JP'));
  if (ja) await save(env, plain);
  const store = env.CARD_LIFETIMES.storageOf('t');
  const get = store.get.bind(store), list = store.list.bind(store);
  const serial = store._m.get('card:0').serial + (ja ? 1 : 2);
  let fault = 'sweep';
  store.list = async (options) => {
    if (fault === 'sweep' && options.prefix === 'card:0:' && store._m.get('card:0').serial === serial) {
      fault = 'verify';
      throw new Error('sweep failed');
    }
    return list(options);
  };
  store.get = async (key) => {
    if (fault === 'verify' && key === 'card:0') {
      fault = 'done';
      throw new Error('verification failed');
    }
    return get(key);
  };
  const next = language('ja-JP', tile('text', 'changed'));
  const saved = ja ? await saveLang(env, 'ja-JP', next, { base_version: ja.json.version }) : await save(env, plain);
  assert.equal(fault, 'done');
  assert.equal(heldState(env).main, plain);
  if (ja) assert.equal(heldState(env).file('ja-JP'), next);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.image_cleanup_skipped, true);
  assert.deepEqual([saved.json.images_cleared, saved.json.images_not_removed], [[], []]);
  assert.equal(saved.json.version, await cardVersion(ja ? next : plain));
  assert.equal(env.CARDS._m.get('card:t:0'), plain);
  if (!ja) assert.deepEqual([saved.json.commit.serial, saved.json.assets_carried, saved.json.orphans], [serial, 0, []]);
});

test('failure on the second rewrite chunk leaves the complete mixed first revision', async () => {
  const env = await withMain();
  await upload(env, 'keep');
  const next = padded(plain + tile('feature img=asset:keep'), 300 * 1024);
  const expected = serializeCard({ ...parseCard(next), assets: parseCard(heldState(env).main).assets });
  const store = env.CARD_LIFETIMES.storageOf('t');
  const put = store.put.bind(store);
  const rewrite = store._m.get('card:0').serial + 2;
  store.put = async (key, value) => {
    if (key === `card:0:${rewrite}:1`) throw new Error('second chunk failed');
    return put(key, value);
  };
  const saved = await save(env, next);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.images_not_removed, ['pic']);
  assert.deepEqual(saved.json.images_cleared, []);
  assert.equal(store._m.has(`card:0:${rewrite}:0`), false);
  assert.equal(heldState(env).main, expected);
  assert.equal(env.CARDS._m.get('card:t:0'), expected);
});

test('unreadable main metadata leaves publication pending after a committed rewrite', async () => {
  const env = await withMain();
  const store = env.CARD_LIFETIMES.storageOf('t');
  const get = store.get.bind(store), list = store.list.bind(store);
  const old = heldState(env).main;
  const serial = store._m.get('card:0').serial + 2;
  let unavailable = false;
  store.list = async (options) => {
    if (options.prefix === 'card:0:' && store._m.get('card:0').serial === serial) {
      unavailable = true;
      throw new Error('sweep failed');
    }
    return list(options);
  };
  store.get = async (key) => {
    if (unavailable && key === 'card:0') throw new Error('metadata unavailable');
    return get(key);
  };
  const saved = await save(env, plain);
  assert.equal(heldState(env).main, plain);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.image_cleanup_skipped, true);
  assert.equal(saved.json.cache, 'pending');
  assert.equal(env.CARDS._m.get('card:t:0'), old);
  unavailable = false;
  store.list = list;
  assert.equal(await env.CARD_LIFETIMES.tick('t'), true);
  assert.equal(env.CARDS._m.get('card:t:0'), plain);
});

for (const delta of [0, 1]) test(`held language with a split surrogate at the byte limit +${delta}`, async () => {
  const env = await withMain();
  const head = language('ja-JP', '');
  const prefix = 'x'.repeat(256 * 1024 - (head + tile('text')).length);
  const md = padded(head + tile('text', prefix + '🌍'), budget + delta);
  const saved = await saveLang(env, 'ja-JP', md);
  assert.equal(saved.status, 200);
  assert.equal(heldState(env).file('ja-JP').indexOf('🌍'), 256 * 1024 - 1);
  const main = await save(env, plain);
  assert.equal(main.status, 200);
  assert.equal(main.json.image_cleanup_skipped, delta ? true : undefined);
  assert.deepEqual(assets(env), delta ? ['pic'] : []);
});
