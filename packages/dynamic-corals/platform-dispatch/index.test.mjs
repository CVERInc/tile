import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	handleRequest, capabilityFetch, bypassResponse, matchesWorkerFirst,
	PUBLIC_CATALOG_PATHS, STUB_READ_PATHS, SITE_SHELL_PATH, SITE_STAMP_PATH
} from './index.mjs';

const HOST = 'shop.example.com';

function harness({ mapping, rspCalls = [], dispatchCalls = [], dispatcherGet, noRsp, noDispatcher, exportsStub = true } = {}) {
	const kvCalls = [];
	const map = mapping ?? { [HOST]: { worker: 'site-a', generation: 7 } };
	const env = {
		HOST_ROUTES: { async get(k, t) { kvCalls.push([k, t]); return k in map ? map[k] : null; } }
	};
	if (!noRsp) env.RSP = { async fetch(req) { rspCalls.push(req); return new Response('rsp-body', { status: 201, headers: { 'x-from': 'rsp' } }); } };
	if (!noDispatcher) {
		env.DISPATCHER = {
			get(name, opts) {
				dispatchCalls.push({ name, opts });
				if (dispatcherGet) return dispatcherGet(name, opts);
				return { async fetch(req) { return new Response('site:' + name); } };
			}
		};
	}
	const stubs = [];
	const ctx = exportsStub ? { exports: { Connector(o) { const s = { __stub: true, props: o.props }; stubs.push(s); return s; } } } : {};
	return { env, ctx, rspCalls, dispatchCalls, kvCalls, stubs };
}

const req = (path, init = {}, host = HOST) => new Request(`https://${host}${path}`, init);

test('/api/* reaches RSP verbatim with the customer Host, Origin, method, body and headers', async () => {
	const h = harness();
	const body = '{"a":1}';
	const r = req('/api/cart/items?x=1', {
		method: 'POST', body,
		headers: { origin: `https://${HOST}`, cookie: 'sid=abc', 'content-type': 'application/json', 'x-custom': 'k' }
	});
	const res = await handleRequest(r, h.env, h.ctx);
	assert.equal(res.status, 201);
	assert.equal(h.rspCalls.length, 1);
	const seen = h.rspCalls[0];
	assert.equal(seen, r, 'the very same Request object is handed over');
	assert.equal(new URL(seen.url).host, HOST);
	assert.equal(seen.method, 'POST');
	assert.equal(seen.headers.get('origin'), `https://${HOST}`);
	assert.equal(seen.headers.get('cookie'), 'sid=abc');
	assert.equal(await seen.text(), body);
	assert.equal(seen.headers.has('x-forwarded-host'), false);
	assert.equal(h.dispatchCalls.length, 0);
});

test('X-Forwarded-Host is never set (and a client-supplied one is not rewritten)', async () => {
	const h = harness();
	await handleRequest(req('/api/x'), h.env, h.ctx);
	await handleRequest(req('/page'), h.env, h.ctx);
	assert.equal(h.rspCalls[0].headers.has('x-forwarded-host'), false);
	const r = req('/api/x', { headers: { 'x-forwarded-host': 'other.example.net' } });
	await handleRequest(r, h.env, h.ctx);
	assert.equal(h.rspCalls[1].headers.get('x-forwarded-host'), 'other.example.net');
});

test('unknown host: 404 and RSP/dispatcher untouched', async () => {
	const h = harness();
	for (const p of ['/api/anything', '/page']) {
		const res = await handleRequest(req(p, {}, 'nope.example.org'), h.env, h.ctx);
		assert.equal(res.status, 404);
	}
	assert.equal(h.rspCalls.length, 0);
	assert.equal(h.dispatchCalls.length, 0);
});

test('host lookup is case-insensitive and ignores a trailing dot', async () => {
	const h = harness();
	const res = await handleRequest(new Request('https://SHOP.Example.com./page'), h.env, h.ctx);
	assert.equal(res.status, 200);
	assert.equal(h.kvCalls[0][0], HOST);
});

test('/apix is not forwarded to RSP; it goes to the Site Worker', async () => {
	const h = harness();
	for (const p of ['/apix', '/apix/foo', '/api']) {
		const res = await handleRequest(req(p), h.env, h.ctx);
		assert.equal(await res.text(), 'site:site-a');
	}
	assert.equal(h.rspCalls.length, 0);
});

