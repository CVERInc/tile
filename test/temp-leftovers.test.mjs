// The gate for "tests clean their temp": a handful of the test files that used to leave the most
// behind are run alone under an EMPTY temp directory, and nothing may be left in it —
//   · after a green run, and
//   · after the run is stopped with SIGTERM while it has work on disk (what a timeout does).
//
// Red means a listed file no longer imports test/lib/test-tmp.mjs first (its leftovers are named in
// the failure), or the helper stopped removing its root. The helper's own behaviour — and the
// reaper's refusals — are in test/test-tmp.test.mjs; this file is about the tests that use it.
//
// "Nothing is left in an empty directory" is also what a subject that never wrote there looks like
// — one started with the wrong temp variable for its platform, say. So every test first SEES the
// subject's work inside the directory it goes on to inspect, and fails if the subject ends without
// any having appeared there.
//
// No fixed sleeps: the stop is sent when the subject has put something in its temp directory, and
// "nothing is left" is read after its reaper has ended (the subject says nothing about either, so
// both are observed from outside, with a ceiling only a failure reaches).
import { testTmpRoot, tempEnv } from './lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOP = 'packages/dynamic-corals/square-shop';
// Chosen for what they left before (measured on a green run) and for running long enough after
// their first write to be stopped mid-run, while staying about a second each: 8
// `emitted-shop-worker-*` files, 4 `runtime-presentation-contract-*` directories, one
// `native-ecpay-checkout-*`, and `emit-not-found-events-*` + `emit-not-found-split-*`.
const SUBJECTS = [
  `${SHOP}/emit-shop-function.test.mjs`,
  `${SHOP}/runtime-presentation-contract.test.mjs`,
  `${SHOP}/native-ecpay-checkout.test.mjs`,
  `${SHOP}/emit-not-found-events.test.mjs`,
];
const ROOT_NAME = /^tile-test-\d+-[0-9a-f]{8}$/;
const CEILING_MS = 60000;
// A named skip, not a pass: Windows has neither SIGTERM-to-a-process-group nor the /bin/sh reaper
// that the stopped half of this gate is about. The green half runs everywhere.
const NO_SIGNALS = process.platform === 'win32' && 'needs POSIX signals, a process group and /bin/sh: not run on Windows';

async function until(what, cond) {
  const end = Date.now() + CEILING_MS;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const groupAlive = (pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } };
// Processes whose last argument is a root directly inside `dir`: the reaper, and the one `rm` it
// runs. (Linux: read from /proc. Elsewhere none are found, and the wait below falls back to the
// directory emptying.)
function reapersFor(dir) {
  if (process.platform !== 'linux') return [];
  const found = [];
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const last = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).at(-1) || '';
      if (path.dirname(last) === dir && ROOT_NAME.test(path.basename(last))) found.push(pid);
    } catch { /* it ended while we looked */ }
  }
  return found;
}

// What is in a root right now. The subject removes its root as it exits, possibly between the read
// that listed it and this one: a root that is gone has nothing in it. Any other error is an error.
function inRoot(root) {
  try { return readdirSync(root); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
// "Has work on disk": something inside the subject's root — or, for a file that does not use the
// helper, anything in the directory that is not a root.
const hasWork = (dir) => readdirSync(dir).some(
  (name) => !ROOT_NAME.test(name) || inRoot(path.join(dir, name)).length > 0,
);

function run(file) {
  const dir = mkdtempSync(path.join(testTmpRoot, 'empty-'));
  // Its own process group, so the stop reaches the children it spawned as well — as a timeout's does.
  const child = spawn(process.execPath, [file], {
    cwd: REPO, env: { ...process.env, ...tempEnv(dir) }, stdio: 'ignore', detached: true,
  });
  let ended = null;
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => { ended = { code, signal }; resolve(ended); });
  });
  // Resolves once the subject's work is seen INSIDE `dir`; fails if the subject ends first.
  const wrote = async () => {
    await until('the subject to write to its temp directory', () => ended || hasWork(dir));
    assert.equal(ended, null, `the subject ended (${JSON.stringify(ended)}) and nothing of its work was ever seen in ${dir}: `
      + 'either it does not write where this test looks, or it is too short to be watched — pick a longer one for this gate');
  };
  return { dir, child, exited, wrote };
}
const left = (dir) => readdirSync(dir, { recursive: true });

