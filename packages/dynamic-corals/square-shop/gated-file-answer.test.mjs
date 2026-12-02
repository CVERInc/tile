// The Site Worker's answer for a members-only FILE (a picture, a sound, a video, an attachment)
// and for the members-only page itself. Emits a real worker and drives default.fetch with a mock
// RSP binding and a mock ASSETS, the same shape as gated-refusal-page.test.mjs.
//
//   allowed  → the asset server's answer with `cache-control: private, no-cache`, whatever the
//              Site's own cache rule for the path said; status, body and every other header are
//              the asset server's, for GET, HEAD, a conditional GET (304) and a Range request;
//   refused  → a picture, sound or video gets no HTML whatever Accept says (the JSON refusal, its
//              status and `private, no-store`); any other file keeps the split: a navigation gets
//              the Site's refusal page, any other request JSON;
//   matching → every spelling of a listed file is gated, a public file is never asked about, and
//              the rule keys of a long list are computed once, not on every request.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const workDir = mkdtempSync(join(tmpdir(), 'gated-file-answer-'));
const BINDING = 'SEAMLINK';
const CONTRACT = {
	schemaVersion: 2,
	bindingName: BINDING,
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store, fixture-marker' },
	forward: [{ match: 'prefix', value: '/zapi/', methods: ['GET', 'POST'] }],
	siteOwnedBuyerPages: [
		{ path: '/tiers', method: 'GET', kind: 'membership', factsPath: '/zapi/tier-facts' },
		{ path: '/hub', method: 'GET', kind: 'account', factsPath: '/zapi/hub-facts' }
	]
};
const POST = '/blog/members-note';
const PICTURE = '/cover-photo.jpg';
const VIDEO = '/clip.mp4';
const SOUND = '/talk.mp3';
const PDF = '/guide.pdf';
const PUBLIC_PICTURE = '/public-photo.jpg';

let emitted = 0;
async function emitWorker(paths) {
	const manifest = join(workDir, 'verdict-' + (++emitted) + '.json');
	writeFileSync(manifest, JSON.stringify({ schemaVersion: 1, paths }));
	const contract = join(workDir, 'contract-' + emitted + '.json');
	writeFileSync(contract, JSON.stringify(CONTRACT));
	const out = join(workDir, 'worker-' + emitted + '.mjs');
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--site-id', 'site-1', '--api-contract', contract,
		'--gated-manifest', manifest, '--api', 'https://api.example', '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
	return (await import(pathToFileURL(out).href)).default;
}
const worker = await emitWorker([POST, PICTURE, VIDEO, SOUND, PDF]);

// The Owner's `_headers` gives every file a year; the asset server answers ETag, conditional GET,
// HEAD and Range the way Workers Static Assets does.
const OWNER_RULE = 'public, max-age=31536000, immutable';
const FILE_BYTES = 'FILE-BYTES-0123456789';
const SHELL = '<!doctype html><html lang="en-US"><head><title>Donor</title></head><body><header>NAV</header><main><p>HOME</p></main><footer>FOOT</footer></body></html>';

