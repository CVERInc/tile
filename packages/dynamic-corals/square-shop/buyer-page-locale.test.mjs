// A multilingual Site's membership and account pages under each edition's prefix
// (`/zh-cn/membership`), the Language link that stays on the page, the sign-in redirect from the
// bare account page into an edition, and the members-only refusal page per edition.
//
// Emits real workers and drives `default.fetch` with a mock RSP binding and a mock ASSETS, the same
// shape as buyer-page-composition.test.mjs. The fixture contract uses /tiers and /hub (not the real
// /membership and /account) so no branch can recognise a page by a path literal.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { assembleWorkerFromSiteConfig } from './worker-assembly.mjs';
import { matchEditionBuyerPage, withLanguageReturn } from './shop-function-template.js';

const here = dirname(fileURLToPath(import.meta.url));
const workDir = mkdtempSync(join(tmpdir(), 'buyer-page-locale-'));
const BINDING = 'SEAMLINK';

const CONTRACT = {
	schemaVersion: 2,
	bindingName: BINDING,
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store, fixture-marker' },
	siteOwnedBuyerPages: [
		{ path: '/tiers', method: 'GET', kind: 'membership', factsPath: '/zapi/tier-facts' },
		{ path: '/hub', method: 'GET', kind: 'account', factsPath: '/zapi/hub-facts' }
	],
	forward: [
		{ match: 'prefix', value: '/zapi/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/tiers', methods: ['GET'] },
		{ match: 'exact', value: '/hub', methods: ['GET'] }
	],
	excluded: [
		{ match: 'prefix', value: '/zh-cn/vault/', disposition: 'verdict-required' },
		{ match: 'prefix', value: '/ja-jp/vault/', disposition: 'verdict-required' },
		{ match: 'prefix', value: '/xx/vault/', disposition: 'verdict-required' }
	]
};
const MEMBERSHIP_ONLY = { ...CONTRACT, siteOwnedBuyerPages: [CONTRACT.siteOwnedBuyerPages[0]] };

let emitted = 0;
function emitArgs(contract, extra) {
	const contractPath = join(workDir, 'contract-' + (++emitted) + '.json');
	writeFileSync(contractPath, JSON.stringify(contract));
	return ['--site-id', 'site-1', '--api-contract', contractPath, '--api', 'https://api.example', ...extra];
}
async function emitWorker(contract, extra = []) {
	const args = emitArgs(contract, extra);
	const out = join(workDir, 'worker-' + emitted + '.mjs');
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), ...args, '--out', out],
		{ stdio: ['ignore', 'ignore', 'pipe'] });
	return (await import(pathToFileURL(out).href)).default;
}

// Gated: the refusal paths of three editions, and the home of `/xx/` (an edition whose home is
// itself members-only).
const manifestPath = join(workDir, 'gated.json');
writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, paths: ['/zh-cn/vault/post-1', '/ja-jp/vault/post-1', '/xx/', '/xx/vault/post-1', '/ko-kr/hub'] }));
const queryRulesPath = join(workDir, '_query-redirects.md');
writeFileSync(queryRulesPath, '/zh-cn/tiers?ref=1   /somewhere-else   301\n');

const worker = await emitWorker(CONTRACT, ['--gated-manifest', manifestPath, '--query-redirects', queryRulesPath]);
const membershipOnly = await emitWorker(MEMBERSHIP_ONLY);
const plain = await emitWorker(CONTRACT);

// ── the site: a zh-Hant default and editions ─────────────────────────────────
const NAV = (tag) => 'NAV-' + tag;
const home = (lang, prefix, tag) => `<!doctype html><html lang="${lang}"><head><title>Home ${tag}</title>` +
	`<meta name="description" content="DONOR-DESC"></head><body><header class="site-nav">${NAV(tag)}</header>` +
	`<main class="site-main"><p>HOME-${tag}</p></main><footer><a class="rf-foot-lang rf-lang" href="${prefix}/language?return=${encodeURIComponent(prefix + '/')}&amp;has=zh-cn,ja-jp">LANG-${tag}</a>` +
	`<a href="/language?return=%2F" class="elsewhere">NOT-A-LANG-LINK</a></footer></body></html>`;