test('non-/api paths dispatch to the mapped worker with an unmodified request', async () => {
	const h = harness();
	const r = req('/membership');
	const res = await handleRequest(r, h.env, h.ctx);
	assert.equal(await res.text(), 'site:site-a');
	assert.equal(h.dispatchCalls[0].name, 'site-a');
	assert.equal(h.rspCalls.length, 0);
});

test('cf-worker rule: only GET on public catalog paths pass; everything else 403', async () => {
	const h = harness();
	const w = { 'cf-worker': 'example.com' };
	for (const p of PUBLIC_CATALOG_PATHS) {
		const res = await handleRequest(req(p + '?slug=a', { headers: w }), h.env, h.ctx);
		assert.equal(res.status, 201, p);
	}
	assert.equal(h.rspCalls.length, PUBLIC_CATALOG_PATHS.length);
	const denied = [
		['GET', '/membership'],
		['GET', '/api/cart'],
		['GET', '/api/v2/shop/catalog/other'],
		['GET', '/api/v2/storefront/native'],
		['POST', '/api/v2/shop/catalog'],
		['HEAD', '/api/v2/shop/catalog'],
		['GET', '/apix']
	];
	for (const [method, p] of denied) {
		const res = await handleRequest(req(p, { method, headers: w }), h.env, h.ctx);
		assert.equal(res.status, 403, `${method} ${p}`);
	}
	assert.equal(h.rspCalls.length, PUBLIC_CATALOG_PATHS.length);
	assert.equal(h.dispatchCalls.length, 0);
	// Without the header the same paths are not subject to the rule.
	assert.equal((await handleRequest(req('/api/cart'), h.env, h.ctx)).status, 201);
});

test('cf-worker rule: GET on the build stamp reaches the Site Worker, so the publish gate can read it', async () => {
	const h = harness();
	const w = { 'cf-worker': 'example.com' };
	assert.equal(SITE_STAMP_PATH, '/_reef/build.json');
	const res = await handleRequest(req(SITE_STAMP_PATH, { headers: w, redirect: 'manual' }), h.env, h.ctx);
	assert.equal(res.status, 200);
	assert.equal(await res.text(), 'site:site-a');
	assert.equal(h.dispatchCalls.length, 1);
	assert.equal(h.rspCalls.length, 0);
	// Only GET on exactly the stamp path: other methods and neighbouring paths stay 403.
	for (const [method, p] of [['HEAD', SITE_STAMP_PATH], ['POST', SITE_STAMP_PATH], ['GET', '/_reef/'], ['GET', '/_reef/build.json/x'], ['GET', '/_reef/other.json']]) {
		const denied = await handleRequest(req(p, { method, headers: w }), h.env, h.ctx);
		assert.equal(denied.status, 403, `${method} ${p}`);
	}
	assert.equal(h.dispatchCalls.length, 1);
});

test('cf-worker rule: GET on the Site shell (/) reaches the Site Worker, so a server-side <html lang> read gets the page', async () => {
	const h = harness();
	const w = { 'cf-worker': 'example.com', accept: 'text/html' };
	assert.equal(SITE_SHELL_PATH, '/');
	const res = await handleRequest(req('/', { headers: w, redirect: 'manual' }), h.env, h.ctx);
	assert.equal(res.status, 200);
	assert.equal(await res.text(), 'site:site-a');
	assert.equal(h.dispatchCalls.length, 1);
	assert.equal(h.rspCalls.length, 0);
	// Only GET on exactly the shell path: other methods and other pages stay 403.
	for (const [method, p] of [['HEAD', '/'], ['POST', '/'], ['GET', '/index.html'], ['GET', '/account']]) {
		const denied = await handleRequest(req(p, { method, headers: w }), h.env, h.ctx);
		assert.equal(denied.status, 403, `${method} ${p}`);
	}
	assert.equal(h.dispatchCalls.length, 1);
	// An unknown host stays 404 with the header too.
	assert.equal((await handleRequest(req('/', { headers: w }, 'nope.example.com'), h.env, h.ctx)).status, 404);
});

test('stub is built per request from ctx.exports and passed in props', async () => {
	const h = harness();
	await handleRequest(req('/a'), h.env, h.ctx);
	await handleRequest(req('/b'), h.env, h.ctx);
	assert.equal(h.stubs.length, 2);
	assert.notEqual(h.dispatchCalls[0].opts.props.CONNECTOR, h.dispatchCalls[1].opts.props.CONNECTOR);
	assert.deepEqual(h.stubs[0].props, { host: HOST, worker: 'site-a', generation: 7 });
	assert.equal(h.dispatchCalls[0].opts.props.generation, 7);
});

