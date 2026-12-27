import '../../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const emitter = join(dirname(fileURLToPath(import.meta.url)), 'emit-shop-function.mjs');
const env = { ...process.env };
delete env.INBOX_FORWARD_SITE_KEY;
delete env.SQUARE_SHOP_API_BASE;

function run(argv) {
	const cwd = mkdtempSync(join(tmpdir(), 'emit-argv-'));
	const result = spawnSync(process.execPath, [emitter, ...argv], { cwd, env, encoding: 'utf8' });
	return { ...result, cwd };
}

function emitted(argv) {
	const result = run(argv);
	assert.equal(result.status, 0, result.stderr);
	return result;
}

function config(result) {
	return JSON.parse(readFileSync(join(result.cwd, 'split/site-config.json'), 'utf8'));
}

test('build callers can detect both boolean flags in the emitter source', () => {
	const source = readFileSync(emitter, 'utf8');
	assert.ok(source.includes("process.argv.includes('--slashless-redirects')"));
	assert.ok(source.includes('--inbox-preview-claim'));
});

for (const [flag, key] of [
	['--inbox-preview-claim', 'inboxPreviewBuild'],
	['--slashless-redirects', 'slashlessRedirects'],
]) {
	test(`${flag} as the name stays literal and does not enable the boolean`, () => {
		const result = emitted(['--name', flag, '--out', 'dist/worker.mjs', '--split-out', 'split']);
		assert.equal(config(result).config.siteName, flag);
		assert.equal(Object.hasOwn(config(result).config, key), false);
	});

	test(`${flag} in a flag position still enables the boolean after being a value`, () => {
		const result = emitted(['--name', flag, flag, '--out', 'dist/worker.mjs', '--split-out', 'split']);
		assert.equal(config(result).config.siteName, flag);
		assert.equal(config(result).config[key], key === 'inboxPreviewBuild' ? 'latest' : true);
	});
}

test('--name --out --shops x writes only to the actual output argument', () => {
	const result = emitted(['--name', '--out', '--shops', 'x', '--out', 'dist/worker.mjs']);
	assert.deepEqual(readdirSync(result.cwd), ['dist']);
	assert.ok(readFileSync(join(result.cwd, 'dist/worker.mjs'), 'utf8').includes('"siteName":"--out"'));
});

test('duplicate --out keeps the first value and consumes the second value', () => {
	const result = emitted(['--out', 'dist/first.mjs', '--out', '--inbox-preview-claim', '--split-out', 'split']);
	assert.deepEqual(readdirSync(result.cwd).sort(), ['dist', 'split']);
	assert.deepEqual(readdirSync(join(result.cwd, 'dist')), ['first.mjs']);
	assert.equal(Object.hasOwn(config(result).config, 'inboxPreviewBuild'), false);
});

test('values starting with a dash, including unknown flag spellings, stay literal', () => {
	for (const name of ['-shop', '--unknown', '--', '']) {
		const result = emitted(['--name', name, '--out', '-dist/worker.mjs', '--split-out', 'split']);
		assert.equal(config(result).config.siteName, name);
		assert.ok(readdirSync(join(result.cwd, '-dist')).includes('worker.mjs'));
	}
});

test('split input digests use only parsed flag positions', () => {
	const shops = '[{"shopPath":"/shop"}]';
	const result = emitted(['--name', '--shops', '--shops', shops, '--out', 'dist/worker.mjs', '--split-out', 'split']);
	assert.equal(config(result).inputs.shops, createHash('sha256').update(shops).digest('hex'));
	const absent = emitted(['--name', '--storefronts', '--out', 'dist/worker.mjs', '--split-out', 'split']);
	assert.equal(config(absent).inputs.storefronts, null);
});

for (const [argv, message] of [
	[['--unknown'], 'unknown option "--unknown"'],
	[['unexpected'], 'unknown option "unexpected"'],
	[['--name'], 'missing value for --name'],
	[['--out'], 'missing value for --out'],
	[['--out', 'dist/first.mjs', '--out'], 'missing value for --out'],
	[['--inbox-preview-claim', '--shops'], 'missing value for --shops'],
]) {
	test(`invalid argv fails before writing: ${argv.join(' ')}`, () => {
		const result = run(argv);
		assert.equal(result.status, 2);
		assert.ok(result.stderr.includes('emit-shop-function: ' + message), result.stderr);
		assert.equal(result.stdout, '');
		assert.deepEqual(readdirSync(result.cwd), []);
	});
}

test('normal legacy caller arguments and the accepted RSP compatibility argument keep their bytes', () => {
	const argv = ['--guild', 'site_example', '--name', 'Example Shop', '--shops', '[]', '--site-key', 'example'];
	const plain = emitted(argv);
	const compat = emitted([...argv, '--rsp-api-base', 'https://api.example']);
	assert.ok(compat.stdout === plain.stdout, 'compatibility argument does not change emitted bytes');
	const file = emitted([...argv, '--out', 'dist/worker.mjs']);
	assert.ok(readFileSync(join(file.cwd, 'dist/worker.mjs'), 'utf8') === plain.stdout);
});

test('the RSP compatibility argument consumes a boolean spelling as its value', () => {
	const plain = emitted([]);
	const compat = emitted(['--rsp-api-base', '--inbox-preview-claim']);
	assert.ok(compat.stdout === plain.stdout, 'compatibility value cannot enable a claim');
});