const HOMES = {
	'/': home('zh-Hant', '', 'root'),
	'/zh-cn/': home('zh-Hans', '/zh-cn', 'zh-cn'),
	'/zh-hans/': home('zh-Hans', '/zh-hans', 'zh-hans'),
	'/zh-tw/': home('zh-Hant', '/zh-tw', 'zh-tw'),
	'/ja-jp/': home('ja', '/ja-jp', 'ja-jp'),
	'/en/': home('en-US', '/en', 'en'),
	'/ko-kr/': home('ko', '/ko-kr', 'ko-kr'),
	'/de/': home('en-US', '/de', 'de'), // a folder named like a locale whose page is in another language
	'/faq/': home('en', '/faq', 'faq'),
	'/xx/': home('xx', '/xx', 'xx'),
	'/it/': 503,
	'/nl/': 'throw'
};
const PLANS = { state: 'available', plans: [{ plan_id: 'plan_gold', display_name: 'Gold', amount: 1200, currency: 'TWD', interval: 'month' }] };

function makeEnv({ pages = {}, homes = HOMES, redirects = {}, hub = { signed_in: false }, verdict = { allow: false, reason: 'members_only' } } = {}) {
	const seenByAssets = [];
	const seenConditional = [];
	const seenByRsp = [];
	const env = {
		ASSETS: {
			fetch: async (req) => {
				const url = new URL(typeof req === 'string' ? req : req.url);
				seenByAssets.push(url.pathname);
				// An Owner's `_redirects` rule: followed by default, handed back as the 3xx under redirect: 'manual'.
				if (url.pathname in redirects) {
					const to = redirects[url.pathname];
					if (typeof req !== 'string' && req.redirect === 'manual') return new Response(null, { status: 302, headers: { location: to } });
					if (/^[a-z]+:/i.test(to)) return new Response('NOT FOUND', { status: 404 });
					return env.ASSETS.fetch(new Request(url.origin + to));
				}
				// Like the real asset server, a validator that names the answer's ETag gets a 304, a 404 page included.
				const etag = url.pathname in pages ? '"page-etag"' : url.pathname in homes ? '"home-etag"' : NOT_FOUND_ETAG;
				const sent = typeof req === 'string' ? null : req.headers.get('if-none-match');
				seenConditional.push(sent);
				if (sent === etag && !(url.pathname in homes && typeof homes[url.pathname] !== 'string')) return new Response(null, { status: 304, headers: { etag } });
				if (url.pathname in pages) return new Response(pages[url.pathname], { status: 200, headers: { 'content-type': 'text/html' } });
				if (url.pathname in homes) {
					const body = homes[url.pathname];
					if (body === 'throw') throw new Error('asset server down');
					if (typeof body === 'number') return new Response('boom', { status: body });
					return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
				}
				return new Response('NOT FOUND', { status: 404 });
			}
		},
		[BINDING]: {
			fetch: async (req) => {
				const url = new URL(req.url);
				seenByRsp.push(url.pathname);
				if (url.pathname === '/zapi/tier-facts') return new Response(JSON.stringify(PLANS), { status: 200 });
				if (url.pathname === '/zapi/hub-facts') return new Response(JSON.stringify(hub), { status: 200 });
				if (url.pathname === '/seam/site-verdict-v2') return new Response(JSON.stringify(verdict), { status: 200 });
				return new Response('{}', { status: 404 });
			}
		}
	};
	return { env, seenByAssets, seenByRsp, seenConditional };
}
const NOT_FOUND_ETAG = '"not-found-etag"';
const get = (path, init) => new Request('https://s.example' + path, init);
const langOf = (html) => (html.match(/<html\b[^>]*\blang="([^"]*)"/) || [])[1];
const HTML = { accept: 'text/html' };

// ── acceptance 1: the page, per language ─────────────────────────────────────

