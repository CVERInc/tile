// Saving Cards past the size tier (save-tier.mjs).  run: node --test packages/cardtile/serve/save-tier.test.mjs
//
// Two claims. The way a large file is saved gives exactly what the way a small one is saved gives: the bytes, the
// advice, the diff, the orphans, the links, the refusals. And the largest file Cards allows is saved, twice, with
// 128 MB of old space, which the way a small one is saved cannot do with six times that.
import { languagesOf, localesRefusal } from '../languages.mjs';
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleSave, cardVersion, cardWriteError } from '../card-save.mjs';
import { parseCard, embedsOverCeiling, utf8Length, CARD_MAX_BYTES } from '../card-core.js';
import { cardLinkReport } from './card-destinations.mjs';
import { scanCard } from './size-tier.mjs';
import { assembleLarge, assembleArriving, storedPart, batches, cellsOf, readSave, literalOf, joinText, sendable, pastTier } from './save-tier.mjs';
import { handleApi, cardKey, CardLifetime } from './card-api.mjs';
import { offHeapEnv, sha256Hex } from '../bench/every-number/harness.mjs';

const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const BASE = 'https://card.feelreef.com/t/';
const T = (s) => `- [ ] %% card: text %% ${s}`;
const many = (n, f = (i) => T(`n${i}`)) => Array.from({ length: n }, (_, i) => f(i));

// ── the same answer as the small way ─────────────────────────────────────────────────────────────

const small = (md, stored) => {
  const fieldError = cardWriteError(md);
  if (fieldError) return { fieldError };
  const badLocales = localesRefusal(md);
  if (badLocales) return { badLocales };
  const { md: text, ...rest } = assembleSave(md, stored);
  const bytes = utf8Length(text);
  return { text, units: text.length, bytes, ...rest, links: cardLinkReport(text, { base: BASE }), named: embedsOverCeiling(parseCard(text), bytes), languages: languagesOf(text) };
};
const large = (made) => {
  if (made.fieldError || made.badLocales) return made;
  const { md, ...rest } = made;
  return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(md.bytes), units: md.units, ...rest };
};
const same = (md, stored, what) => assert.deepEqual(large(assembleLarge(md, stored == null ? null : storedPart(stored), { base: BASE })), small(md, stored), what);

const RICH = [
  '---', 'title: Rich', 'backdrop: https://pics.example/back.jpg', '---', 'A line before the lanes, https://prose.example/.', '',
  '## grid', 'lead text that a save drops', '',
  '- [ ] %% card: profile w=6 avatar="asset:pic" back=#about %% hello [mail](mailto:a@example.com)',
  '- [x] a tile with no marker, asset:gone and [a link](https://one.example/a b)',
  '- [ ] %% cardtile: link w=3 icon=nosuch back="#about" %% [Site](https://two.example)',
  '- [ ] %% card: embed kind=slider images="https://pics.example/1.png, asset:pic" %%',
  '- [ ] %% card: embed w=6 %%', '\t```', '\t<p>## not a lane</p>', '\t- [ ] not a tile', '\t```',
  '```', '## a heading inside a fence', '- [ ] a tile inside a fence', '```',
  '- [ ] %% card: social %%', '\t[me](https://social.example/me) icon=alsono', '\t[you](https://social.example/you)',
  '## [English](https://label.example/en)', '', T('second lane'), '- [ ] %% card: feature img=https://pics.example/2.png %%', '\t# A title 😀',
  '## empty', '## empty',
  '## drawer: about | About us', '', '- [ ] %% card: link icon=nope %% [In a back](https://back.example)', T('the back'),
  '## assets', '', `- [ ] %% card: asset id=mine mime=image/gif %% ${GIF}`,
  '## back: about', '', T('a second back of the same name'),
  '## back: none', '',
].join('\n');
const LISTED = RICH.replace('title: Rich', 'title: Rich\nlang: en-US\nlocales: [en-US, ja-JP]');
const STORED = ['## grid', '', T('old'), '- [ ] %% card: link %% [Old](https://old.example)', '## gone', '', T('x'), '## assets', '',
  `- [ ] %% cardtile: asset id=pic mime=image/gif %% ${GIF}`, `- [ ] %% card: asset id=unused mime=image/gif %% ${GIF}`,
  `- [ ] %% card: asset id=pic.png mime=image/png %% ${GIF}`, ''].join('\n');
const SETTINGS = '%% kanban:settings\n```\n{"show-checkboxes":true}\n```\n%%';