function makeEnv({ verdict, binding = true } = {}) {
	const asked = [];
	const assets = [];
	const env = {
		ASSETS: { fetch: async (req) => {
			const request = typeof req === 'string' ? new Request(req) : req;
			const url = new URL(request.url);
			assets.push(url.pathname);
			if (url.pathname === '/') return new Response(SHELL, { status: 200, headers: { 'content-type': 'text/html' } });
			const type = url.pathname === POST ? 'text/html; charset=utf-8' : 'application/octet-stream';
			const headers = { 'content-type': type, etag: '"v1"', 'cache-control': OWNER_RULE, 'x-owner-header': 'kept' };
			if (request.headers.get('if-none-match') === '"v1"') return new Response(null, { status: 304, headers });
			const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') || '');
			if (range) {
				const part = FILE_BYTES.slice(Number(range[1]), Number(range[2]) + 1);
				return new Response(request.method === 'HEAD' ? null : part, { status: 206, headers: { ...headers, 'content-range': `bytes ${range[1]}-${range[2]}/${FILE_BYTES.length}` } });
			}
			return new Response(request.method === 'HEAD' ? null : FILE_BYTES, { status: 200, headers });
		} }
	};
	if (binding) env[BINDING] = { fetch: async (req) => {
		const url = new URL(req.url);
		if (url.pathname !== '/seam/site-verdict-v2') return new Response('{}', { status: 404 });
		asked.push(url.searchParams.get('path'));
		if (verdict === 'throw') throw new Error('down');
		return new Response(JSON.stringify(verdict), { status: 200, headers: { 'content-type': 'application/json' } });
	} };
	return { env, asked, assets };
}
const ALLOW = { allow: true, reason: 'member' };
const MEMBERS = { allow: false, reason: 'members_only' };
const NAVIGATION = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8' };
const IMAGE = { accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8' };
const ask = (env, path, init = {}) => worker.fetch(new Request('https://s.example' + path, init), env, {});

const headersExcept = (res, name) => [...res.headers].filter(([k]) => k !== name).sort(([a], [b]) => (a < b ? -1 : 1));

// ── allowed: private, no-cache over the Owner's rule ────────────────────────────────────────────

test('member GET of a members-only file and page: private, no-cache over the Owner rule; all else the asset answer', async () => {
	for (const path of [PICTURE, VIDEO, PDF, POST]) {
		const { env, asked } = makeEnv({ verdict: ALLOW });
		const direct = await env.ASSETS.fetch(new Request('https://s.example' + path));
		const res = await ask(env, path, { headers: { cookie: 'member=1' } });
		assert.equal(res.status, 200, path);
		assert.equal(res.headers.get('cache-control'), 'private, no-cache', path);
		assert.deepEqual(headersExcept(res, 'cache-control'), headersExcept(direct, 'cache-control'), path + ': every other header unchanged');
		assert.equal(await res.text(), FILE_BYTES, path);
		assert.deepEqual(asked, [path], path + ': one verdict, asked about the listed path');
	}
});

test('member HEAD: private, no-cache, no body, the asset headers', async () => {
	const { env, asked } = makeEnv({ verdict: ALLOW });
	const res = await ask(env, PICTURE, { method: 'HEAD' });
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), 'private, no-cache');
	assert.equal(res.headers.get('etag'), '"v1"');
	assert.equal(res.headers.get('x-owner-header'), 'kept');
	assert.equal(await res.text(), '');
	assert.deepEqual(asked, [PICTURE]);
});

test('member conditional GET: the 304 passes the gate and carries private, no-cache', async () => {
	const { env, asked } = makeEnv({ verdict: ALLOW });
	const res = await ask(env, PICTURE, { headers: { 'if-none-match': '"v1"' } });
	assert.equal(res.status, 304);
	assert.equal(res.headers.get('cache-control'), 'private, no-cache');
	assert.equal(res.headers.get('etag'), '"v1"');
	assert.equal(await res.text(), '');
	assert.deepEqual(asked, [PICTURE], 'the revalidation asked the verdict too');
});

test('member Range request of a video: the 206 part with private, no-cache', async () => {
	const { env, asked } = makeEnv({ verdict: ALLOW });
	const res = await ask(env, VIDEO, { headers: { range: 'bytes=0-3' } });
	assert.equal(res.status, 206);
	assert.equal(res.headers.get('content-range'), 'bytes 0-3/' + FILE_BYTES.length);
	assert.equal(res.headers.get('cache-control'), 'private, no-cache');
	assert.equal(await res.text(), 'FILE');
	assert.deepEqual(asked, [VIDEO]);
});

