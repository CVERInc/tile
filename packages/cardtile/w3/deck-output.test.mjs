import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { renderCardHTML } from '../serve/card-worker.mjs';
import { parseCard, serializeCard } from '../card-core.js';
import { cardKey } from '../serve/card-api.mjs';
import { iconFallbackAttr } from '../marks.mjs';
import { makeWindow } from './mini-dom.mjs';

const DECK_JS = readFileSync(new URL('./deck.js', import.meta.url), 'utf8');
const page = (title, cells, view = 'stack') => ['---', 'card-page: specimen', `title: ${title}`, `view: ${view}`, '---', '', '## cards', '', ...cells, ''].join('\n');
const open = (md, before) => {
  const win = makeWindow(renderCardHTML(md, { handle: 'specimen' }), { scripts: true });
  const doc = win.document;
  doc.scrollHeightOf = () => 400;
  doc.rectOf = () => ({ width: 342, height: 480 });
  if (before) before(doc);
  win.run(DECK_JS, 'deck.js');
  win.tick(3000);
  return { win, doc };
};

test('icon fallback paths round-trip as one attribute', () => {
  assert.equal(iconFallbackAttr([]), '');
  assert.equal(iconFallbackAttr(['www.example.com']), ' data-iconfallback="/_icon/www.example.com.ico"');
  const host = `x"data-probe="1"y="&<>'=.example`;
  const { document: doc } = makeWindow(`<img${iconFallbackAttr([host])}>`);
  const img = doc.querySelector('img');
  assert.deepEqual([...img._a.keys()], ['data-iconfallback']);
  assert.equal(img.dataset.iconfallback, `/_icon/${host}.ico`);
});

for (const kind of ['link', 'social']) {
  test(`${kind} icons preserve their attribute names through the worker`, async () => {
    const render = async (url) => {
      const md = serializeCard(parseCard(page('Tester', [`- [ ] %% card: ${kind} w=3 %% [Site](${url})`])));
      const key = cardKey('specimen', '0');
      const CARDS = { get: async (k) => k === key ? md : null, async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };
      const res = await worker.fetch(new Request('http://x/specimen'), { CARDS }, { waitUntil() {} });
      assert.equal(res.status, 200);
      assert.ok(res.headers.has('content-security-policy-report-only'));
      return makeWindow(await res.text()).document.querySelector('img[data-iconfallback]');
    };
    const control = await render('https://example.com/');
    const quoted = await render('https://a.example"data-probe="1"y=".com/');
    assert.ok(control && quoted);
    assert.deepEqual([...quoted._a.keys()].sort(), [...control._a.keys()].sort());
    assert.ok(quoted.dataset.iconfallback.includes('"data-probe="1"'));
  });
}

for (const view of ['stack', 'list']) {
  for (const title of ['Plain Name', '<b id="title-text">x</b>', 'A & B < C > D']) {
    test(`${view}: the default back displays ${JSON.stringify(title)} as text`, () => {
      const { doc } = open(page(title, ['- [ ] %% card: profile w=6 %% A bio.'], view));
      const name = doc.querySelector('.deck-bcard .nm');
      assert.ok(name);
      assert.equal(name.textContent, title);
      assert.equal(name.children.length, 0);
      assert.equal(name.parentElement.getAttribute('class'), null);
    });
  }
  test(`${view}: a video id keeps the player and link`, () => {
    const { doc, win } = open(page('Video', ['- [ ] %% card: video w=6 yt=dQw4w9WgXcQ %%'], view));
    doc.querySelector('.st-embed-video-btn').click(); win.tick(500);
    const frame = doc.querySelector('.deck-player iframe');
    assert.ok(frame);
    assert.equal(frame.getAttribute('src'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1');
    assert.equal(frame.getAttribute('allow'), 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    assert.ok(frame.hasAttribute('allowfullscreen'));
    assert.deepEqual([...frame._a.keys()].sort(), ['allow', 'allowfullscreen', 'src']);
    assert.equal(doc.querySelector('.deck-go a').getAttribute('href'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });
  test(`${view}: other yt values draw no video button`, () => {
    const { doc } = open(page('Video', ['- [ ] %% card: video w=6 yt=a"data-probe="1 %%'], view));
    assert.ok(!doc.querySelector('.st-embed-video-btn'));
    assert.ok(!doc.querySelector('.deck-player'));
  });
  test(`${view}: the deck checks the button value before making a player`, () => {
    const { doc, win } = open(page('Video', ['- [ ] %% card: video w=6 yt=dQw4w9WgXcQ %%'], view), (doc) => {
      doc.querySelector('.st-embed-video-btn').dataset.yt = 'a"data-probe="1';
    });
    doc.querySelector('.st-embed-video-btn').click(); win.tick(500);
    assert.ok(!doc.querySelector('.deck-player'));
    assert.ok(!doc.querySelector('.deck-card[data-i="0"] .deck-go a'));
  });
  test(`${view}: link back labels and notes remain text`, () => {
    const label = '<b>Read</b> & learn';
    const note = '<i>Details</i> & more';
    const { doc } = open(page('Link', ['- [ ] %% card: link w=6 %% [Site](https://example.com/)'], view), (doc) => {
      const link = doc.querySelector('a.st-cell-link');
      link.dataset.pill = label;
      link.dataset.note = note;
    });
    const back = doc.querySelector('.deck-go');
    assert.equal(back.querySelector('.note').textContent, note);
    assert.equal(back.querySelector('.note').children.length, 0);
    assert.equal(back.querySelector('a').textContent, label + ' ↗');
    assert.equal(back.querySelector('a').children.length, 1);
  });
}

test('video rendering accepts exactly eleven ASCII id characters', () => {
  for (const id of ['dQw4w9WgXcQ', 'aA0_-bB1_-Z']) {
    const doc = makeWindow(renderCardHTML(page('Video', [`- [ ] %% card: video yt=${id} %%`]))).document;
    assert.equal(doc.querySelector('.st-embed-video-btn')?.dataset.yt, id);
  }
  for (const id of ['short', 'dQw4w9WgXcQx', 'dQw4w9WgXc!', 'dQw4w9WgXc/', 'dQw4w9WgXcé', 'https://youtu.be/dQw4w9WgXcQ', 'a"data-probe="1']) {
    const doc = makeWindow(renderCardHTML(page('Video', [`- [ ] %% card: video yt=${id} %%`]))).document;
    assert.ok(!doc.querySelector('.st-embed-video-btn'), id);
  }
});