test('streamed image bodies follow sorted markers and preserve empty and multiline rows', () => {
  const stored = [
    '## grid', '', T('old'), '', '## assets', '',
    '- [ ] %% cardtile: asset id=2 mime=image/gif %% Ag==',
    '- [ ] %% cardtile: asset id=empty mime=image/gif %%',
    '- [ ] %% cardtile: asset id=10 mime=image/gif %% Cg==',
    '- [ ] %% cardtile: asset id=lines mime=image/gif %%', '\tYWJj', '\tZA==',
    '- [ ] %% cardtile: asset id=a mime=image/gif %% YQ==', '',
  ].join('\n');
  same(`## grid\n\n${T('🌊')}\n\n${SETTINGS}\n`, stored);
});

test('a file past the tier is put together as assembleSave puts it together, whatever is in it', () => {
  const { text, links } = small(RICH, null);
  assert.match(text, /\[mail\]\(mailto:a@example\.com\)/, 'CONTROL: the mail link is kept');
  assert.deepEqual([links.refused, links.destinations.filter((u) => u.startsWith('mailto:'))], [[], []], 'CONTROL: and is neither refused nor a page Web Risk is asked about');
  assert.deepEqual(small(LISTED, null).languages, { listed: ['en-US', 'ja-JP'], main: 'en-US', files: ['ja-JP'] }, 'CONTROL: a file that lists languages');
  const shapes = {
    rich: RICH, crlf: RICH.replace(/\n/g, '\r\n'), cr: RICH.replace(/\n/g, '\r'),
    settings: `${RICH}\n${SETTINGS}\n`, archive: `${RICH}\n***\n\n## Archive\n\n- [ ] put away\n`,
    'archive, then settings': `${RICH}\n***\n\n## Archive\n\n- [ ] put away\n\n${SETTINGS}\n`,
    'settings in the frontmatter': `---\n${SETTINGS}\n---\n## grid\n- [ ] x\n`,
    'frontmatter closed inside a tile': '---\ntitle: T\n## grid\n- [ ] x\n---\n## grid\n- [ ] y\n',
    'several languages': LISTED, 'several languages, crlf': LISTED.replace(/\n/g, '\r\n'), 'several languages, cr': LISTED.replace(/\n/g, '\r'),
    'a language that is no tag': RICH.replace('title: Rich', 'title: Rich\nlang: en-US\nlocales: [en-US, *]'),
    'no lanes': 'only words', 'one empty lane': '## grid\n', 'only backs': '## back: a\n- [ ] x\n',
    'a script link': '## grid\n- [ ] %% card: link %% [x](javascript:alert(1))\n',
    'odd names': `## constructor\n- [ ] x\n## back: __proto__\n- [ ] y\n## grid\n${T('asset:__proto__')}\n`,
    'no last newline': `## grid\n${T('a')}`, 'a mark at the start of a tile': `## grid\n- [ ] \ufeffx\n${T('\ufeff')}\n`,
    'a marker over two lines': '## grid\n- [ ] %% card: text\n\tw=2 %% x\n', 'one in the assets lane': '## assets\n- [ ] %% card: asset\n\tid=a %% x\n',
  };
  for (const [what, md] of Object.entries(shapes)) for (const stored of [null, STORED, RICH]) same(md, stored, what);
  // past the tier for real: lanes longer than one batch, a tile longer than one, and both sides of a batch's edge
  const long = [...many(2500, (i) => (i % 7 ? T(`n${i} é…😀`) : `- [ ] %% card: link back=#about %% [L${i}](https://l${i % 50}.example/)`)),
    T('x'.repeat(3 << 20)), ...many(1000)];
  const big = RICH.replace('## empty\n', () => `## long [lane](https://lane.example/)\n\n${long.join('\n')}\n## empty\n`)
    .replace('## back: none', () => `## back: many\n\n${many(2100, (i) => `- [ ] [b${i}](https://b${i % 9}.example/)`).join('\n')}\n## back: none`);
  assert.equal(pastTier(big), true, 'CONTROL: this one is past the tier');
  for (const [a, b] of [[big, null], [big, STORED], [big, big], [RICH, big]]) same(a, b, 'long');
});

test('a batch is whole tiles, at most a window of them, and every tile it was cut for is read', () => {
  const md = `## grid\n${many(2500).join('\n')}\n${many(40, () => T('y'.repeat(100_000))).join('\n')}\n`;
  const idx = scanCard(md);
  const cut = [...batches(md, idx, idx.lanes[0])];
  assert.deepEqual(cut.slice(0, 2).map((b) => b.count), [1000, 1000]);
  assert.ok(cut.every((b) => b.count <= 1000 && b.text.length <= (1 << 20) + '## grid\n'.length), JSON.stringify(cut.map((b) => [b.count, b.text.length])));
  assert.equal(cut.flatMap(cellsOf).length, 2540);
  assert.throws(() => cellsOf({ ...cut[0], count: 1001 }), /1001 tiles read as 1000/, 'a tile the index saw and the parser did not is never dropped in silence');
});

test('...and on files made of lines in any order', () => {
  let seed = 1;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const LINES = ['', ' ', '## grid', '## b [x](https://x.example)', '## back: a', '## drawer: B c | T', '## assets', '***', '---', '```', '~~~',
    '- [ ] plain', '- [x] asset:pic', T('t'), '\tmore', '    four', '- [ ] %% card: link back=#b-c icon=no %% [l](https://l.example)',
    '- [ ] %% cardtile: embed kind=slider images=https://i.example/a.png %%', '- [ ] %% card: embed %% <b>', '- [ ] %% card: profile %% me',
    `- [ ] %% card: asset id=pic mime=image/gif %% ${GIF}`, 'title: x', '%% tugtile:settings', '- [ ]', '- [ ] ^id', '- [ ] %% card: text', '\t%% late', '- [\u2028] x', 'a\rb'];
  const file = () => many(3 + rnd(25), () => LINES[rnd(LINES.length)]).join(rnd(9) ? '\n' : '\r\n') + (rnd(3) ? '\n' : '');
  for (let i = 0; i < 1500; i++) { const [a, b] = [file(), rnd(3) ? file() : null]; same(a, b, JSON.stringify([a, b])); }
});

test('over the ceiling: the same size, and the same embed named', () => {
  const stored = ['## grid', '', T('x'), '## assets', '', `- [ ] %% card: asset id=p mime=image/png %% ${'A'.repeat(20 << 20)}`, ''].join('\n');
  const md = ['## grid', '', T('é'), '- [ ] %% card: embed %% <p>a small one</p>', '## back: b', '', T('y'), `- [ ] %% card: embed %% ${'<p>é</p>'.repeat(800000)}`, ''].join('\n');
  const made = assembleLarge(md, storedPart(stored));
  const want = small(md, stored);
  assert.equal(made.md, null);
  assert.equal(made.bytes, want.bytes);
  assert.deepEqual(made.named, want.named);
  assert.match(made.named[0], /drawer "b" #2/);
});

// ── the request ──────────────────────────────────────────────────────────────────────────────────

test('a file arrives whole however its bytes are cut', async () => {
  const text = `\ufeffa mark first\n## grid\n${T('a "quote" \\ back\\\\slash \t tab é … 中 😀 \ufeff \u0001 \\ud83d end')}\n${T('\u2028 and on')}\n`;
  const plain = literalOf(text);
  // the same text with everything spelled as an escape: a pair is two of them, and must not be cut apart
  const escaped = new TextEncoder().encode([...Array(text.length).keys()].map((i) => `\\u${text.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));
  const want = small(text, null).text;
  assert.match(want, /^\ufeffa.*😀 \ufeff \u0001 \\ud83d end\n/s, 'CONTROL: none of it is dropped by the save itself');
  for (const literal of [plain, escaped]) for (const size of [1, 2, 3, 5, 6, 7, 11, 13, 64, 5000]) {
    const stream = new ReadableStream({ start(c) { for (let a = 0; a < literal.length; a += size) c.enqueue(literal.slice(a, a + size)); c.close(); } });
    assert.equal(large(await assembleArriving(stream, literal.length, null, {})).text, want, `${size} bytes at a time`);
  }
  const made = await assembleArriving(sendable(plain), plain.length, null, {});
  assert.equal(large(made).text, want);
  assert.equal(made.md.bytes.buffer.byteLength, plain.length, 'the result is written where the file arrived, not beside it');
});

test('a file that is not all there is not saved, and one that says more than its size is not either', async () => {
  const plain = literalOf(`## grid\n${many(50).join('\n')}\n`);
  // cut where a line ends: what is left reads as a whole file
  const cut = plain.subarray(0, new TextDecoder().decode(plain).indexOf('- [ ] %% card: text %% n25'));
  assert.equal(large(await assembleArriving(sendable(cut), cut.length, null, {})).diff.cells.after, 25, 'CONTROL: a file by itself');
  await assert.rejects(assembleArriving(sendable(cut), plain.length, null, {}), /arrived as/);
  await assert.rejects(assembleArriving(sendable(plain), cut.length, null, {}), /arrived as/);
});

test('bytes that open nothing do not make a file slow to read: broken UTF-8, and halves of pairs', async () => {
  const took = async (unit) => {
    const literal = new Uint8Array(3 << 20).map((_, i) => unit[i % unit.length]);
    const size = 1024 * unit.length;
    const stream = new ReadableStream({ start(c) { for (let a = 0; a < literal.length; a += size) c.enqueue(literal.subarray(a, a + size)); c.close(); } });
    const at = performance.now();
    const { md } = await assembleArriving(stream, literal.length, null, {});
    assert.equal(new TextDecoder().decode(md.bytes), small(JSON.parse(`"${new TextDecoder().decode(literal)}"`), null).text.toWellFormed());
    return performance.now() - at;
  };
  const bytes = (s) => new TextEncoder().encode(s);
  const plain = await took(bytes('abcdef'));
  for (const [what, unit] of [['continuation bytes', new Uint8Array([0x80])], ['second halves', bytes('\\udc00')], ['first halves', bytes('\\ud83d')]]) {
    const ms = await took(unit);
    assert.ok(ms < 1000 + plain * 10, `${what}: ${ms} ms, plain text ${plain} ms`);
  }
});

test('readSave reads a long body as JSON.parse does', async () => {
  const ask = (body) => readSave(new Request('https://x.example/', { method: 'PUT', body }));
  const few = JSON.stringify(`## grid\n${T('é"\\'.repeat(400000))}\n`);
  const lots = JSON.stringify(`## grid\n${many(60000, (i) => T(`n${i} é😀`)).join('\n')}\n`);
  for (const markdown of [few, lots]) for (const body of [
    `{"markdown":${markdown}}`, `\ufeff { "base_version" : "v1:\\"}{" , "markdown" : ${markdown} , "dry_run" : true }\n`,
    `{"a":{"markdown":"no","b":[1,"]}",{"c":null}]},"markdown":"first","\\u006darkdown":${markdown},"create":false}`,
    `{"markdown":${markdown},"markdown":"last"}`, `{"markdown":${markdown},"markdown":7}`,
    // not JSON, each in its own way: every one of them is the 400 a short body gets
    `{"markdown":${markdown}`, `{"markdown":${markdown},}`, `{"markdown":${markdown}} x`, `{"markdown":${markdown.slice(0, -1)}`,
    `{"markdown":${markdown.slice(0, -1)}\\x"}`, `{"markdown":${markdown.slice(0, -1)}\n"}`, `["markdown",${markdown}]`,
  ]) {
    let want = null;
    try { want = JSON.parse(body.replace(/^\ufeff/, '')); } catch { /* null */ }
    const got = await ask(body);
    if (got && got.literal) { got.markdown = JSON.parse(`"${new TextDecoder().decode(got.literal)}"`); delete got.literal; }
    assert.deepEqual(got, want, body.slice(0, 60));
  }
  assert.ok((await ask(`{"markdown":${lots}}`)).literal, 'past the tier: left as bytes');
  assert.equal((await ask(`{"markdown":${few}}`)).literal, undefined, 'long, but not past the tier: a string, as ever');
  assert.ok((await ask(JSON.stringify({ markdown: `## grid\n${many(5001).join('\n')}` }))).literal, 'past the tier in a short body');
  assert.equal((await ask(JSON.stringify({ markdown: `## grid\n${many(5000).join('\n')}` }))).literal, undefined);
  // by its length alone, too: few tiles, and pictures, are as many bytes to hold as many tiles are
  const oneTile = (units) => `## grid\n${T('x'.repeat(units - 32))}\n`;
  assert.equal(oneTile(4 << 20).length, 4 << 20);
  assert.deepEqual([pastTier(oneTile(4 << 20)), pastTier(oneTile((4 << 20) + 1))], [false, true]);
  assert.ok((await ask(JSON.stringify({ markdown: oneTile((4 << 20) + 1) }))).literal, 'long, of one tile');
});

test('joinText gives back what was cut, or says it cannot', async () => {
  const text = '\ufeffé…😀x'.repeat(5000);
  const cut = (n) => many(Math.ceil(text.length / n), (i) => text.slice(i * n, (i + 1) * n));
  assert.equal(await joinText(cut(6), 10), text);
  assert.equal(await joinText(cut(4), 10), null, 'a pair cut in two is no UTF-8');
});

// ── through the API ──────────────────────────────────────────────────────────────────────────────

const newEnv = async () => {
  const env = offHeapEnv(await sha256Hex('tok'), fs.mkdtempSync(join(os.tmpdir(), 'save-tier-')));
  // the object knows `t` has no card (a lifetime it started)
  await env.CARD_LIFETIMES.storageOf('t').put('life', { gen: '0', hosts: [], pending: {}, cardless: '0' });
  return env;
};
const put = async (env, body, method = 'PUT', path = 't') => {
  const url = new URL(`https://card.feelreef.com/_api/card/${path}`);
  const res = await handleApi(new Request(url, { method, headers: { authorization: 'Bearer tok' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, url);
  return { status: res.status, body: await res.json() };
};
const bodyNow = (env) => env.CARDS.get(cardKey('t', '0'));
const LARGE = ['---', 'title: L', '---', '', '## grid', '', ...many(6000, (i) => T(`n${i} é`)), '- [ ] %% card: link %% [s](https://s.example/)', '## back: b', '', T('back'), ''].join('\n');

test('a large save answers and stores what a small one does, over a small file and over a large one', async () => {
  const env = await newEnv();
  const ops = [];
  const { get } = env.CARD_LIFETIMES;
  env.CARD_LIFETIMES.get = (id) => ({ fetch: (u, init) => { ops.push(new URL(u).pathname); return get(id).fetch(u, init); } });
  let stored = null, base;
  for (const md of [STORED, LARGE, LARGE.replace('n17 ', 'changed 😀 '),
    // the object's pieces of this one would end inside a character, and each opens with a byte-order mark
    LARGE.replace('n18 ', `n18 ${'\ufeff'.repeat(300_000)}`), RICH]) {
    const want = small(md, stored);
    const dry = await put(env, { markdown: md, base_version: base, dry_run: true });
    assert.equal(dry.status, 200, JSON.stringify(dry.body));
    assert.equal(await bodyNow(env), stored, 'a dry run writes nothing');
    const { status, body } = await put(env, { markdown: md, base_version: base });
    assert.equal(status, 200);
    assert.equal(await bodyNow(env), want.text);
    assert.equal(body.version, await cardVersion(want.text));
    for (const [k, v] of Object.entries({ bytes: want.units, created: stored == null, wouldChange: true, diff: want.diff, assets_carried: want.carried, orphans: want.orphans, advice: want.advice })) assert.deepEqual(body[k], v, k);
    assert.deepEqual([dry.body.diff, dry.body.advice, dry.body.orphans, dry.body.wouldChange], [want.diff, want.advice, want.orphans, true]);
    stored = want.text; base = body.version;
    // what the object holds is the same file: /full and the next save both start from it
    assert.equal((await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://o/held', { method: 'POST', body: '{"handle":"t"}' }).then((r) => r.json())).md, stored);
    assert.equal((await put(env, { markdown: md, base_version: base, dry_run: true })).body.wouldChange, false);
  }
  // four calls a turn (a dry run is one, a save is two): the small way until a file past the tier is there or on its
  // way, and again once the small file has replaced it
  assert.deepEqual(ops.filter((op) => op.startsWith('/save')), ['/save', '/save', '/save', '/save',
    ...many(4, () => ['/save-large', '/save-large', '/save-large', '/save-large']).flat().slice(1), '/save'], 'which way each save went');
});

test('a large save notes the size of the file beside it, in bytes; a small one the length of its text, which is never more', async () => {
  const env = await newEnv();
  const noted = [], { put: store } = env.CARDS;
  env.CARDS.put = function (k, v, opts) { if (k === cardKey('t', '0')) noted.push([v instanceof Uint8Array, opts?.metadata]); return store.call(this, k, v, opts); };
  const want = [];
  for (const [markdown, asBytes] of [[LARGE, true], [LARGE.replace('n17 ', 'changed 😀 '), true], [STORED, true], [RICH, false]]) {
    assert.equal((await put(env, { markdown })).status, 200);
    const file = await bodyNow(env);
    want.push([asBytes, { bytes: asBytes ? Buffer.byteLength(file) : file.length }]);
  }
  assert.deepEqual(noted, want);
  assert.notEqual(Buffer.byteLength(LARGE), LARGE.length, 'CONTROL: characters and bytes differ here');
});

test('a long file of few tiles is saved the large way, and so is a short one over it', async () => {
  const env = await newEnv();
  const ops = [];
  const { get } = env.CARD_LIFETIMES;
  env.CARD_LIFETIMES.get = (id) => ({ fetch: (u, init) => { ops.push(new URL(u).pathname); return get(id).fetch(u, init); } });
  const long = `${RICH}\n- [ ] %% card: embed %% ${'<p>é</p>'.repeat(700_000)}\n`;
  let stored = null, base;
  for (const md of [long, STORED, RICH]) {
    const want = small(md, stored);
    const { status, body } = await put(env, { markdown: md, base_version: base });
    assert.equal(status, 200, JSON.stringify(body).slice(0, 300));
    assert.equal(await bodyNow(env), want.text);
    for (const [k, v] of Object.entries({ bytes: want.units, diff: want.diff, assets_carried: want.carried, orphans: want.orphans, advice: want.advice })) assert.deepEqual(body[k], v, k);
    stored = want.text; base = body.version;
  }
  assert.deepEqual(ops.filter((op) => op.startsWith('/save')), ['/save-large', '/save-large', '/save-large', '/save-large', '/save', '/save']);
});

test('a large save is refused for what a small one is refused for, and nothing is written', async () => {
  const env = await newEnv();
  const { body: { version } } = await put(env, { markdown: LARGE });
  const before = await bodyNow(env);
  const refused = async (body, status, has, e = env) => {
    const got = await put(e, body);
    assert.equal(got.status, status, JSON.stringify(got.body).slice(0, 300));
    for (const [k, v] of Object.entries(has)) assert.deepEqual(got.body[k], v, k);
    assert.equal(await bodyNow(env), before);
    return got.body;
  };
  const next = LARGE.replace('n5 ', 'five ');
  await refused({ markdown: next, base_version: 'v1:0000000000000000' }, 409, { conflict: true, current: version });
  await refused({ markdown: next, base_version: 7 }, 400, {});
  await refused({ markdown: next, create: true }, 409, { conflict: true, current: version });
  await refused({ markdown: next.replace('text %% n9 ', 'text\n\tw=2 %% n9 ') }, 400, { error: 'Cards marker fields must not contain a line break.' });
  await refused({ markdown: next.replace('https://s.example/', 'javascript:x') }, 422, { error: 'card_url_scheme', refused: ['javascript:x'] });
  await refused({ markdown: next.replace('https://s.example/', 'https://s.example/\u0001') }, 422, { error: 'card_url_control_character' });
  const links = next.replace('## back', () => `${many(300, (i) => `- [ ] [l](https://l${i}.example/)`).join('\n')}\n## back`);
  await refused({ markdown: links }, 422, { error: 'card_too_many_links', limit: 200, count: 301 }, { ...env, WEB_RISK_API_KEY: 'test-key' });
  await refused({ markdown: `${next}${'x'.repeat(CARD_MAX_BYTES)}` }, 413, {});
  // Web Risk is asked about the links the object found
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => { const q = new URL(u).searchParams; asked.push([q.get('uri'), q.get('key')]); return Response.json({ threat: { threatTypes: ['MALWARE'] } }); };
  try { await refused({ markdown: next }, 422, { error: 'card_url_unsafe', url: 'https://s.example/' }, { ...env, WEB_RISK_API_KEY: 'test-key' }); } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, [['https://s.example/', 'test-key']]);
});

test('a field of the body named like one of ours is nobody\'s: the save is the one asked for', async () => {
  const env = await newEnv();
  for (const literal of ['x', true, { length: 3 }, [45]]) {
    const { status, body } = await put(env, { markdown: RICH, literal });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(await bodyNow(env), small(RICH, null).text);
    assert.equal((await put(env, { literal })).status, 400, 'and it is no file');
  }
});

test('a large save cut on its way to the object, or whose storage fails after the check, leaves the Cards as they were', async () => {
  const env = await newEnv();
  const { body: { version } } = await put(env, { markdown: LARGE });
  const before = await bodyNow(env);
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const keys = () => [...storage._m.keys()].sort();
  const kept = keys();
  const next = { markdown: LARGE.replace('n5 ', 'five '), base_version: version };
  const { get } = env.CARD_LIFETIMES;
  // the save's stream ends early, without an error; the check before it was whole
  env.CARD_LIFETIMES.get = (id) => ({ fetch: async (u, init) => {
    const saving = init.headers && !JSON.parse(decodeURIComponent(init.headers['x-cards-save'])).check;
    if (!saving) return get(id).fetch(u, init);
    const all = new Uint8Array(await new Response(init.body).arrayBuffer());
    return get(id).fetch(u, { ...init, body: sendable(all.subarray(0, new TextDecoder().decode(all).indexOf('- [ ] %% card: text %% n3000'))) });
  } });
  const cut = await put(env, next);
  assert.deepEqual([cut.status, cut.body.error], [500, 'store_failed'], JSON.stringify(cut.body).slice(0, 300));
  assert.deepEqual([await bodyNow(env), keys()], [before, kept]);
  env.CARD_LIFETIMES.get = get;
  const { put: write } = storage;
  for (const at of [/^card:0:2:0$/, /^card:0$/]) {
    storage.put = async (k, v) => { if (at.test(k)) throw new Error('disk full'); return write.call(storage, k, v); };
    const { status, body } = await put(env, next);
    assert.deepEqual([status, body.error], [500, 'store_failed'], String(at));
    assert.deepEqual([await bodyNow(env), keys()], [before, kept], 'no piece of the failed save is left');
  }
  storage.put = write;
  assert.equal((await put(env, next)).status, 200, 'and the same save goes through afterwards');
});

test('the object saves only the links that were checked, if its card changed after the check', async () => {
  const env = await newEnv();
  await put(env, { markdown: LARGE });
  const literal = literalOf(LARGE.replace('n5 ', 'five '));
  const ask = async (fields) => {
    const res = await env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://o/save-large', { method: 'POST', duplex: 'half', body: sendable(literal),
      headers: { 'x-cards-save': encodeURIComponent(JSON.stringify({ handle: 't', gen: '0', size: literal.length, base: null, destBase: BASE, ...fields })) } });
    return { status: res.status, body: await res.json() };
  };
  const { body: checked } = await ask({ check: true, from: null });
  assert.deepEqual([checked.dests, checked.destCount, checked.refused], [['https://s.example/'], 1, []]);
  const other = await ask({ from: 'v1:1111111111111111', destKey: '0'.repeat(64) });
  assert.equal(other.status, 409);
  assert.match(other.body.why, /alters what it links to/);
  assert.equal(await bodyNow(env), small(LARGE, null).text);
  assert.equal((await ask({ from: 'v1:1111111111111111', destKey: checked.destKey })).status, 200, 'the same links: the save stands');
  assert.equal((await ask({ from: checked.version })).status, 400, 'a save that names no set of links is refused');
});

test('the object refuses a large save it cannot read, and does one save at a time', async () => {
  const env = await newEnv();
  const { body: { version } } = await put(env, { markdown: LARGE });
  const before = await bodyNow(env);
  const object = env.CARD_LIFETIMES.get({ name: 't' });
  const ask = (fields, { to = object, body = true, raw, words = 'five ' } = {}) => {
    const literal = literalOf(LARGE.replace('n5 ', words));
    const header = raw ?? encodeURIComponent(JSON.stringify({ handle: 't', gen: '0', size: literal.length, base: version, from: version, destBase: BASE, destKey: '0', ...fields }));
    return to.fetch(new Request('https://o/save-large', { method: 'POST', headers: { 'x-cards-save': header }, ...(body ? { duplex: 'half', body: sendable(literal) } : {}) }));
  };
  for (const [why, ...args] of [['no size', { size: undefined }], ['a size of nothing', { size: 0 }], ['no address', { destBase: '' }],
    ['no lifetime', { gen: null }], ['no body', {}, { body: false }], ['fields that are not JSON', {}, { raw: '%7B' }], ['not even an encoding', {}, { raw: '%' }]]) {
    assert.equal((await ask(...args)).status, 400, why);
  }
  assert.deepEqual(await (await ask({}, { to: new CardLifetime({}, env) })).json(), { error: 'no_storage' });
  assert.equal(await bodyNow(env), before);
  // two saves of the same version at once: one is made, the other is told
  const both = await Promise.all([ask({}), ask({}, { words: 'cinq ' })]);
  assert.deepEqual(both.map((r) => r.status), [200, 409]);
  assert.equal(await bodyNow(env), small(LARGE.replace('n5 ', 'five '), null).text);
  // the lifetime ends while the save is being written
  const storage = env.CARD_LIFETIMES.storageOf('t');
  const { put: write } = storage;
  storage.put = async (k, v) => { await write.call(storage, k, v); if (/^card:0$/.test(k)) await write.call(storage, 'life', { ...(await storage.get('life')), gen: 'next' }); };
  const now = (await both[0].json()).version;
  const late = await ask({ base: now, from: now }, { words: 'fünf ' });
  assert.equal(late.status, 409);
  assert.equal((await late.json()).stale_generation, true);
});

test('admission does not carry a large file: the object answers its version alone, to a save and to nothing else', async () => {
  const env = await newEnv();
  const { body: { version } } = await put(env, { markdown: LARGE });
  const held = (body) => env.CARD_LIFETIMES.get({ name: 't' }).fetch('https://o/held', { method: 'POST', body: JSON.stringify({ handle: 't', ...body }) }).then((r) => r.json());
  const lean = await held({ lean: true });
  assert.deepEqual([lean.held, lean.large, lean.version, 'md' in lean], [true, true, version, false]);
  assert.equal((await held({})).md, await bodyNow(env));
  await put(env, { markdown: `## grid\n${T('x'.repeat(5 << 20))}\n` });
  const long = await held({ lean: true });
  assert.deepEqual([long.large, 'md' in long], [true, false], 'nor a long file of few tiles');
  await put(env, { markdown: STORED });
  assert.equal((await held({ lean: true })).md, await bodyNow(env), 'a small file is answered whole');
  const { body } = await put(env, null, 'GET');
  assert.equal(typeof body.markdown, 'string');
  // and a reader that did not ask for the version alone takes no answer without the file
  const odd = { ...env, CARD_LIFETIMES: { ...env.CARD_LIFETIMES, get: () => ({ fetch: async () => Response.json(lean) }) } };
  assert.equal((await put(odd, null, 'GET')).status, 503);
});

test('a card whose stored pieces cut a pair in two is read back as it was', async () => {
  const env = await newEnv();
  const object = new CardLifetime({ storage: env.CARD_LIFETIMES.storageOf('t') }, env);
  const md = `## grid\n\n${T(`${'x'.repeat(256 * 1024 - 33)}😀 and on`)}\n`;
  const at = md.indexOf('😀');
  assert.equal(at, 256 * 1024 - 1, 'CONTROL: the first piece ends inside the pair');
  await object.keepCard('t', '0', md, await cardVersion(md), 'written', null);
  assert.equal((await object.cardOf('t', '0')).md, md);
});

// ── the memory ───────────────────────────────────────────────────────────────────────────────────

const script = (code, ...flags) => new Promise((resolve, reject) => {
  execFile(process.execPath, [...flags, '--input-type=module', '-e', code], (e, out, err) => (e ? reject(new Error(`${e.message.slice(0, 200)}\n${err.slice(-600)}`)) : resolve(out)));
});

const reading = async (n) => JSON.parse(await script(`const { CardLifetime } = await import(${JSON.stringify(new URL('./card-api.mjs', import.meta.url).href)});
    const n = ${n}, held = () => { gc(); const m = process.memoryUsage(); return m.heapUsed + m.external; };
    const at = held();
    let last = 0;
    const storage = { async get(k) {
      if (k === 'card:0') return { n, serial: 1, version: 'v', from: 'object' };
      if (k === \`card:0:1:\${n - 1}\`) last = held();
      return Array.from({ length: 1024 }, () => 'a'.repeat(255) + '…').join('');
    } };
    const { md } = await new CardLifetime({ storage }, {}).cardOf('t', '0');
    console.log(JSON.stringify({ units: md.length, ends: md.endsWith('a…'), heldMB: (last - at) / 1048576 }));`, '--expose-gc'));

test('the pieces of a stored file are not kept as text while it is read: as text they are twice the file', async () => {
  const got = await reading(98);
  assert.deepEqual([got.units, got.ends], [98 * 256 * 1024, true]);
  assert.ok(got.heldMB < 36, `${got.heldMB} MB held before the last piece`);
});

test('a file of two pieces is not read into room for the largest file there is', async () => {
  const got = await reading(2);
  assert.deepEqual([got.units, got.ends], [2 * 256 * 1024, true]);
  assert.ok(got.heldMB < 6, `${got.heldMB} MB held before the last piece`);
});

test('what the advice keeps of a piece does not keep the piece', async () => {
  const code = `const { adviceFound, gatherAdvice } = await import(${JSON.stringify(new URL('../card-save.mjs', import.meta.url).href)});
    const found = adviceFound(), used = () => { gc(); return process.memoryUsage().heapUsed; };
    const at = used();
    for (let i = 0; i < 40; i++) {
      const long = (s) => (s + i + ' ' + String.fromCharCode(97 + i % 26).repeat(1 << 20)).split(' ')[0];
      gatherAdvice(found, 'asset:a-reference-of-some-length' + i + ' ' + String.fromCharCode(97 + i % 26).repeat(1 << 20),
        [{ type: 'feature', params: { img: long('https://pics.example/a-picture') }, body: '' }, { type: 'link', params: { icon: long('an-icon-of-some-length') }, body: '' }], []);
    }
    console.log(JSON.stringify({ kept: used() - at, found: [found.refs.size, found.linked.length, found.unknown.length] }));`;
  const got = JSON.parse(await script(code, '--expose-gc'));
  assert.deepEqual(got.found, [40, 40, 40]);
  assert.ok(got.kept < 4 << 20, `${got.kept} bytes kept of 40 pieces of 1 MB`);
});

test('the 25 MiB sample is saved, and saved over, with 128 MB of old space: not a byte added', async () => {
  const bench = fileURLToPath(new URL('../bench/every-number/', import.meta.url));
  const run = (...args) => new Promise((resolve, reject) => {
    execFile(process.execPath, args, { timeout: 240_000, env: { ...process.env, TMPDIR: os.tmpdir() } }, (e, out, err) => (e ? reject(new Error(`${e.message.slice(0, 200)}\n${err.slice(-600)}`)) : resolve(out)));
  });
  const { SAMPLE_BYTES, SAMPLE_SHA256 } = await import('../bench/every-number/sample.mjs');
  const file = join(fs.mkdtempSync(join(os.tmpdir(), 'save-tier-')), 'sample.md');
  await run(join(bench, 'sample.mjs'), file);
  assert.equal(SAMPLE_BYTES, CARD_MAX_BYTES, 'CONTROL: the sample fills the ceiling exactly');
  const saves = (await run('--max-old-space-size=128', join(bench, 'save.mjs'), file, '2')).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(saves.map((s) => s.status), [200, 200]);
  assert.equal(saves[0].storedSha256, SAMPLE_SHA256);
  assert.deepEqual(saves[1].cells, { before: 834151, after: 834151 });
  // as many bytes in ten tiles
  const few = `## grid\n\n${many(10, (i) => T(`${i} `.padEnd(2_621_000, 'x'))).join('\n')}`;
  fs.writeFileSync(file, few.padEnd(CARD_MAX_BYTES - 1, 'x') + '\n');
  const wide = (await run('--max-old-space-size=128', join(bench, 'save.mjs'), file, '2')).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(wide.map((s) => [s.status, s.bytes]), [[200, CARD_MAX_BYTES], [200, CARD_MAX_BYTES]]);
});
