import test from 'node:test';
import assert from 'node:assert/strict';

// REVIEW B11 (2026-09-08, round 2). compose.test.mjs proves the rules; this file proves the
// WIRING, against the real exported `mount()`.
//
// 🩸 WHY IT HAD TO EXIST. The round-2 review mutated the coral in a /tmp copy and the whole
// 75-test suite stayed green for two mutations a visitor would notice immediately: deleting the
// render call a listener makes, and leaving the focus call in place inside a branch that never
// runs (`if (false && textarea && ...)`). A source regex — which is what the B10 test was — cannot
// tell those apart from working code, because the string it looks for is still there. So the
// panel is actually mounted here, the event is actually dispatched, and what is asserted is what
// the DOM ended up holding.
//
// 🔴 WHAT THIS IS NOT. The DOM, the events, the timers and the network below are the smallest
// stand-ins that let `mount()` run — the shape the reviewer's own harness used, kept deliberately
// close to it so its probes stay replayable against this file. There is no browser here: no real
// CustomEvent, no layout, no scrolling, no focus ORDER, no accessibility tree, no GC. "focused"
// means this file's own `focus()` was called on the node the panel would have focused. A green
// run here is not a browser E2E pass and must not be reported as one.

/** The smallest element that satisfies what `mount()` and its renderers actually touch. */
class El {
	constructor(attrs = {}) {
		this.attrs = attrs;
		this.listeners = {};
		/** Memoised per selector, so two `querySelector` calls for one selector are one node. */
		this.nodes = new Map();
		this.children = [];
		this.value = '';
		this.style = {};
		this.html = '';
	}

