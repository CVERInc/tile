// The open panel's HEADER on a phone, in a real browser: the longest assistant name a site may set,
// in every locale, at 320 and 390 px — nothing cut, nothing under the panel's own close button.
//
//   (cd <this repo> && python3 -m http.server 8749 &)
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/dynamic-corals/inbox-bubble/header.smoke.mjs \
//       http://127.0.0.1:8749/packages/dynamic-corals/inbox-bubble/
//
// The status line is two sentences after a name of up to 40 characters, so it wraps; a name with no
// space in it used to run past the panel's edge, where the panel's own overflow cut it off. What is
// measured is the TEXT (a Range's line boxes), not the element: an overflowing word leaves its
// paragraph's box looking right.
//
// 🔴 TWO PLACES, because only one of them has a close button in the header: in a corner the bubble is
// the close control; opened from an installed app's More sheet, the panel shows its own 48px ×.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process (and the browsers it starts), removed when it ends
globalThis.document = { readyState: 'loading', addEventListener() {} }; // the coral mounts itself on import; here only its COPY is wanted
const { COPY } = await import('./inbox-bubble.js');
delete globalThis.document;
const { APPBAR_HEAD_SCRIPT } = await import('../../sitetile/astro/src/lib/appbar.mjs');
const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error(`no chromium export from ${process.env.PLAYWRIGHT || 'playwright'}`);
const base = process.argv[2];
if (!base) throw new Error('usage: node header.smoke.mjs <url of packages/dynamic-corals/inbox-bubble/>');
const fixtureUrl = new URL('__header-host.html', base).href;
const coralUrl = new URL('inbox-bubble.js', base).href;
const appbarUrl = new URL('../../sitetile/astro/src/packages/appbar/appbar.js', base).href;

// One character over the cap, so the measured name is exactly the cap and a raised cap is noticed.
const CAP = 40;
const NAMES = { 'one word': 'W'.repeat(CAP + 1), 'several words': 'Wilhelmina '.repeat(5) };

const hostPage = (lang, name, more) => `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
${more ? `<script>${APPBAR_HEAD_SCRIPT}</script>` : ''}</head><body>
${more ? `<dc-dock name="bar" data-st-appbar="" data-more-label="More" data-reserve="1" hidden="">${[1, 2, 3, 4, 5].map((n) => `<a class="rf-tab" href="/${n}">N${n}</a>`).join('')}</dc-dock>` : ''}
<div data-dynamic-coral="inbox-bubble" data-kind="site" data-id="header-smoke" data-kaito="1" data-site-name="Header Smoke"
  data-assistant-name="${name}" data-api-base="${new URL(fixtureUrl).origin}"></div>
${more ? `<script type="module" src="${appbarUrl}"></script>` : ''}<script type="module" src="${coralUrl}"></script>
</body></html>`;

/** In the page, with the panel open: every line box of the header's text, against what may cut it. */
function headerProbe() {
	const sr = document.querySelector('.dc-inbox-host').shadowRoot;
	const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
	const lines = (el) => {
		const range = document.createRange();
		range.selectNodeContents(el);
		return [...range.getClientRects()].map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
	};
	const close = sr.querySelector('.dc-inbox-close');
	const x = getComputedStyle(close).display === 'none' ? null : box(close);
	const hit = x && sr.elementFromPoint((x.left + x.right) / 2, (x.top + x.bottom) / 2);
	const text = [...sr.querySelectorAll('.dc-inbox-status,.dc-inbox-second')];
	return {
		status: sr.querySelector('.dc-inbox-status').textContent,
		second: sr.querySelector('.dc-inbox-second')?.textContent ?? null,
		lines: text.flatMap(lines), head: box(sr.querySelector('.dc-inbox-head')), log: box(sr.querySelector('.dc-inbox-log')),
		panel: box(sr.querySelector('.dc-inbox-panel')), send: box(sr.querySelector('.dc-inbox-form button[type="submit"]')),
		x, xHit: !!hit && (hit === close || close.contains(hit)), slot: document.querySelector('.dc-inbox-host').getAttribute('slot'),
		vw: innerWidth, vh: innerHeight
	};
}

const b = await chromium.launch();
const failures = [];