const PER_LANGUAGE = [
	['/zh-cn', 'zh-Hans', '会员方案', '登录'],
	['/zh-hans', 'zh-Hans', '会员方案', '登录'],
	['/zh-tw', 'zh-Hant', '會員方案', '登入'],
	['/ja-jp', 'ja', 'メンバーシップ', 'ログイン'],
	['/en', 'en-US', 'Membership', 'Sign in']
];
for (const [prefix, lang, membership, signIn] of PER_LANGUAGE) {
	test(prefix + ': membership and account compose into the edition home, in its language', async () => {
		for (const trailing of ['', '/']) {
			const { env, seenByRsp } = makeEnv();
			const res = await worker.fetch(get(prefix + '/tiers' + trailing), env);
			const html = await res.text();
			assert.equal(res.status, 200, 'membership' + trailing);
			assert.equal(res.headers.get('cache-control'), 'private, no-store');
			assert.ok(html.includes('<title>' + membership + '</title>'));
			assert.ok(html.includes(NAV(prefix.slice(1))), 'the edition home is the shell');
			assert.equal(html.includes('HOME-'), false, 'the donor body is replaced');
			assert.equal(langOf(html), lang, 'the donor\'s own spelling of an agreeing language is kept');
			assert.deepEqual(seenByRsp, ['/zapi/tier-facts']);
			assert.ok(html.includes('data-ejecta-slot="subscribe" data-ejecta-plan="plan_gold"'));
		}
		const { env } = makeEnv();
		const res = await worker.fetch(get(prefix + '/hub'), env);
		const html = await res.text();
		assert.equal(res.status, 200);
		assert.ok(html.includes(signIn), 'the account page reads in the edition language: ' + signIn);
		assert.ok(html.includes('<title>'), 'a title');
	});
}

test('/zh-cn: the language of a prefix decides over a donor that declares another one', async () => {
	const homes = { ...HOMES, '/zh-cn/': home('zh-Hant', '/zh-cn', 'zh-cn') };
	const { env } = makeEnv({ homes });
	const html = await (await worker.fetch(get('/zh-cn/tiers'), env)).text();
	assert.ok(html.includes('会员方案'));
	assert.equal(langOf(html), 'zh-CN', 'the document says what the copy is');
});

test('/zh-hans: a script-subtag prefix is re-declared as a language tag when the donor disagrees', async () => {
	const homes = { ...HOMES, '/zh-hans/': home('zh-Hant', '/zh-hans', 'zh-hans') };
	const html = await (await worker.fetch(get('/zh-hans/hub'), makeEnv({ homes }).env)).text();
	assert.ok(html.includes('登录'));
	assert.equal(langOf(html), 'zh-Hans');
});

test('a Korean edition has no copy: the English body under the home\'s own declaration', async () => {
	const { env } = makeEnv();
	const res = await worker.fetch(get('/ko-kr/tiers'), env);
	const html = await res.text();
	assert.equal(res.status, 200);
	assert.ok(html.includes('<title>Membership</title>'));
	assert.equal(langOf(html), 'ko');
});

test('the bare pages answer exactly as before and name no account path', async () => {
	const { env } = makeEnv();
	const res = await worker.fetch(get('/tiers'), env);
	const html = await res.text();
	assert.equal(res.status, 200);
	assert.ok(html.includes('NAV-root'));
	assert.ok(html.includes('<title>會員方案</title>'));
	assert.equal(html.includes('ejecta-account-path'), false);
});

// ── the meta contract ────────────────────────────────────────────────────────

test('a page composed under a prefix names its account page; none without an account page', async () => {
	for (const path of ['/zh-cn/tiers', '/zh-cn/hub']) {
		const html = await (await worker.fetch(get(path), makeEnv().env)).text();
		assert.equal(html.split('<meta name="ejecta-account-path" content="/zh-cn/hub">').length, 2, path);
	}
	const html = await (await membershipOnly.fetch(get('/zh-cn/tiers'), makeEnv().env)).text();
	assert.equal(html.includes('ejecta-account-path'), false, 'a contract with no account page has nothing to name');
	assert.equal(html.includes('会员方案'), true);
});

