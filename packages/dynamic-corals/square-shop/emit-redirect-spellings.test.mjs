// reef#4156 — the EMITTED _worker.js sends an old address to its redirect in the other spellings of
// that address. The mock ASSETS answers the way the asset server does: an exact-text static table
// (a target without a query gets the request's), a page decoded, its own slash hop for a page, and
// for the rest a 404 (Pages) or a hop to its own, upper-case spelling (Workers static assets).
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { assembleWorkerFromSiteConfig } from './worker-assembly.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'emit-redirect-spellings-'));
const SITE = 'https://site.example';
async function emit(name, flags) {
	const out = join(dir, name + '.mjs');
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--api', 'https://api.example', '--platform-origin', 'https://platform.example', '--emitter-commit', 'test', ...flags, '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
	return { bytes: readFileSync(out, 'utf8'), worker: (await import(pathToFileURL(out).href)).default };
}
const { worker: slashless, bytes: slashlessBytes } = await emit('slashless', ['--slashless-redirects']);
const { worker: plain, bytes: plainBytes } = await emit('plain', []);

const PRESERVED = { 'cache-control': 'public, s-maxage=604800', 'x-robots-tag': 'noindex' };
const caseOf = (p, upper) => p.replace(/%[0-9a-f]{2}/gi, (e) => upper ? e.toUpperCase() : e.toLowerCase());
const decoded = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
const decodes = (p) => { try { decodeURIComponent(p); return true; } catch { return false; } };
const UP = '/tag/%E7%96%AB%E6%83%85/';
const LOW = caseOf(UP, false);
const POST = '/2019/04/%E7%96%AB%E6%83%85/';

