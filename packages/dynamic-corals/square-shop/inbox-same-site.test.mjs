// `POST /__reef/inbox` accepts only posts from the site's own pages (reef#4502):
//   · every way the site's own form submits is relayed, signed, exactly as before;
//   · any other post goes back with the existing `inbox=error` outcome, before its body is read and
//     before anything is signed or sent to the platform.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'inbox-same-site-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const out = join(dir, 'worker.mjs');
const emitted = spawnSync(process.execPath, [
	new URL('./emit-shop-function.mjs', import.meta.url).pathname,
	'--site-id', 'same-site', '--platform-origin', 'https://platform.example', '--out', out,
], { encoding: 'utf8', env: { ...process.env, INBOX_FORWARD_SITE_KEY: '00112233445566778899aabbccddeeff' } });
assert.equal(emitted.status, 0, 'worker emission succeeds');
const worker = (await import(pathToFileURL(out))).default;

const SITE = 'https://site.example';
const FORM = 'application/x-www-form-urlencoded';
const FIELDS = { Message: 'hello', visitor_email: 'ada@example.com', return_to: '/contact/', _hp: '' };

async function post(t, headers, { body = new URLSearchParams(FIELDS), site = SITE } = {}) {
	const calls = [];
	t.mock.method(globalThis, 'fetch', async (url, opts) => {
		calls.push({ url: String(url), headers: new Headers(opts.headers), payload: JSON.parse(opts.body) });
		return new Response('{}');
	});
	const sign = t.mock.method(crypto.subtle, 'sign');
	const request = new Request(site + '/__reef/inbox', {
		method: 'POST', body, headers: { 'cf-connecting-ip': '203.0.113.9', ...headers },
		...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
	});
	const response = await worker.fetch(request, {});
	const result = {
		status: response.status, location: response.headers.get('location'), calls,
		signed: sign.mock.callCount(), bodyUsed: request.bodyUsed,
	};
	t.mock.restoreAll();
	return result;
}

// ── relayed ─────────────────────────────────────────────────────────────────────────────────

const multipart = () => {
	const data = new FormData();
	for (const [name, value] of Object.entries(FIELDS)) data.set(name, value);
	return data;
};

