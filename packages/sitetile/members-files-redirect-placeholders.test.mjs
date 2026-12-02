// A `_redirects` target with a placeholder or a splat is a public place for every file under its
// literal prefix (astro/members-files-pass.mjs): with `/old-media/* /media/:splat 301`, a public page
// that shows /old-media/a.jpg shows /media/a.jpg after the redirect, so a members-only post that also
// shows /media/a.jpg must not take it off that page. The prefix is cut at the last `/` before the
// first placeholder; a prefix of `/` alone keeps every file public.
//   run: node packages/sitetile/members-files-redirect-placeholders.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyMembersFiles, redirectPrefixes } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-redirect-placeholders-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body) => `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;

/** A built site whose members-only post shows `shown`, whose home page shows `home`, and whose
 *  `_redirects` is `redirects`. Returns the pass's result. */
function run({ shown, home, redirects }) {
  const root = mkdtempSync(join(work, 'site-'));
  const media = Object.fromEntries(shown.map((p) => [p.slice(1), 'x']));
  writeTree(join(root, 'out'), {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${p}">`).join('')),
    'index.html': page(home.map((p) => `<img src="${p}">`).join('')),
    '_redirects': redirects,
    ...media,
  });
  writeTree(join(root, 'public'), media);
  return applyMembersFiles(join(root, 'out'), { publicDir: join(root, 'public'), contentDir: join(root, 'content'), site: ORIGIN });
}
const kept = (r) => Object.fromEntries(r.files.public.map((p) => [p.path, p.because]));

for (const [label, rule, home] of [
  ['a splat', '/old-media/* /media/:splat 301', '/old-media/a.jpg'],
  ['a named placeholder', '/o/:name /media/:name 301', '/o/a.jpg'],
]) {
  test(`redirect placeholder, ${label}: /media/a.jpg stays public; /other/b.jpg outside the prefix stays members-only`, () => {
    const r = run({ shown: ['/media/a.jpg', '/other/b.jpg'], home: [home], redirects: rule + '\n' });
    assert.deepEqual(r.files.gated, ['/other/b.jpg']);
    assert.equal(kept(r)['/media/a.jpg'], '_redirects redirects public addresses to anything under /media/ (301)');
  });
}

test('redirect placeholder: a target whose literal prefix is / keeps every file public', () => {
  const r = run({ shown: ['/media/a.jpg', '/other/b.jpg'], home: ['/x/a.jpg'], redirects: '/x/* /:splat 302\n' });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/other/b.jpg'], '_redirects redirects public addresses to anything under / (302)');
});

test('redirectPrefixes: placeholder and splat targets on the Site only; a literal target yields none', () => {
  const t = redirectPrefixes('/a /x.jpg 301\n/b/* /media/:splat\n/c/:n https://members.example/files/:n.pdf 200\n/d/* https://elsewhere.example/media/:splat 301\n/e/* /*.jpg 301\n', new URL(ORIGIN));
  assert.deepEqual(t.map(({ prefix, status }) => [prefix, status]), [['/media/', 302], ['/files/', 200], ['/', 301]]);
});