// ── what keeps winning, and when nothing is asked ────────────────────────────

test('an authored page at the prefixed path wins, and nothing else is read', async () => {
	const { env, seenByAssets, seenByRsp } = makeEnv({ pages: { '/zh-cn/tiers': 'AUTHORED' } });
	const res = await worker.fetch(get('/zh-cn/tiers'), env);
	assert.equal(await res.text(), 'AUTHORED');
	assert.deepEqual(seenByRsp, []);
	assert.equal(seenByAssets.includes('/zh-cn/'), false, 'the home is not read for a page the static site has');
});

// ── a visitor whose browser cached the old 404 and revalidates it ────────────

const revalidating = (path, etag) => get(path, { headers: { 'if-none-match': etag } });

test('a revalidated 404 of a prefixed buyer page is composed, not answered 304', async () => {
	const { env, seenByRsp } = makeEnv();
	const res = await worker.fetch(revalidating('/zh-cn/tiers', NOT_FOUND_ETAG), env);
	const html = await res.text();
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), 'private, no-store');
	assert.ok(html.includes('会员方案') && html.includes('NAV-zh-cn'));
	assert.deepEqual(seenByRsp, ['/zapi/tier-facts']);
});

test('a revalidated authored prefixed page keeps its 304', async () => {
	const { env, seenByRsp } = makeEnv({ pages: { '/zh-cn/tiers': 'AUTHORED' } });
	const res = await worker.fetch(revalidating('/zh-cn/tiers', '"page-etag"'), env);
	assert.equal(res.status, 304);
	assert.deepEqual(seenByRsp, []);
});

test('a revalidated 404 under a prefix that is no edition keeps its 304', async () => {
	for (const path of ['/faq/tiers', '/fr/tiers']) {
		const { env, seenByRsp } = makeEnv();
		const res = await worker.fetch(revalidating(path, NOT_FOUND_ETAG), env);
		assert.equal(res.status, 304, path);
		assert.deepEqual(seenByRsp, [], path);
	}
});

test('a validator equal to the edition home\'s ETag does not stop the page being composed', async () => {
	const { env, seenConditional } = makeEnv();
	const res = await worker.fetch(revalidating('/zh-cn/tiers', '"home-etag"'), env);
	assert.equal(res.status, 200);
	assert.ok((await res.text()).includes('会员方案'));
	assert.equal(seenConditional.at(-1), null, 'the home read carries no validator');
});

test('an Owner query redirect wins over the prefixed page', async () => {
	const { env } = makeEnv();
	const res = await worker.fetch(get('/zh-cn/tiers?ref=1'), env);
	assert.equal(res.status, 301);
	assert.equal(res.headers.get('location'), '/somewhere-else');
});

test('a gated prefixed buyer path keeps its verdict', async () => {
	const { env } = makeEnv();
	const res = await worker.fetch(get('/ko-kr/hub'), env);
	assert.equal(res.status, 404);
	assert.match(res.headers.get('content-type'), /json/);
});

test('a gated edition home is no edition: the 404 stands', async () => {
	const { env, seenByRsp } = makeEnv();
	const res = await worker.fetch(get('/xx/tiers'), env);
	assert.equal(res.status, 404);
	assert.equal(await res.text(), 'NOT FOUND');
	assert.deepEqual(seenByRsp, []);
});

test('a folder that spells like a locale, a prefix in another language and a missing home keep the 404', async () => {
	for (const path of ['/faq/tiers', '/de/tiers', '/fr/tiers', '/zz/hub']) {
		const { env, seenByRsp } = makeEnv();
		const res = await worker.fetch(get(path), env);
		assert.equal(res.status, 404, path);
		assert.equal(await res.text(), 'NOT FOUND', path);
		assert.deepEqual(seenByRsp, [], path);
	}
});

test('a failed read of the edition home is the existing 503', async () => {
	for (const path of ['/it/tiers', '/nl/hub']) {
		const { env, seenByRsp } = makeEnv();
		const res = await worker.fetch(get(path), env);
		assert.equal(res.status, 503, path);
		assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
		assert.deepEqual(seenByRsp, [], path);
	}
});

