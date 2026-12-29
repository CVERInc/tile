import assert from 'node:assert/strict';
import test from 'node:test';
import { publishCard } from '../publish.mjs';
import { call, withJapanese, withMain, saveLang, JA, MAIN, PLAIN } from '../serve/languages-harness.mjs';
import * as editor from './editor.mjs';
import * as bridge from './serve.mjs';

test('publishCard requires the caller to name a removal and passes that choice through', async () => {
  const env = await withJapanese();
  const api = (...args) => call(env, ...args);
  const before = await api('GET', '/_api/card/t');
  const refused = await publishCard(api, 't', PLAIN);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.json.would_remove, ['ja-JP']);
  const saved = await publishCard(api, 't', PLAIN, { baseVersion: before.json.version, removeLanguages: ['ja-JP'] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.languages_removed, ['ja-JP']);
});

test('the editor names the files at risk and leaves version conflicts to the conflict display', () => {
  assert.equal(typeof editor.removalMessage, 'function');
  const message = editor.removalMessage({ error: 'cards_language_removal_mismatch', would_remove: ['fr', 'ja-JP'] });
  assert.match(message, /fr, ja-JP/);
  assert.equal(editor.removalMessage({ conflict: true }), null);
});

test('an editor backup includes the stored main file, all live translations and the draft', async () => {
  const env = await withJapanese();
  const second = JA.replace('ja-JP', 'zh-TW');
  assert.equal((await saveLang(env, 'zh-TW', second)).status, 200);
  assert.equal(typeof bridge.readBackup, 'function');
  const backup = await bridge.readBackup((...args) => call(env, ...args), 't');
  const file = editor.backupFile('t', PLAIN, backup);
  assert.equal(file.name, 't.json');
  assert.deepEqual(JSON.parse(await file.blob.text()), {
    main: MAIN, languages: { 'ja-JP': JA, 'zh-TW': second }, draft: PLAIN,
  });
  const empty = await withMain();
  const single = editor.backupFile('t', MAIN, await bridge.readBackup((...args) => call(empty, ...args), 't'));
  assert.equal(single.name, 't.md');
  assert.equal(await single.blob.text(), MAIN);
});

test('an incomplete listing or a changed language file cannot pass as a complete backup', async () => {
  const env = await withJapanese();
  const read = (...args) => call(env, ...args);
  assert.equal(typeof bridge.readBackup, 'function');
  await assert.rejects(bridge.readBackup(async () => ({ status: 200, json: { markdown: MAIN } }), 't'));
  await assert.rejects(bridge.readBackup(async (method, path) => {
    if (path.endsWith('/lang/ja-JP')) {
      assert.equal((await saveLang(env, 'ja-JP', JA.replace('title: ', 'title: New '))).status, 200);
    }
    return read(method, path);
  }, 't'));
});