// A Pages preserved copy (200, `public, s-maxage=604800`) of a gated path never reaches a visitor as
// a 200. For a member the allowed answer leaves it to the not-found guard, which
// emit-gone-page-guard.test.mjs proves for a verdict-allowed page ("the branches that also serve an
// ASSETS body…"); here the same for files, member and non-member, through the default export.
test('a preserved copy of a gated file is never a 200, for a member and for a non-member', async () => {
	const PRESERVED = 'public, s-maxage=604800';
	for (const [who, verdict] of [['member', ALLOW], ['non-member', MEMBERS]]) {
		for (const [path, headers] of [[PICTURE, IMAGE], [PDF, NAVIGATION], [POST, NAVIGATION]]) {
			const name = who + ' ' + path;
			const { env } = makeEnv({ verdict });
			const live = env.ASSETS.fetch;
			env.ASSETS.fetch = async (req) => {
				const url = new URL(typeof req === 'string' ? req : req.url);
				if (url.pathname === path) return new Response('OLD-PRESERVED-BYTES', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': PRESERVED } });
				return live(req);
			};
			const res = await ask(env, path, { headers });
			assert.equal(res.status, 404, name);
			assert.notEqual(res.headers.get('cache-control'), PRESERVED, name);
			assert.match(res.headers.get('cache-control'), /no-store/, name);
			assert.doesNotMatch(await res.text(), /OLD-PRESERVED-BYTES/, name);
		}
	}
});

// ── refused: no HTML for a picture, sound or video ──────────────────────────────────────────────

function assertJsonRefusal(res, status, body, name) {
	assert.equal(res.status, status, name);
	assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8', name);
	assert.equal(res.headers.get('cache-control'), 'private, no-store', name);
	return res.text().then((text) => assert.equal(text, body, name));
}

test('a refused picture, sound or video has no HTML, for an image request and for a navigation', async () => {
	for (const path of [PICTURE, VIDEO, SOUND, '/cover-photo%2Ejpg']) {
		for (const [name, headers] of [['image request', IMAGE], ['navigation', NAVIGATION], ['bare text/html', { accept: 'text/html' }]]) {
			const { env, assets } = makeEnv({ verdict: MEMBERS });
			const res = await ask(env, path, { headers });
			await assertJsonRefusal(res, 404, '{"error":"blocked"}', path + ' ' + name);
			assert.deepEqual(assets, [], path + ' ' + name + ': neither the file nor a shell is fetched');
		}
	}
});

test('a refused PDF: a navigation gets the Site refusal page, any other request JSON', async () => {
	const { env, assets } = makeEnv({ verdict: MEMBERS });
	const page = await ask(env, PDF, { headers: NAVIGATION });
	assert.equal(page.status, 404);
	assert.match(page.headers.get('content-type'), /^text\/html/);
	assert.equal(page.headers.get('cache-control'), 'private, no-store');
	const html = await page.text();
	assert.match(html, /data-ejecta-gate-state="members-only"/);
	assert.doesNotMatch(html, /FILE-BYTES/);
	assert.deepEqual(assets, ['/'], 'only the shell is fetched');
	const other = makeEnv({ verdict: MEMBERS });
	await assertJsonRefusal(await ask(other.env, PDF, { headers: { accept: '*/*' } }), 404, '{"error":"blocked"}', 'PDF */*');
});

test('502 and 503 stay JSON for picture files, navigation included', async () => {
	for (const path of [PICTURE, VIDEO]) {
		const down = makeEnv({ verdict: 'throw' });
		await assertJsonRefusal(await ask(down.env, path, { headers: NAVIGATION }), 502, '{"error":"site_verdict_unavailable"}', path + ' unavailable');
		assert.deepEqual(down.assets, []);
		const unwired = makeEnv({ binding: false });
		await assertJsonRefusal(await ask(unwired.env, path, { headers: NAVIGATION }), 503, '{"error":"site_verdict_binding_missing"}', path + ' binding missing');
		assert.deepEqual(unwired.assets, []);
	}
});

test('a refused Range request of a video asks the verdict and carries no byte of the file', async () => {
	for (const headers of [{ range: 'bytes=0-3' }, { range: 'bytes=0-3', ...NAVIGATION }]) {
		const { env, asked, assets } = makeEnv({ verdict: MEMBERS });
		const res = await ask(env, VIDEO, { headers });
		assert.equal(res.status, 404);
		assert.equal(res.headers.get('content-range'), null);
		const body = await res.text();
		assert.equal(body, '{"error":"blocked"}');
		assert.deepEqual(asked, [VIDEO], 'the Range request asked the verdict');
		assert.deepEqual(assets, [], 'the file was never fetched');
	}
});

// ── matching ─────────────────────────────────────────────────────────────────────────────────────

test('encoded, doubled-slash and trailing-slash spellings of a listed file are gated', async () => {
	for (const spelling of ['/cover-photo%2Ejpg', '/%63over-photo.jpg', '//cover-photo.jpg', '/x/../cover-photo.jpg', '/cover-photo.jpg/', '/cover-photo.jpg?v=2']) {
		const { env, asked, assets } = makeEnv({ verdict: MEMBERS });
		const res = await ask(env, spelling, { headers: NAVIGATION });
		await assertJsonRefusal(res, 404, '{"error":"blocked"}', spelling);
		assert.deepEqual(asked, [PICTURE], spelling + ': asked about the listed path');
		assert.deepEqual(assets, [], spelling + ': never handed to ASSETS');
	}
});

test('a public file makes no verdict call and is served as the asset server answers it', async () => {
	const { env, asked } = makeEnv({ verdict: MEMBERS });
	const res = await ask(env, PUBLIC_PICTURE, { headers: IMAGE });
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), OWNER_RULE, 'a public file keeps the Owner rule');
	assert.equal(await res.text(), FILE_BYTES);
	assert.deepEqual(asked, []);
});