test('non-GET requests and non-candidates ask nothing about an edition', async () => {
	for (const [method, path] of [['POST', '/zh-cn/tiers'], ['HEAD', '/zh-cn/tiers'], ['GET', '/zh-cn/other'], ['GET', '/zh-cn/tiers/more'], ['GET', '/ZH-CN/tiers'], ['GET', '/zh-cn']]) {
		const { env, seenByAssets, seenByRsp } = makeEnv();
		const res = await worker.fetch(get(path, { method }), env);
		assert.equal(res.status, 404, method + ' ' + path);
		assert.equal(seenByAssets.includes('/zh-cn/'), false, method + ' ' + path + ' reads no home');
		assert.deepEqual(seenByRsp, [], method + ' ' + path);
	}
});

test('a contract with no buyer pages never tries a prefixed page', async () => {
	const none = await emitWorker({ ...CONTRACT, siteOwnedBuyerPages: undefined });
	const { env, seenByAssets } = makeEnv();
	assert.equal((await none.fetch(get('/zh-cn/tiers'), env)).status, 404);
	assert.equal(seenByAssets.includes('/zh-cn/'), false);
});

test('matchEditionBuyerPage reads the prefix and the declared page only', () => {
	const routes = CONTRACT.siteOwnedBuyerPages;
	const at = (path, method = 'GET') => matchEditionBuyerPage(new Request('https://s.example' + path, { method }), routes);
	assert.equal(at('/zh-hans/tiers').prefix, 'zh-hans');
	assert.equal(at('/zh-cn/hub/').route.kind, 'account');
	for (const no of ['/tiers', '/blog/tiers', '/zh-cn/tiers/x', '/zh-cn/', '/Zh-cn/tiers']) assert.equal(at(no), null, no);
	assert.equal(at('/zh-cn/tiers', 'POST'), null);
});

// ── acceptance 2: the Language link ──────────────────────────────────────────

test('the Language link returns to the page, bare and prefixed, keeping its other parameters', async () => {
	const bare = await (await worker.fetch(get('/tiers'), makeEnv().env)).text();
	assert.ok(bare.includes('href="/language?return=%2Ftiers&amp;has=zh-cn,ja-jp"'), bare);
	assert.ok(bare.includes('href="/language?return=%2F" class="elsewhere"'), 'a link that is not a Language link is left alone');

	const prefixed = await (await worker.fetch(get('/zh-cn/hub'), makeEnv().env)).text();
	assert.ok(prefixed.includes('href="/zh-cn/language?return=%2Fzh-cn%2Fhub&amp;has=zh-cn,ja-jp"'), prefixed);
	assert.ok(prefixed.includes('href="/language?return=%2F" class="elsewhere"'));
});

test('withLanguageReturn: more than one link, any attribute order, either quote, only the return value', () => {
	const shell = [
		'<a href="/zh-cn/language?return=%2Fzh-cn%2F&amp;has=a" class="x rf-lang">1</a>',
		'<a data-k="1" class=\'rf-foot-lang rf-lang\' href=\'/language?return=%2F\'>2</a>',
		'<a class="rf-language" href="/language?return=%2F">3</a>',
		'<a data-class="rf-lang" href="/language?return=%2F">4</a>',
		'<a class="rf-lang" href="/elsewhere?return=%2F">5</a>'
	].join('');
	const out = withLanguageReturn(shell, '/zh-cn/hub');
	assert.ok(out.includes('<a href="/zh-cn/language?return=%2Fzh-cn%2Fhub&amp;has=a" class="x rf-lang">1</a>'));
	assert.ok(out.includes("<a data-k=\"1\" class='rf-foot-lang rf-lang' href='/language?return=%2Fzh-cn%2Fhub'>2</a>"));
	assert.ok(out.includes('<a class="rf-language" href="/language?return=%2F">3</a>'));
	assert.ok(out.includes('<a data-class="rf-lang" href="/language?return=%2F">4</a>'));
	assert.ok(out.includes('<a class="rf-lang" href="/elsewhere?return=%2F">5</a>'));
});

