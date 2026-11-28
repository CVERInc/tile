// test/lib/test-tmp.mjs: one temp root per test process, removed on exit, and a reaper for the
// exits that run no `exit` listener. Each of the reaper's four guarantees (a)–(d) listed in that
// file's header has its tests here, named by the letter.
import { testTmpRoot, tempEnv, REAPER_SCRIPT } from './lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { afterEach } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELPER_URL = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'test-tmp.mjs')).href;
// Skips carry their reason: a test that cannot run on a platform says so by name there, instead of
// passing without having looked at anything.
const NO_SH = process.platform === 'win32' && 'needs /bin/sh and POSIX signals: not run on Windows';
const NO_PROC = process.platform !== 'linux' && 'reads /proc/<pid>/cmdline: Linux only';
const ROOT_NAME = /^tile-test-\d+-[0-9a-f]{8}$/;

// No fixed sleeps: every wait below is for a condition, with a ceiling that only a failure reaches.
async function until(what, cond, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    if (cond()) return;
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const alive = (pid) => { if (!(Number.isInteger(pid) && pid > 0)) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

// A failing assertion must not leave a fixture running: it would hold this process open.
const started = [];
afterEach(() => { for (const c of started.splice(0)) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); });

// A process that imports the helper, leaves something in its root, says where — and which temp
// directory it was STARTED with, under each of the three names — and then does whatever `body`
// says. `base` is the temp directory it starts with.
function fixture(base, body) {
  const file = path.join(mkdtempSync(path.join(testTmpRoot, 'fixture-')), 'fixture.mjs');
  writeFileSync(file, `
    import { mkdtempSync, writeFileSync } from 'node:fs';
    import { spawn } from 'node:child_process';
    import os from 'node:os';
    import path from 'node:path';
    const start = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP, tmpdir: os.tmpdir() };
    const { testTmpRoot } = await import(${JSON.stringify(HELPER_URL)});
    const made = mkdtempSync(path.join(os.tmpdir(), 'left-'));
    writeFileSync(path.join(made, 'file'), 'x');
    const reaper = globalThis[Symbol.for('tile.test-tmp.reaper')];
    const say = (extra = {}) => console.log(JSON.stringify({ root: testTmpRoot, made, start, reaper: reaper ? reaper.pid : null, ...extra }));
    ${body}
  `);
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...tempEnv(base) }, stdio: ['ignore', 'pipe', 'inherit'] });
  started.push(child);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  const said = async () => {
    await until('the fixture to report its root', () => out.includes('\n') || child.exitCode !== null || child.signalCode !== null);
    return JSON.parse(out.split('\n')[0]);
  };
  return { child, exited, said };
}
const emptyBase = () => mkdtempSync(path.join(testTmpRoot, 'base-'));

test('this process has one root: a direct child of the temp directory, and os.tmpdir() is it', () => {
  assert.match(path.basename(testTmpRoot), ROOT_NAME);
  assert.equal(path.basename(testTmpRoot).split('-')[2], String(process.pid));
  assert.equal(os.tmpdir(), testTmpRoot);
  assert.deepEqual(tempEnv(testTmpRoot), { TMPDIR: testTmpRoot, TMP: testTmpRoot, TEMP: testTmpRoot });
  for (const [name, value] of Object.entries(tempEnv(testTmpRoot))) assert.equal(process.env[name], value, name);
  assert.ok(existsSync(testTmpRoot));
});

// os.tmpdir() reads TMPDIR on POSIX and TEMP, then TMP, on Windows. A subject handed only one of
// the three would, on the other platform, keep writing into THIS process's root while the test
// inspected an empty directory.
test('a subject is started with its temp directory under all three names: TMPDIR, TMP and TEMP', async () => {
  const base = emptyBase();
  const f = fixture(base, 'say();');
  const info = await f.said();
  assert.deepEqual(info.start, { TMPDIR: base, TMP: base, TEMP: base, tmpdir: base });
  assert.deepEqual(await f.exited, { code: 0, signal: null });
});

test('children inherit the root as their temp directory', () => {
  const r = spawnSync(process.execPath, ['-p', 'require("os").tmpdir()'], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), testTmpRoot);
});