function assets({ wfp = false, rules = {}, status = 301, pages = [], preserved = [], rewrites = [], throwsAfter = Infinity } = {}) {
	const asked = [];
	const seen = [];
	const hop = (to, s) => new Response(null, { status: s, headers: { location: to } });
	return { asked, seen, env: { ASSETS: { async fetch(req) {
		const url = new URL(req.url);
		const p = url.pathname;
		asked.push(p + url.search);
		seen.push(req);
		if (asked.length > throwsAfter) throw new Error('asset server down');
		if (Object.hasOwn(rules, p)) {
			const to = rules[p];
			return hop(to.includes('?') ? to : to + url.search, status);
		}
		if (rewrites.includes(p)) return new Response('REWRITTEN', { status: 200 });
		if (pages.includes(decoded(p)) && (!wfp || p === caseOf(p, true))) return new Response('PAGE ' + p, { status: 200 });
		if (pages.includes(decoded(p) + '/')) return hop((wfp ? caseOf(p, true) : p) + '/' + url.search, wfp ? 307 : 308);
		if (preserved.includes(p)) return new Response('OLD BODY', { status: 200, headers: PRESERVED });
		// Measured (wrangler 4.162.0): its hop to its own spelling, where a path it cannot decode is literal text.
		const own = decodes(p) ? caseOf(p, true) : p.split('/').map(encodeURIComponent).join('/');
		if (wfp && own !== p) return hop(own + url.search, 307);
		return new Response(req.method === 'HEAD' ? null : 'NOTFOUND ' + p, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
	} } } };
}
async function ask(worker, path, opts, init) {
	const a = assets(opts);
	const res = await worker.fetch(new Request(SITE + path, { redirect: 'manual', ...init }), { ...a.env, ...((opts && opts.env) || {}) }, { waitUntil() {} });
	const location = res.headers.get('location');
	return { got: res.status + (location ? ' ' + location : ''), asked: a.asked, seen: a.seen, res };
}
const got = async (...args) => (await ask(...args)).got;
// What a browser does: follow same-host hops; a loop is the 20th one.
async function follow(worker, path, opts) {
	const trail = [path];
	for (let hops = 0; hops < 20; hops++) {
		const { res } = await ask(worker, trail.at(-1), opts);
		const to = res.headers.get('location');
		if (!to) return { status: res.status, trail };
		const next = new URL(to, SITE + trail.at(-1));
		if (next.hostname !== new URL(SITE).hostname) return { status: res.status, trail: [...trail, next.href] };
		trail.push(next.pathname + next.search);
	}
	return { status: 'LOOP', trail };
}

const RULES = { [UP]: '/tag/covid-19/', '/tag/cpr/': '/tag/first-aid/', [POST]: '/blog/outbreak/', '/%e6%97%a5/': '/japan/', '/out/%E7/': 'https://other.example/%e7/' };
const PAGES = ['/tag/covid-19/', '/tag/first-aid/', '/blog/outbreak/', '/japan/', '/live/', '/月/'];
const MOON = '/%e6%9c%88/'; // a live page's lower-case address

// ── what it is for ──────────────────────────────────────────────────────────────────────────────

for (const wfp of [false, true]) {
	const on = wfp ? 'Workers static assets' : 'Pages';
	const site = { wfp, rules: RULES, pages: PAGES };

	test('lower-case hex reaches the rule in one hop — ' + on, async () => {
		for (const w of [plain, slashless]) {
			assert.equal(await got(w, LOW, site), '301 /tag/covid-19/');
			assert.equal(await got(w, LOW, site, { method: 'HEAD' }), '301 /tag/covid-19/');
		}
	});
	test('mixed-case hex reaches the rule in one hop — ' + on, async () => {
		for (const w of [plain, slashless]) {
			assert.equal(await got(w, '/tag/%E7%96%ab%e6%83%85/', site), '301 /tag/covid-19/');
			assert.equal(await got(w, '/tag/%e7%96%AB%E6%83%85/', site), '301 /tag/covid-19/');
		}
	});
	test('a rule stored lower-case answers the upper-case and mixed-case spellings — ' + on, async () => {
		for (const w of [plain, slashless]) {
			assert.equal(await got(w, '/%E6%97%A5/', site), '301 /japan/');
			assert.equal(await got(w, '/%e6%97%A5/', site), '301 /japan/');
		}
	});
	test('a lower-case old-post path — ' + on, async () => {
		for (const w of [plain, slashless]) assert.equal(await got(w, caseOf(POST, false), site), '301 /blog/outbreak/');
		assert.equal(await got(slashless, caseOf(POST, false).slice(0, -1), site), '301 /blog/outbreak/');
	});
	test('no trailing slash, flag on: the rule stored with one answers — ' + on, async () => {
		for (const [p, to] of [['/tag/cpr', '/tag/first-aid/'], [UP.slice(0, -1), '/tag/covid-19/'], [LOW.slice(0, -1), '/tag/covid-19/'], ['/tag/%E7%96%ab%e6%83%85', '/tag/covid-19/']]) {
			assert.equal(await got(slashless, p, site), '301 ' + to, p);
		}
	});
	test('no trailing slash, flag off: 404 as before, and never asked with a slash — ' + on, async () => {
		for (const p of ['/tag/cpr', UP.slice(0, -1)]) {
			const r = await ask(plain, p, site);
			assert.equal(r.got, '404', p);
			assert.equal(await r.res.text(), 'NOTFOUND ' + p, 'the 404 page of the request itself');
			assert.ok(!r.asked.some((a) => a.endsWith('/')), 'asked ' + r.asked);
		}
		assert.deepEqual((await ask(plain, '/tag/cpr', site)).asked, ['/tag/cpr']);
	});
	test('a live page, its slash hop and its lower-case spelling are answered as before — ' + on, async () => {
		for (const w of [plain, slashless]) {
			const lower = await ask(w, MOON, site);
			assert.equal(lower.got, wfp ? '307 ' + caseOf(MOON, true) : '200');
			const bare = await ask(w, '/live', site);
			assert.deepEqual([bare.got, bare.asked], [(wfp ? 307 : 308) + ' /live/', ['/live']]);
		}
	});
	test('the query is kept: every lookup of a spelling carries it, and the asset server puts it on the target — ' + on, async () => {
		for (const p of [LOW, LOW.slice(0, -1)]) {
			const r = await ask(slashless, p + '?utm=%e7&x=1', site);
			assert.equal(r.got, '301 /tag/covid-19/?utm=%e7&x=1', p);
			assert.ok(r.asked.length > 1 && r.asked.every((a) => a.endsWith('?utm=%e7&x=1')), r.asked.join(' '));
		}
		assert.equal(await got(slashless, '/tag/cpr?x=1', { ...site, rules: { '/tag/cpr/': '/tag/first-aid/?from=tag' } }), '301 /tag/first-aid/?from=tag');
	});
	test('a redirect of every status the table can hold is passed on as it is — ' + on, async () => {
		for (const status of [301, 302, 303, 307, 308]) assert.equal(await got(plain, LOW, { ...site, status }), status + ' /tag/covid-19/');
	});
}

test('a page taken off the site: the copy Pages kept at the other spelling does not hide the redirect', async () => {
	// The rule answers its own spelling, but the old body is still kept under the lower-case URL.
	const site = { rules: RULES, pages: PAGES, preserved: [LOW, '/tag/cpr', '/kept/%e7/'] };
	assert.equal(await got(plain, LOW, site), '301 /tag/covid-19/');
	assert.equal(await got(slashless, '/tag/cpr', site), '301 /tag/first-aid/');
	const gone = await ask(plain, '/kept/%e7/', site);
	assert.equal(gone.got, '404', 'no redirect: still the not-found answer, never the old body');
	assert.match(await gone.res.text(), /^NOTFOUND/);
});

test('a miss that becomes a redirect is not recorded as a miss; a real miss still is, once', async () => {
	const { worker } = await emit('sensor', ['--slashless-redirects', '--site-key', 'site-a']);
	const points = [];
	const env = { NOT_FOUND_EVENTS: { writeDataPoint: (p) => points.push(p.blobs[0]) } };
	const init = { headers: { accept: 'text/html' } };
	assert.equal(await got(worker, LOW, { rules: RULES, pages: PAGES, env }, init), '301 /tag/covid-19/');
	assert.equal(await got(worker, '/nothing/%e7', { rules: RULES, pages: PAGES, env }, init), '404');
	assert.deepEqual(points, ['/nothing/%e7']);
});

// ── cost ────────────────────────────────────────────────────────────────────────────────────────

test('a hit costs no extra lookup: page, rule, rewrite, slash hop, 304', async () => {
	const site = { rules: RULES, pages: PAGES, rewrites: ['/app/%e7'] };
	for (const p of [UP, '/live/', '/live', '/japan/', '/app/%e7', MOON, '/%e6%97%a5/']) {
		assert.deepEqual((await ask(slashless, p, site)).asked, [p]);
	}
	let n = 0;
	const env = { ASSETS: { async fetch() { n++; return new Response(null, { status: 304 }); } } };
	assert.equal((await slashless.fetch(new Request(SITE + LOW), env, {})).status, 304);
	assert.equal(n, 1);
});

test('a live page in lower case on Workers static assets: its own case hop, at most one extra lookup', async () => {
	for (const p of [MOON, MOON.slice(0, -1), '/%e6%9C%88/', '/%e6%9C%88']) {
		const r = await ask(slashless, p, { wfp: true, pages: PAGES });
		assert.equal(r.res.status, 307, p);
		assert.equal(r.res.headers.get('location'), caseOf(MOON, true), p);
		assert.ok(r.asked.length <= 2, r.asked.join(' '));
	}
});

test('a miss costs only the spellings there are: none without an escape, never more than five in all', async () => {
	const cost = async (w, p, opts) => (await ask(w, p, opts)).asked.length - 1;
	assert.equal(await cost(plain, '/nothing/'), 0);
	assert.equal(await cost(plain, '/nothing'), 0);
	assert.equal(await cost(slashless, '/nothing/'), 0);
	assert.equal(await cost(slashless, '/nothing'), 1);
	assert.equal(await cost(plain, '/a%20b%25'), 0, 'escapes with no letter have one spelling');
	assert.equal(await cost(plain, LOW), 1);
	assert.equal(await cost(plain, '/%E7%ab/'), 2);
	assert.equal(await cost(slashless, '/%E7%ab'), 5);
	// A hit on any spelling, followed by the longest walk the target can ask for.
	for (const target of ['/b%E7%ab', '/b', '/c/', '/b%e7/']) {
		for (const src of ['/%E7%AB/', '/%e7%ab/', '/%E7%ab/', '/%E7%AB', '/%e7%ab']) {
			for (const wfp of [false, true]) {
				const n = await cost(slashless, '/%E7%ab', { wfp, rules: { [src]: target, '/b': '/c', '/c': '/d', '/d': '/e', '/e': '/f' } });
				assert.ok(n <= 5, src + ' → ' + target + ': ' + n);
			}
		}
	}
});

// ── guards ──────────────────────────────────────────────────────────────────────────────────────

test('only a redirect is taken: a page, a rewrite or a file at another spelling is never served from it', async () => {
	assert.equal(await got(plain, '/%e7/', { rewrites: ['/%E7/'] }), '404');
	assert.equal(await got(slashless, '/app', { rewrites: ['/app/'] }), '404');
});

test('nothing redirects: 404 with the request\'s own 404 page, GET and HEAD', async () => {
	for (const w of [plain, slashless]) for (const p of ['/nothing', '/%e7%ab', '/%E7%ab/']) {
		const r = await ask(w, p, { rules: RULES });
		assert.equal(r.got, '404');
		assert.equal(await r.res.text(), 'NOTFOUND ' + p);
		assert.equal(r.res.headers.get('content-type'), 'text/html; charset=utf-8');
		assert.equal(await got(w, p, { rules: RULES }, { method: 'HEAD' }), '404');
	}
});

test('methods other than GET and HEAD are asked once', async () => {
	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
		const r = await ask(slashless, LOW.slice(0, -1), { rules: RULES }, { method });
		assert.deepEqual([r.got, r.asked.length], ['404', 1], method);
	}
});