// ── acceptance 2: the sign-in redirect ───────────────────────────────────────

const redirect = async (query, opts) => worker.fetch(get('/hub' + query), makeEnv(opts).env);

test('/hub?return=<edition page> is a 302 into the edition, query unchanged, no fragment', async () => {
	const res = await redirect('?return=%2Fzh-cn%2Ftiers&x=1');
	assert.equal(res.status, 302);
	assert.equal(res.headers.get('location'), '/zh-cn/hub?return=%2Fzh-cn%2Ftiers&x=1');
	assert.equal(res.headers.get('cache-control'), 'private, no-store');
	assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
	assert.equal(res.headers.get('location').includes('#'), false);
	assert.equal(await res.text(), '');
	for (const form of ['?return=/ja-jp/', '?return=%2Fzh-hans', '?return=/zh-cn/../ja-jp/tiers', '?return=%2Fzh-cn%5Ctiers']) {
		const r = await redirect(form);
		assert.equal(r.status, 302, form);
		assert.ok(r.headers.get('location').endsWith('/hub' + form), form);
	}
	assert.equal((await redirect('?return=/zh-cn/../ja-jp/tiers')).headers.get('location').startsWith('/ja-jp/hub'), true, 'dot segments are resolved first');
});

test('the redirect lands on the composed page, never on another redirect', async () => {
	const res = await worker.fetch(get('/zh-cn/hub?return=%2Fzh-cn%2Ftiers'), makeEnv().env);
	assert.equal(res.status, 200);
});

test('the redirect is refused for anything but a same-origin edition page', async () => {
	const refused = [
		'?return=%2F%2Fevil.example%2Fzh-cn%2F', '?return=https%3A%2F%2Fevil.example%2Fzh-cn%2F', '?return=%2F%5Cevil.example%2Fzh-cn%2F',
		'?return=%5Czh-cn%2F', '?return=zh-cn%2Ftiers', '?return=%2Fapi%2Fx', '?return=%2Fzh-cn%2F..%2Fapi%2Fx', '?return=%2Fzh-cn%2F%2E%2E%2Fapi%2Fx',
		'?return=%2Fde%2Ftiers', '?return=%2Ffaq%2F', '?return=%2Ffr%2F', '?return=%2Ftiers', '?return=%2Fzh%252dcn%2Ftiers', '?return=', '', '?return=%2Fit%2Ftiers'
	];
	for (const query of refused) {
		const res = await redirect(query);
		assert.equal(res.status, 200, query + ' -> the bare account page answers as before');
		assert.ok((await res.text()).includes('NAV-root'), query);
	}
});

test('an authored prefixed account page, a gated edition home and a membership page get no redirect', async () => {
	assert.equal((await redirect('?return=%2Fzh-cn%2Ftiers', { pages: { '/zh-cn/hub': 'AUTHORED' } })).status, 200);
	assert.equal((await redirect('?return=%2Fxx%2Ftiers')).status, 200);
	const { env } = makeEnv();
	assert.equal((await worker.fetch(get('/tiers?return=%2Fzh-cn%2Ftiers'), env)).status, 200, 'only the account page redirects');
});

test('without a worker change the bare page is the same: no return, no redirect', async () => {
	const res = await plain.fetch(get('/hub'), makeEnv().env);
	assert.equal(res.status, 200);
});

// ── acceptance 2: the refusal page per edition ───────────────────────────────

const refused = (worker, path, opts) => worker.fetch(get(path, { headers: HTML }), makeEnv(opts).env);