async function arm({ width, locale, nameKind, more = false, thread = false }) {
	const label = `${width}px ${locale}, ${nameKind}${more ? ', opened from More' : ''}${thread ? ', in a conversation' : ''}`;
	const ctx = await b.newContext({ viewport: { width, height: 664 }, hasTouch: true });
	const p = await ctx.newPage();
	const errs = [];
	p.on('pageerror', (e) => errs.push(String(e)));
	if (more) await p.addInitScript(() => {
		const real = window.matchMedia.bind(window);
		window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q)
			? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
			: real(q));
	});
	if (thread) await p.addInitScript(() => localStorage.setItem('reef-inbox:site:header-smoke',
		JSON.stringify({ conv: 'c_header', ts: Date.now(), hasEmail: false, mode: 'human' })));
	await p.route(fixtureUrl, (r) => r.fulfill({ contentType: 'text/html', body: hostPage(locale, NAMES[nameKind], more) }));
	await p.route('**/api/**', (r) => {
		const path = new URL(r.request().url()).pathname;
		const body = path === '/api/inbox/session' ? { ok: true, claimed: true }
			: path === '/api/inbox' ? { ok: true, messages: [{ role: 'visitor', text: 'hello', at: new Date().toISOString() }], status: 'open' } : {};
		return r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
	});
	await p.goto(fixtureUrl, { waitUntil: 'load', timeout: 20000 });
	await p.waitForFunction((more) => {
		const h = document.querySelector('.dc-inbox-host');
		return h?.shadowRoot.querySelector('.dc-inbox-open') && (!more || h.getAttribute('slot') === 'more');
	}, more, { timeout: 10000 });
	if (more) await p.evaluate(() => document.querySelector('dc-dock[name="bar"]').shadowRoot.querySelector('.more').click());
	await p.evaluate(() => document.querySelector('.dc-inbox-host').shadowRoot.querySelector('.dc-inbox-open').click());
	await p.waitForFunction(() => document.querySelector('.dc-inbox-host').shadowRoot.querySelector('.dc-inbox-panel'), null, { timeout: 10000 });
	await p.waitForTimeout(400); // past the entrance animation, which translates the panel
	const m = await p.evaluate(headerProbe);
	if (process.env.HEADER_SHOTS) await p.screenshot({ path: `${process.env.HEADER_SHOTS}/${label.replace(/[^\w-]+/g, '_')}.png` });
	await ctx.close();

	const problems = errs.map((e) => `page error: ${e}`);
	const shown = NAMES[nameKind].slice(0, CAP).trim();
	const said = thread ? m.second : m.status;
	// Controls: the arm measures the whole sentence, under the whole capped name, in the place it names.
	const want = thread ? COPY[locale].askAgain(shown) : COPY[locale].statusDefault(shown).replace(/\u2063.*\u2063/u, 'AI');
	if (said !== want) problems.push(`control: the header says ${JSON.stringify(said)}, not ${JSON.stringify(want)}`);
	if (!!m.x !== more) problems.push(`control: the panel's own × is ${m.x ? '' : 'not '}shown (slot ${m.slot})`);
	if (more && !m.xHit) problems.push('the × is covered');
	const e = 0.5;
	for (const r of m.lines) {
		if (r.left < m.head.left - e || r.right > m.head.right + e || r.top < m.head.top - e || r.bottom > m.head.bottom + e) problems.push(`text leaves the header: ${JSON.stringify(r)} vs ${JSON.stringify(m.head)}`);
		if (m.x && r.right > m.x.left + e && r.left < m.x.right - e && r.bottom > m.x.top + e && r.top < m.x.bottom - e) problems.push(`text under the ×: ${JSON.stringify(r)} vs ${JSON.stringify(m.x)}`);
	}
	if (m.head.top < m.panel.top - e || m.head.right > m.panel.right + e || m.head.bottom > m.log.top + e) problems.push(`the header is cut or runs into the log: ${JSON.stringify(m)}`);
	if (m.panel.left < 0 || m.panel.top < 0 || m.panel.right > m.vw + e || m.send.bottom > m.panel.bottom + e || m.send.bottom > m.vh + e) problems.push(`the panel or its Send button leaves the screen: ${JSON.stringify(m)}`);
	console.log(`  ${problems.length ? '✗' : '✓'} ${label}  lines=${new Set(m.lines.map((r) => Math.round(r.bottom / 8))).size} header=${Math.round(m.head.bottom - m.head.top)}px`);
	for (const x of problems) failures.push(`${label}: ${x}`);
}

const arms = [];
for (const width of [320, 390]) for (const locale of Object.keys(COPY)) for (const nameKind of Object.keys(NAMES)) {
	for (const more of [false, true]) arms.push({ width, locale, nameKind, more });
	arms.push({ width, locale, nameKind, thread: true }); // the button that carries the same name
}
// Four pages at a time; each has its own context.
await Promise.all(Array.from({ length: 4 }, async () => { while (arms.length) await arm(arms.shift()); }));
await b.close();

if (failures.length) {
	console.error('✗ header smoke:\n' + failures.map((f) => '    ' + f).join('\n'));
	process.exit(1);
}
console.log('✓ header smoke: the longest name fits the header in every locale at 320 and 390 px');
