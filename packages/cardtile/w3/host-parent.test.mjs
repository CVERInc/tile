// Which page may frame the host-mode editor, deployment by deployment, and whose draft it opens.
//
//   production        https://feelreef.com, and nothing else
//   not production    the same, the one origin its CARD_EDITOR_PARENT setting names, and http://localhost on any port
//
// "Not production" is a deployment whose PREVIEW is exactly "true" (a test deployment, preview, local dev). The
// Worker decides; the page it serves tells the editor which of the two it is; the editor keeps the rule.
//
// The second half runs the editor AS SHIPPED (serve/edit3-assets.mjs) in the stand-in DOM, like
// host-propose-baseline.test.mjs.
//
//   node --test packages/cardtile/w3/host-parent.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../serve/card-worker.mjs';
import { EDIT3_JS, EDIT3_BODY_HTML } from '../serve/edit3-assets.mjs';
import { makeWindow, Event } from './mini-dom.mjs';

const CONSOLE = 'https://feelreef.com';
/** the page a deployment names as its parent (CARD_EDITOR_PARENT); also an editor origin in the rows below */
const NAMED = 'https://cards-alt.feelreef.com';
const LOCAL = ['http://localhost', 'http://localhost:5173', 'http://localhost:9999'];
const NEVER = ['https://other.example', 'http://feelreef.com', 'http://staging.feelreef.com', 'https://localhost:5173', 'http://127.0.0.1:5173',
  'http://localhost.example', 'https://feelreef.com.example', 'https://cards-other.feelreef.com', 'null', '*', ''];

const SPLIT = { CARDS_SERVICE_HOST: 'cards.feelreef.com', CARD_CANONICAL_HOST: 'reef.cards' };
const STANDINS = { CARDS_HOST_STANDINS: 'service=cards-staging.feelreef.com people=staging.reef.cards legacy=card-staging.feelreef.com' };
/** [deployment, settings, the origins its editor is asked on, may the named parent and localhost frame it] */
const DEPLOYMENTS = [
  ['production', { PREVIEW: 'false' }, ['https://card.feelreef.com', 'https://cards.feelreef.com', 'https://saas.feelreef.com'], false],
  ['production, the service on its own host', { PREVIEW: 'false', ...SPLIT }, ['https://card.feelreef.com', 'https://cards.feelreef.com'], false],
  ['production, with staging\'s host list in its settings', { PREVIEW: 'false', ...SPLIT, ...STANDINS }, ['https://card.feelreef.com', 'https://card-staging.feelreef.com'], false],
  ['production, asked as localhost', { PREVIEW: 'false' }, ['http://localhost:8787'], false],
  ['a deployment that does not say', {}, ['https://card.feelreef.com'], false],
  ['a deployment that says it wrong', { PREVIEW: 'yes' }, ['https://card.feelreef.com'], false],
  ['staging', { PREVIEW: 'true', CARD_PATH_HOSTS: 'card-staging.feelreef.com' }, ['https://card-staging.feelreef.com'], true],
  ['staging, under its stand-in hosts', { PREVIEW: 'true', ...SPLIT, ...STANDINS }, ['https://card-staging.feelreef.com', 'https://cards-staging.feelreef.com'], true],
  ['preview', { PREVIEW: 'true' }, ['https://cards-alt.feelreef.com'], true],
  ['local dev', { PREVIEW: 'true' }, ['http://localhost:8787', 'http://127.0.0.1:8787'], true],
];
const CARDS = { get: async () => null, async getWithMetadata() { return { value: null, metadata: null }; } };
const ask = (origin, host, env) => worker.fetch(new Request(`${origin}/edit?host=${encodeURIComponent(host)}`), { CARDS, ...env });
const optsOf = (body) => JSON.parse(/window\.__CARDTILE_W3_OPTS__ = (\{.*?\});/.exec(body)[1]);