for (const [name, body, want] of [
  ['the script ends', 'say();', { code: 0, signal: null }],
  ['process.exit(3)', 'say(); process.exit(3);', { code: 3, signal: null }],
  ['an uncaught exception', 'say(); throw new Error("fixture: deliberate");', { code: 1, signal: null }],
]) {
  test(`normal exit removes the root — ${name}`, async () => {
    const base = emptyBase();
    const f = fixture(base, body);
    // stderr of the deliberate throw is the fixture's own; it is not this test failing.
    const info = await f.said();
    assert.deepEqual(await f.exited, want);
    assert.equal(path.dirname(info.root), base);
    assert.match(path.basename(info.root), ROOT_NAME);
    assert.ok(info.made.startsWith(info.root + path.sep), 'what the process made is inside its root');
    assert.deepEqual(readdirSync(base), [], 'nothing is left in the temp directory');
    if (info.reaper) await until('the reaper to end', () => !alive(info.reaper));
  });
}

for (const signal of ['SIGTERM', 'SIGKILL']) {
  test(`${signal}: the reaper removes the root, once, and is gone — (c)`, { skip: NO_SH }, async () => {
    const base = emptyBase();
    const f = fixture(base, 'say(); setInterval(() => {}, 1000);');
    const info = await f.said();
    assert.ok(alive(info.reaper), 'a reaper is waiting');
    assert.ok(existsSync(info.made));
    f.child.kill(signal);
    assert.deepEqual(await f.exited, { code: null, signal });
    await until('the reaper to end', () => !alive(info.reaper));
    // The reaper has exited, so what is here now is the result of its one attempt.
    assert.deepEqual(readdirSync(base), []);
  });
}

test('the root reaches the reaper as its own argv element, not inside the script — (b)', { skip: NO_PROC }, async () => {
  const f = fixture(emptyBase(), 'say(); setInterval(() => {}, 1000);');
  const info = await f.said();
  assert.ok(alive(info.reaper), 'a reaper is waiting');
  const argv = readFileSync(`/proc/${info.reaper}/cmdline`, 'utf8').split('\0').filter(Boolean);
  assert.equal(argv.at(-1), info.root);
  assert.equal(argv[2], REAPER_SCRIPT, 'the script is the constant, byte for byte');
  assert.ok(!REAPER_SCRIPT.includes('tile-test-' + process.pid));
  f.child.kill('SIGKILL');
  await f.exited;
  await until('the reaper to end', () => !alive(info.reaper));
});

test('a long-lived child of the killed process does not keep the reaper waiting — (d)', { skip: NO_SH }, async () => {
  const base = emptyBase();
  // The grandchild inherits everything a child normally inherits and outlives its parent.
  const f = fixture(base, `
    const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    kid.on('spawn', () => say({ kid: kid.pid }));
    setInterval(() => {}, 1000);
  `);
  const info = await f.said();
  try {
    assert.ok(alive(info.reaper), 'a reaper is waiting');
    f.child.kill('SIGKILL');
    await f.exited;
    await until('the reaper to end', () => !alive(info.reaper));
    assert.ok(alive(info.kid), 'the grandchild is still running');
    assert.deepEqual(readdirSync(base), [], 'and the root is already gone');
  } finally {
    try { process.kill(info.kid, 'SIGKILL'); } catch { /* already gone */ }
  }
  await until('the grandchild to end', () => !alive(info.kid));
});

// ── (a): the script's own checks. Its stdin is /dev/null here — a pipe that has already closed —
// so each run is exactly one reap attempt, and it has ended when spawnSync returns (c).
const reap = (base, args, { cwd, pathPrefix } = {}) => spawnSync('/bin/sh', ['-c', REAPER_SCRIPT, 'tile-test-reaper', ...args], {
  env: { PATH: (pathPrefix ? pathPrefix + path.delimiter : '') + process.env.PATH, ...(base === undefined ? {} : { TMPDIR: base }) },
  cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
});
function victim(dir, name = 'tile-test-123-0a1b2c3d') {
  const p = path.join(dir, name);
  mkdirSync(path.join(p, 'sub'), { recursive: true });
  writeFileSync(path.join(p, 'sub', 'keep'), 'keep');
  return p;
}
const intact = (p) => existsSync(path.join(p, 'sub', 'keep'));

