import assert from 'node:assert/strict';
import test from 'node:test';
import { sniff, uploadMime } from './assets/mime.mjs';
import { createServer } from './w/serve.mjs';
import { parseCard, serializeCard } from './card-core.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ftyp = (major, compatible = []) => {
  const buf = Buffer.alloc(16 + compatible.length * 4);
  buf.writeUInt32BE(buf.length);
  buf.write('ftyp' + major, 4, 'ascii');
  compatible.forEach((brand, i) => buf.write(brand, 16 + i * 4, 'ascii'));
  return buf;
};

test('original GIF and AVIF picture headers keep their image media type', () => {
  for (const header of ['GIF87a', 'GIF89a']) assert.equal(sniff(Buffer.from(header)), 'image/gif');
  for (const bytes of [ftyp('avif'), ftyp('avis'), ftyp('mif1', ['miaf', 'avif']), ftyp('msf1', ['avis'])]) {
    assert.equal(sniff(bytes), 'image/avif');
    assert.equal(sniff(new Uint8Array(bytes)), 'image/avif');
  }
  for (const bytes of [ftyp('heic'), ftyp('mif1'), Buffer.from('GIF88a'), ftyp('avif').subarray(0, 12)]) {
    assert.equal(sniff(bytes), 'application/octet-stream');
  }
  const minor = ftyp('mif1');
  minor.write('avif', 12, 'ascii');
  assert.equal(sniff(minor), 'application/octet-stream', 'minor version is not a compatible brand');
});

test('existing picture formats keep their media types', () => {
  for (const [bytes, type] of [
    [Buffer.from([0x89, 0x50]), 'png'], [Buffer.from([0xff, 0xd8]), 'jpeg'],
    [Buffer.from('RIFF0000WEBP'), 'webp'], [Buffer.from('<svg'), 'svg+xml'], [Buffer.from('<?xml'), 'svg+xml'],
  ]) assert.equal(sniff(bytes), `image/${type}`);
});

test('upload mapping repairs only older generic GIF and AVIF types', () => {
  for (const [bytes, mime] of [[Buffer.from('GIF89a'), 'image/gif'], [ftyp('avif'), 'image/avif']]) {
    const asset = { mime: 'application/octet-stream', b64: bytes.toString('base64') };
    assert.equal(uploadMime(asset), mime);
    assert.equal(asset.mime, 'application/octet-stream');
    assert.equal(uploadMime({ ...asset, mime: 'text/plain' }), 'text/plain');
  }
  for (const b64 of ['QUJD', '!', Buffer.from('<svg').toString('base64')]) {
    assert.equal(uploadMime({ mime: 'application/octet-stream', b64 }), 'application/octet-stream');
  }
  assert.equal(uploadMime({ mime: 'image/png', b64: 'QUJD' }), 'image/png');
});

test('the local editor uploads older generic GIF and AVIF pictures with their image types', async () => {
  const model = parseCard('## grid\n- [ ] %% card: text %% Hello\n');
  model.assets = {
    first: { mime: 'application/octet-stream', b64: Buffer.from('GIF89a').toString('base64') },
    second: { mime: 'application/octet-stream', b64: ftyp('avif').toString('base64') },
  };
  const token = process.env.CARD_API_TOKEN;
  process.env.CARD_API_TOKEN = 'local-test-token';
  const originalFetch = globalThis.fetch;
  const uploads = [];
  const server = createServer();
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    globalThis.fetch = async (url, init) => {
      const path = new URL(url).pathname;
      assert.ok(path.startsWith('/_api/card/t'));
      if (init.method === 'GET') return Response.json({ version: 'v1:test', assets: [] });
      const body = JSON.parse(init.body);
      if (path.includes('/asset/')) uploads.push(body);
      return Response.json({ version: 'v1:test' });
    };
    const res = await originalFetch(`http://127.0.0.1:${server.address().port}/_w/card/t`, {
      method: 'PUT', body: JSON.stringify({ md: serializeCard(model) }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(uploads, [
      { base64: model.assets.first.b64, mime: 'image/gif' },
      { base64: model.assets.second.b64, mime: 'image/avif' },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (token === undefined) delete process.env.CARD_API_TOKEN; else process.env.CARD_API_TOKEN = token;
    await new Promise((resolve) => server.close(resolve));
  }
});

const sharpPath = fileURLToPath(new URL('../sitetile/astro/node_modules/sharp/dist/index.mjs', import.meta.url));
test('embedding retains animated GIF and AVIF originals with their types and PNG avatar copies',
  { skip: !existsSync(sharpPath) && 'the renderer image dependencies are not installed' }, async () => {
    const sharp = (await import(sharpPath)).default;
    const previousPath = process.env.SHARP_PATH;
    const originalFetch = globalThis.fetch;
    process.env.SHARP_PATH = sharpPath;
    try {
      const { embedImages } = await import('./assets/embed.mjs');
      const gif = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), {
        raw: { width: 1, height: 2, channels: 3, pageHeight: 1 },
      }).gif({ delay: [100, 100], loop: 0 }).toBuffer();
      const pixels = Buffer.alloc(64 * 64 * 3);
      let state = 27;
      for (let i = 0; i < pixels.length; i++) { state = (state * 1664525 + 1013904223) >>> 0; pixels[i] = state >>> 24; }
      const avif = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } })
        .avif({ quality: 1, effort: 0 }).toBuffer();
      assert.equal((await sharp(gif).metadata()).pages, 2);
      for (const [bytes, mime] of [[gif, 'image/gif'], [avif, 'image/avif']]) {
        globalThis.fetch = async () => new Response(bytes);
        const result = await embedImages('## grid\n\n- [ ] %% card: profile avatar=https://example.com/picture %% Hello\n', { quiet: true });
        assert.deepEqual(result.failed, []);
        const model = parseCard(result.md);
        const id = model.cells[0].params.avatar.slice(6);
        assert.deepEqual(model.assets[id], { mime, b64: bytes.toString('base64') });
        assert.equal(model.assets[id + '.png'].mime, 'image/png');
      }
    } finally {
      globalThis.fetch = originalFetch;
      if (previousPath === undefined) delete process.env.SHARP_PATH; else process.env.SHARP_PATH = previousPath;
    }
  });
