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

async function mount({ bars = [44], row = 72, checked = false, rows = [150], moving = [], border = 0, css = { position: 'absolute', overflowY: 'auto' } } = {}) {
	const target = () => ({
		listeners: {},
		addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
		fire(type) { for (const fn of this.listeners[type] || []) fn.call(this, { type }); },
	});
	const page = { bars, row, scrolled: 0, read: [] }; // `read`: was the menu marked, at each reading of its scroll place
	const above = bars.map((_, i) => ({ name: `bar ${i}` }));
	const props = {};
	const header = {
		name: 'header',
		style: { setProperty(name, value) { props[name] = value; } },
		getBoundingClientRect: () => ({ bottom: page.bars.reduce((a, b) => a + b, 0) + page.row - page.scrolled }),
	};
	// What is moving inside the header (animations and transitions), as the browser lists it.
	const timeline = { name: 'the page clock' };
	page.moving = moving.map(({ at = 0, end = 250, playState = 'running', clock = timeline }) => ({
		playState, timeline: clock, currentTime: at, effect: { getComputedTiming: () => ({ endTime: end }) },
	}));
	header.getAnimations = (options) => (options?.subtree ? page.moving : []);
	[...above, header].forEach((el, i, all) => { el.previousElementSibling = all[i - 1] || null; });
	const toggle = Object.assign(target(), { checked });
	// 20px rows at the given tops, in a panel that covers the screen and does not scroll. `rows` may be a
	// function of the page and of whether the menu is marked to keep its theme's own layout.
	const marks = new Set();
	page.rows = rows;
	const tops = () => (typeof page.rows === 'function' ? page.rows(page, marks.has('data-nav-own')) : page.rows);
	const menu = {
		get scrollTop() { page.read.push(marks.has('data-nav-own')); return 0; },
		scrollHeight: 800, clientHeight: 800, clientTop: border, children: [{ name: 'row' }],
		setAttribute: (name) => marks.add(name), removeAttribute: (name) => marks.delete(name),
		getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
		querySelectorAll: () => tops().map((top) => ({ getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20, left: 16, right: 60 }) })),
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
		timeline,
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

test('a menu that slides in is judged where it comes to rest, and the movement goes on from where it was', async () => {
	// Both movements have to be over before the row is on the screen: the panel's, and the row's own late one.
	const rows = (page) => (page.moving.every((a, i) => a.currentTime === [250, 400][i]) ? [100] : [900]);
	const m = await mount({ rows, moving: [{ at: 0 }, { at: 30, end: 400 }] });
	m.set(true);
	assert.equal(m.own(), true);
	assert.deepEqual(m.page.moving.map((a) => a.currentTime), [0, 30]);
	m.page.rows = () => [900];
	m.resized();
	assert.equal(m.own(), false, 'a row that comes to rest off the screen is still out of reach');
	assert.deepEqual(m.page.moving.map((a) => a.currentTime), [0, 30]);
});

test('an opening menu is marked before its layout is read, also when it had the limits the last time', async () => {
	const m = await mount({ rows: [900] });
	assert.equal(m.own(), true, 'a closed menu is marked');
	m.set(true);
	assert.equal(m.own(), false);
	assert.equal(m.escape(), false, 'closed without a change event, so the mark is still off');
	const before = m.page.read.length;
	m.set(true);
	assert.deepEqual([before === 0, m.page.read[0], m.page.read[before]], [false, true, true]);
});

test('a movement without an end of its own is left alone', async () => {
	const moving = [{ at: 5, end: Infinity }, { at: 6, playState: 'paused' }, { at: 7, clock: { name: 'a scroll' } }];
	let during = null;
	const m = await mount({ moving, rows: (page) => { during = page.moving.map((a) => a.currentTime); return [100]; } });
	m.set(true);
	assert.deepEqual(during, [5, 6, 7]);
});

test('the limits are taken off again when they put more rows out of reach than the theme did', async () => {
	for (const [limited, own] of [[[900, 900], true], [[100, 790], false], [[100, 120], false]]) {
		const m = await mount({ rows: (_, mark) => (mark ? [100, 790] : limited) });
		m.set(true);
		assert.equal(m.own(), own, `rows at ${limited} under the limits`);
	}
});

test("a row under the panel's top border is out of reach: a scroll container clips it there", async () => {
	for (const [border, own] of [[100, true], [140, false]]) {
		const m = await mount({ rows: [100], border });
		m.set(true);
		assert.equal(m.own(), own, `a ${border}px border`);
	}
});

test('a row behind the logo is out of reach only in a panel that lies under the header', async () => {
	for (const [position, own] of [['fixed', false], ['absolute', true]]) {
		const m = await mount({ rows: [70], css: { position, overflowY: 'auto' } });
		m.set(true);
		assert.equal(m.own(), own, position);
	}
});