test('no ctx.exports: no stub prop, request still dispatched', async () => {
	const h = harness({ exportsStub: false });
	const res = await handleRequest(req('/a'), h.env, h.ctx);
	assert.equal(await res.text(), 'site:site-a');
	assert.equal('CONNECTOR' in h.dispatchCalls[0].opts.props, false);
});

test('user-Worker-first list: stub only for matching paths, negation wins', async () => {
	const mapping = { [HOST]: { worker: 'site-a', generation: 1, runWorkerFirst: ['/membership', '/account/*', '/*', '!/assets/*'] } };
	const h = harness({ mapping });
	await handleRequest(req('/membership'), h.env, h.ctx);
	await handleRequest(req('/assets/app.css'), h.env, h.ctx);
	assert.equal('CONNECTOR' in h.dispatchCalls[0].opts.props, true);
	assert.equal('CONNECTOR' in h.dispatchCalls[1].opts.props, false);
	assert.equal(h.dispatchCalls.length, 2, 'excluded path still reaches the worker (assets live there)');
	assert.equal(matchesWorkerFirst(['/a/*'], '/a/b'), true);
	assert.equal(matchesWorkerFirst(['/a/*'], '/ab'), false);
	assert.equal(matchesWorkerFirst(['/a.b'], '/axb'), false);
});

test('/api/ is answered by dispatch even when the worker-first list matches it', async () => {
	const mapping = { [HOST]: { worker: 'site-a', runWorkerFirst: ['/*'] } };
	const h = harness({ mapping });
	await handleRequest(req('/api/x'), h.env, h.ctx);
	assert.equal(h.rspCalls.length, 1);
	assert.equal(h.dispatchCalls.length, 0);
});

test('bypass switch serves the missing-binding 503 and touches nothing', async () => {
	for (const v of ['1', 'true', 'on', ' TRUE ']) {
		const h = harness();
		h.env.DISPATCH_BYPASS = v;
		for (const p of ['/api/x', '/page']) {
			const res = await handleRequest(req(p), h.env, h.ctx);
			assert.equal(res.status, 503);
		}
		assert.equal(h.kvCalls.length + h.rspCalls.length + h.dispatchCalls.length, 0);
	}
	const h = harness();
	h.env.DISPATCH_BYPASS = '';
	assert.equal((await handleRequest(req('/page'), h.env, h.ctx)).status, 200);
});

// The generated Worker's response is built by bindingMissingResponse() in the
// template; evaluate the template's own source so any drift fails here.
test('bypass response equals the template missing-binding response byte for byte', async () => {
	const src = readFileSync(new URL('../square-shop/shop-function-template.js', import.meta.url), 'utf8');
	const from = src.indexOf('function transportJsonResponse(');
	const endMarker = src.indexOf('function bindingMissingResponse(');
	const to = src.indexOf('\n}\n', endMarker) + 3;
	assert.ok(from > 0 && endMarker > from && to > endMarker, 'template functions located');
	const templateFn = new Function(src.slice(from, to) + '\nreturn bindingMissingResponse;')();
	// Values of site-api-transport.contract.json: bindingName, onBindingMissing.
	const transport = { bindingName: 'RSP', onBindingMissing: { status: 503, cacheControl: 'private, no-store' } };
	const expected = templateFn(transport);
	const actual = bypassResponse();
	assert.equal(actual.status, expected.status);
	assert.deepEqual([...actual.headers].sort(), [...expected.headers].sort());
	assert.equal(await actual.text(), await expected.text());
});

test('missing RSP binding on /api/ serves the same 503', async () => {
	const h = harness({ noRsp: true });
	const res = await handleRequest(req('/api/x'), h.env, h.ctx);
	assert.equal(res.status, 503);
	assert.equal(await res.text(), await bypassResponse().text());
});

test('Worker not found (at get or at fetch) gets a defined 502, not a crash', async () => {
	const atGet = harness({ dispatcherGet() { throw new Error('Worker not found.'); } });
	const r1 = await handleRequest(req('/p'), atGet.env, atGet.ctx);
	assert.equal(r1.status, 502);
	assert.deepEqual(await r1.json(), { error: 'site_worker_not_found' });
	assert.equal(r1.headers.get('cache-control'), 'private, no-store');

	const atFetch = harness({ dispatcherGet: () => ({ fetch: async () => { throw new Error('Worker not found.'); } }) });
	assert.deepEqual(await (await handleRequest(req('/p'), atFetch.env, atFetch.ctx)).json(), { error: 'site_worker_not_found' });

	const other = harness({ dispatcherGet: () => ({ fetch: async () => { throw new Error('boom'); } }) });
	const r3 = await handleRequest(req('/p'), other.env, other.ctx);
	assert.equal(r3.status, 502);
	assert.deepEqual(await r3.json(), { error: 'site_worker_error' });
});

