// The EMITTED _worker.js answers a page whose address ends in a page extension at that address.
//
// The build writes `/2023/11/x.html` as the folder `2023/11/x.html/`, because the asset server would
// redirect a real `x.html` file to `/x`. The asset server then answers `/2023/11/x.html` with a
// redirect to `/2023/11/x.html/`: an address nothing on the site links to. The worker answers the
// page instead. Everything else keeps the answer it had, which is the larger half of this file.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { autoTrailingSlashAssets } from './fixtures/auto-trailing-slash-assets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'emit-page-extension-'));
const json = (name, value) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(value)); return p; };
const CONTRACT = json('contract.json', {
	schemaVersion: 2, bindingName: 'SEAMLINK',
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store' },
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }]
});
const GATED = json('gated.json', { schemaVersion: 1, paths: ['/2023/11/members.html'] });
const MARKDOWN = json('markdown.json', { schemaVersion: 1, routes: [{ path: '/2023/11/x.html', asset: '/2023/11/x.html/index.md' }] });
async function emit(name, flags) {
	const out = join(dir, name + '.mjs');
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--api', 'https://api.example', '--platform-origin', 'https://platform.example', '--emitter-commit', 'test', ...flags, '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
	return (await import(pathToFileURL(out).href)).default;
}
const plain = await emit('plain', []);
const slashless = await emit('slashless', ['--slashless-redirects']);
const full = await emit('full', ['--api-contract', CONTRACT, '--gated-manifest', GATED, '--markdown-manifest', MARKDOWN, '--site-key', 'lantern-bay', '--canonical-host', 'example.com']);

const FILES = {
	'/2023/11/x.html/index.html': 'PAGE X',
	'/2023/11/x.html/index.md': '# X\n',
	'/2023/11/members.html/index.html': 'PAGE MEMBERS',
	'/zh-tw/2023/11/x.html/index.html': 'PAGE X ZH',
	'/café.html/index.html': 'PAGE CAFE',
	'/a,b.html/index.html': 'PAGE COMMA',
	'/v1.2/index.html': 'PAGE V1.2',
	'/about/index.html': 'PAGE ABOUT',
	'/docs/index.html': 'PAGE DOCS',
	'/index.html': 'PAGE HOME',
	'/bare.html': 'PAGE BARE'
};
const SITE = 'https://example.com';
const HTML = 'text/html,application/xhtml+xml,*/*;q=0.8';

async function ask(worker, path, { site = {}, allow = false, env = {}, origin = SITE, ...init } = {}) {
	const assets = autoTrailingSlashAssets({ files: FILES, ...site });
	const verdicts = [];
	const points = [];
	const res = await worker.fetch(new Request(origin + path, { redirect: 'manual', ...init }), {
		ASSETS: assets,
		SEAMLINK: { fetch: async (req) => {
			const url = new URL(req.url);
			if (url.pathname.startsWith('/seam/')) verdicts.push(url.searchParams.get('path'));
			return new Response(JSON.stringify({ allow, reason: allow ? 'member' : 'members_only' }), { headers: { 'content-type': 'application/json' } });
		} },
		NOT_FOUND_EVENTS: { writeDataPoint: (p) => points.push(p) },
		...env
	}, { waitUntil() {} });
	return { res, status: res.status, location: res.headers.get('location'), body: await res.text(), asked: assets.asked, verdicts, points };
}
const short = (r) => [r.status, r.location, r.body];

// ── the page answers at its own address ─────────────────────────────────────────────────────────

test('GET and HEAD of a page address ending in .html are 200 there, not a redirect', async () => {
	for (const w of [plain, slashless, full]) {
		assert.deepEqual(short(await ask(w, '/2023/11/x.html')), [200, null, 'PAGE X']);
		assert.deepEqual(short(await ask(w, '/2023/11/x.html', { method: 'HEAD' })), [200, null, '']);
		assert.deepEqual(short(await ask(w, '/zh-tw/2023/11/x.html')), [200, null, 'PAGE X ZH']);
	}
});