for (const [label, headers, options] of [
	['a script-less form submit', { origin: SITE, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', referer: SITE + '/contact/' }],
	['the form script\'s fetch (multipart)', { origin: SITE, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', referer: SITE + '/contact/' }, { body: multipart() }],
	['a browser that sends no Sec-Fetch-Site', { origin: SITE, referer: SITE + '/contact/' }],
	['no Referer', { origin: SITE, 'sec-fetch-site': 'same-origin' }],
	['a submit the person repeated themselves', { origin: SITE, 'sec-fetch-site': 'none' }],
	['a page whose referrer policy is no-referrer (its own form posts Origin: null)', { origin: 'null', 'sec-fetch-site': 'same-origin' }],
	['the site\'s www host', { origin: 'https://www.site.example', 'sec-fetch-site': 'same-origin' }, { site: 'https://www.site.example' }],
	['a preview address', { origin: 'https://demo-preview.example', 'sec-fetch-site': 'same-origin' }, { site: 'https://demo-preview.example' }],
	['plain http', { origin: 'http://site.example' }, { site: 'http://site.example' }],
	['a local server on a port', { origin: 'http://localhost:8788', 'sec-fetch-site': 'same-origin' }, { site: 'http://localhost:8788' }],
	['a non-ASCII host', { origin: 'https://xn--fiq228c.example', 'sec-fetch-site': 'same-origin' }, { site: 'https://中文.example' }],
]) {
	test('relayed: ' + label, async (t) => {
		const { status, location, calls, signed } = await post(t, headers, options);
		assert.equal(status, 303);
		assert.equal(location, '/contact/?inbox=sent');
		assert.equal(calls.length, 1);
		assert.equal(calls[0].url, 'https://platform.example/api/inbox');
		assert.deepEqual(calls[0].payload.fields, { Message: 'hello' });
		assert.equal(calls[0].payload.visitor_email, 'ada@example.com');
		assert.equal(signed, 1);
		assert.equal(calls[0].headers.get('x-reef-visitor-ip'), '203.0.113.9');
	});
}

// ── not relayed ─────────────────────────────────────────────────────────────────────────────

for (const [label, headers, options] of [
	['another site\'s form', { origin: 'https://other.example', 'sec-fetch-site': 'cross-site', referer: 'https://other.example/page' }],
	['another site, no Sec-Fetch-Site', { origin: 'https://other.example' }],
	['another site, multipart', { origin: 'https://other.example', 'sec-fetch-site': 'cross-site' }, { body: multipart() }],
	['another site, a content type that is not a form', { origin: 'https://other.example', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, { body: '{}' }],
	['another site whose page sends no origin', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
	['Origin: null and no Sec-Fetch-Site', { origin: 'null' }],
	['a neighbouring subdomain', { origin: 'https://blog.site.example', 'sec-fetch-site': 'same-site' }],
	['Sec-Fetch-Site: cross-site with a matching Origin', { origin: SITE, 'sec-fetch-site': 'cross-site' }],
	['the same host on another port', { origin: SITE + ':8443' }],
	['the same host on another scheme', { origin: 'http://site.example' }],
	['a host that begins with this one', { origin: 'https://site.example.other.example' }],
	['a host that ends with this one', { origin: 'https://other-site.example' }],
	// A missing Origin is judged as the platform's own inbox judges it: a form post needs one.
	['a form post with no Origin', { 'content-type': FORM }, { body: 'Message=hello&return_to=%2Fcontact%2F' }],
	['a form post with no Origin, type in capitals and with a charset', { 'content-type': 'Application/X-WWW-Form-Urlencoded ; charset=UTF-8' }, { body: 'Message=hello' }],
	['a form post with no Origin but Sec-Fetch-Site: same-origin', { 'sec-fetch-site': 'same-origin' }],
	['a multipart post with no Origin', {}, { body: multipart() }],
	['a text/plain post with no Origin', { 'content-type': 'text/plain' }, { body: 'Message=hello' }],
]) {
	test('not relayed: ' + label, async (t) => {
		const { status, location, calls, signed, bodyUsed } = await post(t, headers, options);
		assert.equal(status, 303);
		assert.equal(location, '/?inbox=error', 'the existing refusal, on this site');
		assert.equal(calls.length, 0, 'nothing reached the platform');
		assert.equal(signed, 0, 'nothing was signed');
		assert.equal(bodyUsed, false, 'the body was not read');
	});
}

test('a post with no Origin and no form type is judged by Sec-Fetch-Site, as the platform does', async (t) => {
	const bytes = () => new TextEncoder().encode('x');
	assert.equal((await post(t, {}, { body: bytes() })).location, '/?inbox=sent');
	assert.equal((await post(t, { 'sec-fetch-site': 'same-origin' }, { body: bytes() })).location, '/?inbox=sent');
	assert.equal((await post(t, { 'sec-fetch-site': 'cross-site' }, { body: bytes() })).location, '/?inbox=error');
	assert.equal((await post(t, { 'sec-fetch-site': 'same-site' }, { body: bytes() })).location, '/?inbox=error');
});

test('a refused post from this site\'s own page goes back to that page', async (t) => {
	const { location, calls } = await post(t, { referer: SITE + '/contact/?ref=mail' });
	assert.equal(location, '/contact/?ref=mail&inbox=error');
	assert.equal(calls.length, 0);
});

test('a refused post is not distinguishable by its honeypot or its size', async (t) => {
	const headers = { origin: 'https://other.example', 'sec-fetch-site': 'cross-site' };
	for (const body of [new URLSearchParams({ ...FIELDS, _hp: 'x' }), new URLSearchParams({ Message: 'x'.repeat(2097152) })]) {
		const { location, bodyUsed } = await post(t, headers, { body });
		assert.equal(location, '/?inbox=error');
		assert.equal(bodyUsed, false);
	}
});

test('any method but POST still answers 405, whatever its origin', async () => {
	for (const origin of [SITE, 'https://other.example']) {
		const response = await worker.fetch(new Request(SITE + '/__reef/inbox', { headers: { origin } }), {});
		assert.equal(response.status, 405);
	}
});