for (const [deployment, own, origins, wide] of DEPLOYMENTS) {
  test(`/edit in ${deployment}: framed by ${wide ? 'the console, the named parent and localhost' : 'the console'}, and by nothing else`, async () => {
    const env = { ...own, CARD_EDITOR_PARENT: NAMED };   // every deployment is given the setting; production must not read it
    const yes = wide ? [CONSOLE, NAMED, ...LOCAL] : [CONSOLE];
    const no = wide ? NEVER : [NAMED, ...LOCAL, ...NEVER];
    for (const origin of origins) {
      for (const host of yes) {
        const res = await ask(origin, host, env);
        assert.equal(res.status, 200, `${origin} framed by ${host}`);
        assert.equal(res.headers.get('content-security-policy'), `frame-ancestors ${host}`);
        const opts = optsOf(await res.text());
        assert.equal(opts.host, host, 'the one origin the editor will post to');
        assert.equal(opts.preview === true, wide, 'and the page says which kind of deployment served it');
        assert.equal(opts.parent, host === NAMED ? NAMED : undefined, 'the options name the parent only on the page that parent frames');
      }
      for (const host of no) {
        const res = await ask(origin, host, env);
        assert.equal(res.status, 400, `${origin} framed by ${host}`);
        assert.doesNotMatch(await res.text(), /__CARDTILE_W3_OPTS__/, 'no editor in the answer');
      }
    }
  });
}

// no setting, or a setting that is not an exact https origin: the named page opens nothing
const NOT_ORIGINS = ['http://cards-alt.feelreef.com', `${NAMED}/`, `${NAMED}/edit`, `${NAMED}?x=1`, 'https://*', 'https://*.feelreef.com', `${NAMED};x`, `${NAMED},*`, '*', 'cards-alt.feelreef.com', 'https://', '', '   ', 42, true];
for (const [deployment, own, origins, wide] of DEPLOYMENTS.filter((d) => d[3])) {
  test(`/edit in ${deployment}: without the setting only the console and localhost frame it, and the options carry no parent`, async () => {
    for (const origin of origins) {
      for (const host of [CONSOLE, ...LOCAL]) {
        const res = await ask(origin, host, own);
        assert.equal(res.status, 200, `${origin} framed by ${host}`);
        assert.equal(res.headers.get('content-security-policy'), `frame-ancestors ${host}`);
        assert.equal('parent' in optsOf(await res.text()), false, 'no setting, no parent in the options');
      }
      assert.equal((await ask(origin, NAMED, own)).status, 400, `${origin} framed by ${NAMED}, no setting`);
      for (const setting of NOT_ORIGINS) {
        const env = { ...own, CARD_EDITOR_PARENT: setting };
        for (const host of [NAMED, `${NAMED}/`, typeof setting === 'string' ? setting : '']) {
          const res = await ask(origin, host, env);
          assert.equal(res.status, 400, `${origin} framed by ${host}, setting ${JSON.stringify(setting)}`);
          assert.doesNotMatch(await res.text(), /__CARDTILE_W3_OPTS__/);
        }
        const res = await ask(origin, CONSOLE, env);
        assert.equal('parent' in optsOf(await res.text()), false, `the console's page carries no parent for ${JSON.stringify(setting)}`);
      }
      // the setting is trimmed, then it is an exact origin
      const res = await ask(origin, NAMED, { ...own, CARD_EDITOR_PARENT: `  ${NAMED} ` });
      assert.equal(res.status, 200);
      assert.equal(optsOf(await res.text()).parent, NAMED);
    }
  });
}

// ── the shipped editor ───────────────────────────────────────────────────────────────────────────────
const card = (words) => ['---', 'card-page: specimen', 'title: Specimen', '---', '', '## cards', '',
  `- [ ] %% card: text w=6 %% ${words}`, '- [ ] %% card: link w=3 %% [One](https://example.com/1)', ''].join('\n');
const SAVED = card('What is stored.');
const OLD_KEY = 'cardtile:w3:host-draft:specimen';