test('every lookup is this site\'s, with the caller\'s method and headers, and never follows a redirect itself', async () => {
	const r = await ask(slashless, LOW.slice(0, -1), { rules: RULES, pages: PAGES }, { method: 'HEAD', headers: { cookie: 'a=1' }, redirect: 'follow' });
	assert.equal(r.got, '301 /tag/covid-19/');
	assert.ok(r.seen.length > 1);
	for (const req of r.seen) assert.deepEqual([new URL(req.url).origin, req.method, req.headers.get('cookie')], [SITE, 'HEAD', 'a=1']);
	for (const req of r.seen.slice(1)) assert.equal(req.redirect, 'manual');
});

test('no open redirect: the Location is the asset server\'s own, and an address that could read as another host is not retried', async () => {
	assert.equal(await got(slashless, '/out/%e7/', { rules: RULES }), '301 https://other.example/%e7/');
	assert.equal(await got(slashless, '/out/%e7', { rules: RULES }), '301 https://other.example/%e7/');
	assert.equal(await got(plain, '/out/%e7/', { rules: { '/out/%E7/': 'https://other.example/out/%e7/' } }), '301 https://other.example/out/%e7/', 'the same path on another host is another address');
	for (const p of ['//evil.example/%e7', '/%2fevil.example', '/%2Fevil.example/%e7', '/%5cevil.example/%e7', '/a//%e7', '/a/%2f%e7', '/a/%5C%e7']) {
		// An asset server that would echo the address it is asked into its own hop.
		const asked = [];
		const env = { ASSETS: { async fetch(req) {
			const q = new URL(req.url).pathname;
			asked.push(q);
			return asked.length === 1 ? new Response('NOTFOUND', { status: 404 }) : new Response(null, { status: 308, headers: { location: '/' + q } });
		} } };
		const res = await slashless.fetch(new Request(SITE + p), env, {});
		assert.deepEqual([res.status, res.headers.get('location'), asked.length], [404, null, 1], p);
	}
});

