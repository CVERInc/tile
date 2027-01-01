// A built page names its own Markdown version in its head. The pages this worker composes borrow a
// built page's shell, and that version describes the page the shell came from: none of them may
// carry the link. A page the worker only passes through keeps it.
//   run: node packages/dynamic-corals/square-shop/shell-markdown-link.test.mjs
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SITE = 'https://shop.example';
const temp = mkdtempSync(join(tmpdir(), 'shell-markdown-link-'));
const contract = join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({
	bindingName: 'RSP',
	forward: [
		{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/membership', methods: ['GET'] },
	],
	siteOwnedBuyerPages: [{ path: '/membership', method: 'GET', kind: 'membership', factsPath: '/api/membership/plans' }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));
const out = join(temp, 'worker.mjs');
execFileSync('node', [fileURLToPath(new URL('./emit-shop-function.mjs', import.meta.url)),
	'--api-contract', contract, '--site-id', 'site-1', '--name', 'Fixture', '--api', 'https://api.example',
	'--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }, { path: '/store', source: 'provider', provider: 'square' }]),
	'--out', out], { stdio: 'pipe' });
const worker = (await import(pathToFileURL(out).href)).default;

const FEED = '<link rel="alternate" type="application/rss+xml" title="Feed" href="/rss.xml">';
const shell = (path) => `<!doctype html><html lang="en"><head><title>Built</title>${FEED}`
	+ `<link rel="alternate" type="text/markdown" href="${path}index.md"></head>`
	+ '<body><header>NAV</header><main>BUILT BODY</main></body></html>';
const MUG = { slug: 'mug', name: 'Mug', price_minor: 1200, price_cents: 1200, currency: 'USD', available: true };
const json = (body, status = 200) => Response.json(body, { status });
function platform(url) {
	const { pathname, searchParams } = new URL(url);
	if (pathname === '/seam/site-verdict-v2') return json({ path: searchParams.get('path'), allow: true, reason: 'public' });
	if (pathname === '/api/membership/plans') return json({ plans: [] });
	if (pathname === '/api/v2/storefront/native') {
		return json(searchParams.get('slug') ? { ok: true, source: 'native', item: MUG } : { ok: true, source: 'native', items: [MUG] });
	}
	if (pathname.startsWith('/api/')) return json({ item: MUG, items: [MUG] });
	return json({ error: 'unexpected' }, 500);
}
const env = {
	ASSETS: { fetch: async (req) => new Response(shell(new URL(req.url).pathname), { headers: { 'content-type': 'text/html' } }) },
	RSP: { fetch: async (req) => platform(req.url) },
};
globalThis.fetch = async (input) => platform(typeof input === 'string' ? input : input.url);

for (const path of ['/shop', '/shop/mug', '/store', '/store/mug', '/shop/complete', '/membership']) {
	test(`${path}: composed in a built shell, it carries no Markdown link and keeps the feed link`, async () => {
		const res = await worker.fetch(new Request(SITE + path), env, { waitUntil() {} });
		const html = await res.text();
		// The body may be the page or its own "not available" state: both are composed in the shell.
		assert.ok(html.includes('<header>NAV</header>') && !html.includes('BUILT BODY'), 'composed in the built shell');
		assert.ok(html.includes(FEED), 'the feed link is there');
		assert.ok(!html.includes('text/markdown'), 'the shell\'s Markdown link is gone');
	});
}

test('a built page the worker passes through keeps its Markdown link', async () => {
	const res = await worker.fetch(new Request(SITE + '/about/'), env, { waitUntil() {} });
	assert.ok((await res.text()).includes('<link rel="alternate" type="text/markdown" href="/about/index.md">'));
});