test('malformed mapping and KV failures are answered, never forwarded', async () => {
	for (const bad of [{ worker: '' }, { worker: '../x' }, { generation: 1 }, 'str']) {
		const h = harness({ mapping: { [HOST]: bad } });
		assert.equal((await handleRequest(req('/api/x'), h.env, h.ctx)).status, 502);
		assert.equal(h.rspCalls.length + h.dispatchCalls.length, 0);
	}
	const h = harness();
	h.env.HOST_ROUTES = { get: async () => { throw new Error('kv down'); } };
	assert.equal((await handleRequest(req('/api/x'), h.env, h.ctx)).status, 503);
	delete h.env.HOST_ROUTES;
	assert.equal((await handleRequest(req('/api/x'), h.env, h.ctx)).status, 503);
	assert.equal(h.rspCalls.length, 0);
});

test('missing DISPATCHER binding: 503 (RSP untouched)', async () => {
	const h = harness({ noDispatcher: true });
	assert.equal((await handleRequest(req('/page'), h.env, h.ctx)).status, 503);
	assert.equal(h.rspCalls.length, 0);
});

test('capability stub refuses the catalog paths (rate-limited per visitor; they travel the cf-worker rule)', async () => {
	const h = harness();
	for (const p of PUBLIC_CATALOG_PATHS) {
		assert.ok(!STUB_READ_PATHS.includes(p), p);
		assert.equal((await capabilityFetch(new Request('https://x.example.net' + p), h.env, { host: HOST })).status, 403, p);
	}
	assert.equal(h.rspCalls.length, 0);
});

test('capability stub: GET allowlist only, host fixed by props, headers carried', async () => {
	const h = harness();
	const props = { host: HOST };
	const ok = new Request('https://evil.example.net/api/membership/plans?x=1', { headers: { cookie: 'sid=1' } });
	const res = await capabilityFetch(ok, h.env, props);
	assert.equal(res.status, 201);
	assert.equal(new URL(h.rspCalls[0].url).host, HOST);
	assert.equal(new URL(h.rspCalls[0].url).search, '?x=1');
	assert.equal(h.rspCalls[0].headers.get('cookie'), 'sid=1');
	for (const p of STUB_READ_PATHS) {
		assert.equal((await capabilityFetch(new Request('https://x.example.net' + p), h.env, props)).status, 201, p);
	}
	const before = h.rspCalls.length;
	for (const [m, p] of [['POST', '/api/membership/plans'], ['GET', '/api/auth/logout'], ['GET', '/api/cart'], ['GET', '/billing/x']]) {
		const init = m === 'POST' ? { method: m, body: 'x' } : {};
		assert.equal((await capabilityFetch(new Request('https://x.example.net' + p, init), h.env, props)).status, 403, p);
	}
	assert.equal(h.rspCalls.length, before);
	assert.equal((await capabilityFetch(ok, h.env, undefined)).status, 403);
});

// ---- route-key entry (fetchRoute) and exported lookup ----
import { fetchRoute, lookup } from './index.mjs';

const KEY = 'preview:site1';
const PHOST = 'site1-preview.example.com';
const rmap = (extra = {}) => ({ [KEY]: { worker: 'site1-p1', generation: 3, ...extra }, [HOST]: { worker: 'site-a', generation: 7 } });

test('fetchRoute serves a route key through the dispatcher with the stub pinned to the passed host', async () => {
	const h = harness({ mapping: rmap() });
	const res = await fetchRoute(req('/page', {}, PHOST), h.env, h.ctx, { routeKey: KEY, host: 'Site1-Preview.Example.com.' });
	assert.equal(await res.text(), 'site:site1-p1');
	assert.deepEqual(h.kvCalls, [[KEY, 'json']]);
	assert.equal(h.stubs.length, 1);
	assert.equal(h.stubs[0].props.host, PHOST);
	assert.equal(h.stubs[0].props.worker, 'site1-p1');
	assert.equal(h.dispatchCalls[0].opts.props.generation, 3);
	assert.equal(h.rspCalls.length, 0);
});