	/**
	 * An accessor over a private field, as `parentNode` is in a browser — not an own property — so
	 * the parent link `appendChild` writes does not make an element circular under `JSON.stringify`
	 * (B15 below serialises a payload that carries a mounted container).
	 */
	#parent = { insertBefore() {} };
	get parentNode() { return this.#parent; }
	set parentNode(node) { this.#parent = node; }

	getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
	setAttribute(name, value) { this.attrs[name] = value; }
	removeAttribute(name) { delete this.attrs[name]; }
	addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
	appendChild(child) { this.children.push(child); child.parentNode = this; return child; }
	/** Browser semantics that matter here: one shadow root per element, a second attach throws. */
	attachShadow(init) {
		if (this.shadowRoot) throw new Error('NotSupportedError: shadow root already attached');
		this.shadowRoot = new El();
		this.shadowRoot.mode = init.mode;
		return this.shadowRoot;
	}
	insertAdjacentHTML(_where, value) { this.html += value; }
	/**
	 * Browser semantics: the node leaves its parent's children and nothing else does.
	 *
	 * 🩸 A memoised `querySelector` result used to be a no-op here, so `box.remove()` on the search
	 * block was invisible to every digest — codex r1 on tile#180 deleted it and the suite stayed
	 * green. Now a class-selected node that is still part of the markup it was found in leaves that
	 * markup: its element (open tag to matching close) is cut out of the owner's `innerHTML`, which
	 * is what a browser's serialisation would show. A node from a panel since re-rendered is
	 * detached (`memoOf` cleared) and its removal is the browser's no-op.
	 */
	remove() {
		removed.push(this);
		if (this.memoOf) {
			this.memoOf.html = cutElement(this.memoOf.html, this.selector);
			this.memoOf = null;
			return;
		}
		const siblings = this.parentNode?.children;
		const at = siblings ? siblings.indexOf(this) : -1;
		if (at < 0) return;
		siblings.splice(at, 1);
		this.parentNode = null;
	}

	set innerHTML(value) {
		this.html = value;
		// A re-render replaces the panel, so the nodes handed out for the old one go with it.
		for (const node of this.nodes.values()) node.memoOf = null;
		this.nodes.clear();
	}

	get innerHTML() { return this.html; }

	querySelector(selector) {
		if (!this.nodes.has(selector)) {
			const node = new El();
			if (/^\.[\w-]+$/.test(selector)) { node.memoOf = this; node.selector = selector; }
			this.nodes.set(selector, node);
		}
		return this.nodes.get(selector);
	}

	focus() { focused = this; }

	async emit(type) {
		for (const fn of this.listeners[type] ?? []) await fn({ preventDefault() {} });
	}
}

/** Every node `remove()` was called on, in order — so a test can see a removal happened at all. */
const removed = [];
/**
 * `html` without the first element whose class attribute is exactly `selector`'s class: from its
 * open tag to the matching close tag of the same name (nesting counted). Unchanged if none.
 */
function cutElement(html, selector) {
	const cls = selector.slice(1);
	const open = new RegExp(`<([a-z][a-z0-9]*) class="${cls}"[\\s>]`).exec(html);
	if (!open) return html;
	const tag = open[1];
	const re = new RegExp(`<(/?)${tag}[\\s>]`, 'g');
	re.lastIndex = open.index + 1;
	let depth = 1;
	for (let m; (m = re.exec(html));) {
		depth += m[1] ? -1 : 1;
		if (depth === 0) {
			const end = html.indexOf('>', m.index) + 1;
			return html.slice(0, open.index) + html.slice(end);
		}
	}
	return html;
}

let focused = null;
const windowListeners = new Map();
const storage = new Map();
const timers = new Map();
let timerId = 0;

globalThis.window = {
	localStorage: {
		getItem: (k) => (storage.has(k) ? storage.get(k) : null),
		setItem: (k, v) => storage.set(k, v),
		removeItem: (k) => storage.delete(k)
	},
	addEventListener: (type, fn) => {
		if (!windowListeners.has(type)) windowListeners.set(type, []);
		windowListeners.get(type).push(fn);
	},
	// Browser semantics: removes the first registration of that exact function, and a function
	// that was never registered is a silent no-op. The key stays, so B3's key list is unaffected.
	removeEventListener: (type, fn) => {
		const list = windowListeners.get(type);
		const at = list ? list.indexOf(fn) : -1;
		if (at >= 0) list.splice(at, 1);
	}
};
globalThis.document = {
	readyState: 'loading', // so importing the module registers DOMContentLoaded and mounts nothing
	addEventListener() {},
	documentElement: new El({ lang: 'en' }),
	head: new El(),
	createElement: () => new El(),
	querySelector: () => null,
	querySelectorAll: () => []
};
globalThis.location = { hash: '', hostname: 'example.test', href: 'https://example.test/' };
globalThis.setInterval = (fn) => { timers.set(++timerId, fn); return timerId; };
globalThis.clearInterval = (id) => timers.delete(id);
// Nothing under test here needs the network to SUCCEED: the assistant-name read is allowed to fail
// (that is its documented "change nothing" path) and a transcript fetch only happens for a stored
// handle. What the calls carry is the point — which conversation id this browser asks about and
// sends under is the only place a handle it adopted becomes visible from outside.
const requests = [];
/**
 * A test's own router, or `null` for the default failure above. It is set for the ruling-54 tests
 * at the bottom, which are the only ones here that need an endpoint to ANSWER — a KAITO answer to
 * plant the machine's words in, and a claim probe that says yes so the questions may leave at all.
 */
let respond = null;

/**
 * The claim probe's default answer — `GET /api/inbox/session` — so that every test above the claim
 * gate section is a mount on a tenant that HAS an Inbox, i.e. the control: what such a mount does
 * must not have changed. Two shapes of tenant are uneven on purpose (an Inbox and none, `site` and
 * `ext`): an id starting `off-` has no Inbox, and `claimScript` lets one id answer a scripted
 * sequence — one entry per request — to drive the retry path. An entry is a response object, a
 * function to call (to throw, or to hang), or `undefined` for the default 500 below.
 */
const claimScript = new Map();
function claimRoute(url, init) {
	if (!url.includes('/api/inbox/session') || init.method === 'POST') return undefined;
	const id = new URL(url).searchParams.get('id');
	if (claimScript.has(id)) {
		const step = claimScript.get(id).shift();
		return typeof step === 'function' ? step() : step;
	}
	return { ok: true, status: 200, json: async () => ({ ok: true, claimed: !id.startsWith('off-') }) };
}
globalThis.fetch = async (url, init = {}) => {
	requests.push({ url, init });
	return respond?.(url, init) ?? claimRoute(url, init) ?? { ok: false, status: 500, json: async () => ({}) };
};

/**
 * Every delay of a second or more that the coral asks for, recorded and then run almost at once —
 * the claim gate's retry schedule is measured here rather than waited for. The per-request timeout
 * (fifteen seconds) runs after 25 ms instead of 0, so a stubbed reply that is merely a promise away
 * still wins the race, and only a request that never comes back loses it. Shorter timers (this
 * file's own `settle`) keep their real meaning.
 */
const longDelays = [];
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
/** Timers the code under test has set that have neither run nor been cleared — what `drain` waits on. */
const pendingTimers = new Set();
globalThis.setTimeout = (fn, ms = 0, ...rest) => {
	let delay = ms;
	if (ms >= 1000) {
		longDelays.push(ms);
		delay = ms === 15_000 ? 25 : 0;
	}
	const handle = realSetTimeout((...args) => { pendingTimers.delete(handle); fn(...args); }, delay, ...rest);
	pendingTimers.add(handle);
	return handle;
};
globalThis.clearTimeout = (handle) => { pendingTimers.delete(handle); return realClearTimeout(handle); };

/**
 * The beacon, which is the path a real `pagehide` takes and the one `requests` cannot see.
 *
 * 🔴 Node has its own `navigator` (a read-only accessor on `globalThis`), so it is REPLACED here
 * rather than assigned — without this the coral finds no `sendBeacon`, silently falls through to
 * the keepalive fetch, and a test believing it measured the beacon measured the other branch.
 */
const beacons = [];
let beaconResult = true;
const sendBeacon = (url, body) => (beacons.push({ url, body }), beaconResult);
const navStub = { sendBeacon };
Object.defineProperty(globalThis, 'navigator', { value: navStub, configurable: true, writable: true });

// The real timer, so this file's own waits are never counted as the coral's pending ones.
const settle = () => new Promise((r) => realSetTimeout(r, 0));

/** The conversation id on each transcript GET — the header `fetchTranscript` puts it in. */
const transcriptConvs = (from = 0) =>
	requests.slice(from).filter((r) => r.init.headers && r.init.headers['x-inbox-conversation'])
		.map((r) => r.init.headers['x-inbox-conversation']);

/** The conversation id on each message POST — what the visitor's message is actually filed under. */
const postedConvs = (from = 0) =>
	requests.slice(from).filter((r) => r.init.method === 'POST')
		.map((r) => JSON.parse(r.init.body).conversation_id);

const coral = await import('./inbox-bubble.js');
const { mount } = coral;

/** The broadcast, as a page script makes it — every listener on `window`, in registration order. */
function dispatch(type, detail) {
	for (const fn of windowListeners.get(type) ?? []) fn({ detail });
}

function listenerCount() {
	return [...windowListeners.values()].reduce((n, list) => n + list.length, 0);
}

/**
 * The panel `root` a mount drew, inside the host it appended to `el` — since 0.7.13 (reef#2139)
 * that root lives in the host's shadow root, beside the panel's own `<style>`. Found by class, not
 * by position, so a reordering inside the shadow root is not mistaken for a missing panel.
 */
const panelIn = (host) => host.shadowRoot.children.find((c) => c.className === 'dc-inbox-root');
const panelOf = (el) => panelIn(el.children[0]);

let seq = 0;
/** A fresh mount, with its own tenant so no two tests share a storage key. */
async function mountFresh(attrs = {}) {
	const el = new El({ 'data-kind': 'site', 'data-id': `t${++seq}`, ...attrs });
	await mount(el);
	return { el, root: panelOf(el) };
}

/**
 * The compose box of the panel currently rendered into `root`.
 *
 * 🔴 THE ALIAS IS THE STAND-IN'S ONE FICTION, and it is named rather than hidden: a real
 * `root.querySelector('textarea')` and `form.querySelector('textarea')` find the same element,
 * and two independent memo entries here would not. `openPanel`'s refocus reads the first, the
 * renderers write the second, so the alias is what makes them the same node — exactly as the
 * reviewer's own harness did it.
 */
function composeBox(root) {
	const textarea = root.querySelector('.dc-inbox-form').querySelector('textarea');
	root.nodes.set('textarea', textarea);
	return textarea;
}

const isOpen = (root) => root.innerHTML.includes('role="dialog"');
const isClosedBubble = (root) => root.innerHTML.includes('dc-inbox-open');

/**
 * ONE panel's own way in — a click on its closed bubble, which reaches no other mount on the page.
 * `dispatch('reef-inbox:open')` is a broadcast and every earlier test's panel is still listening,
 * so anything counting what a single mount did (a poller, a request) has to open it like a visitor.
 */
const openBubble = (root) => root.querySelector('.dc-inbox-open').emit('click');

// reef#2139: the bubble's look was the page's to rewrite because it lived in the light DOM. What a
// browser does with a shadow root (which selectors reach in, what inherits) is shape.smoke.mjs's
// to measure; this pins the WIRING the smoke relies on, on every run and without a browser.
test('reef#2139: the panel and its stylesheet live in an open shadow root on a host of their own', async () => {
	const headBefore = document.head.children.length;
	const el = new El({ 'data-kind': 'site', 'data-id': `t${++seq}` });
	// The site's own content in the same container — what an unmount must leave exactly where it was.
	const sitesOwn = el.appendChild(new El());
	await mount(el);
	assert.equal(el.children.length, 2, 'mount appended something other than one host');
	const host = el.children[1];
	assert.equal(host.className, 'dc-inbox-host');
	assert.ok(host.shadowRoot, 'the host has no shadow root — the panel is back in the light DOM');
	assert.equal(host.shadowRoot.mode, 'open');
	assert.equal(el.shadowRoot, undefined, 'the shadow root went on the container itself');
	const style = host.shadowRoot.children.find((c) => /\.dc-inbox-root\{/.test(c.textContent ?? ''));
	assert.ok(style, 'the panel stylesheet is not inside the shadow root');
	assert.match(style.textContent, /:host\{font:inherit\}/, 'the site font no longer reaches the panel');
	assert.equal(document.head.children.length, headBefore, 'a mount still writes into document.head');
	assert.ok(isClosedBubble(panelIn(host)), 'the closed bubble is not drawn inside the shadow root');
	// An SPA that unmounts and remounts the same container must get a fresh host, not a second
	// attachShadow on an element that already has one (which throws in a browser).
	assert.equal(coral.unmount(el), true);
	// 🔴 Exactly the host goes: removing only the panel leaves the host and its stylesheet behind
	// (a remount then draws a second bubble beside it), and removing nothing leaves the old widget.
	assert.deepEqual(el.children, [sitesOwn], 'unmount did not take out exactly the shadow host');
	await mount(el);
	assert.equal(el.children.length, 2, 'a remount did not draw exactly one host');
	assert.equal(el.children[0], sitesOwn, 'a remount moved the site\'s own content');
	assert.notEqual(el.children[1], host, 'a remount reused the old host');
	assert.ok(isClosedBubble(panelIn(el.children[1])));
	coral.unmount(el);
});

test('B11: reef-inbox:open opens a mounted panel and focuses the compose box', async () => {
	const { root } = await mountFresh();
	assert.ok(isClosedBubble(root), 'a fresh mount is the closed bubble');
	assert.ok(!isOpen(root));

	focused = null;
	dispatch('reef-inbox:open');

	// 🔴 The mutation this catches: `openPanel` setting `open = true` and not rendering. The flag
	// is invisible; the panel is the thing a visitor sees.
	assert.ok(isOpen(root), 'the event set a flag but never rendered the panel');
	assert.ok(focused, 'the panel opened without putting the cursor anywhere');
	assert.equal(focused, composeBox(root), 'something other than the compose box took focus');
});

test('B11: an already-open panel refocuses, and does not throw away the draft', async () => {
	const { root } = await mountFresh();
	dispatch('reef-inbox:open');
	const textarea = composeBox(root);
	textarea.value = 'half-typed message';
	const renderedOnce = root.innerHTML;

	focused = null;
	dispatch('reef-inbox:open');

	// 🔴 The mutation this catches: `if (false && textarea && textarea.focus) textarea.focus();`.
	// The call is still in the source, so a regex still finds it; the cursor still never moves,
	// and the site's own "report a problem" link still reads as a dead click (B10).
	assert.equal(focused, textarea, 'the second open did not refocus the compose box');
	assert.equal(textarea.value, 'half-typed message', 're-rendering discarded the draft');
	assert.equal(root.innerHTML, renderedOnce, 'the already-open branch re-rendered the panel');
});

test('B11: the event is inert where the coral is not mounted', async () => {
	// The guard at the top of mount(): no data-id, so nothing is wired at all.
	const before = listenerCount();
	const el = new El({ 'data-kind': 'site' });
	await mount(el);
	assert.equal(listenerCount(), before, 'a failed mount registered a window listener');
	assert.match(el.innerHTML, /missing data-kind \/ data-id/);
	assert.equal(el.children.length, 0, 'a failed mount built a panel anyway');

	focused = null;
	dispatch('reef-inbox:open');
	assert.match(el.innerHTML, /missing data-kind \/ data-id/, 'the event rendered into a failed mount');
});

test('B11: the window listeners per successful mount are the two there may be', async () => {
	const before = listenerCount();
	await mountFresh();
	// Two since 0.7.6: `reef-inbox:open` and ruling 54's `pagehide`; three since 0.7.15, with the
	// funnel's `pageshow` (tile#193: a back/forward-cache restore is an arrival no mount sees).
	assert.equal(listenerCount(), before + 3, 'a mount installs a listener nobody named');
	// 🔴 B3, round 2: `reef-inbox:handle` is gone. A page script can ask a panel to OPEN — that
	// names no conversation — and there is no event through which it can name one. `pagehide` is
	// the browser's own event and carries nothing a page script chooses, and so is `pageshow`, whose
	// handler reads `persisted` and nothing else.
	assert.deepEqual([...windowListeners.keys()], ['reef-inbox:open', 'pagehide', 'pageshow']);
});

test('B11: #inbox opens the panel only for a site that opted in', async () => {
	location.hash = '#inbox';
	try {
		const plain = await mountFresh();
		assert.ok(isClosedBubble(plain.root), '#inbox opened a panel the site never opted into');
		assert.ok(!isOpen(plain.root));

		focused = null;
		const optedIn = await mountFresh({ 'data-open-on-hash': '1' });
		assert.ok(isOpen(optedIn.root), 'the opt-in did not honour #inbox');
		assert.equal(focused, composeBox(optedIn.root), 'the auto-opened panel took no focus');

		// Not a prefix match, opt-in or not (the site's own <h2 id="inbox-pricing">).
		location.hash = '#inbox-pricing';
		const near = await mountFresh({ 'data-open-on-hash': '1' });
		assert.ok(isClosedBubble(near.root), 'a fragment that merely starts with #inbox opened it');
	} finally {
		location.hash = '';
	}
});

test('B11: a mount whose panel is open still answers the event, and the stored handle is untouched', async () => {
	// The storage key is written by the visitor's own actions only — nothing about opening a panel
	// mints, adopts or rewrites a handle. This is the B3 invariant, observed from the outside.
	const el = new El({ 'data-kind': 'site', 'data-id': `t${++seq}` });
	storage.set(`reef-inbox:site:${el.attrs['data-id']}`,
		JSON.stringify({ conv: 'server-minted', ts: Date.now(), hasEmail: false, mode: 'human' }));
	await mount(el);
	const stored = storage.get(`reef-inbox:site:${el.attrs['data-id']}`);

	dispatch('reef-inbox:open');
	assert.ok(isOpen(panelOf(el)));
	assert.equal(storage.get(`reef-inbox:site:${el.attrs['data-id']}`), stored,
		'opening the panel rewrote the visitor\'s handle');
});

// REVIEW B3 (2026-09-08, round 3). The header sentence about hand-offs was pinned by a source regex
// in compose.test.mjs — a test that a claim is WRITTEN DOWN, which is the instrument round 2's B11
// rejected. What the file can actually promise is measured here instead: after a mount the only
// door on `window` is the one that names no conversation, no export takes a handle, and round 2's
// payload moves neither the stored handle nor the id the visitor's next message is filed under.
//
// 🔴 WHAT THIS DOES NOT MEASURE, and the README now says so out loud: a same-origin script that
// writes `reef-inbox:<kind>:<id>` and navigates still chooses that conversation. That intake is
// reachable by any script the site loads, third-party ones included. What removing the event took
// away is the in-place, invisible version — not the capability.

test('tile #14: a de-DE page with a German title and placeholder gets German chrome, not English', async () => {
	// The reported panel: reef's marketing site sets these two through data-*, and until tile #14
	// everything else in the panel — Send, Close, the bubble's own name — was English beside them.
	document.documentElement.setAttribute('lang', 'de-DE');
	try {
		const { root } = await mountFresh({ 'data-title': 'Schreiben Sie uns', 'data-placeholder': 'Ihre Nachricht…' });
		assert.match(root.innerHTML, /aria-label="Nachricht senden"/, 'the closed bubble is named in English');
		openBubble(root);
		const html = root.innerHTML;
		assert.match(html, /aria-label="Schreiben Sie uns"/);
		assert.match(html, />Senden</, 'the Send button is not German');
		// The panel's own × is named like the bubble (one close rule, round 5): "<closed name> schließen".
		assert.match(html, /class="dc-inbox-close" aria-label="Nachricht senden schließen"/, 'the close button is not named in German');
		assert.doesNotMatch(html, />Send<|aria-label="Close/, 'English chrome beside a German title');
	} finally {
		document.documentElement.setAttribute('lang', 'en');
	}
});

test('tile#20: a mount without KAITO shows a status line — the locale default, or data-status', async () => {
	// The reported panel: kind=ext, no data-kaito. Site name, ×, the form and Send, and nothing
	// saying who reads what is sent.
	const plain = await mountFresh({ 'data-kind': 'ext', 'data-title': 'Aria only' });
	openBubble(plain.root);
	assert.match(plain.root.innerHTML, /<p class="dc-inbox-status">A person reads what you send<\/p>/,
		'a no-KAITO panel rendered no status line');
	// data-title stays the dialog's accessible name and nothing more — it is not the visible line.
	assert.match(plain.root.innerHTML, /role="dialog" aria-label="Aria only"/);
	assert.doesNotMatch(plain.root.innerHTML, />Aria only</, 'data-title became visible text');

	const custom = await mountFresh({ 'data-kind': 'ext', 'data-status': '  a person <b>reads</b> it\nnot this  ' });
	openBubble(custom.root);
	assert.match(custom.root.innerHTML, /<p class="dc-inbox-status">a person &lt;b&gt;reads&lt;\/b&gt; it<\/p>/,
		'data-status was not rendered as one escaped line');
	assert.doesNotMatch(custom.root.innerHTML, /not this/);
});

test('tile#20: data-status cannot replace the AI disclosure on a KAITO mount', async () => {
	const { root } = await mountFresh({ 'data-kaito': '1', 'data-status': 'Mei reads every message herself' });
	openBubble(root);
	assert.match(root.innerHTML, /<p class="dc-inbox-status">KAITO<span class="dc-inbox-ai-chip"/,
		'the AI status line was replaced by data-status');
	assert.doesNotMatch(root.innerHTML, /Mei reads every message herself/);
});

test('B3: the only window listener names no conversation, and no export takes a handle', async () => {
	const api = await import('./inbox-bubble.js');
	const el = new El({ 'data-kind': 'site', 'data-id': `t${++seq}` });
	const key = `reef-inbox:site:${el.attrs['data-id']}`;
	storage.set(key, JSON.stringify({ conv: 'visitor-own', ts: Date.now(), hasEmail: false, mode: 'human' }));
	await mount(el);
	const root = panelOf(el);

	assert.deepEqual([...windowListeners.keys()], ['reef-inbox:open', 'pagehide', 'pageshow'],
		'a window event type nobody named exists — none of the three may name a conversation');

	// Round 2's payload, addressed to this mount and unaddressed, exactly as the review dispatched
	// it. There is nobody to receive either, and the visitor's own handle does not move.
	const stored = storage.get(key);
	const payload = { target: el, conv: 'ATTACKER-OWNED-CONV-ID', ts: Date.now(), mode: 'human' };
	dispatch('reef-inbox:handle', payload);
	dispatch('reef-inbox:handle', { ...payload, target: undefined });
	assert.equal(windowListeners.has('reef-inbox:handle'), false, 'the hand-off listener is back');
	assert.equal(storage.get(key), stored, 'a dispatched hand-off rewrote the stored handle');

	// Nor is there an export to hand one to. 🩸 REVIEW B15 (round 4): this used to be a list of
	// export NAMES matching /hand|adopt/ — which measures spelling, not capability. An export
	// called `restore(tenant, conv)` that writes the handle key passes a name filter untouched.
	// So every exported function is CALLED here, with every shape a conversation id could arrive
	// in, and one level into whatever object it returns; what is asserted is that the visitor's
	// stored handle did not move — and, below, that the next message is still filed under it.
	const tenant = `site:${el.attrs['data-id']}`;
	const conv = 'ATTACKER-OWNED-CONV-ID';
	const argShapes = [
		[payload], [conv], [JSON.stringify(payload)], [tenant, conv], [tenant, payload],
		[tenant, JSON.stringify(payload)], [tenant, conv, true, 'human'], [key, conv],
		[{ ...payload, tenant, kind: 'site', id: el.attrs['data-id'], handle: conv, storage: window.localStorage }]
	];
	const calls = async (fn, self) => {
		let n = 0;
		for (const args of argShapes) {
			let out;
			try { out = fn.apply(self, args); n++; } catch { continue; }
			try { out = await out; } catch { continue; }
			if (out && typeof out === 'object' && !Array.isArray(out)) {
				for (const m of Object.values(out)) {
					if (typeof m !== 'function') continue;
					for (const inner of argShapes) {
						try { await m.apply(out, inner); n++; } catch { /* a refusal is the point */ }
					}
				}
			}
		}
		return n;
	};
	let probed = 0;
	for (const [name, fn] of Object.entries(api)) {
		// `mount` is excluded only because the first argument it wants is an element, and handing
		// it THIS element would be a second mount, not an intake; `mountAll` finds none here.
		if (typeof fn !== 'function' || name === 'mount') continue;
		probed += await calls(fn, api);
		await settle();
		assert.equal(storage.get(key), stored, `export \`${name}\` adopted the handle it was shown`);
		// The second key (review D12): the question buffer carries a handle that goes onto the wire.
		const buffered = storage.get(`reef-inbox:ai:${tenant}`);
		assert.equal(buffered && buffered.includes(`"handle":"${conv}"`), false,
			`export \`${name}\` filed the buffered questions under the handle it was shown`);
	}
	// A probe that reached no export is measuring nothing — this file has ~30 functions exported.
	assert.ok(probed > 50, `only ${probed} calls completed — the harness is not reaching the exports`);

	// The measurement the review's own probe made: the next message is filed under the id the
	// SERVER minted for this visitor.
	const from = requests.length;
	await openBubble(root);
	composeBox(root).value = 'my next message';
	await root.querySelector('.dc-inbox-form').emit('submit');
	assert.deepEqual(postedConvs(from), ['visitor-own'],
		'the visitor\'s next message was filed under a conversation a page script chose');
	// The probe above filled this tenant's question buffer with junk; take the mount (and its
	// `pagehide` listener) off the page so later tests' pagehide does not send it.
	assert.equal(api.unmount(el), true);
});

// REVIEW B9 (2026-09-08, closed in 0.7.9). Every mount added two `window` listeners and nothing
// could remove them, so an SPA that mounted and dropped the same kind of container on each route
// change grew a pair per visit, each holding a detached panel. Measured here as a COUNT across N
// real mount/unmount cycles — the number of listeners on `window`, and the number of live pollers.

test('B9: mounting and unmounting N times leaves no listener or poller behind', async () => {
	const { unmount } = await import('./inbox-bubble.js');
	const count = () => [...windowListeners.values()].reduce((n, list) => n + list.length, 0);
	const before = count();
	const pollersBefore = timers.size;
	const el = new El({ 'data-kind': 'site', 'data-id': `t${++seq}` });
	const key = `reef-inbox:site:${el.attrs['data-id']}`;
	// A stored handle, so the mount also starts a transcript read and — once opened — a poller.
	storage.set(key, JSON.stringify({ conv: 'visitor-own', ts: Date.now(), hasEmail: false, mode: 'human' }));
	const stored = storage.get(key);
	const N = 25;
	for (let i = 0; i < N; i++) {
		el.setAttribute('data-dynamic-coral-mounted', '1');
		await mount(el);
		assert.ok(count() > before, 'a mount added no window listener — this test is measuring nothing');
		await openBubble(panelIn(el.children[el.children.length - 1]));
		assert.ok(timers.size > pollersBefore, 'an open panel started no poller — nothing to stop');
		assert.equal(unmount(el), true, 'unmount did not recognise an element mount() set up');
		assert.equal(el.getAttribute('data-dynamic-coral-mounted'), null, 'the mounted flag was left set');
	}
	await settle();
	assert.equal(count(), before, `${count() - before} window listeners left after ${N} cycles`);
	assert.equal(timers.size, pollersBefore, 'a poller outlived its unmount');
	// Unmounting twice, or an element this file never mounted, is a no-op rather than a throw.
	assert.equal(unmount(el), false);
	assert.equal(unmount(new El()), false);
	// The visitor's conversation outlives the panel, as it outlives a navigation.
	assert.equal(storage.get(key), stored, 'unmount touched the stored handle');
	// And a dispatch after the last unmount reaches nobody from this element.
	const rendered = el.children.map((c) => panelIn(c).innerHTML);
	dispatch('reef-inbox:open');
	assert.deepEqual(el.children.map((c) => panelIn(c).innerHTML), rendered, 'an unmounted panel re-rendered on reef-inbox:open');
});

const DAY = 24 * 60 * 60 * 1000;

// REVIEW B12 (2026-09-08, round 3): the 30-day handle TTL is what the manifest's `stores` entry and
// the README promise a visitor, and since B3 removed the event that had the other copy, `loadHandle`
// is its only enforcement point. It was pinned by a source regex, and the review's mutant —
// `if (false && Date.now() - handle.ts > HANDLE_TTL_MS)` — left that string in place and the whole
// suite green. So it is measured: one panel, one markup, one day either side of the line, and what
// differs is whether the handle is adopted at all.

test('B12: a handle past the 30-day TTL is not adopted at mount, and one inside it is', async () => {
	// 29 days. Adopted: read at mount, opened as the human thread, polled.
	const live = new El({ 'data-kind': 'site', 'data-id': `t${++seq}`, 'data-kaito': '1' });
	const liveKey = `reef-inbox:site:${live.attrs['data-id']}`;
	storage.set(liveKey, JSON.stringify(
		{ conv: 'inside-the-ttl', ts: Date.now() - 29 * DAY, hasEmail: false, mode: 'human' }));
	let from = requests.length;
	let armed = timers.size;
	await mount(live);
	assert.equal(storage.has(liveKey), true, 'a handle inside the TTL was deleted');
	assert.deepEqual(transcriptConvs(from), ['inside-the-ttl'],
		'a handle inside the TTL was not read at mount');
	await openBubble(panelOf(live));
	assert.match(panelOf(live).innerHTML, /name="text"/,
		'the adopted thread did not open as the human thread');
	assert.equal(timers.size, armed + 1, 'the adopted thread armed no poller');

	// 31 days. Same markup, same stored shape, only the ts differs: the key is DELETED rather than
	// hidden, nothing is fetched for it, and the panel opens as if this visitor had never written.
	const stale = new El({ 'data-kind': 'site', 'data-id': `t${++seq}`, 'data-kaito': '1' });
	const staleKey = `reef-inbox:site:${stale.attrs['data-id']}`;
	storage.set(staleKey, JSON.stringify(
		{ conv: 'past-the-ttl', ts: Date.now() - 31 * DAY, hasEmail: false, mode: 'human' }));
	from = requests.length;
	armed = timers.size;
	await mount(stale);
	assert.equal(storage.has(staleKey), false, 'the expired handle was left in storage');
	assert.deepEqual(transcriptConvs(from), [], 'the expired conversation was fetched anyway');
	await openBubble(panelOf(stale));
	assert.match(panelOf(stale).innerHTML, /name="q"/,
		'the expired handle still opened the human thread');
	assert.doesNotMatch(panelOf(stale).innerHTML, /name="text"/);
	assert.equal(timers.size, armed, 'ask mode armed a poller');
});

// ── ruling 54, observed from the outside ────────────────────────────────────────────────────
//
// compose.test.mjs drives `createAiLog` directly. What is measured HERE is what an ordinary page
// view actually costs a visitor, against the real `mount()`: the listener that exists, the storage
// key it writes, and — the number that matters — how many requests leave when nobody asked
// anything.

/** Every `pagehide` handler on `window`, as the browser would fire them. */
const firePagehide = () => {
	for (const fn of windowListeners.get('pagehide') ?? []) fn({});
};

test('54: an ordinary page view — nobody asked anything — sends NOTHING on pagehide', async () => {
	await mountFresh();
	const from = requests.length;
	beacons.length = 0;
	firePagehide();
	// 🔴 The whole cost claim, measured rather than asserted in prose: a visit where nobody typed
	// a question reaches the network exactly as often as it did before ruling 54 existed. Both
	// channels are counted — a beacon does not appear in `requests`, so counting only that array
	// would have called a beacon-shaped leak zero.
	assert.deepEqual(requests.slice(from).map((r) => r.url), []);
	assert.deepEqual(beacons, []);
});

test('54: the buffer is beside the handle, never inside it', async () => {
	const { el } = await mountFresh();
	const id = el.attrs['data-id'];
	// The page view is recorded locally, under its OWN key — a reader of the handle key sees the
	// same bytes it always did, which is what keeps `parseHandle`'s shape a shape.
	const buffer = JSON.parse(storage.get(`reef-inbox:ai:site:${id}`));
	assert.deepEqual(buffer.pages, ['/']);
	assert.equal(buffer.questions.length, 0);
	assert.ok(buffer.sid);
	// The claim gate asked before drawing, but under its own key: the log's answer is still its own.
	assert.equal(buffer.claim, null, 'the gate wrote its answer into the log');
	assert.equal(storage.has(`reef-inbox:site:${id}`), false, 'a mount minted a handle');
});

test('54: data-ai-log="0" installs no pagehide listener and writes no buffer', async () => {
	const before = listenerCount();
	const { el } = await mountFresh({ 'data-ai-log': '0' });
	assert.equal(listenerCount(), before + 1, 'the opt-out still wired a pagehide listener');
	assert.equal(storage.has(`reef-inbox:ai:site:${el.attrs['data-id']}`), false);
});

// ── review D3: the machine's answer, measured in BYTES against the real mount() ──────────────
//
// 🩸 THE RULE WITH NO RULER. Four documents say the machine's answers never leave, and the review
// put one on the wire by editing two tokens at the single call site — `answer.source_url` became
// `answer.text` — with all hundred tests green. compose.test.mjs now enumerates the key sets;
// what is measured HERE is the only thing that catches a wrong VALUE in a right-shaped field:
// a real answer, driven through the real `mount()`, and then every byte this mount handed to the
// network searched for it.
//
// 🔴 THE SENTINEL IS PLANTED EVERYWHERE IT COULD LIVE — in the KAITO response, in the buffer's
// own cell under three field names it does not have, and inside the question row. What the assert
// says is not「the field we remembered to check is clean」but「the string is in none of the bytes」.

const AI_ANSWER = 'KAITO-SAID-THIS-AND-IT-MUST-NEVER-TRAVEL';
const CITED = 'https://example.test/faq#stock';

/** A site with an Inbox, whose KAITO answers with a cited passage — and with the sentinel in it. */
const claimedSiteAnswering = () => (url) => {
	if (url.includes('/api/kaito')) {
		return { ok: true, status: 200, json: async () => ({ kind: 'grounded', text: AI_ANSWER, source_url: CITED }) };
	}
	if (url.includes('/api/inbox/session')) {
		return { ok: true, status: 200, json: async () => ({ ok: true, claimed: true }) };
	}
	return undefined;
};

/** Everything that left this mount, as text: beacon bodies and fetch bodies alike. */
const bytesSent = (from) => [
	...beacons.map((b) => b.body),
	...requests.slice(from).map((r) => String(r.init.body ?? ''))
];

/** One visitor, one question, on a claimed site whose KAITO answers. Returns the tenant id. */
async function askOneQuestion(question = 'do you ship to Japan?') {
	const { el, root } = await mountFresh({ 'data-kaito': '1' });
	const id = el.attrs['data-id'];
	respond = claimedSiteAnswering();
	await openBubble(root);

	// The answer, planted in the buffer under every name a future field might have — including
	// inside the question row itself, which is where M21 put it.
	const key = `reef-inbox:ai:site:${id}`;
	const planted = JSON.parse(storage.get(key));
	planted.answer = AI_ANSWER;
	planted.transcript = [{ role: 'assistant', text: AI_ANSWER }];
	planted.lastAnswer = { kind: 'grounded', text: AI_ANSWER, source_url: CITED };
	planted.questions = [{ text: 'an earlier question', page: '/', hit: null, lang: '', at: 1,
		answer: AI_ANSWER }];
	storage.set(key, JSON.stringify(planted));

	composeBox(root).value = question;
	await root.querySelector('.dc-inbox-form').emit('submit');
	await settle(); // the claim probe is a promise, and nothing may leave before it answers
	return { el, root, id, key };
}

test('D3: the answer is in no byte the beacon sends, and the body has only the contract keys', async () => {
	const { id } = await askOneQuestion();
	const from = requests.length;
	beacons.length = 0;
	beaconResult = true;
	firePagehide();

	assert.equal(beacons.length, 1, 'the questions did not leave as a beacon');
	const body = JSON.parse(beacons[0].body);
	assert.deepEqual(Object.keys(body).sort(), ['id', 'kind', 'pages', 'questions', 'session_id'],
		'the wire body grew a key the contract does not name');
	assert.equal(body.id, id);
	for (const row of body.questions) {
		assert.deepEqual(Object.keys(row), ['text', 'page', 'hit', 'lang', 'at'],
			'a question row grew a field nobody whitelisted');
	}
	// The visitor's own sentence travelled, and the citation — a URL — travelled with it.
	assert.equal(body.questions[body.questions.length - 1].text, 'do you ship to Japan?');
	assert.equal(body.questions[body.questions.length - 1].hit, CITED);

	// 🔴 THE MEASUREMENT. Not「the field we checked is clean」: the string is in none of the bytes.
	for (const sent of bytesSent(from)) {
		assert.equal(sent.includes(AI_ANSWER), false, `the machine's answer left in: ${sent}`);
	}
});

test('D3: the same is true of the keepalive fetch path — no browser has a cleaner branch', async () => {
	delete navStub.sendBeacon;
	try {
		await askOneQuestion('can I return it?');
		const from = requests.length;
		beacons.length = 0;
		firePagehide();

		const posts = requests.slice(from).filter((r) => r.url.includes('/api/inbox/session'));
		assert.equal(posts.length, 1, 'without sendBeacon the session did not go by fetch');
		assert.equal(posts[0].init.keepalive, true);
		const body = JSON.parse(posts[0].init.body);
		assert.deepEqual(Object.keys(body).sort(), ['id', 'kind', 'pages', 'questions', 'session_id']);
		assert.equal(beacons.length, 0, 'a beacon went out through a navigator that has none');
		for (const sent of bytesSent(from)) {
			assert.equal(sent.includes(AI_ANSWER), false, `the machine's answer left in: ${sent}`);
		}
	} finally {
		navStub.sendBeacon = sendBeacon;
		respond = null;
	}
});

// tile#19 — the compose form's honeypot, as `mount()` actually renders it (compose.test.mjs covers
// the hand-off form's). Why inline and not only the `.dc-inbox-hp` rule is written there: on a
// layered site that rule is in `@layer reef.corals` and any unlayered host `label` rule wins.
// 🔴 Markup only — no layout in this harness; honeypot.smoke.mjs is the browser half.
test('tile#19: the compose honeypot that mount() renders hides itself inline', async () => {
	const { root } = await mountFresh();
	await openBubble(root);
	assert.ok(isOpen(root));
	const label = root.innerHTML.match(/<label class="dc-inbox-hp"[^>]*>/)?.[0];
	assert.ok(label, 'the compose form lost its honeypot label');
	const style = Object.fromEntries((label.match(/style="([^"]*)"/)?.[1] ?? '')
		.split(';').filter(Boolean).map((d) => d.split(':').map((s) => s.trim())));
	assert.equal(style.position, 'absolute', `no inline off-screen position on ${label}`);
	assert.equal(style.left, '-9999px');
	assert.equal(style.opacity, '0');
	assert.match(label, /aria-hidden="true"/);
	const input = root.innerHTML.match(/<input[^>]*name="_hp"[^>]*>/)?.[0];
	assert.match(input, /tabindex="-1"/);
	assert.match(input, /autocomplete="off"/);
});

// ── the claim gate: a bubble only where a message can actually arrive ──────────────────────────
//
// 🩸 THE FAILURE THIS EXISTS FOR. A site layout turned the bubble on for every site at build time,
// and a build cannot know whether that site's Inbox was ever opened; the server refuses every
// message for a tenant without one, on purpose (nothing may switch itself on because a stranger
// used it). Both halves were right and together they were a button that fails every time it is
// pressed — on live sites, whose owners had no way to know. So the coral asks first.
//
// 🔴 THE RULER. No Inbox ⇒ nothing in the DOM (not a hidden node: no node). An Inbox ⇒ exactly
// what a mount did before the gate — measured against digests taken from the coral as it was
// before this section existed, not against itself. Cannot ask ⇒ nothing, retried on a fixed
// schedule up to a cap, and rendered the moment an answer arrives. A reply of the wrong shape is
// not an answer, and in particular not a yes.

/** Requests to the claim probe, from `from` on. */
const probes = (from = 0) =>
	requests.slice(from).filter((r) => r.url.includes('/api/inbox/session') && r.init.method !== 'POST');
/**
 * Run every queued timer and promise until nothing moves — the retry schedule compressed.
 *
 * At most the same six rounds of twenty turns and a 30 ms wait as always, but it stops as soon as
 * the coral has no timer left to run. The promises a turn leaves behind are all run before the
 * next turn starts, and the fetch stub answers without any I/O, so once no timer is pending there
 * is nothing left that time could move. The fixed rounds were most of this file's 49 seconds (#480).
 */
async function drain() {
	for (let round = 0; round < 6; round++) {
		for (let i = 0; i < 20 && pendingTimers.size; i++) await settle();
		await settle();
		if (!pendingTimers.size) return;
		await new Promise((r) => realSetTimeout(r, 30)); // past a compressed per-request timeout
	}
}
/** Every long delay except the per-request timeout's own — i.e. the waits between attempts. */
const PROBE_TIMEOUT_MS = 15_000;
const gaps = (from = 0) => longDelays.slice(from).filter((ms) => ms !== PROBE_TIMEOUT_MS);
const claimKey = (kind, id) => `reef-inbox:claim:${kind}:${id}`;
const SIX_HOURS = 6 * 60 * 60 * 1000;

/** What a page holds for this mount: the container's own children and any markup it was given. */
const nothingRendered = (el) => el.children.length === 0 && el.innerHTML === '';

// Digests of the panel exactly as the coral rendered it BEFORE the gate (taken from the unmodified
// file with this harness, three uneven tenants): the closed bubble, and the panel after one click.
const BEFORE = {
	closed: 'e87af6e900c15525',
	open: {
		site_kaito: 'f7b8b561c001101f',
		site_status: '5be86597072e2e67',
		ext_plain: 'efd03fa789db6e44'
	}
};
/**
 * 🔴 THE RULER STAYS THE OLD CORAL, AND THE DIFFERENCE IS NAMED (reef#2790). The dock changed exactly
 * three things in this markup, all asked for: the bubble says whether the panel is open and which
 * panel it controls (`aria-expanded`, `aria-controls`), the panel carries the `id` that names it, and
 * the bubble STAYS under the open panel (the panel sits directly above its own item; a press on the
 * bubble closes it). `legacy()` takes exactly those three away and nothing else, so every digest below
 * is still measured against the coral as it was — any other change is still red.
 *
 * A fourth, from the one close rule (owner ruling 2026-11-01, round 5): the panel's own × is named
 * like the bubble and carries the dock's × icon (it shows only when the inbox is opened from More —
 * CSS, which this harness does not run). `legacy()` writes the old × back in its place, for the English
 * name only, so a digest of any other markup or language is still red.
 *
 * A fifth: the KAITO status line says the whole conversation is recorded. `legacy()` writes the old
 * English sentence back, right after the chip only.
 */
const PANEL_X_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>';
const legacy = (html) => html
	.replace(/ aria-expanded="(?:true|false)" aria-controls="dc-inbox-panel"/g, '')
	.replace(' id="dc-inbox-panel"', '')
	.replace(/<\/div><button type="button" class="dc-inbox-open" aria-label="[^"]*">[\s\S]*?<\/button>$/, '</div>')
	.replace(new RegExp(`<button type="button" class="dc-inbox-close" aria-label="Close [^"]+">${PANEL_X_ICON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</button>`), '<button type="button" class="dc-inbox-close" aria-label="Close">×</button>')
	.replace('AI</span>answers first. The whole conversation is recorded.</p>', 'AI</span>answers first, a person reads what you send on</p>');
const { createHash } = await import('node:crypto');
const digest = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

test('gate: a tenant with no Inbox and no KAITO renders nothing — no node, no listener, no other request', async () => {
	// 🩸 Until 0.7.11 this mount carried `data-kaito="1"`, so the test pinned the regression it was
	// written beside: the ask-the-site half disappearing with the Inbox. That mount now has its own
	// section at the bottom of this file; this one is the tenant with neither.
	for (const kind of ['site', 'ext']) {
		const before = listenerCount();
		const from = requests.length;
		const el = new El({ 'data-kind': kind, 'data-id': `off-${kind}-1` });
		await mount(el);
		await drain();
		assert.ok(nothingRendered(el), `${kind}: an unclaimed tenant still got a bubble`);
		assert.equal(listenerCount(), before, `${kind}: an unclaimed mount installed a window listener`);
		// The probe is the one request, and a definite no is not retried.
		assert.deepEqual(requests.slice(from).map((r) => new URL(r.url).pathname), ['/api/inbox/session']);
		// Nothing written to this visitor's storage either: no buffer, no handle, no remembered no.
		assert.equal([...storage.keys()].some((k) => k.includes(`off-${kind}-1`)), false);
		// And the two programmatic ways in stay inert, because there is no panel for them to open.
		dispatch('reef-inbox:open');
		assert.ok(nothingRendered(el));
	}
});

test('gate: two tenants on one page, one with an Inbox and one without — only that one renders', async () => {
	const on = new El({ 'data-kind': 'ext', 'data-id': 'mixed-on' });
	const off = new El({ 'data-kind': 'site', 'data-id': 'off-mixed' });
	await Promise.all([mount(on), mount(off)]);
	await drain();
	assert.equal(digest(legacy(panelOf(on).innerHTML)), BEFORE.closed);
	assert.ok(nothingRendered(off));
});

test('gate: a tenant with an Inbox gets the bubble the coral rendered before the gate, byte for byte', async () => {
	const configs = {
		site_kaito: { 'data-kind': 'site', 'data-id': 'gold-1', 'data-kaito': '1', 'data-site-name': 'Example Shop' },
		site_status: { 'data-kind': 'site', 'data-id': 'gold-2', 'data-status': 'Hello there' },
		ext_plain: { 'data-kind': 'ext', 'data-id': 'gold-3' }
	};
	for (const [name, attrs] of Object.entries(configs)) {
		const before = listenerCount();
		const from = requests.length;
		const el = new El({ ...attrs });
		await mount(el);
		await settle();
		assert.equal(el.children.length, 1, name);
		assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.closed, `${name}: closed bubble changed`);
		// The two a mount had, plus the funnel's `pageshow` (0.7.15) — a listener, not markup or a request.
		assert.equal(listenerCount(), before + 3, `${name}: not the three window listeners a mount has`);
		// Apart from the probe, the same requests as before — except the assistant-name read, which
		// moved from mount to the first open (reef#1921).
		assert.deepEqual(requests.slice(from).map((r) => new URL(r.url).pathname),
			['/api/inbox/session'], name);
		await panelOf(el).querySelector('.dc-inbox-open').emit('click');
		await settle();
		assert.equal(assistantReads(from).length, 1, `${name}: opening did not read the name once`);
		assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.open[name], `${name}: open panel changed`);
	}
});

test('gate: a yes is remembered for six hours and the next mount draws at once; a no is never kept', async () => {
	const first = new El({ 'data-kind': 'site', 'data-id': 'memo-1' });
	await mount(first);
	const stored = JSON.parse(storage.get(claimKey('site', 'memo-1')));
	assert.equal(stored.claim, true);

	// Same tenant, the next page: no probe, and the bubble is there before anything is awaited.
	const from = requests.length;
	const second = new El({ 'data-kind': 'site', 'data-id': 'memo-1' });
	const pending = mount(second);
	assert.equal(second.children.length, 1, 'a remembered yes still waited for something');
	await pending;
	assert.equal(probes(from).length, 0);

	// Past six hours it is asked again — and a stamp from the future is not believed at all.
	for (const at of [Date.now() - SIX_HOURS - 1000, Date.now() + 60_000]) {
		storage.set(claimKey('site', 'memo-1'), JSON.stringify({ claim: true, at }));
		const f = requests.length;
		await mount(new El({ 'data-kind': 'site', 'data-id': 'memo-1' }));
		assert.equal(probes(f).length, 1, `a stamp of ${at} was trusted`);
	}

	// A no is never written down: an owner who opens the Inbox sees the bubble on the next page.
	await mount(new El({ 'data-kind': 'site', 'data-id': 'off-memo' }));
	assert.equal(storage.has(claimKey('site', 'off-memo')), false);
	const f = requests.length;
	await mount(new El({ 'data-kind': 'site', 'data-id': 'off-memo' }));
	assert.equal(probes(f).length, 1);

	// And a remembered yes that the server now contradicts (a site that left) is dropped.
	storage.set(claimKey('site', 'off-gone'), JSON.stringify({ claim: true, at: Date.now() - SIX_HOURS - 1 }));
	const gone = new El({ 'data-kind': 'site', 'data-id': 'off-gone' });
	await mount(gone);
	assert.ok(nothingRendered(gone));
	assert.equal(storage.has(claimKey('site', 'off-gone')), false);
});

test('gate: cannot ask ⇒ nothing, retried at 2 s, 8 s and 30 s, and drawn when the answer comes', async () => {
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	claimScript.set('retry-1', [
		{ ok: false, status: 500, json: async () => ({}) },
		() => { throw new TypeError('Failed to fetch'); },
		ok({ ok: true, claimed: 'yes' }), // a body of the wrong shape: could not ask, so asked again
		ok({ ok: true, claimed: true })
	]);
	const d = longDelays.length;
	const from = requests.length;
	const el = new El({ 'data-kind': 'site', 'data-id': 'retry-1' });
	const done = mount(el);
	await settle();
	assert.ok(nothingRendered(el), 'something was drawn before anybody answered');
	await done;
	await drain();
	assert.equal(probes(from).length, 4);
	assert.deepEqual(gaps(d), [2000, 8000, 30000]);
	assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.closed);
});

test('gate: never answers ⇒ stops after four requests and draws nothing', async () => {
	const hang = () => new Promise(() => {});
	claimScript.set('retry-2', [
		{ ok: false, status: 503, json: async () => ({}) },
		hang, // a request that never comes back is cut off by the per-request timeout
		{ ok: false, status: 502, json: async () => ({}) },
		() => { throw new TypeError('Failed to fetch'); },
		{ ok: true, status: 200, json: async () => ({ ok: true, claimed: true }) } // never reached
	]);
	const d = longDelays.length;
	const from = requests.length;
	const el = new El({ 'data-kind': 'ext', 'data-id': 'retry-2' });
	await mount(el);
	await drain();
	assert.equal(probes(from).length, 4, 'not the cap of one request and three retries');
	assert.deepEqual(gaps(d), [2000, 8000, 30000]);
	assert.ok(longDelays.slice(d).includes(PROBE_TIMEOUT_MS), 'no per-request timeout was set');
	assert.ok(nothingRendered(el));
});

test('gate: a reply of the wrong shape is not an answer — least of all a yes', async () => {
	const shapes = [
		{ ok: true, claimed: 'true' },
		{ ok: true },
		{ claimed: 1 },
		{ ok: true, claimed: true, throttled: true } // `throttled` wins: not an answer, and not retried
	];
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	claimScript.set('shape-1', [...shapes.map(ok)]);
	const el = new El({ 'data-kind': 'site', 'data-id': 'shape-1' });
	await mount(el);
	await drain();
	assert.ok(nothingRendered(el), 'a malformed reply was taken as a yes');
	// A body that is not JSON at all, then a real answer: still drawn — it was a retry, not a no.
	claimScript.set('shape-2', [
		{ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } },
		ok({ ok: true, claimed: true })
	]);
	const el2 = new El({ 'data-kind': 'site', 'data-id': 'shape-2' });
	await mount(el2);
	await drain();
	assert.equal(el2.children.length, 1);
});

