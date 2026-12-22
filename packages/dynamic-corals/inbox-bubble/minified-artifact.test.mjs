// The registry artifact build.mjs publishes for inbox-bubble is MINIFIED, and minifying it changes
// nothing a host or a visitor can observe.
//   run: node --test packages/dynamic-corals/inbox-bubble/minified-artifact.test.mjs
//
// inbox-bubble is hand-written and self-contained (`bundle: false` in corals.mjs), so the build
// used to copy its source verbatim: about 270 KB of comments, indentation and nine languages of
// copy, downloaded on every page that mounts the bubble. corals.mjs now marks it `minify: true` and
// build.mjs passes the body through esbuild `--minify --charset=utf8` after the deployment defaults
// are substituted and before the stamp and the version trailer are added.
//
// 🔴 What is compared is what the module DOES, not what it looks like. Both the source and the
// built artifact are imported into node, and:
//   - the export names are the same;
//   - every non-function export has the same value;
//   - every COPY entry is identical — strings as strings, functions by what they return for a fixed
//     set of arguments, so a template that lost or reordered a piece of text is caught;
//   - resolveLocale gives the same answer for the same tags.
// The stamp and the trailer are build.mjs's own lines and keep the exact form a downstream vendor
// check reads: the stamp is the first line, the trailer is the last, with an empty line before it.
//
// 🔴 Built into a sandbox under out/ (gitignored; inside the repo because build.mjs stamps with
// `git rev-parse` from its own directory), with --registry pointed into the sandbox and
// CORAL_REGISTRY removed from the child environment, as build-stamp.test.mjs does and for the same
// reason: a test must not be able to publish into a real registry.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORALS_DIR = join(HERE, '..');
const REPO = join(CORALS_DIR, '../..');
const CORAL = 'inbox-bubble';
const SRC = join(HERE, 'inbox-bubble.js');
const { version: VERSION } = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8'));

// esbuild, resolved the way build.mjs resolves it (same candidates, same order). Without one the
// build cannot run at all, so this file SKIPS BY NAME rather than passing.
const ESBUILD = [
	process.env.ESBUILD,
	join(CORALS_DIR, '../sitetile/astro/node_modules/.bin/esbuild'),
	join(CORALS_DIR, '../../node_modules/.bin/esbuild'),
	join(CORALS_DIR, '../../../node_modules/.bin/esbuild'),
].filter(Boolean).find((p) => existsSync(p));
const skip = !ESBUILD && 'SKIPPED — no esbuild (set ESBUILD, or npm ci in packages/sitetile/astro)';

// The source's self-mount tail reads `document` at import time; a stub that is still loading
// makes it register a listener and stop, so node reaches the exports.
globalThis.document ??= { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [] };

const TAGS = ['zh-Hant-TW', 'pt-PT', 'de', 'xx', 'zh', 'ja-JP'];
const ARGS = ['⟨A⟩', '⟨B⟩', '⟨C⟩'];

function flatCopy(COPY) {
	const out = {};
	for (const [loc, table] of Object.entries(COPY)) {
		for (const [k, v] of Object.entries(table)) {
			out[`${loc}.${k}`] = typeof v === 'function' ? `fn:${v(...ARGS)}` : v;
		}
	}
	return out;
}

function valueOf(v) {
	if (v instanceof RegExp) return `regexp:${v}`;
	return JSON.stringify(v);
}

let box;
const BUILD_ENV = { ...process.env, ESBUILD, CORAL_REGISTRY: '' };
delete BUILD_ENV.CORAL_REGISTRY;

function sandboxWith(corals) {
	mkdirSync(join(REPO, 'out'), { recursive: true });
	const dir = mkdtempSync(join(REPO, 'out', 'inbox-bubble-minified-'));
	for (const f of ['build.mjs', 'package.json', 'manifest-schema.mjs', 'normalize-generated-code.mjs']) {
		cpSync(join(CORALS_DIR, f), join(dir, f));
	}
	writeFileSync(join(dir, 'corals.mjs'), readFileSync(join(CORALS_DIR, 'corals.mjs'), 'utf8')
		+ (corals ? `\n${corals}\n` : ''));
	for (const [name, files] of [
		[CORAL, ['inbox-bubble.js', 'manifest.json', 'package.json']],
		['square-shop', ['square-shop.js', 'manifest.json', 'package.json']],
	]) {
		mkdirSync(join(dir, name), { recursive: true });
		for (const f of files) cpSync(join(CORALS_DIR, name, f), join(dir, name, f));
	}
	return dir;
}

function build(dir, name, registry, extra = []) {
	return execFileSync('node', [join(dir, 'build.mjs'), name, '--registry', registry, ...extra],
		{ stdio: 'pipe', env: BUILD_ENV }).toString();
}

after(() => { if (box) rmSync(box, { recursive: true, force: true }); });