test('fetchRoute sends /api/* and direct-forward paths to RSP verbatim', async () => {
	const h = harness({ mapping: rmap() });
	const r = req('/api/x', { method: 'POST', body: 'b' }, PHOST);
	const res = await fetchRoute(r, h.env, h.ctx, { routeKey: KEY, host: PHOST });
	assert.equal(res.status, 201);
	assert.equal(h.rspCalls[0], r);
	await fetchRoute(req('/seam/island.js', {}, PHOST), h.env, h.ctx, { routeKey: KEY, host: PHOST });
	assert.equal(h.rspCalls.length, 2);
	assert.equal(h.dispatchCalls.length, 0);
});

test('fetchRoute: unknown key is 404 with no RSP call', async () => {
	const h = harness({ mapping: rmap() });
	const res = await fetchRoute(req('/api/x', {}, PHOST), h.env, h.ctx, { routeKey: 'preview:nope', host: PHOST });
	assert.equal(res.status, 404);
	assert.equal(h.rspCalls.length, 0);
	assert.equal(h.dispatchCalls.length, 0);
});

test('fetchRoute refuses keys without the preview: prefix before any lookup', async () => {
	const h = harness({ mapping: rmap() });
	for (const routeKey of [HOST, 'site1', 'Preview:site1', undefined, null, 5]) {
		const res = await fetchRoute(req('/', {}, PHOST), h.env, h.ctx, { routeKey, host: PHOST });
		assert.equal(res.status, 400);
		assert.deepEqual(await res.json(), { error: 'route_key_invalid' });
	}
	assert.equal(h.kvCalls.length, 0);
	assert.equal(h.rspCalls.length, 0);
});

test('an entry with boundDomain serves exactly like one without', async () => {
	const plain = harness({ mapping: rmap() });
	const bound = harness({ mapping: rmap({ boundDomain: 'shop.example.org' }) });
	for (const h of [plain, bound]) {
		await fetchRoute(req('/page', {}, PHOST), h.env, h.ctx, { routeKey: KEY, host: PHOST });
		await fetchRoute(req('/api/y', {}, PHOST), h.env, h.ctx, { routeKey: KEY, host: PHOST });
		await handleRequest(req('/page', {}, HOST), h.env, h.ctx);
	}
	assert.deepEqual(bound.dispatchCalls.map((c) => [c.name, Object.keys(c.opts.props).sort(), c.opts.props.generation]),
		plain.dispatchCalls.map((c) => [c.name, Object.keys(c.opts.props).sort(), c.opts.props.generation]));
	assert.equal(bound.rspCalls.length, plain.rspCalls.length);
	assert.deepEqual(bound.stubs.map((s) => s.props), plain.stubs.map((s) => s.props));
});

test('lookup is exported and returns the documented shape', async () => {
	const h = harness({ mapping: rmap({ runWorkerFirst: ['/a/*'], boundDomain: 'shop.example.org' }) });
	const ok = await lookup(h.env, KEY);
	assert.deepEqual(ok, { entry: { worker: 'site1-p1', generation: 3, runWorkerFirst: ['/a/*'], boundDomain: 'shop.example.org' } });
	const miss = await lookup(h.env, 'preview:nope');
	assert.equal(miss.error.status, 404);
	assert.equal('entry' in miss, false);
	const bad = await lookup({ HOST_ROUTES: { async get() { return { worker: 5 }; } } }, KEY);
	assert.equal(bad.error.status, 502);
});

test('the Host path can never reach a preview: key (a hostname has no colon)', async () => {
	const h = harness({ mapping: rmap() });
	// A URL cannot carry ':' in its hostname (it parses as a port or fails), so lookup keys
	// derived from the Host never contain it and never equal a route key.
	assert.throws(() => new Request('https://preview:site1/page'));
	const res = await handleRequest(new Request('https://preview:443/page'), h.env, h.ctx);
	assert.equal(res.status, 404);
	assert.deepEqual(h.kvCalls, [['preview', 'json']]);
	assert.equal(h.dispatchCalls.length, 0);
});

// ---- public file read entry (fetchPublicFile, ./entry.mjs PublicFileRead) ----
import * as core from './index.mjs';