test('(a) a root that passes every check is removed, and one that is already gone is not an error', { skip: NO_SH }, () => {
  const base = emptyBase();
  const v = victim(base);
  assert.equal(reap(base, [v]).status, 0);
  assert.deepEqual(readdirSync(base), []);
  assert.equal(reap(base, [v]).status, 0, 'gone already: the normal case after a clean exit');
  // node's os.tmpdir() drops one trailing slash from TMPDIR; so does the script.
  const v2 = victim(base);
  assert.equal(reap(base + '/', [v2]).status, 0);
  assert.deepEqual(readdirSync(base), []);
});

test('(a) anything else is refused and nothing is removed', { skip: NO_SH }, () => {
  const base = emptyBase();
  const other = emptyBase();
  const v = victim(base);
  mkdirSync(path.join(base, 'x'));
  const outside = victim(other);
  const target = victim(other, 'target');
  const link = path.join(base, 'tile-test-9-00000000');
  symlinkSync(target, link);
  const file = path.join(base, 'tile-test-9-11111111');
  writeFileSync(file, 'a file');
  const marker = path.join(base, 'marker');

  const refused = [
    ['an empty argument', base, ['']],
    ['/', base, ['/']],
    ['the temp directory itself', base, [base]],
    ['the temp directory itself, as TMPDIR of its parent', path.dirname(base), [base]],
    ['a path with .. in it', base, [path.join(base, 'x') + '/../' + path.basename(v)]],
    ['a TMPDIR with .. in it', base + '/x/..', [base + '/x/../' + path.basename(v)]],
    ['a TMPDIR with . in it', base + '/./x', [base + '/./x/' + path.basename(v)]],
    ['a relative TMPDIR', '.', ['./' + path.basename(v)], { cwd: base }],
    ['TMPDIR=/', '/', ['/' + path.basename(v)]],
    ['a trailing slash', base, [v + '/']],
    ['a right name under a different TMPDIR', base, [outside]],
    ['a right name two levels down', base, [victim(path.join(base, 'x'))]],
    ['a symlink with a right name', base, [link]],
    ['a regular file with a right name', base, [file]],
    ['shell text as the argument', base, [`$(touch ${marker}); ${v}`]],
    ['shell text after a right name', base, [`${v}; touch ${marker}`]],
    ...['tile-test-abc-0a1b2c3d', 'tile-test--0a1b2c3d', 'tile-test-12-0A1B2C3D', 'tile-test-12-0a1b2c3',
      'tile-test-12-0a1b2c3d4', 'tile-test-12-0a1b2c3g', 'tile-test-1-2-0a1b2c3d', 'tile-test-12-0a1b2c3d-',
      'xtile-test-12-0a1b2c3d', '12-0a1b2c3d', 'tile-test-12', 'tile-test-', 'other'].map((n) => [`the name ${n}`, base, [victim(base, n)]]),
  ];
  for (const [what, tmp, args, opts] of refused) {
    const r = reap(tmp, args, opts);
    assert.equal(r.status, 65, `${what}: exit ${r.status} ${r.stderr}`);
  }
  for (const [what, args] of [['no argument', []], ['two arguments', [v, v]]]) {
    assert.equal(reap(base, args).status, 64, what);
  }
  // With no TMPDIR at all the temp directory is /tmp, and this root is not in it.
  assert.equal(reap(undefined, [v]).status, 65);

  // The owner. Making a directory that belongs to another user needs privileges a test does not
  // have, so the other side of the comparison is what changes: an `id` that reports another uid.
  const bin = path.join(emptyBase(), 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'id'), `#!/bin/sh\necho ${process.getuid() + 1}\n`);
  chmodSync(path.join(bin, 'id'), 0o755);
  assert.equal(reap(base, [v], { pathPrefix: bin }).status, 65, 'a root not owned by the current user');
  assert.equal(reap(base, [v], { pathPrefix: bin }).stderr, '');

  assert.ok(!existsSync(marker), 'the argument was never run as shell text');
  assert.ok(intact(v) && intact(outside) && intact(target), 'every directory is still there');
  assert.ok(existsSync(link) && existsSync(file));
  for (const [, , args] of refused.slice(-13)) assert.ok(intact(args[0]), args[0]);
  // …and the same root, asked for properly, does go (the refusals above were about the request).
  assert.equal(reap(base, [v]).status, 0);
  assert.ok(!existsSync(v));
});
