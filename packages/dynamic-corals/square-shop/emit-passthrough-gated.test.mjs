// `gated` in the emitter's passthrough.json: the candidates left out of `paths` only because an exact
// members-only rule matches them. Each case runs the real emitter over request paths alone; no
// candidate exists as a file.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { applyMembersFiles } from '../../sitetile/astro/members-files-pass.mjs';

const emitter = join(dirname(fileURLToPath(import.meta.url)), 'emit-shop-function.mjs');
const work = mkdtempSync(join(tmpdir(), 'emit-gated-'));
let n = 0;
const json = (value) => { const p = join(work, `in-${++n}.json`); writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value)); return p; };

const CONTRACT = json({
	schemaVersion: 2,
	bindingName: 'SEAMLINK',
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store' },
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }],
	checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' }
});
const SHOP = ['--guild', 'g1', '--shops', JSON.stringify([{ shopPath: '/shop', locale: 'en', labels: { buy: 'Buy' } }]),
	'--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])];

function emit(gated, candidates, { contract = true, extra = [] } = {}) {
	const dir = mkdtempSync(join(work, 'run-'));
	const args = ['--site-id', 'site_fixture', '--name', 'Fixture', '--api', 'https://api.example', ...SHOP,
		...(contract ? ['--api-contract', CONTRACT] : []), ...(gated ? ['--gated-manifest', typeof gated === 'string' ? gated : json({ schemaVersion: 1, paths: gated })] : []), ...extra,
		'--out', join(dir, 'dist/_worker.js'), '--split-out', join(dir, 'split'), '--passthrough-candidates', json(candidates)];
	const r = spawnSync('node', [emitter, ...args], { encoding: 'utf8', env: { ...process.env, INBOX_FORWARD_SITE_KEY: '' } });
	assert.equal(r.status, 0, r.stderr);
	return JSON.parse(readFileSync(join(dir, 'split/passthrough.json'), 'utf8'));
}

for (const contract of [true, false]) {
	test(`only an exact members-only rule: listed in gated, sorted and unique (${contract ? 'with' : 'without'} an api contract)`, () => {
		const p = emit(['/m/z.jpg', '/m/a b.jpg', '/照片.jpg', '/devlog/secret'], ['/m/z.jpg', '/open.jpg', '/照片.jpg', '/m/a b.jpg', '/m/z.jpg', '/m/Z.jpg'], { contract });
		assert.deepEqual(p.gated, ['/m/a b.jpg', '/m/z.jpg', '/照片.jpg']);
		assert.deepEqual(p.paths, ['/m/Z.jpg', '/open.jpg']);
		assert.equal(p.schemaVersion, 1);
	});
}

test('🔴 a members-only path another rule also takes is in neither list', () => {
	const taken = ['/api/x.png', '/shop/x.png', '/checkout/success', '/about.md', '/__reef/inbox', '/_reef/verdict.json', '/c#.jpg', '/100%.jpg'];
	const markdown = json({ schemaVersion: 1, routes: [{ path: '/about/', asset: '/about.md' }] });
	const p = emit([...taken, '/m.jpg'], [...taken, '/m.jpg'], { extra: ['--markdown-manifest', markdown] });
	assert.deepEqual(p.gated, ['/m.jpg']);
	assert.deepEqual(p.paths, []);
	// Beside an api contract the emitter itself refuses a redirect from a members-only path.
	const table = json('/old.php?a=1        /new     301\n');
	const q = emit(['/old.php', '/m.jpg'], ['/old.php', '/m.jpg'], { contract: false, extra: ['--query-redirects', table] });
	assert.deepEqual(q.gated, ['/m.jpg']);
	assert.deepEqual(q.paths, []);
});

test('gated is an empty list when nothing is members-only', () => {
	assert.deepEqual(emit(null, ['/a.jpg']).gated, []);
	assert.deepEqual(emit(['/m.jpg'], ['/a.jpg']).gated, []);
	assert.deepEqual(Object.keys(emit(null, [])), ['schemaVersion', 'kind', 'paths', 'gated', 'canonicalHost', 'neverRedirectHostSuffixes', 'canonicalRedirectForm']);
});

test('🔴 a picture only a members-only post shows, present only as a pointer: gated, never in paths', () => {
	const pointer = JSON.stringify({ 'reef-stored': 1, sha256: 'b'.repeat(64), size: 9, type: 'image/jpeg' });
	const root = mkdtempSync(join(work, 'site-'));
	const files = { 'm/secret.jpg.reef-stored': pointer, 'm/open.jpg.reef-stored': pointer };
	const pages = {
		'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
		'devlog/secret/index.html': '<!DOCTYPE html><img src="/m/secret.jpg"><img src="/m/open.jpg">',
		'index.html': '<!DOCTYPE html><img src="/m/open.jpg">'
	};
	const write = (dir, tree) => { for (const [rel, body] of Object.entries(tree)) { mkdirSync(dirname(join(root, dir, rel)), { recursive: true }); writeFileSync(join(root, dir, rel), body); } };
	write('public', files);
	write('dist', { ...files, ...pages });
	applyMembersFiles(join(root, 'dist'), { publicDir: join(root, 'public'), contentDir: join(root, 'content'), site: 'https://site.example' });
	const p = emit(join(root, 'dist/reef-verdict.json'), ['/m/secret.jpg', '/m/open.jpg']);
	assert.ok(!existsSync(join(root, 'dist/m/secret.jpg')), 'no file is there');
	assert.deepEqual(p.gated, ['/m/secret.jpg']);
	assert.deepEqual(p.paths, ['/m/open.jpg']);
});