test('the members-only refusal under an edition: its shell, its language, links into its pages', async () => {
	const res = await refused(worker, '/zh-cn/vault/post-1');
	const html = await res.text();
	assert.equal(res.status, 404);
	assert.equal(res.headers.get('cache-control'), 'private, no-store');
	assert.ok(html.includes('会员专属'));
	assert.ok(html.includes('NAV-zh-cn'));
	assert.equal(langOf(html), 'zh-Hans');
	assert.ok(html.includes('<a class="st-runtime-action" href="/zh-cn/hub">登录</a>'));
	assert.ok(html.includes('<a class="st-runtime-action" href="/zh-cn/tiers">加入</a>'));
	assert.ok(html.includes('href="/zh-cn/language?return=%2Fzh-cn%2F&amp;has=zh-cn,ja-jp"'), 'its Language link is the home\'s own');

	const ja = await (await refused(worker, '/ja-jp/vault/post-1')).text();
	assert.ok(ja.includes('メンバー限定'));
	assert.ok(ja.includes('href="/ja-jp/hub"') && ja.includes('href="/ja-jp/tiers"'));
});

test('the refusal status and cache headers are the JSON refusal\'s, edition or not', async () => {
	const json = await worker.fetch(get('/zh-cn/vault/post-1', { headers: { accept: 'application/json' } }), makeEnv().env);
	const page = await refused(worker, '/zh-cn/vault/post-1');
	assert.equal(page.status, json.status);
	assert.equal(page.headers.get('cache-control'), json.headers.get('cache-control'));
});

test('a link is prefixed only where the prefixed page would be composed', async () => {
	const html = await (await refused(worker, '/zh-cn/vault/post-1', { pages: { '/zh-cn/hub': 'AUTHORED' } })).text();
	assert.ok(html.includes('href="/hub"'), 'an authored /zh-cn/hub leaves the bare sign-in link');
	assert.ok(html.includes('href="/zh-cn/tiers"'));
});

test('a refusal never borrows a gated or foreign shell: it keeps today\'s root page', async () => {
	const gated = await (await refused(worker, '/xx/vault/post-1')).text();
	assert.ok(gated.includes('NAV-root') && gated.includes('href="/hub"') && gated.includes('href="/tiers"'));
	const failing = await (await refused(worker, '/zh-cn/vault/post-1', { homes: { ...HOMES, '/zh-cn/': 503 } })).text();
	assert.ok(failing.includes('NAV-root'), 'an edition home that cannot be read falls back to the root');
	assert.ok(failing.includes('href="/hub"'));
});

test('a signed-in refusal under an edition links to the join page only', async () => {
	const html = await (await refused(worker, '/zh-cn/vault/post-1', { hub: { signed_in: true } })).text();
	assert.ok(html.includes('href="/zh-cn/tiers"'));
	assert.equal(html.includes('href="/zh-cn/hub"'), false);
});

// ── an Owner's redirect at an edition address ────────────────────────────────

test('an Owner redirect at the prefixed account page is an answer there: no redirect loop', async () => {
	for (const to of ['/hub', 'https://other.example/account']) {
		const res = await redirect('?return=%2Fzh-cn%2Ftiers', { redirects: { '/zh-cn/hub': to } });
		assert.equal(res.status, 200, to);
		assert.ok((await res.text()).includes('NAV-root'), to);
	}
});

test('the refusal does not prefix a sign-in link whose prefixed address redirects', async () => {
	const html = await (await refused(worker, '/zh-cn/vault/post-1', { redirects: { '/zh-cn/hub': '/hub' } })).text();
	assert.ok(html.includes('href="/hub"'));
	assert.equal(html.includes('href="/zh-cn/hub"'), false);
	assert.ok(html.includes('href="/zh-cn/tiers"'), 'the join page is still composed there');
});

test('a redirected edition home is no shell for the refusal: it keeps the root page', async () => {
	const html = await (await refused(worker, '/zh-cn/vault/post-1', { redirects: { '/zh-cn/': '/zh-tw/' } })).text();
	assert.ok(html.includes('NAV-root'));
	assert.equal(html.includes('NAV-zh-tw'), false);
	assert.ok(html.includes('href="/hub"'));
});

// ── the account page's change-email form says what it does ───────────────────