// A Site Worker that records exactly what it was handed.
function fileHarness(opts = {}) {
	const seen = [];
	const h = harness({
		...opts,
		dispatcherGet: (name, o) => ({
			async fetch(r) { seen.push({ request: r, props: o.props }); return new Response(r.method === 'HEAD' ? null : 'file:' + new URL(r.url).pathname, { status: 200 }); }
		})
	});
	return { ...h, seen };
}
const visitor = {
	cookie: 'sid=abc', authorization: 'Bearer t', 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.1',
	'cf-worker': 'example.com', origin: 'https://example.org', referer: 'https://example.org/p',
	accept: 'image/*', 'accept-encoding': 'gzip', 'if-none-match': '"e1"', 'if-modified-since': 'Tue, 01 Dec 2026 00:00:00 GMT',
	range: 'bytes=0-9', 'if-range': '"e1"', 'user-agent': 'reader/1', 'x-custom': 'k'
};

function assertUntouched(h, label) {
	assert.equal(h.rspCalls.length, 0, label + ': RSP called');
	assert.equal(h.dispatchCalls.length, 0, label + ': dispatcher called');
	assert.equal(h.seen.length, 0, label + ': Site Worker called');
	assert.equal(h.stubs.length, 0, label + ': stub built');
}

test('fetchPublicFile: GET of a file on a known host reaches the Site Worker with no stub and a stripped request', async () => {
	const h = fileHarness();
	const r = req('/icons/icon-192.png?v=2', { headers: visitor });
	const res = await core.fetchPublicFile(r, h.env);
	assert.equal(res.status, 200);
	assert.equal(await res.text(), 'file:/icons/icon-192.png');
	assert.deepEqual(h.kvCalls, [[HOST, 'json']]);
	assert.equal(h.dispatchCalls.length, 1);
	assert.equal(h.dispatchCalls[0].name, 'site-a');
	assert.deepEqual(h.dispatchCalls[0].opts.props, { generation: 7 }, 'no CONNECTOR prop, nothing but the generation');
	assert.equal(h.stubs.length, 0, 'no capability stub is ever built');
	assert.equal(h.rspCalls.length, 0);
	const got = h.seen[0].request;
	assert.notEqual(got, r, 'a new Request, not the incoming one');
	assert.equal(got.url, `https://${HOST}/icons/icon-192.png?v=2`);
	assert.equal(got.method, 'GET');
	assert.deepEqual([...got.headers.keys()].sort(),
		['accept', 'accept-encoding', 'if-modified-since', 'if-none-match', 'if-range', 'range']);
	for (const k of ['cookie', 'authorization', 'cf-connecting-ip', 'x-forwarded-for', 'cf-worker', 'origin', 'referer', 'user-agent', 'x-custom']) {
		assert.equal(got.headers.has(k), false, k);
	}
	assert.equal(got.headers.get('if-none-match'), '"e1"');
	assert.equal(r.headers.get('cookie'), 'sid=abc', 'the incoming request is not mutated');
});

test('fetchPublicFile: HEAD is allowed and carries no body', async () => {
	const h = fileHarness();
	const res = await core.fetchPublicFile(req('/favicon.ico', { method: 'HEAD', headers: visitor }), h.env);
	assert.equal(res.status, 200);
	assert.equal(h.seen[0].request.method, 'HEAD');
	assert.equal(h.seen[0].request.body, null);
	assert.equal(h.seen[0].request.headers.has('cookie'), false);
	assert.deepEqual(h.seen[0].props, { generation: 7 });
});

test('fetchPublicFile: the stub is absent even where the default path would build one', async () => {
	const h = fileHarness({ mapping: { [HOST]: { worker: 'site-a', generation: 7, runWorkerFirst: ['/*'] } } });
	await core.fetchPublicFile(req('/manifest.webmanifest'), h.env, h.ctx);
	assert.equal(h.stubs.length, 0);
	assert.equal(core.STUB_PROP in h.seen[0].props, false);
});

test('fetchPublicFile: every method but GET and HEAD is refused (403) before any lookup', async () => {
	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
		const h = fileHarness();
		const init = ['POST', 'PUT', 'PATCH'].includes(method) ? { method, body: 'x' } : { method };
		const res = await core.fetchPublicFile(req('/favicon.ico', init), h.env);
		assert.equal(res.status, 403, method);
		assert.deepEqual(await res.json(), { error: 'public_file_forbidden' });
		assert.equal(h.kvCalls.length, 0, method);
		assertUntouched(h, method);
	}
});

