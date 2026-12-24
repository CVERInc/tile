import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The open phone menu ends at the bottom of the screen only if it knows where the header ends, and a
// stylesheet cannot read that: a language bar, an announcement or a preview bar may sit above it.
// header-actions.js measures it into `--rf-header-end` on the header. This drives the real island on
// the smallest DOM that lets it run.
//
// 🔴 WHAT THIS IS NOT. No layout: the boxes below are numbers this file writes. That the panel then
// really ends on screen, and which themes leave a row out of reach, is real-render/nav-menu-reach.smoke.mjs's subject (Playwright-gated).

const HERE = dirname(fileURLToPath(import.meta.url));
const ISLAND = join(HERE, 'astro/src/packages/header-actions/header-actions.js');

async function mount({ bars = [44], row = 72, checked = false, rows = [150], css = { position: 'absolute', overflowY: 'auto' } } = {}) {
	const target = () => ({
		listeners: {},
		addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
		fire(type) { for (const fn of this.listeners[type] || []) fn.call(this, { type }); },
	});
	const page = { bars, row, scrolled: 0 };
	const above = bars.map((_, i) => ({ name: `bar ${i}` }));
	const props = {};
	const header = {
		name: 'header',
		style: { setProperty(name, value) { props[name] = value; } },
		getBoundingClientRect: () => ({ bottom: page.bars.reduce((a, b) => a + b, 0) + page.row - page.scrolled }),
	};
	[...above, header].forEach((el, i, all) => { el.previousElementSibling = all[i - 1] || null; });
	const toggle = Object.assign(target(), { checked });
	// 20px rows at the given tops, in a panel that covers the screen and does not scroll.
	const marks = new Set();
	page.rows = rows;
	const menu = {
		scrollTop: 0, scrollHeight: 800, clientHeight: 800, children: [{ name: 'row' }],
		setAttribute: (name) => marks.add(name), removeAttribute: (name) => marks.delete(name),
		getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
		querySelectorAll: () => page.rows.map((top) => ({ getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20, left: 16, right: 60 }) })),
	};
	header.children = [menu, { getBoundingClientRect: () => ({ top: 60, bottom: 90, height: 30, left: 16, right: 90 }) }];
	globalThis.getComputedStyle = () => css;
	const observers = [];
	const window = Object.assign(target(), { innerHeight: 800, innerWidth: 390 });
	window.ResizeObserver = class {
		constructor(fn) { this.fn = fn; this.on = []; observers.push(this); }
		observe(el) { this.on.push(el.name); }
		disconnect() { this.on = []; }
	};
	globalThis.window = window;
	globalThis.document = Object.assign(target(), {
		querySelectorAll: (sel) => (sel === '[data-ha-toggle]' ? [toggle] : []),
		querySelector: (sel) => ({ '.rf-header': header, '.rf-nav': menu })[sel] || null,
		getElementById: (id) => (id === 'rf-nav-toggle' ? toggle : null),
	});
	await import(`${ISLAND}?mount=${Date.now()}-${Math.random()}`);
	return {
		page, window,
		own: () => marks.has('data-nav-own'),
		end: () => props['--rf-header-end'],
		set: (open) => { toggle.checked = open; toggle.fire('change'); },
		escape: () => { for (const fn of document.listeners.keydown) fn({ key: 'Escape', target: null }); return toggle.checked; },
		watched: () => observers.flatMap((o) => o.on),
		resized: () => { for (const o of observers) if (o.on.length) o.fn(); },
	};
}

test('opening the menu measures where the header ends, whatever the bar above it is tall', async () => {
	for (const [bars, end] of [[[], '72px'], [[44], '116px'], [[67.5], '139.5px'], [[44, 56], '172px']]) {
		const m = await mount({ bars });
		assert.equal(m.end(), undefined, 'a closed menu writes nothing');
		m.set(true);
		assert.equal(m.end(), end);
	}
});

test('a bar that is dismissed, or wraps to a second line, while the menu is open is measured again', async () => {
	const m = await mount({ bars: [44, 30] });
	m.set(true);
	assert.deepEqual(m.watched().sort(), ['bar 0', 'bar 1', 'header', 'row'], 'everything above the header is watched, the header, and the rows');
	m.page.bars = [0, 30];
	m.resized();
	assert.equal(m.end(), '102px');
	m.page.bars = [0, 60];
	m.window.fire('resize');
	assert.equal(m.end(), '132px');
	m.page.scrolled = 60;
	m.window.fire('scroll');
	assert.equal(m.end(), '72px');
});

test('a closed menu is not measured, and opening it again watches the page once', async () => {
	const m = await mount();
	m.set(true);
	m.set(false);
	assert.deepEqual(m.watched(), []);
	m.page.bars = [0];
	m.window.fire('resize');
	assert.equal(m.end(), '116px', 'closed: the old value stays');
	m.set(true);
	assert.equal(m.end(), '72px');
	assert.equal(m.watched().length, 3);
	assert.equal(m.escape(), false, 'Escape closes without a change event');
	m.page.bars = [44];
	m.resized();
	assert.equal(m.end(), '72px');
});

test('a menu already open when the script arrives is measured, and a header above the screen is 0', async () => {
	const m = await mount({ checked: true });
	assert.equal(m.end(), '116px');
	m.page.scrolled = 500;
	m.window.fire('scroll');
	assert.equal(m.end(), '0px');
});

test('the menu keeps its own layout only while every row can be brought into view', async () => {
	const m = await mount({ rows: [100, 780] });
	assert.equal(m.own(), false, 'unmarked until it is measured, so without the script the limits stand');
	m.set(true);
	assert.equal(m.own(), true);
	for (const rows of [[-20, 100], [100, 790]]) {
		m.page.rows = rows;
		m.resized();
		assert.equal(m.own(), false, `rows at ${rows}`);
		m.page.rows = [100];
		m.resized();
		assert.equal(m.own(), true);
	}
});

test('a row behind the logo is out of reach only in a panel that lies under the header', async () => {
	for (const [position, own] of [['fixed', false], ['absolute', true]]) {
		const m = await mount({ rows: [70], css: { position, overflowY: 'auto' } });
		m.set(true);
		assert.equal(m.own(), own, position);
	}
});
