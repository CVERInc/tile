// A buyer is addressed as 你, never as the honorific 您, in every runtime file of this package
// (the site worker template and the coral, which carry the zh-TW and zh-CN dictionaries).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const HONORIFIC = '您';

const runtimeFiles = readdirSync(here, { withFileTypes: true })
	.filter((e) => e.isFile() && /\.m?js$/.test(e.name))
	.map((e) => e.name)
	.filter((n) => !/\.test\.mjs$/.test(n) && !/\.smoke\.mjs$/.test(n) && !/\.fixture\.js$/.test(n));

test('the runtime file list is not empty and holds the two dictionary files', () => {
	assert.ok(runtimeFiles.includes('shop-function-template.js'), runtimeFiles.join(','));
	assert.ok(runtimeFiles.includes('square-shop.js'), runtimeFiles.join(','));
});

test('no runtime file addresses a buyer as the honorific', () => {
	for (const name of runtimeFiles) {
		const text = readFileSync(join(here, name), 'utf8');
		const lines = text.split('\n').flatMap((l, i) => (l.includes(HONORIFIC) ? [i + 1] : []));
		assert.deepEqual(lines, [], `${name} still says the honorific on line(s) ${lines.join(',')}`);
	}
});
