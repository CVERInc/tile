// host-bridge — the message logic of HOST MODE, without a DOM. See host-bridge.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHostBridge, validHostOrigin, splitCard, readsAsCard, HOST_V } from './host-bridge.mjs';
import { parseCard, serializeCard } from '../card-core.js';
import { assembleSave } from '../card-save.mjs';

const HOST = 'https://feelreef.com';
const THIN = ['---', 'card-page: mei', 'title: 小美', '---', '', '## cards', '',
  '- [ ] %% card: profile w=6 avatar="asset:pic" %% a bio',
  '- [ ] %% card: link w=6 %% [Instagram](https://instagram.com/x)'].join('\n') + '\n';
const FAT = serializeCard({ ...parseCard(THIN), assets: {
  pic: { mime: 'image/png', b64: 'iVBORw0K' },
  stale: { mime: 'image/png', b64: 'AAAA' },           // in the lane, referenced by nothing
} });

/** a bridge wired to recorders and a hand-cranked clock */
function rig({ propose } = {}) {
  const sent = []; const loads = []; const proposals = []; const statuses = []; const timers = new Map(); let n = 0;
  const bridge = createHostBridge({
    host: HOST,
    post: (msg, origin) => sent.push({ msg, origin }),
    onLoad: (x) => loads.push(x),
    onPropose: (x) => { proposals.push(x); return propose ? propose(x) : undefined; },
    onStatus: (s, m) => statuses.push(m ? `${s}:${m}` : s),
    setTimer: (fn, ms) => { const id = ++n; timers.set(id, { fn, ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  });
  const tick = () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } };
  const from = (data, origin = HOST) => bridge.receive({ origin, data: { v: HOST_V, ...data } });
  return { bridge, sent, loads, proposals, statuses, timers, tick, from };
}

test('validHostOrigin: exact allowed origins only', () => {
  assert.equal(validHostOrigin('https://feelreef.com'), 'https://feelreef.com');
  assert.equal(validHostOrigin('https://feelreef.com/'), 'https://feelreef.com');
  // localhost: only where the deployment is not production
  for (const o of ['http://localhost:8788', 'http://localhost']) {
    assert.equal(validHostOrigin(o), null, o);
    assert.equal(validHostOrigin(o, { preview: true }), o);
    assert.throws(() => createHostBridge({ host: o, post() {}, onLoad() {} }), o);
    createHostBridge({ host: o, preview: true, post() {}, onLoad() {} });
  }
  assert.equal(validHostOrigin('https://feelreef.com', { preview: true }), 'https://feelreef.com');
  // the one origin the deployment names: only where it is not production, and only as an exact https origin
  const NAMED = 'https://cards-alt.feelreef.com';
  assert.equal(validHostOrigin(NAMED), null, 'no setting');
  assert.equal(validHostOrigin(NAMED, { preview: true }), null, 'not production, no setting');
  assert.equal(validHostOrigin(NAMED, { preview: true, parent: NAMED }), NAMED);
  assert.equal(validHostOrigin(NAMED + '/', { preview: true, parent: NAMED }), NAMED, 'the asked origin may carry its slash');
  assert.equal(validHostOrigin(NAMED, { parent: NAMED }), null, 'production never reads the setting');
  assert.equal(validHostOrigin(NAMED, { preview: true, parent: 'https://other.example' }), null, 'another origin is named');
  for (const set of ['http://cards-alt.feelreef.com', NAMED + '/', NAMED + '/edit', '*', 'cards-alt.feelreef.com', 'https://', '']) {
    assert.equal(validHostOrigin(NAMED, { preview: true, parent: set }), null, `setting ${set}`);
    assert.equal(validHostOrigin(set, { preview: true, parent: set }), null, `setting ${set}, asked as itself`);
  }
  assert.throws(() => createHostBridge({ host: NAMED, preview: true, post() {}, onLoad() {} }));
  assert.throws(() => createHostBridge({ host: NAMED, parent: NAMED, post() {}, onLoad() {} }));
  createHostBridge({ host: NAMED, preview: true, parent: NAMED, post() {}, onLoad() {} });
  for (const bad of [undefined, '', '*', 'null', 'feelreef.com', 'http://feelreef.com', 'https://feelreef.com.evil.example',
    'https://evil.example', 'https://feelreef.com/dashboard', 'https://feelreef.com?x', 'https://a@example.test',
    'https://localhost:3000', 'http://127.0.0.1:3000', 'https://FEELREEF.com:443/x']) {
    assert.equal(validHostOrigin(bad), null, String(bad));
    assert.equal(validHostOrigin(bad, { preview: true }), null, String(bad));
  }
  assert.throws(() => createHostBridge({ host: '*', post() {}, onLoad() {} }));
});

test('ready → card:ready to the named origin, never *', () => {
  const r = rig();
  r.bridge.ready();
  assert.deepEqual(r.sent, [{ msg: { v: 1, type: 'card:ready' }, origin: HOST }]);
});

for (const prefix of ['card:', 'cardtile:']) {
  test(`${prefix} receivers preserve behavior and outgoing message bytes`, () => {
    const r = rig();
    const from = (suffix, fields = {}) => {
      const data = Object.freeze({ v: HOST_V, type: prefix + suffix, ...fields });
      const before = JSON.stringify(data);
      assert.equal(r.bridge.receive({ origin: HOST, data }), true, suffix);
      assert.equal(JSON.stringify(data), before, 'receiving never rewrites the input');
    };
    const expected = [];
    const sent = (msg) => {
      expected.push({ msg, origin: HOST });
      assert.equal(JSON.stringify(r.sent), JSON.stringify(expected), 'exact outgoing bytes and target');
    };

    r.bridge.ready();
    sent({ v: 1, type: 'card:ready' });
    from('get-draft');
    sent({ v: 1, type: 'card:draft', md: null, dirty: false });
    from('propose', { md: THIN });
    sent({ v: 1, type: 'card:propose-failed', message: 'No card is loaded yet.' });
    from('load', { md: 42 });
    sent({ v: 1, type: 'card:load-failed', message: 'card:load needs `md` as a string.' });
    from('load', { md: 'not a document' });
    sent({ v: 1, type: 'card:load-failed', message: 'That does not read as a card.' });

    from('load', { md: FAT, handle: 'example', cardUrl: 'https://example.com', locale: 'en', version: 3 });
    assert.deepEqual(r.loads, [{ md: FAT, handle: 'example', cardUrl: 'https://example.com', locale: 'en', version: 3 }]);
    assert.equal(r.bridge.status, 'idle');
    assert.equal(r.bridge.savedMd, FAT);
    assert.equal(r.timers.size, 0, 'load cancels ready retries');
    from('saved');
    from('save-failed', { message: 'stale' });
    assert.equal(r.bridge.status, 'idle', 'unsolicited save replies are ignored');
    from('get-draft');
    sent({ v: 1, type: 'card:draft', md: FAT, dirty: false });

    from('propose', { md: THIN });
    assert.deepEqual(r.proposals, [{ md: THIN }]);
    assert.equal(r.bridge.savedMd, FAT, 'a proposal does not save');
    from('propose', { md: 42 });
    sent({ v: 1, type: 'card:propose-failed', message: 'card:propose needs `md` as a string.' });
    from('propose', { md: 'not a document' });
    sent({ v: 1, type: 'card:propose-failed', message: 'That does not read as a card.' });

    r.bridge.changed(THIN);
    r.tick();
    sent({ v: 1, type: 'card:change', md: THIN, dirty: true });
    from('get-draft');
    sent({ v: 1, type: 'card:draft', md: THIN, dirty: true });
    assert.equal(r.bridge.save(), true);
    sent({ v: 1, type: 'card:save', md: THIN });
    from('saved', { version: 4 });
    assert.equal(r.bridge.status, 'saved');
    assert.equal(r.bridge.savedMd, THIN);
    assert.equal(r.bridge.dirty, false);

    r.bridge.changed(FAT);
    r.bridge.save();
    expected.push({ msg: { v: 1, type: 'card:change', md: FAT, dirty: true }, origin: HOST });
    sent({ v: 1, type: 'card:save', md: FAT });
    from('save-failed', { message: 'Please reload.' });
    assert.equal(r.bridge.status, 'failed');
    assert.equal(r.bridge.message, 'Please reload.');
    assert.equal(r.bridge.savedMd, THIN);
    assert.equal(r.bridge.dirty, true);

    const refused = rig({ propose: () => 'unsaved' });
    refused.from({ type: prefix + 'load', md: FAT });
    refused.from({ type: prefix + 'propose', md: THIN });
    assert.equal(JSON.stringify(refused.sent), JSON.stringify([{
      msg: { v: 1, type: 'card:propose-failed', reason: 'unsaved', message: 'There are unsaved changes here, so the proposal was not applied.' }, origin: HOST,
    }]));
  });

  test(`${prefix} receivers retain origin, version and type guards`, () => {
    const r = rig();
    for (const suffix of ['load', 'get-draft', 'propose', 'saved', 'save-failed']) {
      const data = { v: HOST_V, type: prefix + suffix, md: THIN };
      assert.equal(r.bridge.receive({ origin: 'https://other.example', data }), false);
      assert.equal(r.bridge.receive({ origin: HOST, data: { ...data, v: 2 } }), false);
    }
    for (const type of [prefix + 'unknown', prefix + 'ready', prefix + 'load:extra', 'x' + prefix + 'load', null, 42, {}]) {
      assert.equal(r.from({ type, md: THIN }), false);
    }
    assert.deepEqual(r.sent, []);
    assert.deepEqual(r.loads, []);
    assert.deepEqual(r.proposals, []);
  });
}

test('🔴 card:ready repeats every 500ms until card:load, one message shape, then stops', () => {
  const r = rig();
  r.bridge.ready();
  assert.equal(r.bridge.status, 'waiting');
  assert.equal([...r.timers.values()][0].ms, 500);
  r.tick(); r.tick(); r.tick();
  const readies = r.sent.filter((s) => s.msg.type === 'card:ready');
  assert.equal(readies.length, 4);
  for (const x of readies) assert.deepEqual(x, { msg: { v: 1, type: 'card:ready' }, origin: HOST });
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  assert.equal(r.timers.size, 0, 'load cancels the next announcement');
  r.tick();
  assert.equal(r.sent.filter((s) => s.msg.type === 'card:ready').length, 4);
  r.bridge.ready();
  assert.equal(r.sent.length, 4, 'ready after load is a no-op');
});

test('card:ready gives up after 60s — and says so (status stays waiting, gaveUp true), never silently', () => {
  const r = rig();
  r.bridge.ready();
  let guard = 0;
  while (r.timers.size && guard++ < 1000) r.tick();
  const n = r.sent.filter((s) => s.msg.type === 'card:ready').length;
  assert.equal(n, 120, '60s / 500ms announcements');
  assert.equal(r.bridge.gaveUp, true);
  assert.equal(r.bridge.status, 'waiting');
  assert.equal(r.statuses.at(-1), 'waiting');
  // a late load still works
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  assert.equal(r.bridge.loaded, true);
});

test('messages from any other origin are ignored — even a well-formed card:load', () => {
  const r = rig();
  for (const o of ['https://evil.example', 'null', 'https://cards-alt.feelreef.com', '', 'https://feelreef.com/']) {
    assert.equal(r.from({ type: 'card:load', md: THIN, handle: 'mei' }, o), false);
  }
  assert.equal(r.bridge.receive({ origin: HOST, data: { type: 'card:load', md: THIN, v: 2 } }), false, 'unknown version');
  assert.deepEqual(r.loads, []);
  assert.deepEqual(r.sent, []);
});

test('card:load hands the card to the editor; a non-card answers card:load-failed', () => {
  const r = rig();
  assert.ok(r.from({ type: 'card:load', md: FAT, handle: 'mei', cardUrl: 'https://card.feelreef.com/mei', version: 'v1:x' }));
  assert.equal(r.loads.length, 1);
  assert.equal(r.loads[0].md, FAT);
  assert.equal(r.loads[0].handle, 'mei');
  assert.equal(r.loads[0].cardUrl, 'https://card.feelreef.com/mei');
  assert.equal(r.bridge.dirty, false);
  for (const md of ['', 'just prose', 42, undefined]) {
    r.sent.length = 0;
    r.from({ type: 'card:load', md, handle: 'mei' });
    assert.equal(r.sent.length, 1);
    assert.equal(r.sent[0].msg.type, 'card:load-failed');
    assert.equal(typeof r.sent[0].msg.message, 'string');
    assert.equal(r.sent[0].origin, HOST);
  }
  assert.equal(r.loads.length, 1, 'a failed load must not replace the model');
});

test('changes before a load are not reported (the editor holds no real card yet)', () => {
  const r = rig();
  r.bridge.changed(THIN);
  r.tick();
  assert.deepEqual(r.sent, []);
  assert.equal(r.bridge.save(), false);
});

test('card:change is debounced 150ms and carries the FAT md, assets lane intact', () => {
  const r = rig();
  r.from({ type: 'card:load', md: FAT, handle: 'mei' });
  const edited1 = FAT.replace('a bio', 'bio one');
  const edited2 = FAT.replace('a bio', 'bio two');
  r.bridge.changed(edited1);
  r.bridge.changed(edited2);
  assert.equal(r.timers.size, 1, 'one pending timer, not two');
  assert.equal([...r.timers.values()][0].ms, 150);
  assert.equal(r.bridge.status, 'unsaved');
  r.tick();
  assert.equal(r.sent.length, 1);
  const { msg, origin } = r.sent[0];
  assert.equal(origin, HOST);
  assert.equal(msg.type, 'card:change');
  assert.equal(msg.v, 1);
  assert.equal(msg.dirty, true);
  assert.ok(msg.md.includes('bio two'));
  assert.equal(msg.md, edited2, 'md is the editor\'s card byte-for-byte, lane included');
  assert.ok(msg.md.includes('## assets') && msg.md.includes('iVBORw0K'));
  assert.equal('assets' in msg, false);
});

test('🔴 the parent\'s split: save_cards drops a fat lane, splitCard + put_asset keeps the picture', () => {
  // control first: a NEW picture posted inside a FAT md is silently dropped by save_cards — that is
  // why assets travel beside md and the parent put_asset()s them
  const stored = THIN;                                   // the store has no bytes for `pic` yet
  assert.equal(parseCard(assembleSave(FAT, stored).md).assets.pic, undefined, 'save_cards drops an incoming lane');
  const { md, assets } = splitCard(FAT);
  const storedWithPic = serializeCard({ ...parseCard(stored), assets }); // after put_asset(pic)
  const saved = assembleSave(md, storedWithPic);
  assert.equal(saved.md, serializeCard({ ...parseCard(FAT), assets }), 'thin md + put assets = the card');
  assert.deepEqual(saved.orphans, []);
  assert.equal(splitCard(md).md, md, 'already thin → unchanged');
});

test('save → saving → saved; a change during saving stays unsaved', () => {
  const r = rig();
  r.from({ type: 'card:load', md: FAT, handle: 'mei' });
  r.bridge.changed(FAT.replace('a bio', 'x'));
  assert.equal(r.bridge.save(), true);
  const types = r.sent.map((s) => s.msg.type);
  assert.deepEqual(types, ['card:change', 'card:save'], 'a pending change flushes before the save');
  const save = r.sent[1].msg;
  assert.equal(save.md, FAT.replace('a bio', 'x'), 'the fat card, as the sandbox parks it');
  assert.equal(r.bridge.status, 'saving');
  assert.equal(r.bridge.save(), false, 'no second save while one is out');
  r.from({ type: 'card:saved', version: 'v1:new' });
  assert.equal(r.bridge.status, 'saved');
  assert.equal(r.bridge.dirty, false);

  r.bridge.changed(FAT.replace('a bio', 'y'));
  r.bridge.save();
  r.bridge.changed(FAT.replace('a bio', 'z'));          // typed while the save was out
  assert.equal(r.bridge.status, 'saving');
  r.from({ type: 'card:saved', version: 'v1:newer' });
  assert.equal(r.bridge.status, 'unsaved');
  assert.equal(r.bridge.dirty, true);
});

test('save-failed shows the parent\'s message verbatim; a stray answer is ignored', () => {
  const r = rig();
  r.from({ type: 'card:load', md: FAT, handle: 'mei' });
  r.from({ type: 'card:saved', version: 'v1:x' });       // answer to nothing
  assert.equal(r.bridge.status, 'idle');
  r.bridge.changed(FAT.replace('a bio', 'q'));
  r.bridge.save();
  r.from({ type: 'card:save-failed', message: 'Someone else saved this card — reload to see theirs.' });
  assert.equal(r.bridge.status, 'failed');
  assert.equal(r.bridge.message, 'Someone else saved this card — reload to see theirs.');
  assert.equal(r.statuses.at(-1), 'failed:Someone else saved this card — reload to see theirs.');
  assert.equal(r.bridge.dirty, true);
  assert.equal(r.bridge.save(), true, 'can retry');
});

test('a card:load after edits resets dirty and drops the pending change', () => {
  const r = rig();
  r.from({ type: 'card:load', md: FAT, handle: 'mei' });
  r.bridge.changed(FAT.replace('a bio', 'q'));
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.tick();
  assert.deepEqual(r.sent, []);
  assert.equal(r.bridge.dirty, false);
  assert.equal(readsAsCard(THIN), true);
});

// ── additive v1: card:get-draft → card:draft, and card:propose ──────────────────────────────────────

test('card:get-draft answers with the current draft and whether it differs from the saved card', () => {
  const r = rig();
  r.from({ type: 'card:get-draft' });
  assert.deepEqual(r.sent.at(-1), { msg: { v: 1, type: 'card:draft', md: null, dirty: false }, origin: HOST }, 'before card:load there is no draft');
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.from({ type: 'card:get-draft' });
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:draft', md: THIN, dirty: false });
  const edited = THIN.replace('a bio', 'a new bio');
  r.bridge.changed(edited);
  r.from({ type: 'card:get-draft' });
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:draft', md: edited, dirty: true }, 'the draft is answered at once, not after the debounce');
  // CONTROL: from any other origin it is not ours, and nothing is sent
  const before = r.sent.length;
  assert.equal(r.from({ type: 'card:get-draft' }, 'https://evil.example'), false);
  assert.equal(r.sent.length, before);
});

test('🔴 card:propose hands the editor a DRAFT — it is never saved by itself', () => {
  const r = rig();
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  const proposal = THIN.replace('a bio', 'a proposed bio');
  assert.equal(r.from({ type: 'card:propose', md: proposal }), true);
  assert.deepEqual(r.proposals, [{ md: proposal }]);
  assert.ok(!r.sent.some((s) => s.msg.type === 'card:save'), 'a proposal must never post card:save');
  // the editor shows it and reports it like any edit: changed() → dirty → card:change after the debounce
  r.bridge.changed(proposal);
  assert.equal(r.bridge.dirty, true);
  assert.equal(r.bridge.status, 'unsaved');
  r.tick();
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:change', md: proposal, dirty: true });
  assert.ok(!r.sent.some((s) => s.msg.type === 'card:save'), 'still not saved — the person presses Save');
  // the person presses Save: THAT is when it goes to the parent
  r.bridge.save();
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:save', md: proposal });
});

test('🔴 card:propose the editor refuses over unsaved work of the person\'s own is answered with its reason', () => {
  const r = rig({ propose: () => 'unsaved' });
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.from({ type: 'card:propose', md: THIN.replace('a bio', 'a proposed bio') });
  assert.deepEqual(r.sent.at(-1), { msg: { v: 1, type: 'card:propose-failed', reason: 'unsaved', message: 'There are unsaved changes here, so the proposal was not applied.' }, origin: HOST });
  assert.ok(!r.sent.some((s) => s.msg.type === 'card:save' || s.msg.type === 'card:change'));
  // CONTROL: a proposal the editor takes is answered with nothing but its card:change
  const ok = rig();
  ok.from({ type: 'card:load', md: THIN, handle: 'mei' });
  ok.from({ type: 'card:propose', md: THIN.replace('a bio', 'a proposed bio') });
  assert.ok(!ok.sent.some((s) => s.msg.type === 'card:propose-failed'));
});

test('card:propose before a load, or with something that is not a card, is refused out loud', () => {
  const r = rig();
  r.from({ type: 'card:propose', md: THIN });
  assert.equal(r.sent.at(-1).msg.type, 'card:propose-failed');
  assert.equal(r.proposals.length, 0, 'no card is loaded: nothing to propose against');
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.from({ type: 'card:propose', md: 'just a sentence' });
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:propose-failed', message: 'That does not read as a card.' });
  r.from({ type: 'card:propose', md: 42 });
  assert.equal(r.sent.at(-1).msg.type, 'card:propose-failed');
  assert.equal(r.proposals.length, 0);
});

test('card:change says dirty:false when the draft is back to what was saved', () => {
  const r = rig();
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.bridge.changed(THIN.replace('a bio', 'x'));
  r.tick();
  assert.equal(r.sent.at(-1).msg.dirty, true);
  r.bridge.changed(THIN);
  r.tick();
  assert.deepEqual(r.sent.at(-1).msg, { v: 1, type: 'card:change', md: THIN, dirty: false });
  assert.equal(r.bridge.savedMd, THIN);
});

test('flush sends a waiting card:change at once, exactly once; with nothing waiting it sends nothing', () => {
  const r = rig();
  r.from({ type: 'card:load', md: THIN, handle: 'mei' });
  r.bridge.flush();
  assert.equal(r.sent.length, 0, 'nothing waiting');
  const edited = THIN.replace('a bio', 'typed as the page left');
  r.bridge.changed(edited);
  r.bridge.flush();   // no tick: an unloading page runs no timers
  assert.deepEqual(r.sent.map((s) => s.msg), [{ v: 1, type: 'card:change', md: edited, dirty: true }]);
  assert.equal(r.sent[0].origin, HOST);
  assert.equal(r.timers.size, 0, 'the debounce is not left to say it twice');
  r.bridge.flush(); r.tick();
  assert.equal(r.sent.length, 1);
});