test('the answer is the slash address\'s own: same headers, and the query goes with it', async () => {
	const site = { headers: { '/2023/11/x.html/index.html': { 'x-site-rule': '1' } } };
	const bare = await ask(plain, '/2023/11/x.html?utm=a&b=%20', { site });
	const slash = await ask(plain, '/2023/11/x.html/?utm=a&b=%20', { site });
	assert.deepEqual(short(slash), [200, null, 'PAGE X'], 'the slash address keeps answering');
	assert.deepEqual([...bare.res.headers], [...slash.res.headers]);
	assert.equal(bare.res.headers.get('x-site-rule'), '1');
	assert.deepEqual(bare.asked, ['/2023/11/x.html?utm=a&b=%20', '/2023/11/x.html/?utm=a&b=%20']);
});

test('a conditional request is answered 304 at the page\'s own address', async () => {
	const etag = (await ask(plain, '/2023/11/x.html')).res.headers.get('etag');
	assert.deepEqual(short(await ask(plain, '/2023/11/x.html', { headers: { 'if-none-match': etag } })), [304, null, '']);
	assert.equal((await ask(plain, '/2023/11/x.html', { headers: { 'if-none-match': '"older"' } })).status, 200);
});

test('every page extension, in any letter case; a percent-encoded name in any spelling', async () => {
	for (const ext of ['html', 'htm', 'php', 'asp', 'aspx', 'jsp', 'shtml', 'cfm', 'HTML', 'Php']) {
		const r = await ask(plain, '/old.' + ext, { site: { files: { [`/old.${ext}/index.html`]: 'OLD' } } });
		assert.deepEqual(short(r), [200, null, 'OLD'], ext);
	}
	for (const p of ['/caf%C3%A9.html', '/caf%c3%a9.html', '/caf%C3%A9%2Ehtml']) assert.deepEqual(short(await ask(plain, p)), [200, null, 'PAGE CAFE'], p);
	assert.deepEqual(short(await ask(plain, '/a,b.html')), [200, null, 'PAGE COMMA'], 'the asset server spells the comma %2C');
});

test('the markdown twin and Vary are what the slash address answers', async () => {
	const md = { headers: { accept: 'text/markdown' } };
	assert.deepEqual(short(await ask(full, '/2023/11/x.html', md)), [200, null, '# X\n']);
	const page = await ask(full, '/2023/11/x.html', { headers: { accept: HTML } });
	assert.deepEqual([page.status, page.body, page.res.headers.get('vary')], [200, 'PAGE X', 'Accept']);
});

// ── members-only ────────────────────────────────────────────────────────────────────────────────

test('a members-only page is refused at both spellings, and asked about under one path', async () => {
	for (const p of ['/2023/11/members.html', '/2023/11/members.html/', '/2023/11/members%2Ehtml']) {
		for (const accept of [HTML, 'application/json']) {
			const r = await ask(full, p, { headers: { accept } });
			assert.equal(r.status, 404, p);
			assert.ok(!r.body.includes('PAGE MEMBERS'), p);
			assert.deepEqual(r.verdicts.filter((v) => v !== '/2023/11/members.html'), []);
			assert.ok(r.verdicts.length > 0);
		}
		const unbound = await ask(full, p, { env: { SEAMLINK: undefined } });
		assert.equal(unbound.status, 503, p);
	}
});

test('a member reads it at both spellings, and no shared cache keeps it', async () => {
	for (const p of ['/2023/11/members.html', '/2023/11/members.html/']) {
		const r = await ask(full, p, { allow: true });
		assert.deepEqual(short(r), [200, null, 'PAGE MEMBERS'], p);
		assert.equal(r.res.headers.get('cache-control'), 'private, no-cache');
	}
});

test('the page behind the redirect passes the gate itself: a verdict that turns to no in between refuses', async () => {
	let answers = [true, false];
	const env = { SEAMLINK: { fetch: async () => new Response(JSON.stringify({ allow: answers.shift() ?? false }), { headers: { 'content-type': 'application/json' } }) } };
	const r = await ask(full, '/2023/11/members.html', { env });
	assert.equal(r.status, 404);
	assert.ok(!r.body.includes('PAGE MEMBERS'));
});

// ── redirects somebody wrote ────────────────────────────────────────────────────────────────────