test('fetchPublicFile: /api/ and every direct-forward path are refused (403), nothing called', async () => {
	const paths = ['/api/x', '/api/', '/asset/x', '/seam/island.js',
		...core.DIRECT_FORWARD_RULES.map((r) => r.match === 'exact' ? r.value : r.value + 'a.png')];
	for (const method of ['GET', 'HEAD']) {
		for (const p of paths) {
			const h = fileHarness();
			const res = await core.fetchPublicFile(req(p, { method }), h.env);
			assert.equal(res.status, 403, `${method} ${p}`);
			assert.deepEqual(await res.json(), { error: 'public_file_forbidden' });
			assert.equal(h.kvCalls.length, 0);
			assertUntouched(h, `${method} ${p}`);
		}
	}
});

test('fetchPublicFile: paths that normalise into a refused path, or could, are refused', async () => {
	const cases = [
		'/api/../api/x', '/x/../api/y', '/%2e%2e/api/x', '/x/%2E%2E/asset/y', '/./seam/island.js', '/a\\..\\api\\x',
		'/api%2Fx', '/api%2fx', '/asset%2Fx', '/x%5capi%5cy', '/%61pi/x', '/%61sset/x', '/seam/island%2ejs',
		'//api/x', '/x//y.png', '/icons//a.png', '/%00', '/a%zz', '/x/%2e%2e%2fapi/y'
	];
	for (const p of cases) {
		const h = fileHarness();
		const res = await core.fetchPublicFile(req(p), h.env);
		assert.equal(res.status, 403, p);
		assert.deepEqual(await res.json(), { error: 'public_file_forbidden' }, p);
		assertUntouched(h, p);
	}
});

test('fetchPublicFile: a dot segment that resolves to an ordinary file is read at the resolved path', async () => {
	const h = fileHarness();
	const res = await core.fetchPublicFile(req('/api/../icons/a.png'), h.env);
	assert.equal(res.status, 200);
	assert.equal(new URL(h.seen[0].request.url).pathname, '/icons/a.png');
	for (const p of ['/apix', '/api', '/seam/other.js', '/assets/a.png', '/icons/a%20b.png', '/']) {
		const g = fileHarness();
		assert.equal((await core.fetchPublicFile(req(p), g.env)).status, 200, p);
	}
});

test('fetchPublicFile: unknown host is the lookup 404 unknown_host and nothing else is called', async () => {
	const h = fileHarness();
	const res = await core.fetchPublicFile(req('/favicon.ico', {}, 'nope.example.org'), h.env);
	assert.equal(res.status, 404);
	assert.deepEqual(await res.json(), { error: 'unknown_host' });
	const dflt = await handleRequest(req('/favicon.ico', {}, 'nope.example.org'), h.env, h.ctx);
	assert.equal(res.headers.get('cache-control'), dflt.headers.get('cache-control'));
	assert.deepEqual(h.kvCalls.map((c) => c[0]), ['nope.example.org', 'nope.example.org']);
	assertUntouched(h, 'unknown host');
});

test('fetchPublicFile: the host is the request hostname, case-folded and without a trailing dot', async () => {
	const h = fileHarness();
	await core.fetchPublicFile(new Request('https://SHOP.Example.com./a.png'), h.env);
	assert.deepEqual(h.kvCalls, [[HOST, 'json']]);
	assert.equal(h.seen.length, 1);
});

test('fetchPublicFile: bypass, malformed mapping and dispatcher failures answer like the default path', async () => {
	const by = fileHarness();
	by.env.DISPATCH_BYPASS = 'on';
	assert.equal((await core.fetchPublicFile(req('/a.png'), by.env)).status, 503);
	assert.equal(by.kvCalls.length, 0);
	assertUntouched(by, 'bypass');
	const bad = fileHarness({ mapping: { [HOST]: { worker: '../x' } } });
	assert.equal((await core.fetchPublicFile(req('/a.png'), bad.env)).status, 502);
	assertUntouched(bad, 'malformed');
	const nf = harness({ dispatcherGet() { throw new Error('Worker not found'); } });
	const res = await core.fetchPublicFile(req('/a.png'), nf.env);
	assert.equal(res.status, 502);
	assert.deepEqual(await res.json(), { error: 'site_worker_not_found' });
	const nod = harness({ noDispatcher: true });
	assert.equal((await core.fetchPublicFile(req('/a.png'), nod.env)).status, 503);
	assert.equal(nod.rspCalls.length, 0);
});

