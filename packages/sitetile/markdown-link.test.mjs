// A page that has a Markdown version names it in its head, and no other page does.
//   run: node packages/sitetile/markdown-link.test.mjs   (globbed into scripts/test.sh)
//
// One Site built with the agent artifacts on and off, and once more with pages it stores itself. The route map the build writes is the
// one list of pages with a Markdown version; the pages are read as files and compared with it.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ORIGIN = 'https://example.com';
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · markdown-link SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const { htmlFiles } = await import('./astro/noindex-pass.mjs');
  const { routeOfFile } = await import('./astro/agent-list-twins.mjs');
  const work = mkdtempSync(join(tmpdir(), 'markdown-link-'));
  const irDir = join(work, 'ir');
  const page = (title, extra = '') => `---\nsitetile-page: x\ntitle: ${title}\n${extra}---\n\n## ${title}\n%% sitetile: prose %%\n\nA fixture page.\n`;
  const post = (title, n, extra = '') => `---\ntitle: ${title}\ndate: 2026-05-0${n}\ntags: [notes]\n${extra}---\n\nBody of ${title}.\n`;
  for (const [rel, body] of Object.entries({
    '_site.md': '---\ntitle: Example\nlocales: en, zh-TW\npackages: lingo, blog\nblog-tag-routes: true\nblog-page-size: 1\n---\n',
    'home.md': page('Example', 'lang: en\n'),
    'about.md': page('About', 'lang: en\n'),
    'zh-tw/home.md': page('範例', 'lang: zh-TW\n'),
    'posts/open.md': post('Open', 2),
    'posts/closed.md': post('Closed', 1, 'visibility: private\n'),
    'posts/zh-tw/open.md': post('公開', 2),
  })) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  // A process for each build: the renderer reads the switch from its environment.
  const build = (name, flag, assetsDir) => {
    const outDir = join(work, name);
    const script = `const { buildSite } = await import(${JSON.stringify(new URL('../build/index.mjs', import.meta.url).href)});
      process.exitCode = (await buildSite(${JSON.stringify({ irDir, engineDir: ENGINE, outDir, assetsDir, siteUrl: ORIGIN })})).code;`;
    const env = { ...process.env };
    delete env.SITETILE_AGENT_ARTIFACTS;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...env, ...flag } });
    assert.equal(child.status, 0, `${child.stdout || ''}\n${child.stderr || ''}`.slice(-2000));
    return outDir;
  };
  const on = build('on', { SITETILE_AGENT_ARTIFACTS: '1' }), off = build('off', {});
  const LINK = /<link rel="alternate" type="text\/markdown" href="([^"]*)">/g;
  const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
  const routes = new Map(JSON.parse(read(on, 'reef-agent-markdown.json')).routes.map((r) => [r.path, r.asset]));
  const pages = htmlFiles(on);

  test('the map covers pages, posts and lists, and leaves the private post out', () => {
    for (const path of ['/', '/about/', '/devlog/', '/devlog/open/', '/tag/notes/', '/zh-tw/', '/zh-tw/devlog/open/']) assert.ok(routes.has(path), path);
    assert.ok(pages.includes('devlog/closed/index.html') && !routes.has('/devlog/closed/'));
  });
  test('a page links its Markdown version exactly when the map has one, and the file is there', () => {
    for (const rel of pages) {
      const asset = routes.get(routeOfFile(rel));
      const [head, body] = read(on, rel).split('</head>');
      assert.deepEqual([...head.matchAll(LINK)].map((m) => m[1]), asset ? [ORIGIN + asset] : [], rel);
      assert.ok(!body.includes('type="text/markdown"'), `${rel}: none outside the head`);
      if (asset) assert.ok(existsSync(join(on, asset)), asset);
    }
  });
  test('a build without the agent artifacts has no such link, and its pages differ in nothing else', () => {
    assert.deepEqual(htmlFiles(off), pages);
    for (const rel of pages) assert.equal(read(off, rel), read(on, rel).replace(LINK, ''), rel);
  });

  // Files the Site stores itself, at the addresses of a home page, a page, a post, a list and two feeds.
  const assets = join(work, 'assets');
  const stored = Object.fromEntries(['index.html', 'zh-tw/index.html', 'about/index.html', 'devlog/open/index.html', 'tag/notes/index.html']
    .map((rel) => [rel, `<!doctype html><html><head><title>${rel}</title></head><body>Stored</body></html>\n`]));
  for (const rel of ['rss.xml', 'zh-tw/rss.xml']) stored[rel] = `<rss version="2.0"><channel><title>${rel}</title></channel></rss>\n`;
  for (const [rel, body] of Object.entries(stored)) {
    mkdirSync(dirname(join(assets, rel)), { recursive: true });
    writeFileSync(join(assets, rel), body);
  }
  const own = build('own', { SITETILE_AGENT_ARTIFACTS: '1' }, assets);
  test('a file the Site stores itself is served byte for byte, and the pages beside it keep their link', () => {
    for (const rel of Object.keys(stored)) assert.ok(existsSync(join(on, rel)), `${rel}: the build has a page or feed there`);
    assert.deepEqual(Object.keys(stored).filter((rel) => read(own, rel) !== stored[rel]), []);
    assert.deepEqual([...read(own, 'devlog/index.html').matchAll(LINK)].map((m) => m[1]), [`${ORIGIN}/devlog/index.md`]);
  });
}
console.log(process.exitCode ? '✗ markdown-link: see above' : `✓ markdown-link: ${passed} passed`);