test('a redirect written for the address still redirects', async () => {
	for (const [to, status] of [['/new/', 301], ['/2023/11/x/', 301], ['https://other.example/2023/11/x.html/', 302], ['/2023/11/x.html/?from=old', 301]]) {
		const r = await ask(plain, '/2023/11/x.html', { site: { redirects: { '/2023/11/x.html': [status, to] } } });
		assert.deepEqual([r.status, r.location, r.asked.length], [status, to, 1], to);
	}
});

test('a rule that only adds the slash is the same page: answered there, whatever its status', async () => {
	for (const status of [301, 302, 308]) {
		const r = await ask(plain, '/2023/11/x.html', { site: { redirects: { '/2023/11/x.html': [status, '/2023/11/x.html/'] } } });
		assert.deepEqual(short(r), [200, null, 'PAGE X']);
	}
});

test('a redirect written for the slash address is the answer', async () => {
	const r = await ask(plain, '/2023/11/x.html', { site: { redirects: { '/2023/11/x.html/': [301, '/new/'] } } });
	assert.deepEqual([r.status, r.location], [301, '/new/']);
});

test('one more look and never a third, even where every address adds a slash or two point at each other', async () => {
	const looks = [];
	const env = { ASSETS: { fetch: async (req) => { const u = new URL(req.url); looks.push(u.pathname); return new Response(null, { status: 307, headers: { location: u.pathname + '/' } }); } } };
	const r = await ask(plain, '/loop.html', { env });
	assert.deepEqual(looks, ['/loop.html', '/loop.html/']);
	assert.equal(r.status, 307);
	const back = await ask(plain, '/2023/11/x.html', { site: { redirects: { '/2023/11/x.html/': [301, '/2023/11/x.html'] } } });
	assert.deepEqual([back.status, back.location, back.asked.length], [301, '/2023/11/x.html', 2]);
});

test('the redirect to the canonical host is untouched', async () => {
	const www = await ask(full, '/2023/11/x.html?a=1', { origin: 'https://www.example.com' });
	assert.deepEqual([www.status, www.location, www.asked], [301, 'https://example.com/2023/11/x.html?a=1', []]);
	const byHeader = await ask(full, '/2023/11/x.html', { headers: { host: 'www.example.com' } });
	assert.deepEqual([byHeader.status, byHeader.location], [301, 'https://example.com/2023/11/x.html']);
});

// ── everything else keeps its answer ────────────────────────────────────────────────────────────

test('an address without a page extension keeps the asset server\'s redirect', async () => {
	for (const w of [plain, slashless, full]) {
		assert.deepEqual(short(await ask(w, '/about?a=1')), [307, '/about/?a=1', '']);
		assert.deepEqual(short(await ask(w, '/v1.2')), [307, '/v1.2/', '']);
	}
});

test('a file name the asset server cuts off keeps its redirect', async () => {
	for (const [p, to] of [['/bare.html', '/bare'], ['/index.html', '/'], ['/docs/index.html', '/docs/']]) {
		assert.deepEqual(short(await ask(plain, p)), [307, to, ''], p);
	}
});

test('a .html address with no page is 404, counted once under the address that was asked for', async () => {
	const r = await ask(full, '/2023/11/none.html', { headers: { accept: HTML } });
	assert.deepEqual(short(r), [404, null, 'NOT FOUND']);
	assert.deepEqual(r.points.map((p) => p.blobs[0]), ['/2023/11/none.html']);
	const ruled = await ask(full, '/gone.html', { headers: { accept: HTML }, site: { redirects: { '/gone.html': [301, '/gone.html/'] } } });
	assert.equal(ruled.status, 404);
	assert.deepEqual(ruled.points.map((p) => p.blobs[0]), ['/gone.html']);
});

test('the copy kept of a page that is gone is still a 404', async () => {
	const kept = { headers: { '/2023/11/x.html/index.html': { 'cache-control': 'public, s-maxage=604800' } } };
	const r = await ask(plain, '/2023/11/x.html', { site: kept });
	assert.equal(r.status, 404);
	assert.ok(!r.body.includes('PAGE X'));
});

test('any other method keeps its first answer', async () => {
	const r = await ask(plain, '/2023/11/x.html', { method: 'POST', body: 'a=1' });
	assert.deepEqual([r.status, r.location, r.asked.length], [307, '/2023/11/x.html/', 1]);
});