// A plain-function fetch never follows a redirect by itself; the runtime's binding fetch does,
// when the request's redirect mode is 'follow'. This Site Worker models that: it answers a
// redirect, counts every fetch it receives, and follows the Location itself if, and only if,
// the request it was handed asks for 'follow'.
function redirectHarness(location) {
	const seen = [];
	const h = harness({
		dispatcherGet: (name, o) => {
			const site = async (r) => {
				seen.push({ url: r.url, redirect: r.redirect, props: o.props });
				if (new URL(r.url).pathname === '/favicon.ico') {
					return new Response('original redirect body', {
						status: 302, headers: { location: location, 'set-cookie': 'a=b' }
					});
				}
				return new Response('followed:' + r.url, { status: 200 });
			};
			return {
				async fetch(r) {
					const res = await site(r);
					if (r.redirect === 'follow' && res.status >= 300 && res.status < 400) {
						return site(new Request(res.headers.get('location'), { method: r.method, headers: r.headers }));
					}
					return res;
				}
			};
		}
	});
	return { ...h, seen };
}

test('fetchPublicFile: the forwarded request never follows redirects, whatever the caller asked', async () => {
	for (const init of [{}, { redirect: 'follow' }, { redirect: 'manual' }, { redirect: 'error' }]) {
		const h = fileHarness();
		await core.fetchPublicFile(req('/favicon.ico', init), h.env);
		assert.equal(h.seen.length, 1);
		assert.equal(h.seen[0].request.redirect, 'manual', JSON.stringify(init));
	}
});

test('fetchPublicFile: a Site redirect comes back unchanged and is not fetched a second time', async () => {
	for (const location of [`https://${HOST}/api/x`, 'https://other.test/private']) {
		const h = redirectHarness(location);
		const target = '/favicon.ico?target=' + encodeURIComponent(location);
		const res = await core.fetchPublicFile(req(target, { redirect: 'manual', headers: { accept: 'image/*' } }), h.env);
		assert.equal(res.status, 302, location);
		assert.equal(res.headers.get('location'), location);
		assert.equal(res.headers.get('set-cookie'), 'a=b');
		assert.equal(await res.text(), 'original redirect body');
		assert.equal(h.seen.length, 1, 'exactly one downstream fetch: ' + location);
		assert.equal(h.seen[0].url, `https://${HOST}${target}`);
		assert.equal(h.dispatchCalls.length, 1);
		assert.equal(h.rspCalls.length, 0);
	}
});

test('the default entry still hands the Site Worker the incoming request and its redirect mode', async () => {
	for (const mode of ['follow', 'manual']) {
		const got = [];
		const h = harness({ mapping: rmap(), dispatcherGet: () => ({ async fetch(r) { got.push(r); return new Response('ok'); } }) });
		const page = req('/favicon.ico', { redirect: mode });
		await handleRequest(page, h.env, h.ctx);
		assert.equal(got.length, 1);
		assert.equal(got[0], page, 'the very same Request object');
		assert.equal(got[0].redirect, mode);
		const g2 = [];
		const r = harness({ mapping: rmap(), dispatcherGet: () => ({ async fetch(x) { g2.push(x); return new Response('ok'); } }) });
		const routed = req('/favicon.ico', { redirect: mode }, PHOST);
		await fetchRoute(routed, r.env, r.ctx, { routeKey: KEY, host: PHOST });
		assert.equal(g2[0], routed, 'fetchRoute: the very same Request object');
		assert.equal(g2[0].redirect, mode);
	}
});

test('the default entry and fetchRoute are unchanged by the public file read entry', async () => {
	const h = harness({ mapping: rmap() });
	const page = req('/membership', { headers: { cookie: 'sid=abc' } });
	await handleRequest(page, h.env, h.ctx);
	assert.equal(h.stubs.length, 1, 'default path still builds the stub');
	assert.equal(h.dispatchCalls[0].opts.props[core.STUB_PROP], h.stubs[0]);
	assert.equal(h.dispatchCalls[0].opts.props[core.STUB_PROP].props.host, HOST);
	const api = req('/api/x', { method: 'POST', body: 'b' });
	await handleRequest(api, h.env, h.ctx);
	assert.equal(h.rspCalls[0], api, 'default path still forwards /api/ verbatim');
	await fetchRoute(req('/page', {}, PHOST), h.env, h.ctx, { routeKey: KEY, host: PHOST });
	assert.equal(h.stubs.length, 2, 'fetchRoute still builds the stub');
	assert.equal(h.stubs[1].props.host, PHOST);
});