/** the shipped editor with the options the Worker's page would carry; `storage` is this browser's, kept between boots */
async function boot(host, { preview = true, storage = {} } = {}) {
  const url = `https://card.example/edit?host=${encodeURIComponent(host)}`;
  const win = makeWindow(`<!doctype html><html><head><title>t</title></head><body>${EDIT3_BODY_HTML}</body></html>`, { url });
  const posted = [];
  Object.assign(win, {
    localStorage: {
      getItem: (k) => (Object.hasOwn(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; },
    },
    URLSearchParams, structuredClone, navigator: { language: 'en', userAgent: '' },
    ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    __CARDTILE_W3_OPTS__: { host, sandbox: false, locale: 'en', assets: { 'obsidian-shim.js': 'shim', 'editor-core.js': 'core', 'web-host.js': 'host' }, ...(preview ? { preview: true, ...(host === NAMED ? { parent: NAMED } : {}) } : {}) },
    parent: { postMessage: (msg, origin) => posted.push({ ...msg, origin }) },
    __import: async (name) => ({
      shim: {},
      host: { makeWebHost: () => ({ plugin: { settings: { editorTools: {} } } }) },
      core: { mountEditor: (box, o) => { let raw = o.text; return (win.prose = { rawValue: () => raw, type: (t) => { raw = t; } }); } },
    }[name]),
  });
  win.location.search = new URL(url).search;
  await win.run(`(async () => {${EDIT3_JS.replace(/await import\(ASSET\[/g, 'await __import(ASSET[')}\n})()`, 'edit3.js');
  const doc = win.document;
  return {
    posted, storage,
    get md() { return win.__cardtileW3.md; },
    load() {
      win.dispatchEvent(Object.assign(new Event('message'), { origin: host, data: { v: 1, type: 'card:load', md: SAVED, handle: 'specimen', cardUrl: 'https://card.example/specimen' } }));
      win.tick(1000);
    },
    /** the owner changes the first tile's words with its sheet and Done */
    type(words) {
      if (!doc.querySelectorAll('#row .pen').length) doc.getElementById('editbtn').click();
      doc.querySelectorAll('#row .pen')[0].click();
      win.prose.type(words); doc.getElementById('modal-save').click(); win.tick(1000);
    },
  };
}

test('a draft kept under one parent opens under that parent, and under no other', async () => {
  const parents = [CONSOLE, NAMED, ...LOCAL];
  for (const mine of parents) {
    const storage = {};
    const first = await boot(mine, { storage });
    first.load();
    first.type('Not saved yet.');
    for (const other of parents.filter((p) => p !== mine)) {
      const e = await boot(other, { storage });
      e.load();
      assert.equal(e.md, SAVED, `kept under ${mine}, opened under ${other}: the stored Cards`);
      assert.ok(!e.posted.some((p) => JSON.stringify(p).includes('Not saved yet.')), `and ${other} is told nothing of it`);
    }
    const again = await boot(mine, { storage });
    again.load();
    assert.equal(again.md, card('Not saved yet.'), `and ${mine} still has it`);
  }
});

test('the console\'s drafts stay where they were kept before: one key per handle', async () => {
  const storage = { [OLD_KEY]: JSON.stringify({ base: SAVED, md: card('Kept last week.') }) };
  const e = await boot(CONSOLE, { preview: false, storage });
  e.load();
  assert.equal(e.md, card('Kept last week.'));
  e.type('Kept today.');
  assert.deepEqual(Object.keys(storage), [OLD_KEY]);
  assert.equal(JSON.parse(storage[OLD_KEY]).md, card('Kept today.'));
});

test('every message names the parent\'s own origin, never *', async () => {
  for (const host of [CONSOLE, NAMED, ...LOCAL]) {
    const e = await boot(host);
    e.load();
    e.type('Changed.');
    assert.ok(e.posted.some((p) => p.type === 'card:ready') && e.posted.some((p) => p.type === 'card:change'));
    assert.deepEqual([...new Set(e.posted.map((p) => p.origin))], [host]);
  }
});

test('a production page is in host mode for the console alone', async () => {
  for (const host of [NAMED, ...LOCAL]) {
    const e = await boot(host, { preview: false, storage: { [OLD_KEY]: JSON.stringify({ base: SAVED, md: card('Kept.') }) } });
    e.load();
    assert.deepEqual(e.posted, [], `${host}: nothing is posted`);
  }
  // CONTROL: the same page, framed by the console, speaks
  const e = await boot(CONSOLE, { preview: false });
  assert.ok(e.posted.some((p) => p.type === 'card:ready'));
});
