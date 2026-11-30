// The emitter's passthrough list (--passthrough-candidates, written beside --split-out).
//
// Each case runs the real emitter as a child process over a fixture Site and reads
// `passthrough.json`. The canonical-host fields are checked against the `_worker.js` the SAME run
// baked, so the list can never describe a redirect the worker does not carry.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { canonicalRedirectHelperText } from './worker-assembly.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const emitter = join(here, 'emit-shop-function.mjs');
const workDir = mkdtempSync(join(tmpdir(), 'emit-passthrough-'));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const fx = join(workDir, 'fixture');
mkdirSync(fx);
const json = (name, value) => { const p = join(fx, name); writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value)); return p; };
const CONTRACT = json('contract.json', {
	schemaVersion: 2,
	bindingName: 'SEAMLINK',
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store' },
	forward: [
		{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/billing/portal', methods: ['GET'] }
	],
	checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
	subscribeResult: { path: '/subscribe/success', method: 'GET', sessionParam: 'session_id', factsPath: '/api/subscribe/result' }
});
const GATED = json('gated.json', { schemaVersion: 1, paths: ['/members/post-1/', '/members/clip.mp4'] });
const MARKDOWN = json('markdown.json', { schemaVersion: 1, routes: [{ path: '/about/', asset: '/about.md' }, { path: '/notes.v2', asset: '/notes.v2.md' },
	{ path: '/café', asset: '/cafe.md' }, { path: '/my page', asset: '/my-page.md' }, { path: '/文章.v2', asset: '/wenzhang.md' }] });
const QR = json('_query-redirects.md', '/product.php?cid=12        /products/widget     301\n/café.php?cid=3        /products/cafe     301\n');
const STOREFRONTS = JSON.stringify([{ path: '/shop', source: 'native' }]);
const SHOPS = JSON.stringify([{ shopPath: '/shop', locale: 'en', labels: { buy: 'Buy' } }]);

const BASE = ['--site-id', 'site_fixture', '--guild', 'g1', '--name', 'Fixture', '--shops', SHOPS,
	'--storefronts', STOREFRONTS, '--api', 'https://api.example', '--api-contract', CONTRACT,
	'--gated-manifest', GATED, '--markdown-manifest', MARKDOWN, '--query-redirects', QR,
	'--platform-origin', 'https://platform.example', '--emitter-commit', COMMIT];
const CANONICAL = ['--canonical-host', 'shop.example.com'];
const SUFFIXES = ['--never-redirect-host-suffixes', JSON.stringify(['-live.platform.example'])];

const CANDIDATES = [
	'/shop', '/shop/probe', '/shop/complete', // storefront prefix, product and completion
	'/__reef/inbox', // the inbox
	'/api/anything.png', '/billing/portal', // forward rules
	'/members/clip.mp4', '/members/post-1/', // gated
	'/_reef/verdict.json', // the gated manifest
	'/bad%E0.jpg', // undecodable
	'/product.php', '/café.php', '/café.php/', '/café.php/index.html', // query-redirect sources
	'/café', '/café/', '/café/index.html', '/my page', '/my page/', '/my page/index.html', '/文章.v2', '/文章.v2/', '/文章.v2/index.html', // markdown routes, decoded spelling
	'/about.md', // markdown twin asset
	'/about', '/about/', '/about/index.html', '/notes.v2', // markdown routes, in each spelling
	'/fr/subscribe/success', '/checkout/success', '/zh-tw/subscribe/success', // claimed only with a query parameter, or with the result's own path
	'/a%20b.jpg', // a decodable percent escape
	'/c#.jpg', '/q?.jpg', '/100%.jpg', '/tab\t.jpg', '/back\\slash.jpg', // ambiguous in a URL spelling
	'/my photo.jpg', '/café.jpg',
	'/zeta.jpg', '/hero.jpg', '/hero.jpg', '/a/b.png' // plain, unsorted, duplicated
];

let n = 0;
function run(args, { candidates = CANDIDATES, withCandidates = true, split = true } = {}) {
	const id = ++n;
	const dist = join(workDir, 'dist-' + id);
	const splitDir = join(workDir, 'split-' + id);
	const argv = [...BASE, ...args, '--out', join(dist, '_worker.js')];
	if (split) argv.push('--split-out', splitDir);
	if (withCandidates) {
		const file = typeof candidates === 'string' ? json('cand-' + id + '.json', candidates) : json('cand-' + id + '.json', candidates);
		argv.push('--passthrough-candidates', file);
	}
	const r = spawnSync('node', [emitter, ...argv], { encoding: 'utf8', env: { ...process.env, INBOX_FORWARD_SITE_KEY: '' } });
	return { ...r, dist, splitDir };
}
function ok(args, opts) {
	const r = run(args, opts);
	assert.equal(r.status, 0, 'emitter failed: ' + r.stderr);
	return { ...r, worker: readFileSync(join(r.dist, '_worker.js'), 'utf8') };
}
const readPassthrough = (r) => JSON.parse(readFileSync(join(r.splitDir, 'passthrough.json'), 'utf8'));

test('only a plain asset path is listed, sorted and de-duplicated', () => {
	const r = ok([...CANONICAL, ...SUFFIXES]);
	const p = readPassthrough(r);
	assert.equal(p.kind, 'tile.square-shop.passthrough');
	assert.equal(p.schemaVersion, 1);
	assert.deepEqual(p.paths, ['/a/b.png', '/café.jpg', '/hero.jpg', '/my photo.jpg', '/zeta.jpg']);
});

test('each worker-claimed, gated, unreadable, query-redirect and markdown-twin path is left out', () => {
	const r = ok([]);
	const listed = new Set(readPassthrough(r).paths);
	for (const left of ['/shop', '/shop/probe', '/shop/complete', '/__reef/inbox', '/api/anything.png', '/billing/portal',
		'/members/clip.mp4', '/members/post-1/', '/_reef/verdict.json', '/bad%E0.jpg', '/product.php', '/about.md',
		'/café.php', '/café.php/', '/café.php/index.html', '/café', '/café/', '/café/index.html', '/my page', '/my page/', '/my page/index.html', '/文章.v2', '/文章.v2/', '/文章.v2/index.html',
		'/about', '/about/', '/about/index.html', '/notes.v2', '/fr/subscribe/success', '/zh-tw/subscribe/success', '/checkout/success', '/a%20b.jpg',
		'/c#.jpg', '/q?.jpg', '/100%.jpg', '/tab\t.jpg', '/back\\slash.jpg']) {
		assert.ok(!listed.has(left), left + ' must not be listed');
	}
	assert.ok(listed.has('/hero.jpg'));
});

test('a gated path is left out even when no api contract bakes the verdict gate', () => {
	const argv = BASE.filter((_, i, a) => a[i] !== '--api-contract' && a[i - 1] !== '--api-contract');
	const dist = join(workDir, 'dist-nocontract');
	const splitDir = join(workDir, 'split-nocontract');
	const cand = json('cand-nocontract.json', ['/members/clip.mp4', '/hero.jpg']);
	const r = spawnSync('node', [emitter, ...argv, '--out', join(dist, '_worker.js'), '--split-out', splitDir, '--passthrough-candidates', cand],
		{ encoding: 'utf8', env: { ...process.env, INBOX_FORWARD_SITE_KEY: '' } });
	assert.equal(r.status, 0, r.stderr);
	assert.deepEqual(JSON.parse(readFileSync(join(splitDir, 'passthrough.json'), 'utf8')).paths, ['/hero.jpg']);
});

test('canonical fields equal the redirect the same run baked: host with suffixes, host alone, none', () => {
	const withSuffixes = ok([...CANONICAL, ...SUFFIXES]);
	const hostOnly = ok([...CANONICAL]);
	const none = ok([]);

	const a = readPassthrough(withSuffixes);
	assert.equal(a.canonicalHost, 'shop.example.com');
	assert.deepEqual(a.neverRedirectHostSuffixes, ['-live.platform.example']);
	const textA = canonicalRedirectHelperText({ canonicalHost: 'shop.example.com', neverRedirectHostSuffixes: ['-live.platform.example'] });
	assert.equal(a.canonicalRedirectForm, sha(textA));
	assert.ok(withSuffixes.worker.includes(textA), 'the baked worker must contain the hashed helper text');

	const b = readPassthrough(hostOnly);
	assert.equal(b.canonicalHost, 'shop.example.com');
	assert.equal(b.neverRedirectHostSuffixes, null);
	const textB = canonicalRedirectHelperText({ canonicalHost: 'shop.example.com' });
	assert.equal(b.canonicalRedirectForm, sha(textB));
	assert.ok(hostOnly.worker.includes(textB));

	assert.notEqual(a.canonicalRedirectForm, b.canonicalRedirectForm);

	const c = readPassthrough(none);
	assert.deepEqual([c.canonicalHost, c.neverRedirectHostSuffixes, c.canonicalRedirectForm], [null, null, null]);
	assert.ok(!none.worker.includes('function canonicalRedirect('));
});

test('without the argument nothing new is written and every other output is byte-identical', () => {
	const args = [...CANONICAL, ...SUFFIXES];
	const without = ok(args, { withCandidates: false });
	const withIt = ok(args);
	assert.ok(!existsSync(join(without.splitDir, 'passthrough.json')));
	assert.deepEqual(readdirSync(without.splitDir).sort(), readdirSync(withIt.splitDir).filter((f) => f !== 'passthrough.json').sort());
	assert.equal(without.worker, withIt.worker);
	for (const f of ['site-config.json', '_routes.json', 'run-worker-first.json']) {
		assert.equal(readFileSync(join(without.splitDir, f), 'utf8'), readFileSync(join(withIt.splitDir, f), 'utf8'), f + ' moved');
	}
});

test('candidates without --split-out, and a malformed candidates file, are refused', () => {
	assert.notEqual(run([], { split: false }).status, 0);
	for (const bad of ['not json', '{"paths":[]}', '[1]', '["hero.jpg"]', '[null]']) {
		const r = run([], { candidates: bad });
		assert.notEqual(r.status, 0, bad + ' must be refused');
		assert.match(r.stderr, /passthrough-candidates/);
	}
	const missing = spawnSync('node', [emitter, ...BASE, '--out', join(workDir, 'x', '_worker.js'), '--split-out', join(workDir, 'x-split'),
		'--passthrough-candidates', join(workDir, 'no-such-file.json')], { encoding: 'utf8' });
	assert.notEqual(missing.status, 0);
});

test('the emitter source names the argument, so a caller can detect support by grep', () => {
	assert.ok(readFileSync(emitter, 'utf8').includes('passthrough-candidates'));
});

// Opt-in sample for a row log: PASSTHROUGH_SAMPLE_OUT=<file> writes one real passthrough.json.
if (process.env.PASSTHROUGH_SAMPLE_OUT) {
	test('write the sample passthrough.json', () => {
		const r = ok([...CANONICAL, ...SUFFIXES]);
		writeFileSync(process.env.PASSTHROUGH_SAMPLE_OUT, readFileSync(join(r.splitDir, 'passthrough.json')));
	});
}
