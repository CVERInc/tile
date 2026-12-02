// Outside a parsed reference, any occurrence of a file's name in public text keeps every file of
// that name public (astro/members-files-pass.mjs), whatever folder is written before it. A folder
// spelled in an encoding (a named, legacy no-semicolon or windows-1252 reference, a JS octal or
// identity escape, two entity layers, a CSS-escaped percent sign) or computed by a script still
// reaches the file in a browser, so the name alone decides.
//   run: node packages/sitetile/members-files-any-folder.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyMembersFiles } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-any-folder-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

/** A built site whose one members-only post shows `shown`, with `out` written to the output (media
 *  also to public/). Returns the pass's result. */
function run({ shown, out = {} }) {
  const root = mkdtempSync(join(work, 'site-'));
  const media = Object.fromEntries(shown.map((p) => [p.slice(1), 'x']));
  writeTree(join(root, 'out'), {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${encodeURI(p).replace(/&/g, '&amp;')}">`).join('')),
    ...out,
    ...media,
  });
  writeTree(join(root, 'public'), media);
  mkdirSync(join(root, 'content'), { recursive: true });
  return applyMembersFiles(join(root, 'out'), { publicDir: join(root, 'public'), contentDir: join(root, 'content'), site: ORIGIN });
}
const expectPublic = (cases) => {
  for (const [id, shown, out] of cases) {
    const r = run({ shown: [shown], out });
    assert.deepEqual(r.files.gated, [], `${id}: ${shown} stays public`);
  }
};

test('any folder: a folder spelled in an encoding, or computed by a script, keeps the file public', () => {
  expectPublic([
    ['named entity in a data-src folder', '/cafés/a.jpg', { 'index.html': page('<img class="lazy" data-src="/caf&eacute;s/a.jpg">') }],
    ['legacy no-semicolon entity ending the folder', '/café/a.jpg', { 'index.html': page('<img data-src="/caf&eacute/a.jpg">') }],
    ['&Tab; inside the folder', '/media/a.jpg', { 'index.html': page('<img data-src="/med&Tab;ia/a.jpg">') }],
    ['&NewLine; inside the folder', '/media/a.jpg', { 'index.html': page('<img data-src="/med&NewLine;ia/a.jpg">') }],
    ['JS legacy octal escape in the folder', '/media/a.jpg', { 'index.html': page('<script>new Image().src="/\\155edia/a.jpg"</script>') }],
    ['JS legacy octal dots after another folder', '/media/a.jpg', { 'app.js': 'var i=new Image();i.src="/media/x/\\56\\56/a.jpg";' }],
    ['JS identity escape in the folder', '/media/a.jpg', { 'app.js': 'img.src="/m\\edia/a.jpg";' }],
    ['JSON \\u0026 then a numeric reference, put on a page as HTML', '/cafés/a.jpg', { 'data.json': '{"html":"\\u003cimg src=\\"/caf\\u0026#233;s/a.jpg\\"\\u003e"}' }],
    ['image-set string with a CSS-escaped percent sign in the folder', '/media/a.jpg', { 's.css': '.x{background-image:image-set("/me\\25 64ia/a.jpg" 1x)}' }],
    ['windows-1252 numeric reference in the folder', '/john\u2019s/a.jpg', { 'index.html': page('<img data-src="/john&#146;s/a.jpg">') }],
    ['noscript image with a named entity in the folder', '/cafés/a.jpg', { 'index.html': page('<noscript><img src="/caf&eacute;s/a.jpg"></noscript>') }],
    ['srcdoc with two entity layers in the folder', '/cafés/a.jpg', { 'index.html': page('<iframe srcdoc="<img src=&quot;/caf&amp;#233;s/a.jpg&quot;>"></iframe>') }],
    ['a script that swaps one folder for another', '/full/a.jpg', { 'index.html': page('<a class="lb" href="#"><img src="/thumbs/a.jpg"></a><script>for(const i of document.images)i.onclick=()=>open(i.src.replace("/thumbs/","/full/"))</script>') }],
  ]);
});

test('any folder: a plain path to another folder, a double-encoded dot run, three dots or another case still names the file, so it stays public', () => {
  expectPublic([
    ['another folder', '/media/a.jpg', { 'index.html': page('<img data-src="/other/a.jpg">') }],
    ['double-encoded dots', '/media/a.jpg', { 'index.html': page('<img data-src="/media/x/%252e%252e/a.jpg">') }],
    ['three dots', '/media/a.jpg', { 'index.html': page('<img data-src="/other/.../a.jpg">') }],
    ['another case of the folder', '/media/a.jpg', { 'index.html': page('<img data-src="/Media/a.jpg">') }],
  ]);
});

test('any folder: spellings decoded before this change still keep the file public', () => {
  expectPublic([
    ['JS line continuation in the folder', '/media/a.jpg', { 'app.js': 'img.src="/med\\\nia/a.jpg";' }],
    ['NFD folder', '/cafés/a.jpg', { 'index.html': page('<img data-src="/cafe\u0301s/a.jpg">') }],
    ['CSS-escaped dots', '/media/a.jpg', { 's.css': '.x{background-image:image-set("/media/x/\\2e\\2e/a.jpg" 1x)}' }],
    ['backslash path', '/media/a.jpg', { 'index.html': page('<img data-src="/x\\..\\media\\a.jpg">') }],
    ['encoded slash before the name', '/media/a.jpg', { 'index.html': page('<img data-src="/media%2Fa.jpg">') }],
    ['&sol; and &period;', '/media/a.jpg', { 'index.html': page('<img data-src="&sol;media&sol;a&period;jpg">') }],
    ['numeric reference with no semicolon', '/media/a.jpg', { 'index.html': page('<img data-src="/media/a&#46jpg">') }],
    ['JS \\x2e and \\u{2f}', '/media/a.jpg', { 'app.js': 'img.src="/media/x/\\x2e\\x2e\\u{2f}a.jpg";' }],
    ['a <base> in <noscript> and a bare name', '/media/a.jpg', { 'p/index.html': page('<img src="a.jpg">', '<noscript><base href="/media/"></noscript>') }],
    ['a relative folder from a page answered without its slash', '/devlog/x/a.jpg', { 'devlog/pub.html': page('<img data-src="x/a.jpg">') }],
    ['an astral character as the folder', '/\u{1F600}/a.jpg', { 'index.html': page('<img data-src="/\u{1F600}/a.jpg">') }],
    ['percent-encoded dots beside a failing escape run', '/media/a.jpg', { 'index.html': page('<img data-src="/media/x%FF/%2e%2e/a.jpg">') }],
  ]);
});

test('any folder: a file whose name no public text writes stays members-only, and the name boundary still holds', () => {
  const r = run({ shown: ['/media/a.jpg'], out: { 'index.html': page('<img data-src="/other/ba.jpg"><img data-src="/other/a.jpeg">') } });
  assert.deepEqual(r.files.gated, ['/media/a.jpg']);
  assert.deepEqual(r.files.public, []);
});
