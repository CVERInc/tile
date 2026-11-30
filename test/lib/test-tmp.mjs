// One temp root per test process, removed when the process ends.
//
//   import '<relative path>/test/lib/test-tmp.mjs';   // FIRST import of a test file
//
// What it does, once per process, as a side effect of being imported:
//   1. makes `<os.tmpdir()>/tile-test-<pid>-<8 hex>`;
//   2. points TMPDIR (and TMP/TEMP, which os.tmpdir() reads on Windows) at it, so every
//      `mkdtemp(join(tmpdir(), …))` in this process AND in the children it spawns lands inside;
//   3. removes it on normal exit (an `exit` listener);
//   4. on POSIX, starts a reaper for the case where there is no normal exit.
//
// Why 4 exists: SIGTERM/SIGKILL end a node process without running `exit` listeners, `finally`
// blocks or node:test `after` hooks, and a timeout that kills a test run is exactly when the most
// is lying about. The reaper is a detached /bin/sh whose stdin is a pipe held open by this process.
// It blocks on that pipe; when the pipe closes (this process is gone, however it went) it makes
// ONE attempt to remove the root and exits. What it guarantees, each with a test in
// test/test-tmp.test.mjs:
//   (a) the script itself re-checks its arguments before removing anything. It is given two: the
//       temp directory the root was made in — the resolved path this helper used, passed along
//       rather than worked out a second time from the shell's environment, where TMP and TEMP
//       are not looked at — and the root. The root must be exactly
//       `<that directory>/tile-test-<digits>-<8 hex>`, the directory an absolute path with no
//       `.`, `..` or empty component, and the root a real directory — not a symlink — whose
//       owner is the uid `id -u` reports. Anything else is refused (exit 65) and nothing is
//       removed; a root that is already gone — the normal case, after a clean exit — is exit 0;
//   (b) both reach it as argv elements ("$1", "$2"), never as text inside the script;
//   (c) one attempt, then exit: no polling, no retry, no respawn;
//   (d) only this process holds the pipe's write end (node opens it close-on-exec), so a
//       long-lived child of the test cannot keep the reaper waiting.
//
// A process that imports this while its parent already has a root simply gets its own root INSIDE
// the parent's — the same rule, one level down.
//
// Path length (a constraint, not enforced): the root adds up to 27 bytes to every temp path. A Chromium that puts its `.org.chromium.Chromium.<6>/SingletonSocket` in the temp directory then needs 73 bytes below it, so a temp directory deeper than 30 bytes may break browser smokes on platforms with a 104-byte socket path limit (macOS); measured on Linux with headless Chromium, the smokes bind no Unix socket there at all, and their longest path is a regular file 122 bytes below the temp directory.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The whole reaper. `$1` is the temp directory, `$2` the root in it; nothing is interpolated into
// this text. LC_ALL is exported so that `id` and `ls`, not only the shell, run in the C locale.
export const REAPER_SCRIPT = `
export LC_ALL=C
[ "$#" -eq 2 ] || exit 64
base=$1
root=$2
while IFS= read -r _line; do :; done
case $base in /*) ;; *) exit 65 ;; esac
case "$base/" in */../*|*/./*|*//*) exit 65 ;; esac
name=\${root##*/}
[ "$root" = "$base/$name" ] || exit 65
rest=\${name#tile-test-}
[ "$rest" != "$name" ] || exit 65
pid=\${rest%-*}
hex=\${rest##*-}
[ "$rest" = "$pid-$hex" ] || exit 65
case $pid in ''|*[!0-9]*) exit 65 ;; esac
case $hex in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;
  *) exit 65 ;;
esac
[ ! -L "$root" ] || exit 65
[ -e "$root" ] || exit 0
[ -d "$root" ] || exit 65
uid=$(id -u) || exit 65
case $uid in ''|*[!0-9]*) exit 65 ;; esac
set -f
set -- $(ls -ldn -- "$root")
[ "$3" = "$uid" ] || exit 65
rm -rf -- "$root"
`;

const MARK = 'TILE_TEST_TMP';

/** The environment that makes `dir` a process's temp directory on every platform: os.tmpdir()
 *  reads TMPDIR on POSIX and TEMP, then TMP, on Windows. A test that starts a child under a temp
 *  directory of its choosing passes all three — `env: { ...process.env, ...tempEnv(dir) }` — or
 *  the child keeps writing into the parent's root on one platform or the other. */
export const tempEnv = (dir) => ({ TMPDIR: dir, TMP: dir, TEMP: dir });

function setup() {
  // Imported twice in one process (two URLs for the same file): the first one did the work.
  if (process.env[MARK] && process.env[MARK].startsWith(`${process.pid}:`)) {
    return process.env[MARK].slice(String(process.pid).length + 1);
  }
  // Resolved once, here: the root is made in this directory and the reaper is told this directory.
  const base = path.resolve(os.tmpdir());
  const root = path.join(base, `tile-test-${process.pid}-${randomBytes(4).toString('hex')}`);
  mkdirSync(root, { mode: 0o700 }); // no `recursive`: an existing path is an error, not a root

  if (process.platform !== 'win32') {
    try {
      // `detached` puts it in its own session: a signal sent to the test's process group does not
      // reach it. stdout/stderr are discarded so it holds nothing else open.
      const reaper = spawn('/bin/sh', ['-c', REAPER_SCRIPT, 'tile-test-reaper', base, root], {
        detached: true,
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      reaper.on('error', () => {}); // no /bin/sh: removal on exit still happens
      reaper.stdin.on('error', () => {});
      // Neither the child nor the pipe may keep this process alive.
      reaper.unref();
      reaper.stdin.unref();
      // …but the pipe must stay open for as long as the process lives.
      globalThis[Symbol.for('tile.test-tmp.reaper')] = reaper;
    } catch { /* same: removal on exit only */ }
  }

  Object.assign(process.env, tempEnv(root));
  process.env[MARK] = `${process.pid}:${root}`;

  process.on('exit', () => {
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the reaper tries once more */ }
  });
  return root;
}

/** This process's temp root — also what `os.tmpdir()` now returns. */
export const testTmpRoot = setup();
