import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../build/index.mjs';
import { copyrightLine } from './astro/src/lib/copyright-line.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const at = new Date('2031-06-01T00:00:00Z');

test('{year} is the year of the build, every time it is written', () => {
  assert.equal(copyrightLine('© 2011–{year} Name', at), '© 2011–2031 Name');
  assert.equal(copyrightLine('{year} Name　© {year}', at), '2031 Name　© 2031');
  assert.equal(copyrightLine('{year}', new Date('2031-12-31T23:59:59Z')), '2031');
  assert.equal(copyrightLine('{year}', new Date('2032-01-01T00:00:00Z')), '2032');
});

test('a line without the mark stays as written', () => {
  for (const line of ['STUDIO © 2026', '{Year} { year } {years} $& year', '©　A  B|C', '{year'])
    assert.equal(copyrightLine(line, at), line);
  assert.equal(copyrightLine('  © Name  ', at), '© Name');
  for (const none of [undefined, null, '']) assert.equal(copyrightLine(none, at), '');
});

const skip = !existsSync(join(ENGINE, 'packages/sitetile/astro/node_modules')) && 'no packages/sitetile/astro/node_modules';
test('a built page prints the year in the simple footer, its link and the columned footer', { skip }, async () => {
  const ir = mkdtempSync(join(tmpdir(), 'tile-copyright-year-'));
  const out = join(ir, '..', 'copyright-year-out');
  const page = (rel, extra) => writeFileSync(join(ir, `${rel}.md`), `---\nsitetile-page: ${rel}\ntitle: Example\n${extra}---\n\n## Example\nText.\n`);
  mkdirSync(join(ir, 'ko-kr'));
  writeFileSync(join(ir, '_site.md'), '---\nbrand: Example\nlang: en-US\nlocales: ko-KR\n---\n');
  writeFileSync(join(ir, 'ko-kr/_site.md'), '---\ncopyright: 예시 {year}\n---\n');
  page('home', 'copyright: {year} Example　All rights reserved\n');
  page('linked', 'copyright: © 2011–{year} Example\ncopyright-href: /about/{year}\n');
  page('columns', 'copyright: {year} Example\nfooter-cols: Help: About=/about\n');
  page('plain', 'copyright: Example © 2011 {Year}\n');
  page('ko-kr/home', '');
  const before = new Date().getUTCFullYear();
  const result = await buildSite({ irDir: ir, outDir: out, engineDir: ENGINE, siteUrl: 'https://example.com' });
  assert.equal(result.code, 0, 'fixture build must succeed');
  const year = new Date().getUTCFullYear() === before ? before : '\\d{4}';
  const footer = (path) => readFileSync(join(out, path), 'utf8').match(/<footer\b[\s\S]*?<\/footer>/)[0];
  assert.match(footer('index.html'), new RegExp(`<span class="rf-copy">${year} Example</span><span class="rf-copy">All rights reserved</span>`));
  assert.match(footer('linked/index.html'), new RegExp(`<a class="rf-copy" href="/about/(?:\\{|%7B)year(?:\\}|%7D)"[^>]*>© 2011–${year} Example</a>`));
  assert.match(footer('columns/index.html'), new RegExp(`<p class="rf-foot-copy"> <span>${year} Example</span>`));
  assert.match(footer('plain/index.html'), /<span class="rf-copy">Example © 2011 \{Year\}<\/span>/);
  assert.match(footer('ko-kr/index.html'), new RegExp(`예시 ${year}<`));
});
