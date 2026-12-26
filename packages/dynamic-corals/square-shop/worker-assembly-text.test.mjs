// Baked text stays text: whatever a Site's config or provenance holds, the assembled `_worker.js`
// parses the same way and the config reads back unchanged.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { assembleWorker, embedConfigJson } from './worker-assembly.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const workDir = mkdtempSync(join(tmpdir(), 'worker-assembly-text-'));
const core = readFileSync(join(here, 'product-page-core.js'), 'utf8');
const template = readFileSync(join(here, 'shop-function-template.js'), 'utf8');
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const provenance = { emitterCommit: 'test', apiContract: null };

function parses(source, name) {
	const file = join(workDir, name + '.mjs');
	writeFileSync(file, source);
	return spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' }).status === 0;
}

test('embedConfigJson escapes U+2028 and U+2029 and round-trips', () => {
	const value = { siteName: 'A' + LS + 'B' + PS + 'C' };
	const text = embedConfigJson(value);
	assert.ok(!text.includes(LS) && !text.includes(PS));
	assert.deepEqual(JSON.parse(text), value);
});

test('embedConfigJson is JSON.stringify for configs without those characters', () => {
	const value = { siteName: 'Plain Shop', shops: [{ path: '/shop', label: '$& <b> "q"' }] };
	assert.equal(embedConfigJson(value), JSON.stringify(value));
});

test('a site name with line separators assembles into a worker that parses', () => {
	for (const [i, siteName] of ['Plain Shop', 'A' + LS + 'B', 'A' + PS + 'B'].entries()) {
		const js = assembleWorker({ core, template, provenance, config: { siteName } });
		assert.ok(!js.includes(LS) && !js.includes(PS), 'no raw separator in the output');
		assert.ok(parses(js, 'name-' + i), 'node --check passes for case ' + i);
	}
});

test('provenance text with a line terminator is refused', () => {
	for (const bad of ['a\nb', 'a\rb', 'a' + LS + 'b', 'a' + PS + 'b']) {
		assert.throws(() => assembleWorker({ core, template, provenance: { emitterCommit: bad, apiContract: null }, config: {} }), /line terminator/);
		assert.throws(() => assembleWorker({ core, template, provenance: { emitterCommit: 'x', apiContract: { path: bad, sha256: 'x' } }, config: {} }), /line terminator/);
	}
});

test('the emitter refuses control characters and line separators in --name', () => {
	for (const name of ['A' + LS + 'B', 'A\nB', 'A\u0007B']) {
		const run = spawnSync(process.execPath, [join(here, 'emit-shop-function.mjs'), '--name', name, '--out', join(workDir, 'refused.js')], { encoding: 'utf8' });
		assert.equal(run.status, 2);
		assert.match(run.stderr, /--name must not contain/);
	}
});