test('a redirect with no usable Location is not one', async () => {
	for (const location of [null, '', 'http://', 'https://[bad', 'javascript:alert(1)', 'data:text/html,x']) {
		let n = 0;
		const env = { ASSETS: { async fetch() { return n++ === 0 ? new Response('NOTFOUND', { status: 404 }) : new Response(null, { status: 301, headers: location === null ? {} : { location } }); } } };
		assert.equal((await slashless.fetch(new Request(SITE + '/%e7/'), env, {})).status, 404, String(location));
	}
});

test('a malformed or non-UTF-8 escape never throws and never loops', async () => {
	for (const p of ['/%', '/%e', '/%zz', '/%zz%e7/', '/%e7%', '/%e9/nothing', '/%c3%28', '/%ff%fe/', '/%E7%9', '/%25e7', '/%00%e7', '/%ed%a0%80']) {
		for (const w of [plain, slashless]) {
			for (const wfp of [false, true]) assert.equal((await follow(w, p, { wfp })).status, 404, p);
			// …with a rule that sends it to itself in the other case, and one that sends it away.
			const other = caseOf(p, true) === p ? caseOf(p, false) : caseOf(p, true);
			if (other === p) continue;
			assert.equal((await follow(w, p, { rules: { [other]: p } })).status, 404, p);
			assert.equal(await got(w, p, { rules: { [other]: '/live/' }, pages: PAGES }), '301 /live/', p);
		}
	}
});