// Runs `body` against a started subject. If `body` fails — an assertion, a wait that reached its
// ceiling — the subject and everything in its process group is killed, and seen to be gone, BEFORE
// the failure is reported: a red gate does not leave a detached test run behind it. (Its reaper
// then removes its root, as after any kill.)
async function withSubject(file, body) {
  const subject = run(file);
  try {
    return await body(subject);
  } catch (failure) {
    const { child, exited } = subject;
    if (process.platform === 'win32') child.kill(); // no process groups: the subject itself
    else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the whole group has ended already */ }
    await exited.catch(() => {}); // never started: there is nothing to wait for
    if (process.platform !== 'win32') await until('the stopped subject\'s process group to end', () => !groupAlive(child.pid));
    throw failure;
  }
}

// Concurrent: nothing below is timed, each subject has a temp directory of its own, and the whole
// gate then costs about as long as its slowest subject.
describe('tests leave nothing in the temp directory', { concurrency: true }, () => { for (const file of SUBJECTS) {
  it(`${file}: after a green run`, async () => {
    await withSubject(file, async ({ dir, exited, wrote }) => {
      await wrote();
      assert.deepEqual(await exited, { code: 0, signal: null }, 'the subject itself is green');
      assert.deepEqual(left(dir), []);
    });
  });

  it(`${file}: after SIGTERM mid-run`, { skip: NO_SIGNALS }, async () => {
    await withSubject(file, async ({ dir, child, exited, wrote }) => {
      await wrote();
      process.kill(-child.pid, 'SIGTERM');
      assert.deepEqual(await exited, { code: null, signal: 'SIGTERM' });
      await until('its process group and its reaper to end', () => !groupAlive(child.pid) && reapersFor(dir).length === 0);
      if (process.platform !== 'linux') await until('the temp directory to empty', () => readdirSync(dir).length === 0);
      assert.deepEqual(left(dir), []);
    });
  });
} });

// The gate's own two promises about how it watches, each on a case made to order.
describe('the gate itself', () => {
  // A subject removes its root as it exits, and the gate may be between two reads when it does:
  // the name was listed, and is gone when its contents are asked for. A dangling link is that
  // state held still — listed in the directory, ENOENT when read.
  it('a root that disappears between being listed and being read counts as no work, not as an error',
    { skip: process.platform === 'win32' && 'needs to make a symlink without privileges: not run on Windows' }, () => {
      const dir = mkdtempSync(path.join(testTmpRoot, 'vanish-'));
      symlinkSync(path.join(dir, 'never-there'), path.join(dir, 'tile-test-1-0a1b2c3d'));
      assert.deepEqual(readdirSync(dir), ['tile-test-1-0a1b2c3d']);
      assert.equal(hasWork(dir), false);
      writeFileSync(path.join(dir, 'stray'), 'x');
      assert.equal(hasWork(dir), true, 'what is beside it still counts');
    });

  it('a subject whose wait fails is stopped, its children too, before the failure is reported', { skip: NO_SIGNALS }, async () => {
    // Never ends by itself, has a child that would not either, and says when both are running.
    const file = path.join(mkdtempSync(path.join(testTmpRoot, 'stuck-')), 'stuck.mjs');
    writeFileSync(file, `
      import { spawn } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      import os from 'node:os';
      import path from 'node:path';
      const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      kid.on('spawn', () => writeFileSync(path.join(os.tmpdir(), 'running'), String(kid.pid)));
      setInterval(() => {}, 1000);
    `);
    let seen;
    try {
      await assert.rejects(withSubject(file, async (subject) => {
        seen = subject;
        await subject.wrote();
        assert.fail('a wait that failed');
      }), /a wait that failed/);
      assert.equal(groupAlive(seen.child.pid), false, 'nothing of the subject is left running');
      assert.deepEqual(await seen.exited, { code: null, signal: 'SIGKILL' });
    } finally {
      // Red or green, this test leaves nothing running either.
      try { process.kill(-seen.child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
  });
});