test('gate: unmount while the probe is in the air leaves nothing behind when it lands', async () => {
	let release;
	claimScript.set('late-1', [() => new Promise((r) => { release = r; })]);
	const before = listenerCount();
	const el = new El({ 'data-kind': 'site', 'data-id': 'late-1' });
	el.setAttribute('data-dynamic-coral-mounted', '1');
	const done = mount(el);
	await settle();
	assert.equal(coral.unmount(el), true, 'a mount waiting on its probe could not be taken off');
	assert.equal(el.getAttribute('data-dynamic-coral-mounted'), null);
	release({ ok: true, status: 200, json: async () => ({ ok: true, claimed: true }) });
	await done;
	await drain();
	assert.ok(nothingRendered(el));
	assert.equal(listenerCount(), before);
});

test('gate: a reef-inbox:open sent while the probe is still out is held, and opens the panel on yes', async () => {
	// A site's own DOMContentLoaded handler dispatches right after the module's mountAll: on a page
	// with no remembered yes the answer is a round trip away, and the request must not be lost in it.
	const before = listenerCount();
	const el = new El({ 'data-kind': 'site', 'data-id': 'held-1', 'data-kaito': '1', 'data-site-name': 'Example Shop' });
	const done = mount(el);
	dispatch('reef-inbox:open');
	await done;
	await drain();
	assert.equal(el.children.length, 1);
	assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.open.site_kaito,
		'the open asked for before the answer was dropped (panel still closed)');
	assert.equal(listenerCount(), before + 3, 'the holding listener outlived the answer');

	// On a no the held request goes nowhere, and the holding listener is gone with the answer.
	const before2 = listenerCount();
	const off = new El({ 'data-kind': 'site', 'data-id': 'off-held' });
	const doneOff = mount(off);
	dispatch('reef-inbox:open');
	await doneOff;
	await drain();
	assert.ok(nothingRendered(off));
	assert.equal(listenerCount(), before2);
});

test('gate: throttled or refused (4xx) ⇒ not asked again on this page — retries are for could-not-ask only', async () => {
	// The probe's rate limit counts per address across every site on the platform: three more asks
	// from a throttled visitor only spend that address's allowance on the next site too. And a 400
	// (`bad_kind`/`bad_id`) says the same thing every time it is asked.
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	const cases = {
		'thr-1': ok({ ok: true, claimed: false, throttled: true }),
		'bad-1': { ok: false, status: 400, json: async () => ({ ok: false, reason: 'bad_kind' }) },
		'bad-2': { ok: false, status: 400, json: async () => ({ ok: false, reason: 'bad_id' }) },
		'lim-1': { ok: false, status: 429, json: async () => ({ ok: false, reason: 'rate_limited' }) }
	};
	for (const [id, first] of Object.entries(cases)) {
		claimScript.set(id, [first, ok({ ok: true, claimed: true })]); // the yes must never be reached
		const d = longDelays.length;
		const from = requests.length;
		const el = new El({ 'data-kind': 'site', 'data-id': id });
		await mount(el);
		await drain();
		assert.equal(probes(from).length, 1, `${id}: asked again`);
		assert.deepEqual(gaps(d), [], `${id}: waited to ask again`);
		assert.ok(nothingRendered(el), `${id}: drew without an answer`);
	}
	// A 5xx is still a could-not-ask, and still retried (the other tests pin the whole schedule).
	claimScript.set('srv-1', [{ ok: false, status: 500, json: async () => ({}) }, ok({ ok: true, claimed: true })]);
	const from = requests.length;
	const el = new El({ 'data-kind': 'site', 'data-id': 'srv-1' });
	await mount(el);
	await drain();
	assert.equal(probes(from).length, 2);
	assert.equal(el.children.length, 1);
});

test('gate: nobody could say, but this browser once heard yes (within 30 days) ⇒ drawn, without asking further', async () => {
	// Before the gate the bubble was drawn without asking anything; it must not add a way for a site that
	// HAS an Inbox to lose its bubble just because the question was throttled or timed out.
	const DAY = 24 * 60 * 60 * 1000;
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	const stale = (id, age) => storage.set(claimKey('site', id), JSON.stringify({ claim: true, at: Date.now() - age }));

	// throttled + a yes from seven hours ago ⇒ drawn, exactly as before, one request, not re-dated.
	stale('stale-1', 7 * 60 * 60 * 1000);
	const kept = storage.get(claimKey('site', 'stale-1'));
	claimScript.set('stale-1', [ok({ ok: true, claimed: false, throttled: true })]);
	let from = requests.length;
	const a = new El({ 'data-kind': 'site', 'data-id': 'stale-1' });
	await mount(a);
	await drain();
	assert.equal(probes(from).length, 1);
	assert.equal(a.children.length, 1, 'a throttled ask took the bubble off a site that has an Inbox');
	assert.equal(digest(legacy(panelOf(a).innerHTML)), BEFORE.closed);
	assert.equal(storage.get(claimKey('site', 'stale-1')), kept, 'a non-answer re-dated the yes');

	// a timeout (could not ask) + a yes from 29 days ago ⇒ drawn at the first non-answer, no retry wait.
	stale('stale-2', 29 * DAY);
	claimScript.set('stale-2', [() => new Promise(() => {}), ok({ ok: true, claimed: false })]);
	const d = longDelays.length;
	from = requests.length;
	const b = new El({ 'data-kind': 'site', 'data-id': 'stale-2' });
	await mount(b);
	await drain();
	assert.equal(b.children.length, 1);
	assert.equal(probes(from).length, 1, 'kept asking after deciding to draw — a later no would have nothing to undo');
	assert.deepEqual(gaps(d), []);

	// a yes older than 30 days is not a yes any more ⇒ nothing.
	stale('stale-3', 31 * DAY);
	claimScript.set('stale-3', [ok({ ok: true, claimed: false, throttled: true })]);
	const c = new El({ 'data-kind': 'site', 'data-id': 'stale-3' });
	await mount(c);
	await drain();
	assert.ok(nothingRendered(c));

	// no record at all ⇒ nothing (the plain could-not-ask case, pinned again beside its sibling).
	claimScript.set('stale-4', [ok({ ok: true, claimed: false, throttled: true })]);
	const e = new El({ 'data-kind': 'site', 'data-id': 'stale-4' });
	await mount(e);
	await drain();
	assert.ok(nothingRendered(e));

	// a definite NO beats any remembered yes ⇒ nothing, and the record is gone.
	stale('stale-5', 7 * 60 * 60 * 1000);
	claimScript.set('stale-5', [ok({ ok: true, claimed: false })]);
	const f = new El({ 'data-kind': 'site', 'data-id': 'stale-5' });
	await mount(f);
	await drain();
	assert.ok(nothingRendered(f));
	assert.equal(storage.has(claimKey('site', 'stale-5')), false);

	// and a future stamp is no more believed here than it is fresh.
	storage.set(claimKey('site', 'stale-6'), JSON.stringify({ claim: true, at: Date.now() + DAY }));
	claimScript.set('stale-6', [ok({ ok: true, claimed: false, throttled: true })]);
	const g = new El({ 'data-kind': 'site', 'data-id': 'stale-6' });
	await mount(g);
	await drain();
	assert.ok(nothingRendered(g));
});