let built, src, orig, mod;
test('build.mjs publishes inbox-bubble into the sandbox registry', { skip }, async () => {
	box = sandboxWith();
	const registry = join(box, 'registry');
	build(box, CORAL, registry);
	const artifactPath = join(registry, 'versions', CORAL, VERSION, `${CORAL}.js`);
	assert.ok(existsSync(artifactPath), `build.mjs did not publish into ${registry}`);
	built = readFileSync(artifactPath, 'utf8');
	src = readFileSync(SRC, 'utf8');
	orig = await import(pathToFileURL(SRC).href);
	mod = await import(pathToFileURL(artifactPath).href);
});

test('the built artifact is minified: under 40% of the source bytes', { skip }, () => {
	const srcBytes = Buffer.byteLength(src), builtBytes = Buffer.byteLength(built);
	assert.ok(builtBytes < srcBytes * 0.4, `built ${builtBytes} B vs source ${srcBytes} B`);
});

test('non-ASCII text stays as written (--charset=utf8): no new \\u escapes, the zh-TW copy is verbatim', { skip }, () => {
	const escapes = (t) => (t.match(/\\u[0-9a-fA-F]{4}/g) || []).length;
	assert.ok(escapes(built) <= escapes(src), `source ${escapes(src)} escapes, built ${escapes(built)}`);
	assert.ok(built.includes(orig.COPY['zh-tw'].searchNote));
});

test('the export names are the same as the source', { skip }, () => {
	assert.deepEqual(Object.keys(mod).sort(), Object.keys(orig).sort());
});

test('every non-function export has the same value', { skip }, () => {
	for (const k of Object.keys(orig)) {
		if (typeof orig[k] === 'function' || k === 'COPY') continue;
		assert.equal(valueOf(mod[k]), valueOf(orig[k]), k);
	}
});

test('every COPY entry is identical (strings, and functions by their output)', { skip }, () => {
	const a = flatCopy(orig.COPY), b = flatCopy(mod.COPY);
	assert.ok(Object.keys(a).length > 300, `only ${Object.keys(a).length} COPY entries; the comparison would be thin`);
	assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
	const differing = Object.keys(a).filter((k) => a[k] !== b[k]);
	assert.deepEqual(differing, []);
});

test('resolveLocale gives the same answer for the same tags', { skip }, () => {
	for (const t of TAGS) assert.equal(mod.resolveLocale(t), orig.resolveLocale(t), t);
});

test('the stamp is the first line and the version trailer the last, in the form they have today', { skip }, () => {
	const lines = built.split('\n');
	assert.match(lines[0], new RegExp(`^/\\*! coral ${CORAL}@${VERSION.replace(/\./g, '\\.')} \\+[0-9a-f]{7,} — generated by dynamic-corals/build\\.mjs, do not edit \\*/$`));
	const trailer = `if (typeof window !== 'undefined') (window.__coralVersions=window.__coralVersions||{})['${CORAL}']='${VERSION}';`;
	assert.ok(built.endsWith(`\n\n${trailer}\n`), JSON.stringify(built.slice(-200)));
	assert.equal(lines.filter((l) => l.includes('(window.__coralVersions=')).length, 1);
	assert.equal(lines.filter((l) => l.startsWith('/*! coral ')).length, 1);
});

// 🔴 The order inside build.mjs matters: a `coral-default:` marker is a COMMENT, so minifying before
// the substitution would delete it, and the refusal to publish an unanswered marker would never
// fire. square-shop carries such a marker; marked `minify` in a sandbox copy of corals.mjs, a build
// without --defaults must still refuse, and one with them must still carry the value.
test('a minified coral still has its coral-default markers answered, or refused', { skip }, () => {
	const dir = sandboxWith("CORALS['square-shop'] = { ...CORALS['square-shop'], minify: true };");
	try {
		assert.throws(() => build(dir, 'square-shop', join(dir, 'registry-a')),
			(e) => /unsubstituted/.test(String(e.stderr)));
		const defaults = join(dir, 'defaults.json');
		writeFileSync(defaults, JSON.stringify({ 'square-shop': { apiBase: 'https://api.example' } }));
		build(dir, 'square-shop', join(dir, 'registry-b'), ['--defaults', defaults]);
		const { version } = JSON.parse(readFileSync(join(dir, 'square-shop', 'package.json'), 'utf8'));
		const out = readFileSync(join(dir, 'registry-b', 'versions', 'square-shop', version, 'square-shop.js'), 'utf8');
		assert.ok(out.includes('https://api.example'));
		assert.ok(!out.includes('coral-default:'));
		assert.ok(Buffer.byteLength(out) < Buffer.byteLength(readFileSync(join(CORALS_DIR, 'square-shop', 'square-shop.js'))) * 0.6,
			'square-shop was not minified');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
