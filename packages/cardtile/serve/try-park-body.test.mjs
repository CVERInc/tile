import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './card-worker.mjs';
import { TRY_MAX_BYTES, TRY_TTL } from './card-api.mjs';

const URL = 'https://cards.example/try/park';
const encode = (text) => new TextEncoder().encode(text);
const markdown = '---\ntitle: Draft\n---\n\n## grid\n\n- [ ] %% card: text w=3 %% Hello\n';

function streamed(chunks, headers = {}, cancelError) {
  let pulls = 0;
  let cancels = 0;
  const body = new ReadableStream({
    pull(controller) {
      const chunk = chunks[pulls++];
      if (chunk === undefined) controller.close();
      else if (chunk instanceof Error) controller.error(chunk);
      else controller.enqueue(chunk);
    },
    cancel() {
      cancels++;
      if (cancelError) throw cancelError;
    },
  }, { highWaterMark: 0 }); // Count only pulls requested by the route.
  const request = new Request(URL, { method: 'POST', body, duplex: 'half', headers });
  const writes = [];
  const env = { CARDS: { put: async (...args) => { writes.push(args); } } };
  return { request, body, env, writes, pulls: () => pulls, cancels: () => cancels };
}

async function assertTooLarge(response, writes) {
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'That card is too big to carry.' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(writes.length, 0);
}

test('park body: declared length over the byte limit is refused without reading', async () => {
  const s = streamed([encode(markdown)], { 'content-length': String(TRY_MAX_BYTES + 1) });
  await assertTooLarge(await worker.fetch(s.request, s.env), s.writes);
  assert.equal(s.pulls(), 0);
  assert.equal(s.body.locked, false);
});

for (const length of [undefined, '1', 'invalid']) {
  test(`park body: stops at the first chunk over the byte limit with content-length ${length}`, async () => {
    const s = streamed([
      new Uint8Array(TRY_MAX_BYTES).fill(32), encode(' '), encode('unread tail'),
    ], length === undefined ? {} : { 'content-length': length });
    await assertTooLarge(await worker.fetch(s.request, s.env), s.writes);
    assert.equal(s.pulls(), 2);
    assert.equal(s.cancels(), 1);
    assert.equal(s.body.locked, false);
  });
}

test('park body: the byte limit applies to UTF-8 text', async () => {
  const bytes = encode(markdown + 'é'.repeat(Math.floor(TRY_MAX_BYTES / 2)));
  assert.ok(new TextDecoder().decode(bytes).length < TRY_MAX_BYTES);
  assert.ok(bytes.byteLength > TRY_MAX_BYTES);
  const s = streamed([bytes, encode('unread tail')]);
  await assertTooLarge(await worker.fetch(s.request, s.env), s.writes);
  assert.equal(s.pulls(), 1);
  assert.equal(s.cancels(), 1);
  assert.equal(s.body.locked, false);
});

test('park body: a cancellation error keeps the over-limit answer', async () => {
  const s = streamed([new Uint8Array(TRY_MAX_BYTES + 1)], {}, new Error('cancel failed'));
  await assertTooLarge(await worker.fetch(s.request, s.env), s.writes);
  assert.equal(s.cancels(), 1);
  assert.equal(s.body.locked, false);
});

for (const size of [128, TRY_MAX_BYTES]) {
  for (const length of [undefined, String(size), 'invalid']) {
    test(`park body: stores ${size} bytes with split UTF-8 and content-length ${length}`, async () => {
      const text = markdown + 'é😀';
      const padded = text + ' '.repeat(size - encode(text).byteLength);
      const bytes = encode(padded);
      const split = encode(markdown).byteLength + 1;
      const s = streamed([
        bytes.slice(0, split), bytes.slice(split, split + 3), bytes.slice(split + 3),
      ], length === undefined ? {} : { 'content-length': length });
      const response = await worker.fetch(s.request, s.env);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.match(result.id, /^[0-9a-f-]{36}$/);
      assert.equal(result.expires_in_seconds, TRY_TTL);
      assert.deepEqual(s.writes, [[`try:${result.id}`, padded, { expirationTtl: TRY_TTL }]]);
      assert.equal(s.cancels(), 0);
      assert.equal(s.body.locked, false);
    });
  }
}

test('park body: keeps UTF-8 BOM and incomplete-sequence decoding behavior', async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...encode(markdown), 0xc3]);
  const expected = await new Response(bytes).text();
  const s = streamed([bytes.slice(0, 1), bytes.slice(1)]);
  assert.equal((await worker.fetch(s.request, s.env)).status, 200);
  assert.equal(s.writes[0][1], expected);
  assert.equal(s.body.locked, false);
});

for (const chunks of [[], [encode('ordinary text')]]) {
  test(`park body: keeps the no-cells answer for ${chunks.length ? 'plain text' : 'an empty stream'}`, async () => {
    const s = streamed(chunks);
    const response = await worker.fetch(s.request, s.env);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'That is not a card.' });
    assert.equal(s.writes.length, 0);
    assert.equal(s.cancels(), 0);
    assert.equal(s.body.locked, false);
  });
}

test('park body: a missing body keeps the no-cells answer', async () => {
  const s = streamed([]);
  const response = await worker.fetch(new Request(URL, { method: 'POST' }), s.env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'That is not a card.' });
  assert.equal(s.writes.length, 0);
});

test('park body: a read error cancels and releases the reader before propagating', async (t) => {
  const failure = new Error('read failed');
  const s = streamed([encode(markdown), failure]);
  const getReader = s.body.getReader.bind(s.body);
  let cancel;
  t.mock.method(s.body, 'getReader', () => {
    const reader = getReader();
    cancel = t.mock.method(reader, 'cancel');
    return reader;
  });
  await assert.rejects(worker.fetch(s.request, s.env), (error) => error === failure);
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(s.body.locked, false);
  assert.equal(s.writes.length, 0);
});

test('park body: origin and store checks still precede reading', async () => {
  for (const [headers, env, status] of [
    [{ origin: 'https://elsewhere.example' }, { CARDS: {} }, 403],
    [{}, {}, 500],
  ]) {
    const s = streamed([encode(markdown)], headers);
    assert.equal((await worker.fetch(s.request, env)).status, status);
    assert.equal(s.pulls(), 0);
    assert.equal(s.body.locked, false);
  }
  const same = streamed([encode(markdown)], { origin: 'https://cards.example' });
  assert.equal((await worker.fetch(same.request, same.env)).status, 200);
});