// ── KAITO without an Inbox: the ask-only bubble (reef#1866, owner ruling 54) ────────────
//
// 🩸 THE FAILURE THIS EXISTS FOR. The claim gate returned on every no, and a tenant that has the
// ask-the-site half and no Inbox — the state ruling 54 names and gives its own status line — got an
// empty container: script loaded, mount flagged, nothing drawn, no error anywhere.
//
// 🔴 THE RULER IS THE TABLE, one test per row:
//
//   data-kaito | Inbox    | bubble | a way to a person | deferred write | status line
//   1          | yes      | drawn  | yes               | yes            | 「answers first. The whole conversation…」
//   1          | no       | drawn  | NO                | NONE           | 「answers from this site's content」
//   1          | unknown  | drawn  | NO                | NONE           | 「answers from this site's content」
//   —          | yes      | drawn  | yes               | —              | 「A person reads what you send」
//   —          | no       | nothing
//   —          | unknown  | nothing, retried on the gate's schedule
//
// Rows 1, 4, 5 and 6 are measured against what the coral did BEFORE this section existed (the
// `BEFORE` digests above and the gate's own request lists), not against themselves.

const KAITO_ANSWER = 'We ship within three working days.';
const answering = (answer) => (url) => {
	if (url.includes('/api/kaito')) return { ok: true, status: 200, json: async () => answer };
	return undefined;
};
const GROUNDED = { kind: 'grounded', text: KAITO_ANSWER, source_url: 'https://example.com/faq#shipping' };
const REFUSED = { kind: 'refused', text: 'Nothing on this site covers that.' };
/** What the panel shows for any refusal — the locale's own sentence, never the server's. */
const REFUSAL_SHOWN = 'I don&#39;t have a record of that.';

/** Everything that left, in order: `METHOD path` for each fetch, then each beacon as a POST. */
const wire = (from) => [
	...requests.slice(from).map((r) => `${r.init.method || 'GET'} ${new URL(r.url).pathname}`),
	...beacons.map((b) => `BEACON ${new URL(b.url).pathname}`)
];

/**
 * One visit, start to finish, against the real `mount()`: mount → open the bubble → ask one
 * question → read the answer → leave the page. Returns what the page held and everything that left.
 *
 * 🔴 `pagehide` IS FIRED AT THIS MOUNT'S LISTENERS ONLY. Every earlier test's panel is still on
 * this file's one `window`, and some of them hold questions of their own; firing theirs would
 * measure them. How many this mount ADDED is returned too — zero is itself a claim.
 */
async function visit(attrs, answer = GROUNDED) {
	const el = new El({ 'data-kind': 'site', 'data-site-name': 'Example Shop', ...attrs });
	const id = el.attrs['data-id'];
	const from = requests.length;
	const listenersBefore = listenerCount();
	const hidersBefore = new Set(windowListeners.get('pagehide') ?? []);
	beacons.length = 0;
	beaconResult = true;
	respond = answering(answer);
	try {
		await mount(el);
		await drain();
		const root = panelOf(el);
		if (!root) return { el, id, drawn: false, wire: wire(from), listeners: listenerCount() - listenersBefore };
		const closed = root.innerHTML;
		await openBubble(root);
		const panel = root.innerHTML;
		composeBox(root).value = 'do you ship to Japan?';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await drain(); // the answer, and the log's own claim probe where there is a log
		const exchange = root.querySelector('.dc-inbox-log').innerHTML;
		// What the two requests that are NOT the gate's carried — the key sets, not only the paths.
		const sent = requests.slice(from);
		const kaitoPost = sent.find((r) => new URL(r.url).pathname === '/api/kaito');
		const nameRead = sent.find((r) => new URL(r.url).pathname === '/api/inbox/assistant');
		const kaitoBody = kaitoPost ? JSON.parse(kaitoPost.init.body) : null;
		const nameQuery = nameRead ? [...new URL(nameRead.url).searchParams.keys()] : null;
		const hiders = (windowListeners.get('pagehide') ?? []).filter((fn) => !hidersBefore.has(fn));
		for (const fn of hiders) fn({});
		await drain();
		return {
			el, id, root, drawn: true, closed, panel, exchange, hiders: hiders.length, kaitoBody, nameQuery,
			kaitoQuery: kaitoPost ? new URL(kaitoPost.url).search : null,
			nameInit: nameRead ? nameRead.init : null,
			wire: wire(from), listeners: listenerCount() - listenersBefore,
			keys: [...storage.keys()].filter((k) => k.endsWith(`:site:${id}`)).sort()
		};
	} finally {
		respond = null;
	}
}

const HAS_INBOX_LINE = 'answers first. The whole conversation is recorded.';
const ASK_ONLY_LINE = 'answers from this site&#39;s content';
const CHIP = '<span class="dc-inbox-ai-chip" aria-label="AI">AI</span>';

/** What every ask-only visit must look like, whichever way the gate got there. */
function assertAskOnly(v, why) {
	assert.equal(v.drawn, true, `${why}: no bubble was drawn`);
	assert.match(v.closed, /class="dc-inbox-open"/, `${why}: no closed bubble`);
	// The ask view: KAITO's own box, the AI chip, and the line that is true without an Inbox.
	assert.match(v.panel, /name="q"/, `${why}: the panel did not open on the ask view`);
	assert.ok(v.panel.includes(`KAITO${CHIP}${ASK_ONLY_LINE}`), `${why}: not the KAITO-only status line: ${v.panel}`);
	assert.equal(v.panel.includes('a person reads'), false, `${why}: the panel promises a person`);
	assert.equal(v.panel.includes('conversation is recorded'), false, `${why}: the panel says a tenant with no Inbox records`);
	// No way to a person anywhere: no compose form, no honeypot, no hand-off button, no second action.
	assert.doesNotMatch(v.panel, /name="text"|dc-inbox-hp|dc-inbox-second|dc-inbox-handoff/, `${why}: a compose half was drawn`);
	assert.ok(v.exchange.includes(KAITO_ANSWER) || v.exchange.includes(REFUSAL_SHOWN), `${why}: the answer was not shown`);
	assert.equal(v.exchange.includes('dc-inbox-tohuman'), false, `${why}: the answer offers a person: ${v.exchange}`);
	// Nothing named as a place to leave a message, for a screen reader either.
	assert.doesNotMatch(v.closed + v.panel, /Message us|Leave a message/, `${why}: an accessible name still says「message」`);
	// 🔴 AND WHAT THOSE REQUESTS CARRY, NOT ONLY WHERE THEY GO.「Nothing about the visitor travels」
	// is a claim about bodies: the question is sent with the tenant, the sentence and the page's
	// locale — no page URL, no session, no handle — and the name read with the tenant alone.
	assert.deepEqual(Object.keys(v.kaitoBody).sort(), ['id', 'kind', 'locale', 'query'], `${why}: the question's body grew a key`);
	assert.deepEqual([v.kaitoBody.kind, v.kaitoBody.id, v.kaitoBody.query], ['site', v.id, 'do you ship to Japan?'], why);
	assert.equal(v.kaitoQuery, '', `${why}: the question's URL grew a query string`);
	assert.deepEqual(v.nameQuery, ['kind', 'id'], `${why}: the name read's query grew a key`);
	assert.equal(v.nameInit.method, undefined, `${why}: the name read is not a GET`);
	assert.equal(v.nameInit.body, undefined, `${why}: the name read has a body`);
	assert.deepEqual(Object.keys(v.nameInit.headers), ['accept'], `${why}: the name read grew a header`);
	// 🔴 ZERO WRITES, AS A LIST. The gate's one question, the assistant's name (a read of the
	// platform's own setting — nothing about the visitor travels) and the question itself, which is
	// the product. No second claim probe (there is no log to ask for), no POST to /api/inbox, no
	// session POST, no beacon.
	assert.deepEqual(v.wire, ['GET /api/inbox/session', 'GET /api/inbox/assistant', 'POST /api/kaito'], why);
	assert.deepEqual(beacons, [], `${why}: a beacon left`);
	assert.equal(v.hiders, 0, `${why}: a pagehide listener was installed`);
	assert.equal(v.listeners, 1, `${why}: not exactly the one reef-inbox:open listener`);
	// And nothing held in this browser that a later page could send: no log buffer, no handle, no
	// remembered claim.
	assert.deepEqual(v.keys, [], `${why}: wrote to storage`);
}

test('#1866 row 1 — KAITO + an Inbox: the full bubble, unchanged, and the questions DO leave (the control)', async () => {
	const v = await visit({ 'data-id': 'r1-on', 'data-kaito': '1' });
	assert.equal(digest(legacy(v.closed)), BEFORE.closed, 'closed bubble changed');
	assert.equal(digest(legacy(v.panel)), BEFORE.open.site_kaito, 'open panel changed');
	assert.ok(v.panel.includes(`KAITO${CHIP}${HAS_INBOX_LINE}`), 'not the has-an-Inbox status line');
	assert.equal(v.panel.includes(ASK_ONLY_LINE), false, 'a site with an Inbox got the KAITO-only line');
	assert.match(v.exchange, /dc-inbox-tohuman/, 'the answer lost its way to a person');
	// 🔴 THE CONTROL FOR ROWS 2 AND 3: the same visit, on a site with an Inbox, does write — so the
	// empty lists below are measured by a ruler that can read something.
	// reef#422: the cited answer is KAITO guiding, so the funnel's one `guided` event is on this
	// list too — the only request the funnel adds to a visit that asked once and left.
	assert.deepEqual(v.wire, [
		'GET /api/inbox/session', 'GET /api/inbox/assistant', 'POST /api/kaito',
		'POST /api/inbox/funnel', 'GET /api/inbox/session', 'BEACON /api/inbox/session'
	]);
	assert.equal(JSON.parse(beacons[0].body).questions.at(-1).text, 'do you ship to Japan?');
	assert.equal(v.hiders, 1);
	assert.equal(v.listeners, 3);
	assert.deepEqual(v.keys, ['reef-inbox:ai:site:r1-on', 'reef-inbox:claim:site:r1-on', 'reef-inbox:funnel:site:r1-on']);
});

test('#1866 row 2 — KAITO, no Inbox: the ask-only bubble is drawn, offers no person, writes nothing', async () => {
	assertAskOnly(await visit({ 'data-id': 'off-r2-a', 'data-kaito': '1' }), 'answered');
	// A refusal is where the full bubble offers「Send this to a person」; here it is the whole reply.
	const refused = await visit({ 'data-id': 'off-r2-b', 'data-kaito': '1' }, REFUSED);
	assertAskOnly(refused, 'refused');
	assert.ok(refused.exchange.includes(REFUSAL_SHOWN), refused.exchange);
});

test('#1866 row 2 — a zh-TW page gets the ruled sentence, under the owner\'s own name for the assistant', async () => {
	const lang = document.documentElement.attrs.lang;
	document.documentElement.attrs.lang = 'zh-TW';
	try {
		const v = await visit({ 'data-id': 'off-r2-zh', 'data-kaito': '1', 'data-assistant-name': '小美' });
		assert.equal(v.drawn, true, 'no bubble was drawn');
		assert.ok(v.panel.includes(`小美${CHIP}用這個站的內容回答`), v.panel);
		assert.equal(v.panel.includes('真人會看'), false);
		assert.equal(v.panel.includes('留下紀錄'), false);
		assert.doesNotMatch(v.closed + v.panel, /傳訊息|留言給我們/);
	} finally {
		document.documentElement.attrs.lang = lang;
	}
});

test('#1866 row 2 — a stored handle is not adopted, an open asked for early is honoured, and the Inbox opening upgrades the next page', async () => {
	// A handle from some earlier day: left exactly where it is, never fetched, never shown.
	const handleKey = 'reef-inbox:site:off-r2-h';
	const handle = JSON.stringify({ conv: 'an-old-thread', ts: Date.now() - 1000, hasEmail: false, mode: 'human' });
	storage.set(handleKey, handle);
	const el = new El({ 'data-kind': 'site', 'data-id': 'off-r2-h', 'data-kaito': '1' });
	const done = mount(el);
	dispatch('reef-inbox:open'); // a site's own DOMContentLoaded handler, before the gate answers
	// Counted from here: the broadcast also reached every earlier test's panel, synchronously, and
	// what those fetched and armed is theirs. This mount has drawn nothing yet — its answer is a
	// round trip away.
	const from = requests.length;
	const armed = timers.size;
	await done;
	await drain();
	assert.equal(el.children.length, 1, 'no bubble was drawn');
	assert.match(panelOf(el).innerHTML, /name="q"/, 'the held open did not open the ask view');
	assert.doesNotMatch(panelOf(el).innerHTML, /name="text"|dc-inbox-second/);
	assert.deepEqual(transcriptConvs(from), [], 'the stored conversation was fetched');
	assert.equal(timers.size, armed, 'a transcript poller was armed');
	assert.equal(storage.get(handleKey), handle, 'the stored handle was rewritten');
	storage.delete(handleKey);

	// 🔴 NOT STUCK. A no is never remembered, so the page after the owner opens the Inbox asks
	// again, hears yes, and draws the full bubble — the same bytes any site with an Inbox gets.
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	claimScript.set('up-1', [ok({ ok: true, claimed: false }), ok({ ok: true, claimed: true })]);
	const attrs = { 'data-kind': 'site', 'data-id': 'up-1', 'data-kaito': '1', 'data-site-name': 'Example Shop' };
	const first = new El({ ...attrs });
	await mount(first);
	await drain();
	await openBubble(panelOf(first));
	assert.ok(panelOf(first).innerHTML.includes(ASK_ONLY_LINE), 'the first page was not ask-only');
	assert.equal(storage.has(claimKey('site', 'up-1')), false, 'a no was remembered');
	const f = requests.length;
	const second = new El({ ...attrs });
	await mount(second);
	await drain();
	assert.equal(probes(f).length, 1, 'the next page did not ask again');
	assert.equal(digest(legacy(panelOf(second).innerHTML)), BEFORE.closed);
	await openBubble(panelOf(second));
	assert.equal(digest(legacy(panelOf(second).innerHTML)), BEFORE.open.site_kaito, 'the next page is not the full bubble');
});

test('#1866 row 3 — KAITO, could not ask: ask-only at the first non-answer, and nothing leaves even if the site does have an Inbox', async () => {
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	const yes = ok({ ok: true, claimed: true });
	// 🔴 EVERY SCRIPT ENDS IN A YES THAT MUST NOT BE REACHED. The site may well have an Inbox — that
	// is what「unknown」means — and a second ask (the gate retrying, or a question log probing for
	// itself) would hear so and send. Ask-only was decided without that answer and stays decided.
	const cases = {
		'unk-throttled': ok({ ok: true, claimed: false, throttled: true }),
		'unk-429': { ok: false, status: 429, json: async () => ({ ok: false, reason: 'rate_limited' }) },
		'unk-500': { ok: false, status: 500, json: async () => ({}) },
		'unk-offline': () => { throw new TypeError('Failed to fetch'); },
		'unk-hang': () => new Promise(() => {}),
		'unk-shape': ok({ ok: true, claimed: 'yes' })
	};
	for (const [id, first] of Object.entries(cases)) {
		claimScript.set(id, [first, yes, yes, yes]);
		const d = longDelays.length;
		const v = await visit({ 'data-id': id, 'data-kaito': '1' });
		assertAskOnly(v, id);
		assert.deepEqual(gaps(d), [], `${id}: kept asking after deciding to draw`);
		assert.equal(claimScript.get(id).length, 3, `${id}: the yes was reached`);
	}
	// A yes this browser heard within 30 days still stands in for the missing answer, as it always
	// has: that mount is the full bubble, not ask-only.
	storage.set(claimKey('site', 'unk-stale'), JSON.stringify({ claim: true, at: Date.now() - 7 * 60 * 60 * 1000 }));
	claimScript.set('unk-stale', [ok({ ok: true, claimed: false, throttled: true })]);
	const el = new El({ 'data-kind': 'site', 'data-id': 'unk-stale', 'data-kaito': '1', 'data-site-name': 'Example Shop' });
	await mount(el);
	await drain();
	await openBubble(panelOf(el));
	assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.open.site_kaito);
});

test('#1866 row 4 — no KAITO + an Inbox: the compose bubble, unchanged', async () => {
	const el = new El({ 'data-kind': 'site', 'data-id': 'r4-on', 'data-status': 'Hello there' });
	const from = requests.length;
	const before = listenerCount();
	await mount(el);
	await drain();
	assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.closed);
	assert.deepEqual(requests.slice(from).map((r) => new URL(r.url).pathname), ['/api/inbox/session']);
	assert.equal(listenerCount(), before + 3);
	await openBubble(panelOf(el));
	await drain();
	assert.equal(assistantReads(from).length, 1);
	assert.equal(digest(legacy(panelOf(el).innerHTML)), BEFORE.open.site_status);
	assert.match(panelOf(el).innerHTML, /name="text"/);
	assert.equal(panelOf(el).innerHTML.includes(ASK_ONLY_LINE), false);
});

test('#1866 row 5 — no KAITO, no Inbox: still nothing', async () => {
	// `data-kaito` must be exactly "1": anything else is a mount without KAITO, and gets no bubble.
	for (const kaito of [undefined, '0', 'true', '']) {
		const before = listenerCount();
		const from = requests.length;
		const el = new El({ 'data-kind': 'site', 'data-id': `off-r5-${kaito ?? 'none'}` });
		if (kaito !== undefined) el.attrs['data-kaito'] = kaito;
		await mount(el);
		await drain();
		assert.ok(nothingRendered(el), `data-kaito=${kaito}: a tenant with neither half got a bubble`);
		assert.equal(listenerCount(), before);
		assert.deepEqual(requests.slice(from).map((r) => new URL(r.url).pathname), ['/api/inbox/session']);
		assert.equal([...storage.keys()].some((k) => k.includes('off-r5-')), false);
	}
});

test('#1866 row 6 — no KAITO, could not ask: nothing, and the gate\'s own retry schedule', async () => {
	const ok = (body) => ({ ok: true, status: 200, json: async () => body });
	// Throttled: not an answer, not retried, nothing drawn.
	claimScript.set('r6-thr', [ok({ ok: true, claimed: false, throttled: true }), ok({ ok: true, claimed: true })]);
	let d = longDelays.length;
	let from = requests.length;
	const a = new El({ 'data-kind': 'site', 'data-id': 'r6-thr' });
	await mount(a);
	await drain();
	assert.ok(nothingRendered(a));
	assert.equal(probes(from).length, 1);
	assert.deepEqual(gaps(d), []);
	// Unreachable: four requests at 2 s, 8 s and 30 s, and still nothing.
	const down = { ok: false, status: 503, json: async () => ({}) };
	claimScript.set('r6-down', [down, down, down, down, ok({ ok: true, claimed: true })]);
	d = longDelays.length;
	from = requests.length;
	const b = new El({ 'data-kind': 'site', 'data-id': 'r6-down' });
	await mount(b);
	await drain();
	assert.ok(nothingRendered(b));
	assert.equal(probes(from).length, 4);
	assert.deepEqual(gaps(d), [2000, 8000, 30000]);
});

test('#1866 row 2 — when the engine cannot answer, ask-only still offers no person', async () => {
	// 🩸 THE THIRD WAY AN ANSWER COMES BACK, and the one the first version of this section did not
	// drive: a 429, a 5xx or no network leaves `answer` null, and the full bubble's reply to that is
	// the error line with「Send this to a person」under it. Ask-only shows the error line alone.
	const failures = {
		'off-err-429': () => ({ ok: false, status: 429, json: async () => ({ reason: 'rate_limited' }) }),
		'off-err-500': () => ({ ok: false, status: 500, json: async () => ({}) }),
		'off-err-offline': () => { throw new TypeError('Failed to fetch'); },
		'off-err-shape': () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } })
	};
	const ERROR_SHOWN = 'That didn&#39;t go through. Please try again.';
	const drive = async (id, fail) => {
		const el = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		respond = (url) => (url.includes('/api/kaito') ? fail() : undefined);
		try {
			await mount(el);
			await drain();
			const root = panelOf(el);
			assert.ok(root, `${id}: no bubble was drawn`);
			await openBubble(root);
			composeBox(root).value = 'do you ship to Japan?';
			await root.querySelector('.dc-inbox-form').emit('submit');
			await drain();
			return root.querySelector('.dc-inbox-log').innerHTML + root.innerHTML;
		} finally {
			respond = null;
		}
	};
	for (const [id, fail] of Object.entries(failures)) {
		const shown = await drive(id, fail);
		assert.ok(shown.includes(ERROR_SHOWN), `${id}: the error line was not shown: ${shown}`);
		// Nothing a visitor could press or type into to reach a person: no hand-off button, no
		// hand-off form, no compose box, no honeypot, no second action.
		assert.doesNotMatch(shown, /dc-inbox-tohuman|dc-inbox-handoff|dc-inbox-second|dc-inbox-hp|name="text"|name="visitor_/,
			`${id}: an engine error offered a person: ${shown}`);
		assert.doesNotMatch(shown, /Send this to a person|Ask a person instead/, id);
	}
	// The control — the same failure on a site WITH an Inbox does offer the person, so the absence
	// above is read by a ruler that can see the button.
	const control = await drive('err-on-500', failures['off-err-500']);
	assert.ok(control.includes(ERROR_SHOWN));
	assert.match(control, /dc-inbox-tohuman[^>]*>Send this to a person/);
});

