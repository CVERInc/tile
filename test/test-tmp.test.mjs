// test/lib/test-tmp.mjs: one temp root per test process, removed on exit, and a reaper for the
// exits that run no `exit` listener. Each of the reaper's four guarantees (a)–(d) listed in that
// file's header has its tests here, named by the letter.
import { testTmpRoot, tempEnv, REAPER_SCRIPT } from './lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync,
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
// says. `base` is the temp directory it starts with; `env` and `cwd` replace how it is told so.
function fixture(base, body, { env = tempEnv(base), cwd } = {}) {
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
  const childEnv = { ...process.env, ...env };
  for (const name of Object.keys(childEnv)) if (childEnv[name] === undefined) delete childEnv[name];
  const child = spawn(process.execPath, [file], { env: childEnv, cwd, stdio: ['ignore', 'pipe', 'inherit'] });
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
// The same, spelled through a symlinked parent: what every temp directory is on macOS, where /var is
// a symlink to /private/var. Made here so that the other platforms run that shape too.
function linkedBase() {
  const base = emptyBase();
  const link = path.join(emptyBase(), 'link');
  symlinkSync(path.dirname(base), link);
  return path.join(link, path.basename(base));
}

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

// The reaper is TOLD which directory the root was made in — the one os.tmpdir() gave the helper —
// and does not work it out again from its own environment. On POSIX os.tmpdir() is
// TMPDIR, else TMP, else TEMP, else /tmp; a shell's \${TMPDIR:-/tmp} is only the first and the last.
for (const [name, how, makeBase = emptyBase] of [
  ['TMPDIR unset, TMP set', (base) => ({ env: { TMPDIR: undefined, TMP: base, TEMP: undefined } })],
  ['TMPDIR and TMP unset, TEMP set', (base) => ({ env: { TMPDIR: undefined, TMP: undefined, TEMP: base } })],
  ['a relative TMPDIR', (base) => ({ env: tempEnv('.'), cwd: base })],
  ['a relative TMPDIR, in a directory reached through a symlink', (base) => ({ env: tempEnv('.'), cwd: base }), linkedBase],
  ['an absolute TMPDIR reached through a symlink', (base) => ({ env: tempEnv(base) }), linkedBase],
  ['a TMPDIR with a trailing slash and a .. in it', (base) => ({ env: tempEnv(`${base}/../${path.basename(base)}/`) })],
]) {
  test(`SIGKILL: the reaper removes a root made in the directory os.tmpdir() chose — ${name}`, { skip: NO_SH }, async () => {
    const base = makeBase();
    const f = fixture(base, 'say(); setInterval(() => {}, 1000);', how(base));
    const info = await f.said();
    // The directory, not its spelling: a relative TMPDIR is resolved against process.cwd(), which the
    // kernel reports with symlinks resolved, so the root may be spelled differently from `base`.
    assert.ok(path.isAbsolute(info.root), `the root is an absolute path: ${info.root}`);
    assert.equal(realpathSync(path.dirname(info.root)), realpathSync(base), 'directly inside that directory');
    assert.ok(existsSync(info.made));
    f.child.kill('SIGKILL');
    await f.exited;
    await until('the reaper to end', () => !alive(info.reaper));
    assert.deepEqual(readdirSync(base), []);
  });
}

test('the root reaches the reaper as its own argv element, not inside the script — (b)', { skip: NO_PROC }, async () => {
  const f = fixture(emptyBase(), 'say(); setInterval(() => {}, 1000);');
  const info = await f.said();
  assert.ok(alive(info.reaper), 'a reaper is waiting');
  const argv = readFileSync(`/proc/${info.reaper}/cmdline`, 'utf8').split('\0').filter(Boolean);
  assert.equal(argv.at(-1), info.root);
  assert.equal(argv.at(-2), path.dirname(info.root), 'and so does the directory it was made in');
  assert.equal(argv.length, 6, 'sh -c <script> <name> <temp directory> <root>');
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
// `base` is the temp directory the script is told (its first argument; `undefined` leaves it out),
// `args` what follows it. The environment is PATH and nothing else unless `env` adds to it.
const reap = (base, args, { cwd, pathPrefix, env } = {}) => spawnSync('/bin/sh', ['-c', REAPER_SCRIPT, 'tile-test-reaper', ...(base === undefined ? [] : [base]), ...args], {
  env: { PATH: (pathPrefix ? pathPrefix + path.delimiter : '') + process.env.PATH, ...env },
  cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
});
// An executable called `name`, first on PATH, that runs `script`.
function stub(name, script) {
  const bin = path.join(emptyBase(), 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(path.join(bin, name), 0o755);
  return bin;
}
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
  // What the environment calls the temp directory is not consulted: only the argument is.
  const v2 = victim(base);
  assert.equal(reap(base, [v2], { env: { TMPDIR: emptyBase(), TMP: emptyBase(), TEMP: emptyBase() } }).status, 0);
  assert.deepEqual(readdirSync(base), []);
});

test('(a) the owner is compared in the C locale whatever the caller\'s locale is', { skip: NO_SH }, () => {
  // `id` and `ls` are children of the script: they see LC_ALL=C only if the script exports it.
  // This `id` reports the real uid when it does and another one when it does not.
  const base = emptyBase();
  const v = victim(base);
  const bin = stub('id', `if [ "\${LC_ALL-unset}" = C ]; then echo ${process.getuid()}; else echo ${process.getuid() + 1}; fi`);
  for (const env of [{}, { LC_ALL: 'tr_TR.UTF-8' }, { LANG: 'ar_EG.UTF-8', LC_NUMERIC: 'ar_EG.UTF-8' }]) {
    const r = reap(base, [victim(base)], { pathPrefix: bin, env });
    assert.equal(r.status, 0, `${JSON.stringify(env)}: exit ${r.status} ${r.stderr}`);
  }
  assert.equal(reap(base, [v], { pathPrefix: bin }).status, 0);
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
    ['the temp directory itself, told its parent', path.dirname(base), [base]],
    ['a path with .. in it', base, [path.join(base, 'x') + '/../' + path.basename(v)]],
    ['a temp directory with .. in it', base + '/x/..', [base + '/x/../' + path.basename(v)]],
    ['a temp directory with . in it', base + '/./x', [base + '/./x/' + path.basename(v)]],
    ['a relative temp directory', '.', ['./' + path.basename(v)], { cwd: base }],
    ['the temp directory /', '/', ['/' + path.basename(v)]],
    ['a temp directory with a trailing slash', base + '/', [base + '//' + path.basename(v)]],
    ['a temp directory with a trailing slash, root without the doubled one', base + '/', [v]],
    ['a temp directory with // in it', path.dirname(base) + '//' + path.basename(base), [path.dirname(base) + '//' + path.basename(base) + '/' + path.basename(v)]],
    ['an empty temp directory', '', [v]],
    ['a trailing slash', base, [v + '/']],
    ['a right name under a different temp directory', base, [outside]],
    ['a right name under the environment\'s TMPDIR, told another directory', other, [v], { env: tempEnv(base) }],
    ['a right name two levels down', base, [victim(path.join(base, 'x'))]],
    ['a symlink with a right name', base, [link]],
    ['a regular file with a right name', base, [file]],
    ['shell text as the argument', base, [`$(touch ${marker}); ${v}`]],
    ['shell text after a right name', base, [`${v}; touch ${marker}`]],
    ...['tile-test-abc-0a1b2c3d', 'tile-test--0a1b2c3d', 'tile-test-12-0A1B2C3D', 'tile-test-12-0a1b2c3',
      'tile-test-12-0a1b2c3d4', 'tile-test-12-0a1b2c3g', 'tile-test-1-2-0a1b2c3d', 'tile-test-12-0a1b2c3d-',
      'xtile-test-12-0a1b2c3d', '12-0a1b2c3d', 'tile-test-12', 'tile-test-12345678', 'tile-test-', 'other'].map((n) => [`the name ${n}`, base, [victim(base, n)]]),
  ];
  for (const [what, tmp, args, opts] of refused) {
    const r = reap(tmp, args, opts);
    assert.equal(r.status, 65, `${what}: exit ${r.status} ${r.stderr}`);
  }
  // Exactly two arguments. In particular a root alone — with the temp directory left for the
  // script to find in its environment — is not a request it acts on.
  for (const [what, tmp, args] of [['no argument', undefined, []], ['the root alone', undefined, [v]], ['three arguments', base, [v, v]]]) {
    assert.equal(reap(tmp, args, { env: tempEnv(base) }).status, 64, what);
  }

  // The owner. Making a directory that belongs to another user needs privileges a test does not
  // have, so the other side of the comparison is what changes: an `id` that reports another uid…
  const bin = stub('id', `echo ${process.getuid() + 1}`);
  assert.equal(reap(base, [v], { pathPrefix: bin }).status, 65, 'a root not owned by the current user');
  assert.equal(reap(base, [v], { pathPrefix: bin }).stderr, '');
  // …or nothing a uid could be, or nothing at all, or the right uid from an `id` that failed.
  for (const out of ['echo', 'echo root', 'exit 1', `echo ${process.getuid()}; exit 1`])assert.equal(reap(base, [v], { pathPrefix: stub('id', out) }).status, 65, `id: ${out}`);

  assert.ok(!existsSync(marker), 'the argument was never run as shell text');
  assert.ok(intact(v) && intact(outside) && intact(target), 'every directory is still there');
  assert.ok(existsSync(link) && existsSync(file));
  for (const [, , args] of refused.slice(-14)) assert.ok(intact(args[0]), args[0]);
  // …and the same root, asked for properly, does go (the refusals above were about the request).
  assert.equal(reap(base, [v]).status, 0);
  assert.ok(!existsSync(v));
});