test('an asset server that throws on a retry leaves the first answer as it was', async () => {
	for (let n = 1; n <= 4; n++) {
		const r = await ask(slashless, '/%E7%ab', { throwsAfter: n });
		assert.equal(r.got, '404');
		assert.equal(await r.res.text(), 'NOTFOUND /%E7%ab');
	}
	assert.equal(await got(plain, LOW, { rules: RULES, throwsAfter: 2 }), '404', 'where the redirect goes could not be checked');
	await assert.rejects(ask(plain, LOW, { throwsAfter: 0 }), /asset server down/, 'the first lookup throws as it always did');
});

test('no self-hop: a rule sending the address to itself in another spelling', async () => {
	for (const to of ['/self/%e7/', '/self/%e7', SITE + '/self/%e7/', 'http://site.example/self/%e7/', '/self/%e7/index.html', '/self/%e7/?x=1', '/self/%e7/#x', '/self//%e7/']) {
		for (const w of [plain, slashless]) for (const p of ['/self/%e7/', '/self/%e7', '/self/%E7']) {
			assert.equal(await got(w, p, { rules: { '/self/%E7/': to } }), '404', p + ' ' + to);
		}
	}
	// Workers static assets' own case hop, with no rule behind it, is left exactly as it was.
	for (const w of [plain, slashless]) {
		assert.equal(await got(w, '/%e7%96%ab/', { wfp: true }), '307 /%E7%96%AB/');
		assert.equal(await got(w, '/%e9/', { wfp: true }), '307 /%25e9/');
	}
});

test('the asset server\'s own slash hop, met at another spelling, is not taken', async () => {
	for (const p of ['/x%e7', '/x%e7/', '/x']) {
		let n = 0;
		const env = { ASSETS: { async fetch(req) {
			const q = new URL(req.url).pathname;
			return n++ === 0 ? new Response('NOTFOUND', { status: 404 }) : new Response(null, { status: 308, headers: { location: q.endsWith('/') ? q.slice(0, -1) : q + '/' } });
		} } };
		assert.equal((await slashless.fetch(new Request(SITE + p), env, {})).status, 404, p);
	}
});

const LOOPS = {
	'A→B→A in the other case': { '/a%E7/': '/b/', '/b/': '/a%e7/' },
	'A→B→A without the slash': { '/a/': '/b/', '/b/': '/a' },
	'A→B→A where B is written in the other case too': { '/a%E7/': '/b%e8/', '/b%E8/': '/a%e7/' },
	'A→B→A where B is written without its slash too': { '/a/': '/b', '/b/': '/a' },
	'A→B→C→A': { '/a%E7/': '/b/', '/b/': '/c/', '/c/': '/a%e7/' },
	'A→B→C→A, every target in the other case': { '/a%E7/': '/b%e7/', '/b%E7/': '/c%e7/', '/c%E7/': '/a%e7/' },
	'A→B→C→D→E→F→A, longer than the lookups allowed': { '/a%E7/': '/b/', '/b/': '/c/', '/c/': '/d/', '/d/': '/e/', '/e/': '/f/', '/f/': '/a%e7/' },
	'A→B→A by the absolute address': { '/a%E7/': SITE + '/b/', '/b/': SITE + '/a%e7/' },
	'A→B→A by http': { '/a%E7/': 'http://site.example/b/', '/b/': 'http://site.example/a%e7/' },
	'A→B→A with a query on the rule': { '/a%E7/': '/b/?x=1', '/b/': '/a%e7/?y=2' },
	'A→B→C→B, a circle the address leads into': { '/a%E7/': '/b%e7/', '/b%E7/': '/c/', '/c/': '/b%e7/' }
};
for (const [name, rules] of Object.entries(LOOPS)) {
	test('no loop that was not there before: ' + name, async () => {
		for (const w of [plain, slashless]) for (const src of Object.keys(rules)) {
			for (const p of new Set([src, caseOf(src, false), src.slice(0, -1), caseOf(src, false).slice(0, -1)])) {
				const r = await follow(w, p, { rules });
				assert.notEqual(r.status, 'LOOP', p + ': ' + r.trail.slice(0, 8).join(' → '));
			}
		}
	});
}