test('#1866 row 2 — a late rename from the platform repaints the KAITO-only line, not the has-an-Inbox one', async () => {
	// The name read lands AFTER the first paint and patches the status node in place. That patch
	// is a second call to `statusFor`, and it has to say what the first one said.
	const run = async (id) => {
		let release;
		const el = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		respond = (url) => (url.includes('/api/inbox/assistant') ? new Promise((r) => { release = r; }) : undefined);
		try {
			await mount(el);
			await drain();
			const root = panelOf(el);
			assert.ok(root, `${id}: no bubble was drawn`);
			await openBubble(root);
			const before = root.innerHTML;
			// The stand-in hands out the status node the patch will write to; it is empty until then.
			const status = root.querySelector('.dc-inbox-status');
			assert.equal(status.innerHTML, '', 'the status node was patched before the name arrived');
			release({ ok: true, status: 200, json: async () => ({ ok: true, assistantName: 'Mika', resolved: true }) });
			await drain();
			assert.equal(root.innerHTML, before, `${id}: the rename re-rendered the panel instead of patching it`);
			return { before, patched: status.innerHTML };
		} finally {
			respond = null;
		}
	};
	const askOnly = await run('off-rename-1');
	assert.ok(askOnly.before.includes(`KAITO${CHIP}${ASK_ONLY_LINE}`));
	assert.equal(askOnly.patched, `Mika${CHIP}${ASK_ONLY_LINE}`);
	// The control: with an Inbox the same patch writes the other line.
	const full = await run('rename-on-1');
	assert.equal(full.patched, `Mika${CHIP}${HAS_INBOX_LINE}`);
});

test('#1866 row 2 — what the ask-only bubble is CALLED: the ask box\'s words, or the host\'s own data-title for the dialog', async () => {
	const names = (html) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
	const labels = async (attrs) => {
		const el = new El({ 'data-kind': 'site', ...attrs });
		await mount(el);
		await drain();
		const root = panelOf(el);
		const closed = names(root.innerHTML)[0];
		await openBubble(root);
		return { closed, dialog: root.innerHTML.match(/role="dialog" aria-label="([^"]*)"/)[1] };
	};
	// 1. Ask-only, nothing set: the locale's ask placeholder WITHOUT its ellipsis — a name is read
	//    aloud. Never「Message us」/「Leave a message」.
	assert.deepEqual(await labels({ 'data-id': 'off-name-1', 'data-kaito': '1' }),
		{ closed: 'Ask about this site', dialog: 'Ask about this site' });
	// 2. Ask-only, the host set data-title (a site layout passes the site's name): it names the
	//    dialog. data-open-label is the override for「Message us」and is ignored here.
	assert.deepEqual(await labels({ 'data-id': 'off-name-2', 'data-kaito': '1', 'data-title': 'Example Shop', 'data-open-label': 'Write to us' }),
		{ closed: 'Ask about this site', dialog: 'Example Shop' });
	// 3. With an Inbox: both attributes, and both defaults, exactly as they have always been.
	assert.deepEqual(await labels({ 'data-id': 'name-on-1', 'data-kaito': '1' }),
		{ closed: 'Message us', dialog: 'Leave a message' });
	assert.deepEqual(await labels({ 'data-id': 'name-on-2', 'data-kaito': '1', 'data-title': 'Example Shop', 'data-open-label': 'Write to us' }),
		{ closed: 'Write to us', dialog: 'Example Shop' });
	// And no locale's ask-only name ends in an ellipsis, of either spelling.
	const lang = document.documentElement.attrs.lang;
	try {
		for (const locale of Object.keys(coral.COPY)) {
			document.documentElement.attrs.lang = locale;
			const got = await labels({ 'data-id': `off-name-${locale}`, 'data-kaito': '1' });
			assert.equal(got.closed, got.dialog);
			assert.ok(got.closed.length > 0, `${locale}: an empty accessible name`);
			assert.doesNotMatch(got.closed, /(…|\.\.\.)\s*$/, `${locale}: the name ends in an ellipsis`);
			assert.ok(coral.COPY[locale].ask.startsWith(got.closed), `${locale}: not the ask box's own words`);
		}
	} finally {
		document.documentElement.attrs.lang = lang;
	}
});

// reef#1921 — the platform's assistant name is read when the panel OPENS, not when the page loads.
// A visitor who never opens the bubble (nearly all of them) used to cost one request per page view.
const assistantReads = (from) =>
	requests.slice(from).filter((r) => new URL(r.url).pathname === '/api/inbox/assistant');

test('1921: mount sends no assistant-name request; opening sends one and applies the name', async () => {
	const prev = respond;
	respond = (url) => url.includes('/api/inbox/assistant')
		? { ok: true, status: 200, json: async () => ({ ok: true, resolved: true, assistantName: 'Mei' }) }
		: undefined;
	try {
		const from = requests.length;
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-assistant-name': 'Baked' });
		await settle();
		assert.equal(assistantReads(from).length, 0, 'mount still asks for the assistant name');
		await openBubble(root);
		await drain();
		assert.equal(assistantReads(from).length, 1, 'opening the panel did not read the name once');
		// the stand-in hands out the status node the in-place patch writes to
		assert.match(root.querySelector('.dc-inbox-status').innerHTML, /^Mei/, 'the platform name was not applied');
		// closing and reopening is not a second read
		dispatch('reef-inbox:open');
		await settle();
		assert.equal(assistantReads(from).length, 1, 'a second open asked again');
	} finally {
		respond = prev;
	}
});

test('1921: the icon click reads the name, once', async () => {
	const { root } = await mountFresh();
	const from = requests.length;
	await openBubble(root);
	await drain();
	assert.equal(assistantReads(from).length, 1);
});

test('1921: a first open by reef-inbox:open event (no icon click) reads the name once', async () => {
	const from = requests.length;
	const { root } = await mountFresh();
	assert.equal(assistantReads(from).length, 0);
	dispatch('reef-inbox:open');
	await drain();
	assert.ok(isOpen(root), 'the event did not open the panel');
	assert.equal(assistantReads(from).length >= 1, true);
	// every earlier test's mount is still listening to the broadcast; count only this tenant
	const mine = requests.slice(from).filter((r) => new URL(r.url).pathname === '/api/inbox/assistant'
		&& new URL(r.url).searchParams.get('id') === `t${seq}`);
	assert.equal(mine.length, 1);
});

test('1921: #inbox auto-open (data-open-on-hash) reads the name once', async () => {
	location.hash = '#inbox';
	try {
		const from = requests.length;
		const { root } = await mountFresh({ 'data-open-on-hash': '1' });
		await drain();
		assert.ok(isOpen(root), 'the hash did not open the panel');
		const mine = requests.slice(from).filter((r) => new URL(r.url).pathname === '/api/inbox/assistant'
			&& new URL(r.url).searchParams.get('id') === `t${seq}`);
		assert.equal(mine.length, 1, 'the auto-opened panel never read the platform name');
	} finally {
		location.hash = '';
	}
});

test('1921: a reef-inbox:open held while the claim gate is pending reads the name once when it opens', async () => {
	const from = requests.length;
	const el = new El({ 'data-kind': 'site', 'data-id': 'held-1921', 'data-kaito': '1' });
	const done = mount(el);
	dispatch('reef-inbox:open');
	await done;
	await drain();
	assert.ok(isOpen(panelOf(el)), 'the held open did not open the panel');
	const mine = requests.slice(from).filter((r) => new URL(r.url).pathname === '/api/inbox/assistant'
		&& new URL(r.url).searchParams.get('id') === 'held-1921');
	assert.equal(mine.length, 1, 'the held open skipped the name read');
});

// ── reef#2160: in-site search inside the bubble ──────────────────────────────────────────────
// The host names an index (`data-search-index`); the bubble fetches it on the FIRST OPEN only,
// filters it as the visitor types, and keeps Enter as「ask」. Without the attribute, or with an
// index that is `[]`, the bubble is today's bubble.

const SEARCH_ROWS = [
	{ t: 'Café notes', u: '/diary/cafe', g: ['coffee'], d: '2025-10-31', i: '' },
	{ t: '深空眠的第一夜', u: '/diary/night-one', g: ['sleep'], d: '2025-11-11', i: '' },
	{ t: 'Spring cleaning', u: 'javascript:alert(1)', g: ['home'], d: '2025-10-07', i: '' },
];
/**
 * Rows the collapse guards are measured on. 🩸 codex r1 on tile#180: the first cut typed queries
 * that matched NO row, so plain filtering hid the list and the newline / length guard could be
 * deleted with every test green. Each guard's query here DOES match a row — the multiline one in
 * an excerpt, the long one in a title — so only the guard can hide it.
 */
const LONG_TITLE = 'caf' + 'x'.repeat(45);
const WRITING_ROWS = [
	...SEARCH_ROWS,
	{ t: 'Letters', u: '/diary/letters', g: [], d: '2025-12-01', i: '', e: 'caf\nI am writing to the owner about the menu' },
	{ t: LONG_TITLE, u: '/diary/long', g: [], d: '2025-12-02', i: '' },
];
const indexRequests = (from) => requests.slice(from).filter((r) => String(r.url).endsWith('/search-index.json'));
/** Serve the index with `rows`; every other URL falls through to the file's defaults. */
const servingIndex = (rows) => (url) => (String(url).endsWith('/search-index.json')
	? { ok: true, status: 200, json: async () => rows }
	: undefined);
/** A response that arrives only when the test says so: `{ promise, release(value) }`. */
function deferred() {
	let release;
	const promise = new Promise((r) => { release = r; });
	return { promise, release };
}
const searchBox = (root) => root.querySelector('.dc-inbox-search');
const resultList = (root) => root.querySelector('.dc-inbox-results');

test('2160: the index is NOT fetched at mount, is fetched ONCE on the first open, and not again on a re-render', async () => {
	respond = servingIndex(SEARCH_ROWS);
	try {
		const from = requests.length;
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-search-index': '/search-index.json' });
		await drain();
		assert.equal(indexRequests(from).length, 0, 'the index was fetched at page load — the whole cost this ticket forbids');
		await openBubble(root);
		await drain();
		assert.equal(indexRequests(from).length, 1, 'opening the panel did not fetch the index exactly once');
		assert.deepEqual(Object.keys(indexRequests(from)[0].init), ['headers'], 'the index read is a plain GET');
		// a second render of the panel (closing and reopening) reuses the memory copy
		root.querySelector('.dc-inbox-close').emit?.('click');
		await openBubble(root);
		await drain();
		assert.equal(indexRequests(from).length, 1, 'a re-render fetched the index again');
	} finally {
		respond = null;
	}
});

test('2160: typing floats matching articles (title + date + link), the list collapses on a newline, a long text, or an empty box, and never says「not found」', async () => {
	respond = servingIndex(WRITING_ROWS);
	try {
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-search-index': '/search-index.json' });
		await openBubble(root);
		await drain();
		const box = searchBox(root);
		const list = resultList(root);
		assert.equal(box.hidden, false, 'the search block stayed hidden although the index has rows');
		assert.ok(root.innerHTML.includes('Typing only searches inside your browser'), 'the privacy sentence is missing');
		assert.equal(list.hidden, true, 'a list is showing before anybody typed');
		const textarea = composeBox(root);
		textarea.value = 'caf';
		await textarea.emit('input');
		assert.equal(list.hidden, false);
		assert.match(list.innerHTML, /<li class="dc-inbox-result"><a href="\/diary\/cafe"><span class="dc-inbox-result-title">Café notes<\/span><time datetime="2025-10-31">2025-10-31<\/time><\/a><\/li>/);
		assert.doesNotMatch(list.innerHTML, /night-one/, 'a non-matching row was listed');
		textarea.value = '空眠';
		await textarea.emit('input');
		assert.match(list.innerHTML, /night-one/, 'a CJK substring did not match');
		textarea.value = 'zzzz-no-such-post';
		await textarea.emit('input');
		assert.equal(list.hidden, true);
		assert.equal(list.innerHTML, '', 'no results must draw nothing');
		assert.doesNotMatch(root.innerHTML, /not found|No matching|查無/i, 'a「not found」line was drawn');
		// control: the excerpt row IS findable on one line, so only the newline can hide it below
		textarea.value = 'I am writing to the owner';
		await textarea.emit('input');
		assert.equal(list.hidden, false, 'control: the excerpt row is not findable at all');
		assert.match(list.innerHTML, /diary\/letters/);
		textarea.value = 'caf\nI am writing to the owner';
		await textarea.emit('input');
		assert.equal(list.hidden, true, 'a newline did not collapse the list');
		assert.equal(list.innerHTML, '');
		// control: forty characters (the limit) still finds the long title; forty-one is a message
		textarea.value = LONG_TITLE.slice(0, 40);
		await textarea.emit('input');
		assert.equal(list.hidden, false, 'control: forty characters no longer searches');
		assert.match(list.innerHTML, /diary\/long/);
		textarea.value = LONG_TITLE.slice(0, 41);
		await textarea.emit('input');
		assert.equal(list.hidden, true, 'a long text did not collapse the list');
		assert.equal(list.innerHTML, '');
		textarea.value = 'spring';
		await textarea.emit('input');
		assert.equal(list.innerHTML, '', 'a javascript: url from the index was rendered as a link');
		assert.equal(list.hidden, true);
		textarea.value = '';
		await textarea.emit('input');
		assert.equal(list.hidden, true);
	} finally {
		respond = null;
	}
});

test('2160: Enter still asks — the question leaves as POST /api/kaito, the list collapses, and the button says「Ask AI」', async () => {
	respond = (url, init) => servingIndex(SEARCH_ROWS)(url)
		?? (url.includes('/api/kaito') ? { ok: true, status: 200, json: async () => GROUNDED } : undefined);
	try {
		const from = requests.length;
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-search-index': '/search-index.json' });
		await openBubble(root);
		await drain();
		const form = root.querySelector('.dc-inbox-form');
		const textarea = composeBox(root);
		const button = form.querySelector('button');
		assert.equal(button.textContent, 'Ask AI', 'with the index live the button no longer says what Enter does');
		textarea.value = 'caf';
		await textarea.emit('input');
		assert.equal(resultList(root).hidden, false);
		await form.emit('submit');
		await drain();
		const kaito = requests.slice(from).filter((r) => String(r.url).includes('/api/kaito'));
		assert.equal(kaito.length, 1, 'Enter did not ask');
		assert.equal(JSON.parse(kaito[0].init.body).query, 'caf');
		assert.equal(resultList(root).hidden, true, 'the list stayed up over the answer');
		assert.equal(button.textContent, 'Ask AI', 'the label reverted after the send');
	} finally {
		respond = null;
	}
});

test('2160: on the compose view (no KAITO) the button says「Send to a person」once the index is live', async () => {
	respond = servingIndex(SEARCH_ROWS);
	try {
		const { root } = await mountFresh({ 'data-search-index': '/search-index.json' });
		await openBubble(root);
		await drain();
		assert.equal(root.querySelector('.dc-inbox-form').querySelector('button').textContent, 'Send to a person');
	} finally {
		respond = null;
	}
});

test('2160: an index that lands AFTER Enter does not float the asked query back — the list waits for the next edit', async () => {
	const index = deferred();
	const ask = deferred();
	respond = (url) => (String(url).endsWith('/search-index.json')
		? index.promise.then(() => ({ ok: true, status: 200, json: async () => SEARCH_ROWS }))
		: url.includes('/api/kaito') ? ask.promise.then(() => ({ ok: true, status: 200, json: async () => GROUNDED })) : undefined);
	try {
		const from = requests.length;
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-search-index': '/search-index.json' });
		await openBubble(root);
		await drain();
		assert.equal(indexRequests(from).length, 1, 'the index read was not in flight');
		const form = root.querySelector('.dc-inbox-form');
		const textarea = composeBox(root);
		textarea.value = 'caf';
		await textarea.emit('input');
		const submitted = form.emit('submit'); // the ask hangs on `ask` — not awaited yet
		await drain();
		assert.equal(requests.slice(from).filter((r) => String(r.url).includes('/api/kaito')).length, 1, 'Enter did not ask');
		index.release();
		await drain();
		assert.equal(searchBox(root).hidden, false, 'control: the late index did not turn search on');
		assert.equal(resultList(root).hidden, true, 'the late index floated the asked query\'s results back during the ask');
		assert.equal(resultList(root).innerHTML, '');
		ask.release();
		await submitted;
		await drain();
		assert.equal(textarea.value, '', 'control: the ask did not succeed');
		assert.equal(resultList(root).hidden, true, 'the list came back after the answer');
		textarea.value = 'caf';
		await textarea.emit('input');
		assert.equal(resultList(root).hidden, false, 'an edit after the ask did not re-arm the list');
		assert.match(resultList(root).innerHTML, /diary\/cafe/);
	} finally {
		respond = null;
	}
});

/**
 * 🩸 codex r2 on tile#180: a successful send empties the textarea by assignment — no `input`
 * event — so an edit made while the ask was pending left its results over an empty composer.
 */
test('2160: an edit made while the ask is pending does not outlive the answer — the cleared box hides the list', async () => {
	const ask = deferred();
	respond = (url) => servingIndex(SEARCH_ROWS)(url)
		?? (url.includes('/api/kaito') ? ask.promise.then(() => ({ ok: true, status: 200, json: async () => GROUNDED })) : undefined);
	try {
		const { root } = await mountFresh({ 'data-kaito': '1', 'data-search-index': '/search-index.json' });
		await openBubble(root);
		await drain();
		const form = root.querySelector('.dc-inbox-form');
		const textarea = composeBox(root);
		textarea.value = 'caf';
		await textarea.emit('input');
		const submitted = form.emit('submit'); // the ask hangs on `ask`
		await drain();
		assert.equal(resultList(root).hidden, true, 'control: Enter did not collapse the list');
		textarea.value = 'cafe';
		await textarea.emit('input');
		assert.equal(resultList(root).hidden, false, 'control: an edit during the ask did not reopen the list');
		assert.match(resultList(root).innerHTML, /diary\/cafe/);
		ask.release();
		await submitted;
		await drain();
		assert.equal(textarea.value, '', 'control: the ask did not succeed (the draft was not cleared)');
		assert.equal(resultList(root).hidden, true, 'the edit\'s results stayed up over the emptied composer');
		assert.equal(resultList(root).innerHTML, '');
	} finally {
		respond = null;
	}
});

test('2160: an explicit data-send-label wins over「Ask AI」/「Send to a person」— on open, when the index lands, and after a send', async () => {
	const index = deferred();
	respond = (url) => (String(url).endsWith('/search-index.json')
		? index.promise.then(() => ({ ok: true, status: 200, json: async () => SEARCH_ROWS }))
		: url.includes('/api/kaito') ? { ok: true, status: 200, json: async () => GROUNDED }
		: url.includes('/api/inbox') && !url.includes('/api/inbox/session') ? { ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'c-2160-label' }) }
		: undefined);
	try {
		for (const [view, attrs] of [['ask', { 'data-kaito': '1' }], ['compose', {}]]) {
			const { root } = await mountFresh({ ...attrs, 'data-send-label': 'Ask the archive', 'data-search-index': '/search-index.json' });
			await openBubble(root);
			await drain();
			const form = root.querySelector('.dc-inbox-form');
			const button = form.querySelector('button');
			assert.match(root.innerHTML, /<button type="submit">Ask the archive<\/button>/, `${view}: open`);
			index.release();
			await drain();
			assert.equal(searchBox(root).hidden, false, `${view}: control — the index did not turn search on`);
			assert.equal(button.textContent, 'Ask the archive', `${view}: the index landing overwrote the owner's label`);
			const textarea = composeBox(root);
			textarea.value = 'caf';
			await textarea.emit('input');
			await form.emit('submit');
			await drain();
			const now = root.querySelector('.dc-inbox-form').querySelector('button');
			assert.equal(now.textContent, 'Ask the archive', `${view}: a send overwrote the owner's label`);
		}
	} finally {
		respond = null;
	}
});

