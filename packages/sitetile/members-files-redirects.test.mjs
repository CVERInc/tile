// The target on the Site itself of any `_redirects` rule is a public place (astro/members-files-pass.mjs):
// with `/old.jpg /new.jpg 301`, a public page that shows /old.jpg shows /new.jpg after the redirect,
// so a members-only post that also shows /new.jpg must not take it off that page. Every status a
// rule can carry counts: a 200 rewrite, 301, 302, 303, 307, 308, and no status (a 302).
//   run: node packages/sitetile/members-files-redirects.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyMembersFiles, redirectTargets } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-redirects-'));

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

for (const [label, rule, status] of [['301', '/old.jpg /new.jpg 301', 301], ['302', '/old.jpg /new.jpg 302', 302], ['no status', '/old.jpg /new.jpg', 302]]) {
  test(`redirect ${label}: /new.jpg stays public though a members-only post shows it`, () => {
    const r = run({ shown: ['/new.jpg'], home: ['/old.jpg'], redirects: rule + '\n' });
    assert.deepEqual(r.files.gated, []);
    assert.equal(kept(r)['/new.jpg'], `_redirects redirects a public address to it (${status})`);
  });
}

test('redirect 303, 307, 308 and an own-address full target: each target stays public', () => {
  const r = run({
    shown: ['/n303.jpg', '/n307.jpg', '/n308.jpg', '/own.jpg'], home: ['/o303.jpg'],
    redirects: `/o303.jpg /n303.jpg 303\n/o307.jpg /n307.jpg 307\n/o308.jpg /n308.jpg 308\n/o-own.jpg ${ORIGIN}/own.jpg 301\n`,
  });
  assert.deepEqual(r.files.gated, []);
  assert.deepEqual(Object.keys(kept(r)).sort(), ['/n303.jpg', '/n307.jpg', '/n308.jpg', '/own.jpg']);
});

test('redirect to another host: the file of the same path here stays members-only', () => {
  const r = run({ shown: ['/far.jpg'], home: ['/o.jpg'], redirects: '/o.jpg https://elsewhere.example/far.jpg 301\n' });
  assert.deepEqual(r.files.gated, ['/far.jpg']);
});

test('redirectTargets: keys with their status; comments, blank lines and malformed rules skipped', () => {
  const t = redirectTargets('# a comment\n\n/a /x.jpg 200\n/b /y.jpg 301 # moved\n/c /z.jpg\n/d\n/e /w.jpg 301 extra\n', new URL(ORIGIN));
  assert.deepEqual([...t].sort(), [['/x.jpg', 200], ['/y.jpg', 301], ['/z.jpg', 302]]);
});
