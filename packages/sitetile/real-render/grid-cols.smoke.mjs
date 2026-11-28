#!/usr/bin/env node
// grid `cols=N` — how many columns a grid actually lays out, measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/grid-cols.smoke.mjs --tile <checkout>
//
// 🩸 `cols=` reached the page only as `data-cols`, and the stylesheet answered it for exactly one
// value: `data-cols="2"` widened the minimum track to 22rem. Every grid was otherwise
// `repeat(auto-fit, minmax(16rem, 1fr))`, so the column count came from the viewport and never from
// the author. Measured at 1280 wide: `cols=3` with six cells laid out 4 + 2, `cols=2` laid out 3 + 1
// — one column more than asked, both. The README promises `cols=N`, collapsing on small screens.
//
// The assertion is the visible outcome: the number of distinct card left edges in the first row,
// against `min(N, what fits)`, where "what fits" is the same auto-fit count the stylesheet's track
// minimum gives (16rem; 22rem for cols=2). A grid with no `cols=` is the control: it keeps the
// auto-fit count it always had. Lives beside the real-render matrix (same needs: a built site,
// Playwright, installed renderer deps) and runs from the same gated block in scripts/test.sh.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const ti = argv.indexOf('--tile');
const TILE = path.resolve(ti >= 0 ? argv[ti + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-grid-cols');
const DIST = path.join(FIX, 'dist');

const cells = (n) => Array.from({ length: n }, (_, i) => `### Cell ${i + 1}\nBody ${i + 1}.`).join('\n\n');
// id → [cols, cell count, extra params]. `cols` null = no `cols=` at all (the control).
const GRIDS = {
  'g-none': [null, 8, ''],
  'g-1': [1, 3, ''],
  'g-2': [2, 4, ''],
  'g-3': [3, 6, 'eyebrow="OUR SERVICES"'],
  'g-3-image': [3, 6, 'cards=image'],
  'g-4': [4, 8, ''],
  'g-6': [6, 12, ''],
  // a site that widens the card gap on `.st-cells` itself, leaving --gd-gap alone: cols=3 must
  // still lay out 3 (a share computed from --gd-gap would leave room for only 2 here)
  'g-3-gap': [3, 6, ''],
};
const page = Object.entries(GRIDS).map(([id, [cols, n, extra]]) =>
  `## ${id}\n%% sitetile: grid${cols ? ` cols=${cols}` : ''}${extra ? ' ' + extra : ''} %%\n${cells(n)}\n`).join('\n')
  + '\n##\n%% sitetile: embed %%\n<style>section.st-grid[id$="-g-3-gap"] .st-cells { gap: 5rem; }</style>\n';

rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Grid cols site\nlang: en-US\n---\n');
writeFileSync(path.join(FIX, 'content/home.md'), `---\nsitetile-page: home\ntitle: Grid cols\nlang: en-US\n---\n\n## Lead\nFirst.\n\n${page}`);
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch();
let failed = null;
const rows = [];
const wrong = [];
try {
  for (const width of [1440, 1280, 1024, 768, 390]) {
    const pg = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    await pg.goto(origin + '/', { waitUntil: 'load' });
    const facts = await pg.evaluate((ids) => ids.map((id) => {
      const sec = [...document.querySelectorAll('section.st-grid')].find((s) => s.querySelector('h2')?.textContent.trim() === id);
      const box = sec.querySelector('.st-cells');
      const cs = getComputedStyle(box);
      const lefts = new Set([...box.children].map((c) => Math.round(c.getBoundingClientRect().left)));
      const top = Math.round(box.children[0].getBoundingClientRect().top);
      const firstRow = [...box.children].filter((c) => Math.round(c.getBoundingClientRect().top) === top).length;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return { id, dataCols: sec.getAttribute('data-cols'), content: box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
        gap: parseFloat(cs.columnGap) || 0, rem, cols: lefts.size, firstRow };
    }), Object.keys(GRIDS));
    for (const f of facts) {
      const [asked] = GRIDS[f.id];
      const minTrack = Math.min(f.content, (asked === 2 ? 22 : 16) * f.rem);
      const fits = Math.max(1, Math.floor((f.content + f.gap) / (minTrack + f.gap) + 1e-6));
      const want = asked ? Math.min(asked, fits) : fits;
      const ok = f.cols === want && f.firstRow === want;
      rows.push(`${ok ? '  ' : '✗ '}${String(width).padStart(4)}  ${f.id.padEnd(9)} data-cols=${JSON.stringify(f.dataCols).padEnd(4)} columns=${f.cols} first-row=${f.firstRow} want=${want}`);
      if (!ok) wrong.push(`${width}px ${f.id}: ${f.cols} columns (first row ${f.firstRow}), want ${want} (asked ${asked ?? 'none'}, ${fits} fit)`);
    }
    await pg.close();
  }
  console.log(rows.join('\n'));
  assert.deepEqual(wrong, [], 'grids laid out a column count other than min(cols, what fits)');
  console.log('grid-cols smoke: ok');
} catch (e) { failed = e; } finally {
  await browser.close(); server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