test('5,000 listed files: their rule keys are computed once, not on every request', async () => {
	const paths = Array.from({ length: 5000 }, (_, i) => '/files/photo-' + i + '.jpg');
	const big = await emitWorker(paths);
	const { env, asked } = makeEnv({ verdict: ALLOW });
	const real = globalThis.decodeURIComponent;
	let calls = 0;
	const counted = (s) => { calls += 1; return real(s); };
	const perRequest = [];
	try {
		globalThis.decodeURIComponent = counted;
		for (const path of ['/files/photo-4999.jpg', '/files/photo-0.jpg', '/files/photo-2500.jpg', '/files/public.jpg']) {
			calls = 0;
			const res = await big.fetch(new Request('https://s.example' + path), env, {});
			await res.arrayBuffer();
			perRequest.push(calls);
		}
	} finally { globalThis.decodeURIComponent = real; }
	assert.deepEqual(asked, ['/files/photo-4999.jpg', '/files/photo-0.jpg', '/files/photo-2500.jpg'], 'every listed file gated, the public one not');
	assert.ok(perRequest[0] >= 5000, 'the first request computes the keys: ' + perRequest[0]);
	for (const n of perRequest.slice(1)) assert.ok(n < 20, 'a later request computes only its own path key: ' + perRequest.join(','));
});

test('member GET: the cache rules addressed to a CDN alone are removed, so no CDN in front of the Site keeps the file', async () => {
	const CDN_RULES = { 'cdn-cache-control': 'max-age=31536000', 'cloudflare-cdn-cache-control': 'max-age=31536000', 'surrogate-control': 'max-age=31536000' };
	for (const path of [PICTURE, POST]) {
		const { env, asked } = makeEnv({ verdict: ALLOW });
		const assetsFetch = env.ASSETS.fetch;
		env.ASSETS.fetch = async (req) => {
			const res = await assetsFetch(req);
			const headers = new Headers(res.headers);
			for (const [k, v] of Object.entries(CDN_RULES)) headers.set(k, v);
			return new Response(res.body, { status: res.status, headers });
		};
		const direct = await env.ASSETS.fetch(new Request('https://s.example' + path));
		for (const k of Object.keys(CDN_RULES)) assert.equal(direct.headers.get(k), CDN_RULES[k], path + ': the asset answer carries ' + k);
		const res = await ask(env, path, { headers: { cookie: 'member=1' } });
		assert.equal(res.status, 200, path);
		assert.equal(res.headers.get('cache-control'), 'private, no-cache', path);
		for (const k of Object.keys(CDN_RULES)) assert.equal(res.headers.get(k), null, path + ': no ' + k);
		assert.equal(res.headers.get('x-owner-header'), 'kept', path + ': other Owner headers stay');
		assert.equal(await res.text(), FILE_BYTES, path);
		assert.deepEqual(asked, [path], path);
	}
});
