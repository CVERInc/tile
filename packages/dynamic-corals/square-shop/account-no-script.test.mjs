// The signed-out account page where no script runs, because the page's policy refuses them or the
// visitor switched them off: the sign-in form cannot work there, so a sentence stands in its place.
// Both email forms carry method="post", so a browser that submits one by itself never writes the
// address into the page's URL. The page of a Site whose scripts run keeps its form.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const workDir = mkdtempSync(join(tmpdir(), 'account-no-script-'));
const CONTRACT = {
	schemaVersion: 2,
	bindingName: 'SEAMLINK',
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store' },
	siteOwnedBuyerPages: [
		{ path: '/tiers', method: 'GET', kind: 'membership', factsPath: '/zapi/tier-facts' },
		{ path: '/hub', method: 'GET', kind: 'account', factsPath: '/zapi/hub-facts' }
	],
	forward: [
		{ match: 'prefix', value: '/zapi/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/tiers', methods: ['GET'] },
		{ match: 'exact', value: '/hub', methods: ['GET'] }
	],
	excluded: []
};
const contractPath = join(workDir, 'contract.json');
writeFileSync(contractPath, JSON.stringify(CONTRACT));
const out = join(workDir, 'worker.mjs');
execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--site-id', 'site-1', '--api-contract', contractPath,
	'--api', 'https://api.example', '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
const worker = (await import(pathToFileURL(out).href)).default;

const SIGNED_OUT = { signed_in: false };
const SIGNED_IN = { signed_in: true, sections: [] };
const PLANS = { state: 'available', plans: [{ plan_id: 'plan_gold', display_name: 'Gold', amount: 1200, currency: 'TWD', interval: 'month' }] };

async function page(path, facts, lang = 'en-US') {
	const home = `<!doctype html><html lang="${lang}"><head><title>Home</title></head><body><main><p>HOME</p></main></body></html>`;
	const env = {
		ASSETS: { fetch: async () => new Response(home, { headers: { 'content-type': 'text/html' } }) },
		SEAMLINK: { fetch: async () => Response.json(facts) }
	};
	const response = await worker.fetch(new Request('https://s.example' + path), env, { waitUntil() {} });
	assert.equal(response.status, 200);
	return response.text();
}

const MARKER = 'data-ejecta-scripts';
const SENTENCES = [
	['en-US', "You can't sign in on this page right now."],
	['ja', '現在、このページからはログインできません。'],
	['zh-Hant', '目前無法在這個頁面登入。'],
	['zh-Hans', '目前无法在这个页面登录。'],
	['ko', '지금은 이 페이지에서 로그인할 수 없습니다.']
];

for (const [lang, sentence] of SENTENCES) {
	test(`${lang}: the signed-out page carries the sentence right before its form`, async () => {
		const html = await page('/hub', SIGNED_OUT, lang);
		const said = html.match(/<p data-ejecta-no-script="" hidden>([^<]*)<\/p>\n<form class="st-form" data-ejecta-slot="auth-request"/);
		assert.ok(said);
		assert.equal(said[1].replaceAll('&#39;', "'"), sentence);
	});
}

test('both email forms are a POST the page itself never sends, so the address never lands in the URL', async () => {
	for (const [facts, hook] of [[SIGNED_OUT, 'data-ejecta-account-login-form'], [SIGNED_IN, 'data-ejecta-account-email-change-form']]) {
		const forms = (await page('/hub', facts)).match(/<form\b[^>]*>/g).filter((tag) => tag.includes(hook));
		assert.equal(forms.length, 1);
		assert.match(forms[0], /\smethod="post"/);
		assert.match(forms[0], /\sonsubmit="return false"/);
	}
});

test('the page marks itself before its sentence is reached, with an inline script that waits for no file', async () => {
	const html = await page('/hub', SIGNED_OUT);
	const script = html.match(/<\/div>\n<script>([^<]*)<\/script>\n<p data-ejecta-no-script=""/);
	assert.ok(script);
	const marked = [];
	vm.runInNewContext(script[1], { document: { documentElement: { setAttribute: (name) => marked.push(name) } } });
	assert.deepEqual(marked, [MARKER]);
	assert.match(html, /<main[^>]*>\s*<section class="st-runtime"[^>]*>\n<div class="st-form-head">/, 'the section keeps its first child, and <main> its own');
	assert.match(html, /<\/form>\n<\/section>/, 'the form stays the last child of its section');
});

test('site.css shows the sentence, and hides the form and its introduction, only on an unmarked page that carries it', () => {
	const css = readFileSync(join(here, '..', '..', 'sitetile', 'astro', 'src', 'styles', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const rules = [...css.matchAll(/([^{}]*data-ejecta-scripts[^{}]*)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2].trim()]);
	assert.deepEqual(rules, [
		['html:not([data-ejecta-scripts]) :has(> [data-ejecta-no-script]) :is(.st-form-head p, .st-form)', 'display: none !important;'],
		['html:not([data-ejecta-scripts]) [data-ejecta-no-script][hidden]', 'display: block !important;']
	]);
});

test('the signed-in account page and the membership page carry none of it', async () => {
	for (const html of [await page('/hub', SIGNED_IN), await page('/tiers', PLANS)]) {
		assert.equal(html.includes(MARKER), false);
		assert.equal(html.includes('data-ejecta-no-script'), false);
	}
});