// The fallback contract: an index that is `[]`, a 404, or a fetch that fails draws EXACTLY the panel
// a mount without the attribute draws — measured against that pinned digest, not against itself —
// and keeps drawing it after a close and reopen. The stand-in's `remove()` cuts the block out of
// the markup (see `El.remove`), so deleting `box.remove()` turns these red.
for (const [name, route] of [
	['[] (cver and another live site today)', () => ({ ok: true, status: 200, json: async () => [] })],
	['404', () => ({ ok: false, status: 404, json: async () => ({}) })],
	['a rejected fetch', () => Promise.reject(new TypeError('Failed to fetch'))],
]) {
	test(`2160 control: an index that is ${name} draws the no-attribute panel byte for byte, after a reopen too, and leaves the button alone`, async () => {
		respond = (url) => (String(url).endsWith('/search-index.json') ? route() : undefined);
		try {
			const from = requests.length;
			const removedBefore = removed.length;
			const { root } = await mountFresh({ 'data-kaito': '1', 'data-site-name': 'Example Shop', 'data-search-index': '/search-index.json' });
			await openBubble(root);
			await drain();
			assert.equal(indexRequests(from).length, 1, 'control: the index was not read');
			assert.equal(digest(legacy(root.innerHTML)), BEFORE.open.site_kaito, 'the opened panel is not the no-attribute panel');
			assert.equal(removed.length - removedBefore, 1, 'the search block was not removed exactly once');
			const textarea = composeBox(root);
			textarea.value = 'caf';
			await textarea.emit('input');
			assert.notEqual(root.querySelector('.dc-inbox-form').querySelector('button').textContent, 'Ask AI');
			await root.querySelector('.dc-inbox-close').emit('click');
			await drain();
			assert.ok(!isOpen(root), 'control: the panel did not close, so the reopen below is not one');
			await openBubble(root);
			await drain();
			assert.ok(isOpen(root));
			assert.equal(digest(legacy(root.innerHTML)), BEFORE.open.site_kaito, 'the reopened panel is not the no-attribute panel');
			assert.equal(indexRequests(from).length, 1, 'a reopen read the index again');
		} finally {
			respond = null;
		}
	});
}

test('2160 negative control: without data-search-index the panel is byte-identical to before and nothing fetches the index, even after open and typing', async () => {
	const from = requests.length;
	const { root } = await mountFresh({ 'data-kaito': '1', 'data-site-name': 'Example Shop' });
	await openBubble(root);
	await drain();
	assert.equal(digest(legacy(root.innerHTML)), BEFORE.open.site_kaito, 'the opened panel changed for a mount that has no index');
	assert.doesNotMatch(root.innerHTML, /dc-inbox-search|dc-inbox-results|Typing only searches/);
	const textarea = composeBox(root);
	textarea.value = 'caf';
	await textarea.emit('input');
	await drain();
	assert.equal(indexRequests(from).length, 0);
});

// reef#2357: exercise the response body through the mounted compose form, not only a mapper.
async function failedCompose(status, body, locale = 'en') {
	const previousLang = document.documentElement.getAttribute('lang');
	document.documentElement.setAttribute('lang', locale);
	respond = (url, init) => url.endsWith('/api/inbox') && init.method === 'POST'
		? { ok: false, status, json: async () => body } : undefined;
	let el;
	try {
		const mounted = await mountFresh();
		el = mounted.el;
		const { root } = mounted;
		await openBubble(root);
		const form = root.querySelector('.dc-inbox-form');
		const textarea = composeBox(root);
		const button = form.querySelector('button');
		const errors = [];
		form.parentNode = { insertBefore(node, before) {
			assert.equal(before, form);
			errors.push(node);
		} };
		textarea.value = '  Please keep my draft.  ';
		await form.emit('submit');
		assert.equal(errors.length, 1, 'the failed send must show one error');
		assert.equal(errors[0].className, 'dc-inbox-error');
		assert.equal(textarea.value, '  Please keep my draft.  ');
		assert.equal(button.disabled, false, 'keep the send button available');
		assert.equal(button.textContent, coral.COPY[locale].send, 'keep the ordinary send label');
		return errors[0].textContent;
	} finally {
		if (el) coral.unmount(el);
		respond = null;
		document.documentElement.setAttribute('lang', previousLang);
	}
}

test('reef#2357: compose 507 inbox_storage_full names the full inbox without retry wording', async () => {
	const shown = await failedCompose(507, { ok: false, reason: 'inbox_storage_full' });
	assert.equal(shown, "This site's inbox is full and can't take new messages right now.");
	assert.doesNotMatch(shown, /try again|retry/i);
});

test('reef#2357: compose 500 keeps the existing retry error, even with the storage-full reason', async () => {
	assert.equal(await failedCompose(500, { ok: false, reason: 'inbox_storage_full' }),
		"That didn't go through. Please try again.");
});


test('reef#2357: every bubble locale renders the storage-full copy; shared locales match the form', async () => {
	const { inboxFormCopy } = await import('../../sitetile/inbox-form-copy.js');
	for (const [locale, copy] of Object.entries(coral.COPY)) {
		const shown = await failedCompose(507, { ok: false, reason: 'inbox_storage_full' }, locale);
		assert.equal(shown, copy.errorInboxStorageFull, locale);
		assert.ok(shown?.length > 0, `${locale}: missing storage-full copy`);
		assert.notEqual(shown, copy.error, locale);
		if (['en', 'ja', 'ko', 'zh-tw', 'zh-cn'].includes(locale)) {
			assert.equal(shown, inboxFormCopy(locale).errorInboxStorageFull, `${locale}: form parity`);
		} else {
			assert.notEqual(shown, coral.COPY.en.errorInboxStorageFull, `${locale}: untranslated copy`);
		}
	}
});

test('reef#2357: unrelated and missing reasons retain the existing status mapping', async () => {
	for (const body of [null, {}, { reason: 'other_reason' }]) {
		assert.equal(await failedCompose(507, body), coral.COPY.en.error);
	}
	for (const status of [0, 400, 403, 429, 503]) {
		assert.equal(await failedCompose(status, { reason: 'inbox_storage_full' }),
			status === 429 ? coral.COPY.en.rate : coral.COPY.en.error);
	}
});


test('reef#2357: both handoff paths use the response reason and preserve the 500 mapping', async () => {
	for (const kind of ['grounded', 'refused']) {
		for (const status of [507, 500]) {
			respond = (url, init) => {
				if (url.endsWith('/api/kaito')) return { ok: true, status: 200, json: async () => ({
					kind, text: 'An answer', source_url: 'https://example.test/source'
				}) };
				if (url.endsWith('/api/inbox') && init.method === 'POST') return {
					ok: false, status, json: async () => ({ ok: false, reason: 'inbox_storage_full' })
				};
			};
			let el;
			try {
				const mounted = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
				el = mounted.el;
				const { root } = mounted;
				await openBubble(root);
				composeBox(root).value = 'Please ask a person';
				await root.querySelector('.dc-inbox-form').emit('submit');
				const toHuman = root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman');
				await toHuman.emit('click');
				if (kind === 'refused') {
					const handoff = root.querySelector('.dc-inbox-handoff');
					handoff.querySelector('textarea').value = 'Please ask a person';
					await handoff.emit('submit');
					assert.equal(handoff.querySelector('button[type="submit"]').disabled, false);
				}
				await settle(); // the grounded-answer click starts its async escalation
				const errors = root.querySelector('.dc-inbox-panel').children.filter((n) => n.className === 'dc-inbox-error');
				assert.equal(errors.length, 1, `${kind} / ${status}`);
				assert.equal(errors[0].textContent, status === 507
					? "This site's inbox is full and can't take new messages right now."
					: "That didn't go through. Please try again.", `${kind} / ${status}`);
			} finally {
				if (el) coral.unmount(el);
				respond = null;
			}
		}
	}
});

// ── reef#422: the guidance funnel, observed from the outside ────────────────────────────────
//
// funnel.test.mjs pins `createFunnel`'s arithmetic. What is measured HERE is the wiring, against
// the real `mount()`: which request leaves at which moment of a real visit — mount, ask, follow the
// citation to a new page, reload it, ask again, press for a person, leave — and that a visit which
// never uses the bubble sends none at all.

const funnelPosts = (from) => requests.slice(from).filter((r) => new URL(r.url).pathname === '/api/inbox/funnel');
const funnelBodies = (from) => funnelPosts(from).map((r) => JSON.parse(r.init.body));
/** A claimed site whose KAITO cites a passage on ANOTHER page, and whose Inbox takes a message. */
const funnelSite = (url, init) => {
	const path = new URL(url).pathname;
	if (path === '/api/kaito') {
		return { ok: true, status: 200, json: async () => ({ kind: 'grounded', text: AI_ANSWER, source_url: 'https://example.test/faq#shipping' }) };
	}
	if (path === '/api/inbox' && init.method === 'POST') {
		return { ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'conv-422' }) };
	}
	return undefined;
};

test('reef#422: one funnel beacon per stage through the real mount(), under one journey that is not the session id', async () => {
	const href = location.href;
	const id = `f422-${++seq}`;
	const mounted = [];
	const from = requests.length;
	beacons.length = 0;
	beaconResult = true;
	respond = funnelSite;
	try {
		// The landing page. A mount with no journey in this browser sends nothing.
		location.href = 'https://example.test/';
		const first = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		mounted.push(first);
		await mount(first);
		await drain();
		assert.deepEqual(funnelPosts(from), [], 'a mount with no journey sent a funnel event');

		// Ask; KAITO cites /faq#shipping — `guided`, once, the moment the citation is drawn.
		const root = panelOf(first);
		await openBubble(root);
		composeBox(root).value = 'do you ship to Japan?';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await drain();
		assert.deepEqual(funnelBodies(from).map((b) => b.stage), ['guided']);

		// The visitor follows the citation: a new document, a new mount — `arrived`, once.
		location.href = 'https://example.test/faq#shipping';
		const second = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		mounted.push(second);
		await mount(second);
		await drain();
		assert.deepEqual(funnelBodies(from).map((b) => b.stage), ['guided', 'arrived']);

		// A reload of the same page is not a second arrival.
		const reload = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		mounted.push(reload);
		await mount(reload);
		await drain();
		assert.equal(funnelPosts(from).length, 2, 'a reload counted as a second arrival');

		// Asked again on the cited page: `followed_up` at the press, then the new citation guides.
		const root2 = panelOf(second);
		await openBubble(root2);
		composeBox(root2).value = 'and to Korea?';
		await root2.querySelector('.dc-inbox-form').emit('submit');
		await drain();
		assert.deepEqual(funnelBodies(from).map((b) => b.stage), ['guided', 'arrived', 'followed_up', 'guided']);
		// The second citation is the page the visitor is on, so no mount will see it: the click is it.
		await root2.querySelector('.dc-inbox-log').querySelector('.dc-inbox-src').emit('click');
		assert.deepEqual(funnelBodies(from).map((b) => b.stage), ['guided', 'arrived', 'followed_up', 'guided', 'arrived']);

		// Pressed for a person: `handed_off`, once the message reached one.
		await root2.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		await drain();
		const bodies = funnelBodies(from);
		assert.deepEqual(bodies.map((b) => b.stage), ['guided', 'arrived', 'followed_up', 'guided', 'arrived', 'handed_off']);

		// 🔴 THE SHAPE, per stage, exactly as the receiver takes it.
		for (const [i, body] of bodies.entries()) {
			const keys = body.stage === 'guided'
				? ['kind', 'id', 'journey', 'stage', 'page', 'cited_page', 'section', 'locale']
				: ['kind', 'id', 'journey', 'stage', 'page', 'section', 'locale'];
			assert.deepEqual(Object.keys(body), keys, `event ${i} (${body.stage})`);
			assert.deepEqual([body.kind, body.id, body.locale], ['site', id, ''], `event ${i}`);
		}
		assert.deepEqual(bodies[0], {
			kind: 'site', id, journey: bodies[0].journey, stage: 'guided',
			page: '/', cited_page: '/faq', section: 'shipping', locale: ''
		});
		assert.deepEqual([bodies[1].page, bodies[1].section], ['/faq', 'shipping']);
		assert.deepEqual([bodies[5].page, bodies[5].section], ['/faq', 'none']);
		// Transport: a keepalive JSON fetch, never a beacon (the funnel is not in `beacons`).
		for (const r of funnelPosts(from)) {
			assert.equal(r.init.method, 'POST');
			assert.equal(r.init.keepalive, true);
			assert.deepEqual(r.init.headers, { 'content-type': 'application/json' });
		}

		// One journey, in the server's namespace…
		assert.equal(new Set(bodies.map((b) => b.journey)).size, 1, 'the journey changed mid-visit');
		const journey = bodies[0].journey;
		assert.match(journey, /^f_[0-9a-f]{16}$/);
		// …and never the question log's session id, which the escalation just sent.
		const sessionPosts = requests.slice(from).filter((r) => r.init.method === 'POST' && new URL(r.url).pathname === '/api/inbox/session');
		const sessionIds = [...sessionPosts.map((r) => JSON.parse(r.init.body).session_id), ...beacons.map((b) => JSON.parse(b.body).session_id)];
		assert.ok(sessionIds.length > 0, 'no session id left — the comparison below would be empty');
		for (const sid of sessionIds) {
			assert.notEqual(sid, journey, 'the journey IS the session id');
			assert.notEqual(sid.slice(0, 2).toLowerCase(), 'f_', 'a session id is in the funnel namespace');
		}
		// No funnel body carries the machine's answer or the visitor's words.
		for (const r of funnelPosts(from)) {
			assert.equal(r.init.body.includes(AI_ANSWER), false);
			assert.equal(r.init.body.includes('Japan'), false);
			assert.equal(r.init.body.includes('Korea'), false);
		}
	} finally {
		location.href = href;
		respond = null;
		for (const el of mounted) coral.unmount(el);
	}
});

test('reef#422: a visit that never uses the bubble sends no funnel event (the control)', async () => {
	const from = requests.length;
	beacons.length = 0;
	const { el } = await mountFresh({ 'data-kaito': '1' });
	await drain();
	firePagehide();
	await drain();
	assert.deepEqual(funnelPosts(from), [], 'a page view nobody asked anything on sent a funnel event');
	assert.equal(storage.has(`reef-inbox:funnel:site:${el.attrs['data-id']}`), false, 'an unused bubble wrote a journey');
	coral.unmount(el);
});

test('reef#422: data-ai-log="0" turns the funnel off with the log — a cited answer sends no event', async () => {
	const from = requests.length;
	respond = funnelSite;
	try {
		const { el, root } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
		await openBubble(root);
		composeBox(root).value = 'do you ship to Japan?';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await drain();
		// The ruler can read something: the question did go, and it was answered with a citation.
		assert.ok(requests.slice(from).some((r) => new URL(r.url).pathname === '/api/kaito'));
		assert.match(root.querySelector('.dc-inbox-log').innerHTML, /dc-inbox-src/);
		assert.deepEqual(funnelPosts(from), []);
		assert.equal(storage.has(`reef-inbox:funnel:site:${el.attrs['data-id']}`), false);
		coral.unmount(el);
	} finally {
		respond = null;
	}
});

// tile#193 review P2: a cited page the visitor returns to from the back/forward cache is not a new
// document — no module runs and `mount()` does not run again — so the only signal that the visitor
// is on it is a `pageshow` with `persisted: true`. The guidance is written here by the real
// `createFunnel`, the way another document of the same journey would have written it.
test('tile#193: a cited page restored from the back/forward cache records exactly one arrival', async () => {
	const href = location.href;
	const id = `f193-${++seq}`;
	const guideFromElsewhere = () => coral.createFunnel({
		tenant: `site:${id}`, kind: 'site', id, storage: window.localStorage, send: () => {}
	}).guided('/', 'https://example.test/faq#shipping', '');
	const before = new Set(windowListeners.get('pageshow') ?? []);
	const mine = () => (windowListeners.get('pageshow') ?? []).filter((fn) => !before.has(fn));
	const pageshow = (persisted) => { for (const fn of mine()) fn({ persisted }); };
	const els = [];
	try {
		// The visitor first opened /faq (no journey yet: the mount sends nothing)…
		location.href = 'https://example.test/faq';
		const el = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		els.push(el);
		await mount(el);
		await drain();
		const from = requests.length;
		assert.equal(mine().length, 1, 'no pageshow listener on a bubble with the funnel on');
		// …went to `/`, asked, and was cited /faq#shipping; then pressed Back.
		guideFromElsewhere();
		// An ordinary (non-persisted) pageshow is the first load's own, and the mount handled it.
		pageshow(false);
		assert.equal(funnelPosts(from).length, 0, 'a non-persisted pageshow sent an arrival');
		pageshow(true);
		const bodies = funnelBodies(from);
		assert.equal(bodies.length, 1, `restored cited page sent no arrival: ${bodies.length} !== 1`);
		assert.deepEqual([bodies[0].stage, bodies[0].page, bodies[0].section], ['arrived', '/faq', 'shipping']);
		// Once per guidance: a second restore with no new guidance sends nothing.
		pageshow(true);
		assert.equal(funnelPosts(from).length, 1, 'a second restore counted a second arrival');

		// A normal load that already recorded the arrival is not double-counted by a later restore.
		guideFromElsewhere();
		const reload = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		els.push(reload);
		await mount(reload);
		await drain();
		assert.equal(funnelPosts(from).length, 2, 'the normal load did not record its arrival');
		pageshow(true);
		assert.equal(funnelPosts(from).length, 2, 'a restore after a recorded arrival counted it again');

		// Unmount takes the listener with it.
		for (const e of els) coral.unmount(e);
		assert.equal(mine().length, 0, 'unmount left a pageshow listener behind');
	} finally {
		location.href = href;
		for (const e of els) coral.unmount(e);
	}
});

test('tile#193: data-ai-log="0" installs no pageshow listener', async () => {
	const before = (windowListeners.get('pageshow') ?? []).length;
	const { el } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
	assert.equal((windowListeners.get('pageshow') ?? []).length, before);
	coral.unmount(el);
});