const CHANGE_FORM = [
	['/zh-tw', 'zh-Hant', '變更登入用的電子郵件', '確認信會寄到新的地址；點信裡的連結後，就改用新地址登入。', '新的電子郵件', '寄確認信'],
	['/zh-cn', 'zh-Hans', '更改登录用的电子邮箱', '确认邮件会发到新的电子邮箱；点邮件里的链接后，就改用新的电子邮箱登录。', '新的电子邮箱', '发送确认邮件'],
	['/en', 'en-US', 'Change your sign-in email', 'We send a confirmation email to the new address. Once you open its link, you sign in with the new address.', 'New email address', 'Send confirmation email'],
	['/ja-jp', 'ja', 'ログイン用メールアドレスの変更', '新しいアドレスに確認メールを送ります。メール内のリンクを開いたあとは、新しいアドレスでログインしてください。', '新しいメールアドレス', '確認メールを送信']
];
for (const [prefix, , heading, sentence, field, button] of CHANGE_FORM) {
	test(prefix + ': the change-email form has a heading and a sentence under the page heading, and keeps every hook', async () => {
		const { env } = makeEnv({ hub: { signed_in: true, sections: [] } });
		const html = await (await worker.fetch(get(prefix + '/hub'), env)).text();
		const at = html.indexOf('<div class="st-form-head">\n<h2>');
		assert.ok(at > html.indexOf('<h1>'), 'the heading is a second-level heading after the page heading');
		assert.ok(html.includes(`<div class="st-form-head">\n<h2>${heading}</h2>\n<p>${sentence}</p>\n</div>\n<form class="st-form" data-ejecta-slot="email-change" data-ejecta-account-email-change-form="">`));
		assert.ok(html.includes(`for="ejecta-account-new-email">${field}</label>`));
		assert.ok(html.includes(`<button type="submit" class="st-runtime-action">${button}</button>`));
		assert.ok(html.includes('id="ejecta-account-new-email" name="email" type="email" required autocomplete="email"'));
		assert.ok(html.includes('data-ejecta-email-change-status=""'));
	});
}

test('/zh-cn: the sign-in view says 电子邮箱 where the change form does', async () => {
	const { env } = makeEnv();
	const html = await (await worker.fetch(get('/zh-cn/hub'), env)).text();
	assert.ok(html.includes('<p>输入你的电子邮箱，我们会寄一封登录链接给你。</p>'));
	assert.ok(html.includes('for="ejecta-account-email">电子邮箱</label>'));
	assert.equal(html.includes('电子邮件'), false);
});

test('a language with no account copy still reads the English change form', async () => {
	const { env } = makeEnv({ hub: { signed_in: true, sections: [] } });
	const html = await (await plain.fetch(get('/ko-kr/hub'), env)).text();
	assert.ok(html.includes('<h2>Change your sign-in email</h2>'));
});

// ── the emitted split form (the Workers for Platforms Site Worker) ───────────

test('the worker assembled from its split config answers the prefixed page the same way', async () => {
	const out = join(workDir, 'split-dir', 'split');
	mkdirSync(join(workDir, 'split-dir'));
	mkdirSync(join(workDir, 'pages'));
	const workerPath = join(workDir, 'pages', '_worker.js');
	const args = emitArgs(CONTRACT, []);
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), ...args, '--split-out', out, '--out', workerPath],
		{ stdio: ['ignore', 'ignore', 'pipe'] });
	const read = (...p) => readFileSync(join(out, ...p), 'utf8');
	const assembled = assembleWorkerFromSiteConfig(JSON.parse(read('site-config.json')), {
		core: read('shared', 'product-page-core.js'),
		template: read('shared', 'shop-function-template.js'),
		queryRedirectsRuntime: read('shared', 'query-redirects.mjs')
	});
	assert.equal(assembled, readFileSync(workerPath, 'utf8'));
	const splitPath = join(workDir, 'split-assembled.mjs');
	writeFileSync(splitPath, assembled);
	const split = (await import(pathToFileURL(splitPath).href)).default;
	const html = await (await split.fetch(get('/zh-cn/tiers'), makeEnv().env)).text();
	assert.ok(html.includes('会员方案') && html.includes('NAV-zh-cn'));
	assert.equal((await split.fetch(get('/hub?return=%2Fzh-cn%2Ftiers'), makeEnv().env)).status, 302);
});
