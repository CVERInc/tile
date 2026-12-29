import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CORALS } from '../corals.mjs';
import { workerWithManifest } from './worker-fixture.mjs';

const channels = { latest: '1.0.0', v0: '0.9.0' };
const worker = await workerWithManifest({ events: channels });
const request = path => new Request('https://example.com' + path);
globalThis.fetch = () => assert.fail('Markdown must never reach the page origin');

// The publisher writes only JavaScript and manifest.json. No real .md path passes
// through here. Give the old artifact route Markdown files, including a name that
// also has usage docs, and pin the full responses observed before adding docs.
test('no built-in .md paths exist; exact and channel .md artifacts keep their original answers', async () => {
  const files = ['events.js', 'manifest.json', 'README.md', 'events.md'];
  const paths = [];
  for (const [channel, version] of Object.entries(channels)) {
    for (const ref of [version, channel]) {
      for (const file of files.filter(file => file.endsWith('.md'))) {
        const path = `/corals/events/${ref}/${file}`;
        paths.push(path);
        const key = `/events/${version}/${file}`;
        const asked = [];
        const response = await worker.fetch(request(path), {
          ASSETS: { fetch(url) {
            asked.push(url.pathname);
            return new Response('stored ' + url.pathname);
          } },
        });
        assert.deepEqual(asked, [key], path);
        assert.equal(response.status, 200, path);
        assert.equal(await response.text(), 'stored ' + key, path);
        assert.deepEqual(Object.fromEntries(response.headers), {
          'access-control-allow-origin': '*',
          'cache-control': ref === version ? 'public, max-age=31536000, immutable'
            : 'public, max-age=300, stale-while-revalidate=3600',
          'content-type': 'application/javascript; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'x-coral-version': version,
          ...(ref === version ? {} : { 'x-coral-resolved': version }),
        }, path);
      }
    }
  }
  assert.equal(paths.length, 8);
});

test('missing .md artifacts keep the registry 404 even for a documented name', async () => {
  const response = await worker.fetch(request('/corals/events/v0/events.md'), {
    ASSETS: { fetch: () => new Response(null, { status: 404 }) },
  });
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'no such artifact: events@0.9.0/events.md');
});

test('each coral gets its README usage, including the example and all attributes', async () => {
  assert.ok(Object.hasOwn(CORALS, 'events'));
  for (const name of Object.keys(CORALS)) {
    const path = `/corals/${name}.md`;
    const response = await worker.fetch(request(path), {});
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.has('x-coral-resolved'), false);
    const body = await response.text();
    const metadata = JSON.parse(readFileSync(new URL(`../${name}/metadata.json`, import.meta.url)));
    assert.ok(body.startsWith(`# ${name}\n\n${metadata.summary}\n`), path);
    assert.ok(body.includes(["```html", metadata.embed, "```"].join("\n")), path);
    for (const attribute of metadata.attributes) {
      assert.ok(body.includes('| `' + attribute.name + '` | ' + attribute.type + ' |'), path);
    }
  }
});

test('unknown, noncanonical and escaping paths return a plain 404 without a listing', async () => {
  for (const path of [
    '/corals/unknown.md', '/corals/.md', '/corals/constructor.md', '/corals/__proto__.md',
    '/corals/Events.md', '/corals/events.MD', '/CORALS/events.md', '/corals/events.md/',
    '/corals//events.md', '/corals/events..md', '/corals/events%2emd', '/corals/..%2Fevents.md',
    '/corals/%2e%2e%2fevents.md', '/corals/foo%5Cevents.md', '/corals/../events.md',
    '/corals/%2E%2E/events.md', '/corals/events/README.md', '/corals/README.md',
  ]) {
    const response = await worker.fetch(request(path), {});
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('content-type'), /^text\/plain\b/, path);
    assert.equal(await response.text(), 'not found', path);
  }
});