// ── reef#2790: the DOCKED path, in node (review of tile#233, finding 9) ────────────────────────────
// Every test above runs the fallback: this file's `document` has no `body`, so `dockJoin` returns null
// and the host goes into the container as before. This one gives the document a body for one mount,
// so the path every real page takes — the host in `dc-dock[name="right"]`, `data-docked`, the open
// announce and the close on another item's announce, `--_dc-below`, the bubble as the close control,
// and retiring when the container has left the document — is pinned without a browser too.
test('reef#2790 docked: the host joins the right dock, keeps the digests, and the bubble closes what it opened', async () => {
	class DEl extends El {
		constructor(attrs) {
			super(attrs);
			this.style = { props: {}, setProperty(k, v) { this.props[k] = String(v); }, removeProperty(k) { delete this.props[k]; } };
			this.connected = undefined;
		}
		get ownerDocument() { return document; }
		get isConnected() { return this.connected; }
		attachShadow(init) {
			if (this.shadowRoot) throw new Error('NotSupportedError: shadow root already attached');
			this.shadowRoot = new DEl();
			this.shadowRoot.mode = init.mode;
			return this.shadowRoot;
		}
		append(...kids) { for (const k of kids) this.appendChild(k); }
		insertBefore(child, ref) {
			const at = ref ? this.children.indexOf(ref) : -1;
			if (at < 0) this.children.push(child); else this.children.splice(at, 0, child);
			child.parentNode = this;
			return child;
		}
	}
	const events = new EventTarget();
	const body = new DEl();
	const saved = { ...document };
	Object.assign(document, {
		body,
		createElement: () => new DEl(),
		querySelector: (sel) => {
			const m = /^dc-dock\[name="([^"]+)"\]$/.exec(sel);
			return m ? body.children.find((c) => c.getAttribute('name') === m[1]) || null : null;
		},
		addEventListener: (t, f) => events.addEventListener(t, f),
		removeEventListener: (t, f) => events.removeEventListener(t, f),
		dispatchEvent: (e) => events.dispatchEvent(e)
	});
	const announced = [];
	const record = (e) => announced.push(e.detail);
	events.addEventListener('dc-dock:open', record);
	try {
		const el = new DEl({ 'data-kind': 'site', 'data-id': 'docked-1', 'data-kaito': '1', 'data-site-name': 'Example Shop' });
		const before = listenerCount();
		await mount(el);
		await settle();
		const dock = body.children.find((c) => c.getAttribute('name') === 'right');
		assert.ok(dock, 'no dc-dock[name="right"] in <body>');
		assert.equal(el.children.length, 0, 'the host went into the container, not the dock');
		assert.equal(dock.children.length, 1);
		const host = dock.children[0];
		assert.equal(host.getAttribute('data-docked'), 'right');
		assert.equal(host.dockAnchor, el, 'the container is not the host\'s place in the order (contract ①)');
		assert.ok(dock.shadowRoot, 'the dock was not given its look');
		const root = panelIn(host);
		assert.equal(digest(legacy(root.innerHTML)), BEFORE.closed, 'the docked closed bubble differs from the old one');
		await openBubble(root);
		await settle();
		assert.equal(digest(legacy(root.innerHTML)), BEFORE.open.site_kaito, 'the docked open panel differs from the old one');
		assert.equal(host.style.props['--_dc-below'], '0', 'the room for the items below was not set on open');
		assert.deepEqual(announced, [host], 'opening did not announce itself on document (contract ②)');
		// Open, the bubble is the panel's close control: × and "Close <what it closes>" (cold review N2).
		// The panel's own × is named the same, with the same icon — one close rule (round 5); it shows only
		// from More, which is CSS (dock.smoke.mjs arm 18 measures it in a browser).
		assert.match(root.innerHTML, /<button type="button" class="dc-inbox-open" aria-label="Close Message us" aria-expanded="true" aria-controls="dc-inbox-panel"><svg class="dc-inbox-icon" [^>]*><path[^>]* d="M6 6l12 12M18 6 6 18"\/><\/svg><\/button>$/);
		assert.ok(root.innerHTML.includes(`<button type="button" class="dc-inbox-close" aria-label="Close Message us">${PANEL_X_ICON}</button>`), 'the panel\'s own × is not named like the bubble');
		// Another item opening closes this panel.
		document.dispatchEvent(new CustomEvent('dc-dock:open', { detail: new DEl() }));
		assert.ok(isClosedBubble(root) && !isOpen(root), 'another item\'s announce left the panel open');
		assert.match(root.innerHTML, /aria-label="Message us" aria-expanded="false"/);
		// The container leaves the document; the dock's watcher takes the host out (contract ③ — a
		// browser's job, done by hand here); the next way in finds it and undoes the mount.
		el.connected = false;
		host.connected = false;
		host.remove();
		dispatch('reef-inbox:open');
		await settle();
		assert.ok(!isOpen(root), 'a retired bubble opened a panel nobody can see');
		// Every listener the mount added is gone; what stays is the dock's own `resize` (its reserve), which
		// belongs to the dock and outlives any one item in it.
		assert.equal(listenerCount(), before + 1, 'a retired mount kept its window listeners');
		assert.equal((windowListeners.get('resize') ?? []).length >= 1, true);
		assert.equal(coral.unmount(el), false, 'the retired mount was not undone');
	} finally {
		events.removeEventListener('dc-dock:open', record);
		for (const k of Object.keys(document)) if (!(k in saved)) delete document[k];
		Object.assign(document, saved);
	}
	// And the fallback is back for whatever runs next: a mount without a body goes into its container.
	const { el } = await mountFresh();
	assert.equal(el.children.length, 1);
});

// tile#187: a 404 `not_claimed` is as terminal as a full inbox. The bubble says the form coral's
// own sentence for the page's language (no "try again"), and the send-to-a-person button that
// failed on a terminal refusal goes away instead of inviting a press that cannot succeed.
test('tile#187: every bubble locale renders the form coral\'s errorNotClaimed for a 404 not_claimed', async () => {
	const { inboxFormCopy } = await import('../../sitetile/inbox-form-copy.js');
	const locales = Object.keys(coral.COPY);
	assert.equal(locales.length, 9, 'the bubble ships nine locales');
	for (const locale of locales) {
		const shown = await failedCompose(404, { ok: false, reason: 'not_claimed' }, locale);
		assert.equal(shown, inboxFormCopy(locale).errorNotClaimed, `${locale}: the form's sentence`);
		assert.equal(shown, coral.COPY[locale].errorNotClaimed, `${locale}: the bubble's own table`);
		assert.notEqual(shown, coral.COPY[locale].error, `${locale}: still the retry sentence`);
		assert.notEqual(shown, coral.COPY[locale].rate, `${locale}: the rate-limit sentence`);
	}
});

test('tile#187: 429 and 507 keep their sentences; not_claimed only counts with a 404', async () => {
	const en = coral.COPY.en;
	assert.equal(await failedCompose(429, { ok: false, reason: 'rate_limited' }), en.rate);
	assert.equal(await failedCompose(429, { ok: false, reason: 'not_claimed' }), en.rate);
	assert.equal(await failedCompose(507, { ok: false, reason: 'inbox_storage_full' }), en.errorInboxStorageFull);
	assert.equal(await failedCompose(507, { ok: false, reason: 'not_claimed' }), en.error);
	for (const status of [0, 400, 403, 500, 503]) {
		assert.equal(await failedCompose(status, { ok: false, reason: 'not_claimed' }), en.error, String(status));
	}
});

test('tile#187: a plain 404 without the not_claimed code keeps the existing retry sentence', async () => {
	for (const body of [null, {}, { ok: false }, { ok: false, reason: 'other_reason' }, { ok: false, reason: 'inbox_storage_full' }]) {
		assert.equal(await failedCompose(404, body), coral.COPY.en.error, JSON.stringify(body));
	}
});

/** The grounded answer's "Ask a person instead" press (the `escalate` path) against one inbox answer. */
async function failedEscalation(status, body) {
	respond = (url, init) => {
		if (url.endsWith('/api/kaito')) return { ok: true, status: 200, json: async () => ({
			kind: 'grounded', text: 'An answer', source_url: 'https://example.test/source'
		}) };
		if (url.endsWith('/api/inbox') && init.method === 'POST') return { ok: false, status, json: async () => body };
	};
	let el;
	try {
		const mounted = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
		el = mounted.el;
		const { root } = mounted;
		await openBubble(root);
		composeBox(root).value = 'Please ask a person';
		await root.querySelector('.dc-inbox-form').emit('submit');
		const toHuman = root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman');
		const before = removed.length;
		await toHuman.emit('click');
		await settle();
		const errors = root.querySelector('.dc-inbox-panel').children.filter((n) => n.className === 'dc-inbox-error');
		assert.equal(errors.length, 1, `${status}: one error`);
		return { toHuman, error: errors[0].textContent, gone: removed.slice(before).includes(toHuman) };
	} finally {
		if (el) coral.unmount(el);
		respond = null;
	}
}

test('tile#187: after a terminal refusal the send-to-a-person button is removed, not relabelled for a retry', async () => {
	for (const [status, reason, sentence] of [
		[404, 'not_claimed', coral.COPY.en.errorNotClaimed],
		[507, 'inbox_storage_full', coral.COPY.en.errorInboxStorageFull]
	]) {
		const r = await failedEscalation(status, { ok: false, reason });
		assert.equal(r.error, sentence, `${status} ${reason}`);
		assert.equal(r.gone, true, `${status} ${reason}: the button is still on screen`);
	}
});

test('tile#187: a refusal a retry can fix keeps the send-to-a-person button, enabled and relabelled as before', async () => {
	for (const [status, body, sentence] of [
		[500, { ok: false }, coral.COPY.en.error],
		[429, { ok: false, reason: 'rate_limited' }, coral.COPY.en.rate],
		[404, { ok: false }, coral.COPY.en.error],
		[0, null, coral.COPY.en.error]
	]) {
		const r = await failedEscalation(status, body);
		assert.equal(r.error, sentence, String(status));
		assert.equal(r.gone, false, `${status}: the button was removed`);
		assert.equal(r.toHuman.disabled, false, `${status}: the button stayed disabled`);
		assert.equal(r.toHuman.textContent, coral.COPY.en.toHumanAfterRefusal, String(status));
	}
});

// ── tile#84: a send still in the air when the panel is unmounted ─────────────────────────────
//
// 🩸 THE ORPHAN POLLER. A visitor presses Send (or "to a person", or the hand-off form's Send),
// `send()` is awaiting, the SPA navigates and calls `unmount(el)` — and THEN the 200 arrives. The
// answer's continuation used to run in full against a panel nobody can see: it stored the handle,
// re-rendered the detached root, and `renderMessages()` started `setInterval(refresh, POLL_MS)`,
// which nothing was ever going to clear again. The B9 test above mounts and unmounts synchronously,
// so no answer is ever in the air when it unmounts, and it could not see this.
//
// What is measured, per path: after the unmount, the late 200 starts no interval, sends no request
// and changes not one byte of the panel's (detached) markup, attributes, labels or text. The answer
// itself is held by the test and released only after the unmount returns.
//
// 🔴 r2: ONE STORAGE WRITE IS REQUIRED, NOT FORBIDDEN. r1 asserted that storage did not change at
// all, which pinned the regression the review found: the server had ACCEPTED the message, and the
// conversation id it answered with is this browser's only way back to it. So storage must now change
// in exactly one key, the tenant's handle, and that key must name the accepted conversation.

/** Everything a render could have changed under `node`: markup, attributes, labels, children. */
function domDigest(node, seen = new Set()) {
	if (!node || typeof node !== 'object' || seen.has(node)) return null;
	seen.add(node);
	return {
		html: node.html, attrs: { ...node.attrs }, text: node.textContent, disabled: node.disabled, value: node.value,
		children: (node.children || []).map((c) => domDigest(c, seen)),
		shadow: domDigest(node.shadowRoot, seen),
		nodes: [...(node.nodes ? node.nodes.entries() : [])].map(([k, v]) => [k, domDigest(v, seen)])
	};
}

/** The keys whose value differs from `before` (added, changed or removed), with their new value. */
function storageChanges(before) {
	const out = {};
	for (const k of new Set([...before.keys(), ...storage.keys()])) {
		if (before.get(k) !== storage.get(k)) out[k] = storage.has(k) ? storage.get(k) : null;
	}
	return out;
}

/** The handle `saveHandle` wrote under `key`, parsed, or null. */
const storedHandle = (key) => (storage.has(key) ? JSON.parse(storage.get(key)) : null);

/** The handle key of a mount made by `mountFresh` (kind `site`, its own `data-id`). */
const handleKeyOf = (el) => `reef-inbox:site:${el.getAttribute('data-id')}`;

/**
 * Mount a KAITO-less or KAITO site with an Inbox, drive `start(root)` up to the moment the POST to
 * /api/inbox is in the air, unmount, then let a 200 land. Returns what changed after the unmount.
 */
async function lateAnswerAfterUnmount(attrs, start) {
	let release;
	const held = new Promise((r) => { release = r; });
	let posted = false;
	respond = (url, init) => {
		if (url.endsWith('/api/kaito')) return { ok: true, status: 200, json: async () => ({ kind: 'refused', text: 'no record' }) };
		if (url.endsWith('/api/inbox') && init.method === 'POST') {
			posted = true;
			return held.then(() => ({ ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'late-conv', reply_within_hours: 4 }) }));
		}
		if (url.includes('/api/inbox/conversation') || (init.headers && init.headers['x-inbox-conversation'])) {
			return { ok: true, status: 200, json: async () => ({ ok: true, messages: [{ from: 'visitor', text: 'late' }], status: 'open' }) };
		}
		return undefined;
	};
	try {
		const { el, root } = await mountFresh({ 'data-ai-log': '0', ...attrs });
		await openBubble(root);
		await start(root);
		for (let i = 0; i < 5 && !posted; i++) await settle();
		assert.ok(posted, 'the send never reached the network — this arm measures nothing');
		const host = el.children[0];
		assert.equal(coral.unmount(el), true);
		const pollers = timers.size;
		const reqs = requests.length;
		const before = new Map(storage);
		const dom = JSON.stringify(domDigest(host));
		release();
		for (let i = 0; i < 10; i++) await settle();
		return {
			pollers: timers.size - pollers,
			requests: requests.slice(reqs).map((r) => `${r.init.method || 'GET'} ${new URL(r.url).pathname}`),
			storageChanges: storageChanges(before),
			handleKey: handleKeyOf(el),
			domChanged: JSON.stringify(domDigest(host)) !== dom
		};
	} finally {
		respond = null;
	}
}

for (const [name, attrs, start] of [
	['the compose box (no KAITO)', {}, async (root) => {
		composeBox(root).value = 'hello, is anyone there?';
		// Not awaited: the submit handler awaits the very answer this test is holding.
		void root.querySelector('.dc-inbox-form').emit('submit');
	}],
	['"to a person" after a refusal (the hand-off form)', { 'data-kaito': '1' }, async (root) => {
		composeBox(root).value = 'do you ship abroad?';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		const form = root.querySelector('.dc-inbox-handoff');
		form.querySelector('textarea').value = 'do you ship abroad?';
		void form.emit('submit');
	}]
]) {
	test(`tile#84: ${name} — a 200 that lands after unmount starts no poller, leaves the DOM alone, and keeps the accepted handle`, async () => {
		const r = await lateAnswerAfterUnmount(attrs, start);
		assert.equal(r.pollers, 0, `${r.pollers} interval(s) started on an unmounted panel`);
		assert.deepEqual(r.requests, [], 'the unmounted panel kept talking to the network');
		assert.deepEqual(Object.keys(r.storageChanges), [r.handleKey], 'the handle, and only the handle, is written after unmount');
		assert.equal(storedHandle(r.handleKey).conv, 'late-conv', 'the handle names the conversation the server accepted');
		assert.equal(storedHandle(r.handleKey).mode, 'human');
		assert.equal(r.domChanged, false, 'the late answer rewrote the unmounted panel');
	});
}

test('tile#84: the quiet "still want a person?" press (escalate) — a late 200 after unmount keeps only the handle', async () => {
	let release;
	const held = new Promise((r) => { release = r; });
	let posted = false;
	respond = (url, init) => {
		if (url.endsWith('/api/kaito')) return { ok: true, status: 200, json: async () => ({ kind: 'grounded', text: 'An answer', source_url: 'https://example.test/source' }) };
		if (url.endsWith('/api/inbox') && init.method === 'POST') {
			posted = true;
			return held.then(() => ({ ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'late-esc', reply_within_hours: 4 }) }));
		}
		return undefined;
	};
	try {
		const { el, root } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
		await openBubble(root);
		composeBox(root).value = 'Please ask a person';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		for (let i = 0; i < 5 && !posted; i++) await settle();
		assert.ok(posted, 'the escalation never reached the network — this test measures nothing');
		const host = el.children[0];
		assert.equal(coral.unmount(el), true);
		const pollers = timers.size, reqs = requests.length;
		const before = new Map(storage);
		const dom = JSON.stringify(domDigest(host));
		release();
		for (let i = 0; i < 10; i++) await settle();
		assert.equal(timers.size - pollers, 0, 'an interval started on an unmounted panel');
		assert.deepEqual(requests.slice(reqs).map((r) => r.url), [], 'the unmounted panel kept talking to the network');
		const key = handleKeyOf(el);
		assert.deepEqual(Object.keys(storageChanges(before)), [key], 'the handle, and only the handle, is written after unmount');
		const h = storedHandle(key);
		assert.deepEqual([h.conv, h.hasEmail, h.mode], ['late-esc', false, 'human']);
		assert.equal(JSON.stringify(domDigest(host)), dom, 'the late answer rewrote the unmounted panel');
	} finally {
		respond = null;
	}
});

// ── tile#84 r2: the review's two inbox probes, kept as tests ──────────────────────────────────

test('tile#84 r2 (review probe 1): a first message accepted after unmount is still reachable from the next mount', async () => {
	// A first-time visitor (no handle, no email) sends; the SPA unmounts the bubble; THEN the server
	// accepts the message. r1 dropped the answer whole, so the next mount had no handle, could not
	// show the message or the owner's reply, and a second Send opened a second conversation.
	let release;
	const held = new Promise((r) => { release = r; });
	let posted = false;
	respond = (url, init) => {
		if (url.endsWith('/api/inbox') && init.method === 'POST') {
			posted = true;
			return held.then(() => ({ ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'accepted-first', reply_within_hours: 4 }) }));
		}
		if (init.headers && init.headers['x-inbox-conversation']) {
			return { ok: true, status: 200, json: async () => ({ ok: true, messages: [{ from: 'visitor', text: 'accepted message' }], status: 'open' }) };
		}
		return undefined;
	};
	try {
		const { el, root } = await mountFresh({ 'data-ai-log': '0' });
		const key = handleKeyOf(el);
		assert.equal(storage.has(key), false, 'a first-time visitor: no handle yet');
		await openBubble(root);
		composeBox(root).value = 'accepted message';
		void root.querySelector('.dc-inbox-form').emit('submit');
		for (let i = 0; i < 5 && !posted; i++) await settle();
		assert.ok(posted, 'the send never reached the network; this test measures nothing');
		coral.unmount(el);
		release();
		for (let i = 0; i < 10; i++) await settle();
		assert.equal(storedHandle(key)?.conv, 'accepted-first', 'the accepted conversation must be this browser\'s handle');

		// The next route mounts the bubble again for the same tenant: it must find the thread.
		const from = requests.length;
		const again = await mountFresh({ 'data-ai-log': '0', 'data-id': el.getAttribute('data-id') });
		await openBubble(again.root);
		for (let i = 0; i < 5; i++) await settle();
		assert.ok(transcriptConvs(from).includes('accepted-first'), 'the remounted bubble never asked for the accepted thread');
		coral.unmount(again.el);
	} finally {
		respond = null;
	}
});

test('tile#84 r2 (review probe 2): unmount during the hand-off\'s transcript read leaves the detached form alone', async () => {
	// The hand-off send succeeds, the panel re-renders and awaits `refresh()`; the SPA unmounts
	// during that read. r1 then returned `true`, so `bindCompose` cleared and focused a textarea
	// that is no longer on the page.
	let release;
	const held = new Promise((r) => { release = r; });
	let reading = false;
	respond = (url, init) => {
		if (url.endsWith('/api/kaito')) return { ok: true, status: 200, json: async () => ({ kind: 'refused', text: 'no record' }) };
		if (url.endsWith('/api/inbox') && init.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'handoff-ok', reply_within_hours: 4 }) };
		if (init.headers && init.headers['x-inbox-conversation']) { reading = true; return held; }
		return undefined;
	};
	try {
		const { el, root } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' });
		await openBubble(root);
		composeBox(root).value = 'question';
		await root.querySelector('.dc-inbox-form').emit('submit');
		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		const form = root.querySelector('.dc-inbox-handoff');
		const ta = form.querySelector('textarea');
		ta.value = 'question';
		const sending = form.emit('submit');
		for (let i = 0; i < 10 && !reading; i++) await settle();
		assert.ok(reading, 'the transcript read never started; this test measures nothing');
		coral.unmount(el);
		focused = null;
		release({ ok: true, status: 200, json: async () => ({ ok: true, messages: [], status: 'open' }) });
		await sending;
		assert.equal(ta.value, 'question', 'the detached hand-off textarea was cleared');
		assert.notEqual(focused, ta, 'the detached hand-off textarea was focused');
		assert.equal(ta.getAttribute('aria-busy'), 'true', 'the detached form was reset as if it were still on the page');
		assert.equal(storedHandle(handleKeyOf(el))?.conv, 'handoff-ok', 'the accepted hand-off keeps its handle');
	} finally {
		respond = null;
	}
});

test('tile#84 r2: a late answer does not overwrite a handle a newer mount wrote after the send left', async () => {
	// How "newer" is decided: the handle key's bytes when the send left, compared with its bytes when
	// the answer lands. Here a second mount of the same tenant sends and is answered while the first
	// mount's answer is still in the air; the first answer must not take the handle back.
	let releaseOld;
	const heldOld = new Promise((r) => { releaseOld = r; });
	let posts = 0;
	respond = (url, init) => {
		if (url.endsWith('/api/inbox') && init.method === 'POST') {
			posts++;
			if (posts === 1) return heldOld.then(() => ({ ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'older', reply_within_hours: 4 }) }));
			return { ok: true, status: 200, json: async () => ({ ok: true, conversation_id: 'newer', reply_within_hours: 4 }) };
		}
		if (init.headers && init.headers['x-inbox-conversation']) return { ok: true, status: 200, json: async () => ({ ok: true, messages: [], status: 'open' }) };
		return undefined;
	};
	try {
		const first = await mountFresh({ 'data-ai-log': '0' });
		const key = handleKeyOf(first.el);
		await openBubble(first.root);
		composeBox(first.root).value = 'first';
		void first.root.querySelector('.dc-inbox-form').emit('submit');
		for (let i = 0; i < 5 && posts < 1; i++) await settle();
		coral.unmount(first.el);

		const second = await mountFresh({ 'data-ai-log': '0', 'data-id': first.el.getAttribute('data-id') });
		await openBubble(second.root);
		composeBox(second.root).value = 'second';
		await second.root.querySelector('.dc-inbox-form').emit('submit');
		for (let i = 0; i < 5; i++) await settle();
		assert.equal(storedHandle(key)?.conv, 'newer', 'the newer mount stored its own conversation');

		releaseOld();
		for (let i = 0; i < 10; i++) await settle();
		assert.equal(storedHandle(key)?.conv, 'newer', 'the late answer overwrote the newer mount\'s handle');
		coral.unmount(second.el);
	} finally {
		respond = null;
	}
});

