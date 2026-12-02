// A public place that names a file in a folder by a relative address keeps that file public
// (astro/members-files-pass.mjs): `images/a.jpg` on the home page is /images/a.jpg to the browser,
// so a members-only post that also shows /images/a.jpg must not take it off the home page.
//   run: node packages/sitetile/members-files-relative.test.mjs   (globbed into scripts/test.sh)
//
// After a `/`, the text before the name must end with the file's folder or a whole-segment tail of
// it (`b/` or `a/b/` for /a/b), at the start of the text or after a character that is not part of
// a name. Output dirs are written by hand, as in members-files-pass.test.mjs's pure half.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyMembersFiles } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-relative-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body) => `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;

/** A built site whose one members-only post shows `shown`, with `out` written to the output (media
 *  also to public/) and `content` to the site's content/. Returns the pass's result. */
function run({ shown, out = {}, content = {}, media = [] }) {
  const root = mkdtempSync(join(work, 'site-'));
  const files = {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${p}">`).join('')),
    ...out,
  };
  writeTree(join(root, 'out'), files);
  writeTree(join(root, 'out'), Object.fromEntries(media.map((m) => [m, 'x'])));
  writeTree(join(root, 'public'), Object.fromEntries(media.map((m) => [m, 'x'])));
  writeTree(join(root, 'content'), content);
  return applyMembersFiles(join(root, 'out'), { publicDir: join(root, 'public'), contentDir: join(root, 'content'), site: ORIGIN });
}
const kept = (r) => Object.fromEntries(r.files.public.map((p) => [p.path, p.because]));

test('relative address: the home page <img src="images/a.jpg"> keeps /images/a.jpg public', () => {
  const r = run({ shown: ['/images/a.jpg'], media: ['images/a.jpg'], out: { 'index.html': page('<img src="images/a.jpg">') } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/images/a.jpg'], 'index.html names it');
});

test('relative address: a srcset candidate "images/b.jpg 2x" keeps /images/b.jpg public', () => {
  const r = run({ shown: ['/images/b.jpg'], media: ['images/b.jpg'], out: { 'index.html': page('<img src="/x.png" srcset="images/b.jpg 2x">') } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/images/b.jpg'], 'index.html names it');
});

test('relative address: an inline style url(images/c.jpg) keeps /images/c.jpg public', () => {
  const r = run({ shown: ['/images/c.jpg'], media: ['images/c.jpg'], out: { 'index.html': page('<div style="background:url(images/c.jpg)"></div>') } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/images/c.jpg'], 'index.html names it');
});

test('relative address: a content/ page with ![](images/a.jpg) keeps /images/a.jpg public', () => {
  const r = run({ shown: ['/images/a.jpg'], media: ['images/a.jpg'], content: { 'home.md': '---\ntitle: Home\n---\n![](images/a.jpg)\n' } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/images/a.jpg'], 'content/home.md names it');
});

test('relative address: every whole-segment tail of a deeper folder counts (b/ and a/b/ for /a/b)', () => {
  const r = run({
    shown: ['/a/b/n1.jpg', '/a/b/n2.jpg'], media: ['a/b/n1.jpg', 'a/b/n2.jpg'],
    out: { 'a/index.html': page('<img src="b/n1.jpg">'), 'index.html': page('<img src="a/b/n2.jpg">') },
  });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/a/b/n1.jpg'], 'a/index.html names it');
  assert.equal(kept(r)['/a/b/n2.jpg'], 'index.html names it');
});

test('folder rule: xb/a.jpg does not name /b/a.jpg, so the file stays members-only', () => {
  const r = run({ shown: ['/b/a.jpg'], media: ['b/a.jpg'], out: { 'index.html': page('<img src="xb/a.jpg"><img src="/xb/a.jpg">') } });
  assert.deepEqual(r.files.gated, ['/b/a.jpg']);
  assert.deepEqual(r.files.public, []);
});

test('relative address: ../images/a.jpg and ./images/b.jpg still keep their files public', () => {
  const r = run({
    shown: ['/images/a.jpg', '/images/b.jpg'], media: ['images/a.jpg', 'images/b.jpg'],
    out: { 'devlog/index.html': page('<img src="../images/a.jpg">'), 'index.html': page('<img src="./images/b.jpg">') },
  });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/images/a.jpg'], 'devlog/index.html names it');
  assert.equal(kept(r)['/images/b.jpg'], 'index.html names it');
});