test('a chain that ends is taken: at a page, through the slash hop, at a route the worker renders, at a dead end', async () => {
	const rules = { '/a%E7/': '/b/', '/b/': '/c%e7/', '/c%E7/': '/live/', '/d%E7/': '/shop/tee', '/e%E7/': '/gone%e7/', '/f%E7/': '/live' };
	const site = { rules, pages: PAGES };
	for (const w of [plain, slashless]) {
		assert.equal(await got(w, '/a%e7/', site), '301 /b/');
		assert.deepEqual(await follow(w, '/a%e7/', site), { status: 200, trail: ['/a%e7/', '/b/', '/c%e7/', '/live/'] });
		assert.equal(await got(w, '/d%e7/', site), '301 /shop/tee', 'a route the worker renders itself is a 404 to the asset server');
		assert.equal(await got(w, '/e%e7/', site), '301 /gone%e7/');
		assert.equal(await got(w, '/f%e7/', site), '301 /live', 'the asset server adds that slash itself');
	}
	assert.equal(await got(slashless, '/f%e7', site), '301 /live');
	assert.equal(await got(slashless, '/d%e7', site), '301 /shop/tee');
});

// ── the paywall and the flag ────────────────────────────────────────────────────────────────────

test('a gated path is judged in every spelling before any lookup, and a path that cannot be read is not looked up', async () => {
	const file = (name, value) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(value)); return p; };
	const { worker } = await emit('gated', ['--slashless-redirects', '--api-contract', file('contract.json', {
		bindingName: 'RSP', forward: [{ match: 'prefix', value: '/api/', methods: ['GET'] }],verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
		onBindingMissing: { status: 503, cacheControl: 'private, no-store' }
	}), '--gated-manifest', file('gated.json', { paths: ['/post/\u75ab/'] })]);
	const RSP = { fetch: async () => new Response(JSON.stringify({ allow: false, reason: 'members_only' }), { headers: { 'content-type': 'application/json' } }) };
	const rules = { '/post/%E7%96%AB/': '/leak/', '/%E7%/': '/leak/' };
	for (const p of ['/post/%E7%96%AB/', '/post/%e7%96%ab/', '/post/%E7%96%ab', '/post/%e7%96%ab', '/%e7%/', '/%e7%']) {
		const r = await ask(worker, p, { rules, env: { RSP } });
		assert.deepEqual([r.got, r.asked], ['404', []], p);
	}
});

test('--slashless-redirects bakes one key and nothing else; without it the key is absent', () => {
	assert.ok(!plainBytes.includes('"slashlessRedirects"'));
	assert.ok(slashlessBytes.includes('"slashlessRedirects":true'));
	assert.equal(slashlessBytes.replaceAll('"slashlessRedirects":true,', ''), plainBytes);
});

test('the split output carries the flag: reassembling it gives the same worker', async () => {
	const split = join(dir, 'split');
	const { bytes } = await emit('split-dist/worker', ['--slashless-redirects', '--split-out', split]);
	const siteConfig = JSON.parse(readFileSync(join(split, 'site-config.json'), 'utf8'));
	assert.equal(siteConfig.config.slashlessRedirects, true);
	const shared = (name) => readFileSync(join(split, 'shared', name), 'utf8');
	assert.equal(assembleWorkerFromSiteConfig(siteConfig, { core: shared('product-page-core.js'), template: shared('shop-function-template.js') }), bytes);
});