// ── reef#3802: the KAITO question names the session the beacon sends ───────────────────────
//
// compose.test.mjs pins `session()` against the log itself. What is measured HERE is the wiring,
// against the real `mount()`: the bytes `POST /api/kaito` carries, compared with the bytes the
// beacon carries — and every other request of the visit, which must carry neither.

const kaitoBodies = (from) => requests.slice(from)
	.filter((r) => new URL(r.url).pathname === '/api/kaito')
	.map((r) => JSON.parse(r.init.body));
/** The pagehide handlers registered since `before` — this test's mounts, never an earlier test's. */
const hidersSince = (before) => (windowListeners.get('pagehide') ?? []).filter((fn) => !before.has(fn));
async function askIn(root, text) {
	composeBox(root).value = text;
	await root.querySelector('.dc-inbox-form').emit('submit');
	await drain();
}

test('reef#3802: every KAITO question carries the session id the beacon sends — one id across questions and pages', async () => {
	const href = location.href;
	const id = `s3802-${++seq}`;
	const mounted = [];
	const from = requests.length;
	const before = new Set(windowListeners.get('pagehide') ?? []);
	beacons.length = 0;
	beaconResult = true;
	respond = answering(GROUNDED);
	try {
		location.href = 'https://example.test/';
		const first = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		mounted.push(first);
		await mount(first);
		await drain();
		await openBubble(panelOf(first));
		await askIn(panelOf(first), 'do you ship to Japan?');
		await askIn(panelOf(first), 'and to Korea?');
		// The next page: a new document and a new mount, the same session.
		location.href = 'https://example.test/faq';
		const second = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
		mounted.push(second);
		await mount(second);
		await drain();
		await openBubble(panelOf(second));
		await askIn(panelOf(second), 'how long does it take?');
		for (const fn of hidersSince(before)) fn({});
		await drain();

		const bodies = kaitoBodies(from);
		assert.equal(bodies.length, 3, 'not one POST /api/kaito per question');
		for (const body of bodies) {
			// The old shape, in the old order, and one key after it — a server that ignores unknown
			// keys reads exactly what it read before.
			assert.deepEqual(Object.keys(body), ['kind', 'id', 'query', 'locale', 'session_id']);
		}
		const sids = [...new Set(bodies.map((b) => b.session_id))];
		assert.equal(sids.length, 1, `the session id changed between questions: ${sids}`);
		const [sid] = sids;
		assert.equal(typeof sid, 'string');
		assert.ok(sid.length > 0 && sid.length <= 64, sid);
		// 🔴 THE SAME VALUE THE BEACON SENDS, measured on the beacon's own bytes.
		assert.ok(beacons.length > 0, 'no beacon left — the comparison below would be empty');
		for (const b of beacons) assert.equal(JSON.parse(b.body).session_id, sid);
		assert.deepEqual(JSON.parse(beacons.at(-1).body).questions.map((q) => q.text),
			['do you ship to Japan?', 'and to Korea?', 'how long does it take?']);
		// And the one id this browser holds — no second key, no second id.
		assert.equal(JSON.parse(storage.get(`reef-inbox:ai:site:${id}`)).sid, sid);
		assert.deepEqual([...storage.keys()].filter((k) => k.endsWith(`:site:${id}`)).sort(),
			[`reef-inbox:ai:site:${id}`, `reef-inbox:claim:site:${id}`, `reef-inbox:funnel:site:${id}`]);
	} finally {
		location.href = href;
		respond = null;
		for (const el of mounted) coral.unmount(el);
	}
});

test('reef#3802: the session id goes to /api/kaito and /api/inbox/session, and to no other request', async () => {
	const from = requests.length;
	const before = new Set(windowListeners.get('pagehide') ?? []);
	beacons.length = 0;
	beaconResult = true;
	// A cited answer on another page (so the funnel runs) and an Inbox that takes the hand-off.
	respond = funnelSite;
	let el;
	try {
		({ el } = await mountFresh({ 'data-kaito': '1' }));
		await drain();
		const root = panelOf(el);
		await openBubble(root);
		await askIn(root, 'do you ship to Japan?');
		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		await drain();
		for (const fn of hidersSince(before)) fn({});
		await drain();

		const sent = requests.slice(from);
		const sids = new Set([
			...kaitoBodies(from).map((b) => b.session_id),
			...sent.filter((r) => r.init.method === 'POST' && new URL(r.url).pathname === '/api/inbox/session')
				.map((r) => JSON.parse(r.init.body).session_id),
			...beacons.map((b) => JSON.parse(b.body).session_id)
		]);
		assert.ok(sids.size > 0 && [...sids].every((s) => typeof s === 'string' && s), 'no session id to look for');
		const paths = sent.map((r) => `${r.init.method || 'GET'} ${new URL(r.url).pathname}`);
		// The ruler can read something: the hand-off, the funnel and the transcript all left.
		for (const p of ['POST /api/inbox', 'POST /api/inbox/funnel', 'GET /api/inbox']) assert.ok(paths.includes(p), `${p} never left: ${paths}`);
		const carriers = new Set(['POST /api/kaito', 'POST /api/inbox/session']);
		for (const [i, r] of sent.entries()) {
			if (carriers.has(paths[i])) continue;
			const bytes = `${r.url} ${JSON.stringify(r.init.headers ?? {})} ${r.init.body ?? ''}`;
			for (const sid of sids) assert.equal(bytes.includes(sid), false, `${paths[i]} carries the session id`);
		}
		// The same question of what this browser holds beside the log: the funnel's journey and the
		// conversation handle are their own keys, and neither names the session.
		const id = el.attrs['data-id'];
		for (const [k, v] of storage) {
			if (!k.endsWith(`:site:${id}`) || k === `reef-inbox:ai:site:${id}`) continue;
			for (const sid of sids) assert.equal(String(v).includes(sid), false, `${k} holds the session id`);
		}
	} finally {
		respond = null;
		if (el) coral.unmount(el);
	}
});

test('reef#3802: data-ai-log="0" — no log, so the question carries no session id and none is minted', async () => {
	const from = requests.length;
	respond = answering(GROUNDED);
	let el;
	try {
		({ el } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' }));
		await drain();
		const root = panelOf(el);
		await openBubble(root);
		await askIn(root, 'do you ship to Japan?');
		const bodies = kaitoBodies(from);
		assert.equal(bodies.length, 1, 'the question never left — the key check below would be empty');
		assert.deepEqual(Object.keys(bodies[0]), ['kind', 'id', 'query', 'locale']);
		assert.equal(storage.has(`reef-inbox:ai:site:${el.attrs['data-id']}`), false);
	} finally {
		respond = null;
		if (el) coral.unmount(el);
	}
});

// reef#3802 P2-1, through the real mount(): ask, leave (the pagehide beacon carries the question
// and no handle), then press for a person without asking again. The press must still tell the
// server which conversation this session became, or deleting that conversation misses the row.
const sessionPostsSince = (from) => requests.slice(from)
	.filter((r) => r.init.method === 'POST' && new URL(r.url).pathname === '/api/inbox/session')
	.map((r) => JSON.parse(r.init.body));
const handOffSite = (url, init) => {
	if (new URL(url).pathname === '/api/inbox/session' && init.method === 'POST') {
		return { ok: true, status: 200, json: async () => ({ ok: true, stored: true }) };
	}
	return funnelSite(url, init);
};

test('reef#3802: a hand-off after the pagehide beacon, with no new question, still sends the handle', async () => {
	const from = requests.length;
	const before = new Set(windowListeners.get('pagehide') ?? []);
	beacons.length = 0;
	beaconResult = true;
	respond = handOffSite;
	let el;
	try {
		({ el } = await mountFresh({ 'data-kaito': '1' }));
		await drain();
		const root = panelOf(el);
		await openBubble(root);
		await askIn(root, 'do you ship to Japan?');
		for (const fn of hidersSince(before)) fn({});
		await drain();
		assert.equal(beacons.length, 1, 'the pagehide beacon never left — this would not be the case');
		const left = JSON.parse(beacons[0].body);
		assert.equal('handle' in left, false);

		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		await drain();
		const linked = sessionPostsSince(from);
		assert.equal(linked.length, 1, 'the hand-off sent no session body, so the row stays unlinked');
		assert.equal(linked[0].handle, 'conv-422');
		assert.equal(linked[0].session_id, left.session_id);
		assert.deepEqual(linked[0].questions.map((q) => q.text), ['do you ship to Japan?']);
	} finally {
		respond = null;
		if (el) coral.unmount(el);
	}
});

test('reef#3802: data-ai-log="0" — the same hand-off sends no session body at all', async () => {
	const from = requests.length;
	const before = new Set(windowListeners.get('pagehide') ?? []);
	beacons.length = 0;
	respond = handOffSite;
	let el;
	try {
		({ el } = await mountFresh({ 'data-kaito': '1', 'data-ai-log': '0' }));
		await drain();
		const root = panelOf(el);
		await openBubble(root);
		await askIn(root, 'do you ship to Japan?');
		for (const fn of hidersSince(before)) fn({});
		await drain();
		await root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		await drain();
		const paths = requests.slice(from).map((r) => `${r.init.method || 'GET'} ${new URL(r.url).pathname}`);
		assert.ok(paths.includes('POST /api/inbox'), `the hand-off never happened: ${paths}`);
		assert.deepEqual(sessionPostsSince(from), []);
		assert.deepEqual(beacons, []);
	} finally {
		respond = null;
		if (el) coral.unmount(el);
	}
});

// ── after unmount(el) the question log writes nothing and sends nothing ────────────────────
//
// A host that switches the visitor's account removes the stored log and then takes the bubble off.
// An answer still in the air at that moment must not put the previous visitor's questions back.

const A_WORDS = 'my order for alice@example.com has not arrived';
const A_MORE = 'and the second parcel for alice@example.com';
const B_WORDS = 'do you ship to Japan?';
const logKeyOf = (id) => `reef-inbox:ai:site:${id}`;
const storedQuestions = (id) => (storage.has(logKeyOf(id))
	? JSON.parse(storage.get(logKeyOf(id))).questions.map((q) => q.text) : []);
/** Every session body that left since `from`, by beacon or by fetch. */
const sessionBytes = (from) => [
	...beacons.map((b) => b.body),
	...requests.slice(from)
		.filter((r) => r.init.method === 'POST' && new URL(r.url).pathname === '/api/inbox/session')
		.map((r) => r.init.body)
];

/**
 * A site with an Inbox where one kind of answer can be held: `claim` (the log's probe), `session`
 * (the session send) or nothing. Only the first such request is held.
 */
function holdingSite(which) {
	let release;
	const held = new Promise((r) => { release = r; });
	const site = { release, holding: false };
	const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
	site.route = (url, init) => {
		const path = new URL(url).pathname;
		const posted = init.method === 'POST';
		const kindOf = path === '/api/inbox/session' ? (posted ? 'session' : 'claim') : '';
		if (kindOf === which && !site.holding) {
			site.holding = true;
			return held;
		}
		// A cited answer, so「still want a person?」hands off at once, with no form.
		if (path === '/api/kaito') return reply(GROUNDED);
		if (path === '/api/inbox' && posted) return reply({ ok: true, conversation_id: 'conv-late', reply_within_hours: 4 });
		if (kindOf === 'session') return reply({ ok: true, stored: true });
		if (kindOf === 'claim') return reply({ ok: true, claimed: true });
		if (path === '/api/inbox') return reply({ ok: true, messages: [], status: 'open' });
		return undefined;
	};
	site.reply = reply;
	return site;
}

/** One visitor's bubble on tenant `id`, past the mount's gate on a remembered yes, panel open. */
async function visitorOn(id) {
	storage.set(`reef-inbox:claim:site:${id}`, JSON.stringify({ claim: true, at: Date.now() }));
	const el = new El({ 'data-kind': 'site', 'data-id': id, 'data-kaito': '1' });
	await mount(el);
	await drain();
	const root = panelOf(el);
	// A thread left by an earlier visit opens on the conversation; these tests want the ask box.
	await openBubble(root);
	return { el, root };
}

/** Runs `body` with the site's router, and takes every bubble it mounted off afterwards. */
async function withSite(site, body) {
	const mounted = [];
	const id = `late-${++seq}`;
	respond = site.route;
	beacons.length = 0;
	beaconResult = true;
	try {
		await body({
			id,
			from: requests.length,
			visit: async () => {
				const before = new Set(windowListeners.get('pagehide') ?? []);
				const v = await visitorOn(id);
				const hiders = hidersSince(before);
				v.leavePage = async () => { for (const fn of hiders) fn({}); await drain(); };
				mounted.push(v.el);
				return v;
			}
		});
	} finally {
		respond = null;
		beaconResult = true;
		for (const el of mounted) coral.unmount(el);
	}
}

test('unmount: a claim answer that lands after an account change restores none of the removed questions', async () => {
	const site = holdingSite('claim');
	await withSite(site, async ({ id, from, visit }) => {
		const a = await visit();
		await askIn(a.root, A_WORDS);
		assert.ok(site.holding, 'the claim probe was never held; this test measures nothing');
		assert.deepEqual(storedQuestions(id), [A_WORDS]);

		storage.delete(logKeyOf(id));
		coral.unmount(a.el);
		const b = await visit();
		site.release(site.reply({ ok: true, claimed: true }));
		await drain();
		assert.deepEqual(storedQuestions(id), [], 'the late answer put the removed questions back');

		await askIn(b.root, B_WORDS);
		await b.leavePage();
		const sent = sessionBytes(from);
		assert.ok(sent.some((s) => s.includes(B_WORDS)), 'the next visitor sent nothing — the check below would be empty');
		assert.equal(sent.some((s) => s.includes('alice@example.com')), false, 'the next page sent the removed questions');
	});
});

test('unmount: a send refused after an account change restores none of the removed questions', async () => {
	const site = holdingSite('session');
	await withSite(site, async ({ id, from, visit }) => {
		const a = await visit();
		await askIn(a.root, A_WORDS);
		// The beacon is refused, so the body goes by fetch — the path whose answer can be waited for.
		beaconResult = false;
		await a.leavePage();
		assert.ok(site.holding, 'the send was never held; this test measures nothing');
		beaconResult = true;

		storage.delete(logKeyOf(id));
		coral.unmount(a.el);
		site.release(site.reply({}, false));
		await drain();
		assert.equal(storage.has(logKeyOf(id)), false, 'the refusal wrote the removed log back');

		const released = requests.length;
		beacons.length = 0;
		const b = await visit();
		await askIn(b.root, B_WORDS);
		await b.leavePage();
		const sent = sessionBytes(released);
		assert.ok(sent.some((s) => s.includes(B_WORDS)), 'the next visitor sent nothing — the check below would be empty');
		assert.equal(sent.some((s) => s.includes('alice@example.com')), false, 'the next page sent the removed questions');
	});
});

test('unmount: a hand-off send answered after an account change writes nothing over the next visitor', async () => {
	const site = holdingSite('session');
	await withSite(site, async ({ id, visit }) => {
		const a = await visit();
		await askIn(a.root, A_WORDS);
		await a.root.querySelector('.dc-inbox-log').querySelector('.dc-inbox-tohuman').emit('click');
		await drain();
		assert.ok(site.holding, 'the hand-off send was never held; this test measures nothing');
		// A second question during that round trip: the answer then has a row it did not carry.
		await a.root.querySelector('.dc-inbox-second').emit('click');
		await askIn(a.root, A_MORE);
		assert.deepEqual(storedQuestions(id), [A_WORDS, A_MORE]);

		storage.delete(logKeyOf(id));
		storage.delete(`reef-inbox:site:${id}`);
		coral.unmount(a.el);
		const released = requests.length;
		beacons.length = 0;
		const b = await visit();
		await askIn(b.root, B_WORDS);
		const bLog = storage.get(logKeyOf(id));
		assert.ok(bLog.includes(B_WORDS));

		site.release(site.reply({ ok: true, stored: true }));
		await drain();
		assert.equal(storage.get(logKeyOf(id)), bLog, 'the late answer wrote over the next visitor\'s log');
		await b.leavePage();
		const sent = sessionBytes(released);
		assert.ok(sent.some((s) => s.includes(B_WORDS)), 'the next visitor sent nothing — the check below would be empty');
		assert.equal(sent.some((s) => s.includes('alice@example.com')), false, 'the next page sent the removed questions');
	});
});

test('unmount: with no account change the unsent questions stay, and the next mount sends them', async () => {
	await withSite(holdingSite(''), async ({ id, from, visit }) => {
		const a = await visit();
		await askIn(a.root, A_WORDS);
		coral.unmount(a.el);
		assert.deepEqual(sessionBytes(from), [], 'taking the bubble off sent something');
		assert.deepEqual(storedQuestions(id), [A_WORDS], 'taking the bubble off lost the unsent question');

		const next = await visit();
		await next.leavePage();
		const sent = sessionBytes(from);
		assert.equal(sent.length, 1);
		assert.deepEqual(JSON.parse(sent[0]).questions.map((q) => q.text), [A_WORDS]);
	});
});

test('unmount: a question asked before the claim answered is kept, and sent once a later mount knows it', async () => {
	const site = holdingSite('claim');
	await withSite(site, async ({ id, from, visit }) => {
		const a = await visit();
		await askIn(a.root, A_WORDS);
		assert.ok(site.holding, 'the claim probe was never held; this test measures nothing');
		coral.unmount(a.el);
		const kept = storage.get(logKeyOf(id));
		site.release(site.reply({ ok: true, claimed: true }));
		await drain();
		assert.equal(storage.get(logKeyOf(id)), kept, 'the log wrote after the bubble was taken off');

		const next = await visit();
		await next.leavePage();
		assert.deepEqual(sessionBytes(from), [], 'sent before the claim was known');
		await askIn(next.root, A_MORE);
		await next.leavePage();
		const sent = sessionBytes(from);
		assert.equal(sent.length, 1);
		assert.deepEqual(JSON.parse(sent[0]).questions.map((q) => q.text), [A_WORDS, A_MORE]);
	});
});

test('close(): a closed question log writes nothing, sends nothing and asks nothing, whatever is called', async () => {
	const cells = new Map();
	let writes = 0;
	let sends = 0;
	let asks = 0;
	const log = coral.createAiLog({
		tenant: 'site:closed',
		kind: 'site',
		id: 'closed',
		storage: {
			getItem: (k) => cells.get(k) ?? null,
			setItem: (k, v) => { writes++; cells.set(k, v); }
		},
		newId: () => 'sid-closed',
		send: () => { sends++; return true; },
		probeClaim: async () => { asks++; return true; }
	});
	log.question(A_WORDS, '/', null, '');
	await settle();
	await settle();
	assert.equal(asks, 1);
	const kept = [...cells];
	const before = writes;

	log.close();
	log.page('/faq');
	log.session();
	log.question(A_MORE, '/', null, '');
	assert.equal(log.flush(), null);
	assert.equal(await log.escalated('conv-late'), null);
	await settle();
	assert.deepEqual({ writes: writes - before, sends, asks }, { writes: 0, sends: 0, asks: 1 });
	assert.deepEqual([...cells], kept, 'close() or a later call changed what was stored');
});

test('close(): a log closed before the claim was ever asked does not ask it', async () => {
	let asks = 0;
	const log = coral.createAiLog({
		tenant: 'site:closed-unasked',
		kind: 'site',
		id: 'closed-unasked',
		storage: null,
		newId: () => 'sid-unasked',
		send: () => true,
		probeClaim: async () => { asks++; return true; }
	});
	log.close();
	log.question(A_WORDS, '/', null, '');
	await settle();
	await settle();
	assert.equal(asks, 0);
});
