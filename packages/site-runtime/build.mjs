#!/usr/bin/env node
// site-runtime build — the renderer's own page scripts as ONE flat folder of plain files.
//
//   node packages/site-runtime/build.mjs [--out DIR] [--commit SHA]
//        DIR defaults to packages/site-runtime/dist/<version> (scratch, ignored by git) and must
//        not exist yet, or be empty.
//
// WHY. A host that serves many people's sites under one domain may want a content-security policy
// in which a site's own origin is never a script source. The renderer's scripts then have to come
// from somewhere else, by URL: `<script src="<SCRIPT_BASE>/site-runtime/<version>/<file>">` (see
// packages/sitetile/astro/src/lib/script-base.mjs, which builds those URLs). This builds the folder
// those URLs name. A page loads it ONLY when the build is given SCRIPT_BASE; without it no page,
// layout or config emits one of these URLs, so a
// site build is byte for byte what it was. Publishing a version is a deployment's own step.
//
// WHAT A BUILT FOLDER IS, and what this refuses to write:
//   · FLAT. Every file is `<name>.js` with a plain name, directly in the folder: the registry that
//     serves it answers `/corals/<id>/<version>/<file>` and nothing deeper. Module entries share
//     code through esbuild's split chunks (`chunk-<hash>.js`), in the same folder.
//   · SELF-CONTAINED. A file imports only `./<another file of this folder>`. The one URL that leaves
//     the folder is the inbox bubble's, a constant built from import.meta.url (glue.mjs).
//   · CLASSIC WHERE IT MUST BE. A parser-blocking entry (`kind: 'classic'`) is a script, never a
//     module: no import, no export, compiled as a script before it is written.
//   · SCANNED. scripts/runtime-scan.mjs runs over every file, with ./runtime-scan.exceptions.json as
//     the only list of what it may find; a finding outside it, or an exception that matched
//     nothing, stops the build.
//   · DESCRIBED. manifest.json names the version, the commit, the pinned coral versions, every
//     entry with its kind, and every file with its SHA-256 and size.
//   · STAMPED like a coral (packages/dynamic-corals/build.mjs): every file opens with
//     `/*! site-runtime@<version> +<commit> … */`, and every entry ends by registering its version on
//     window.__coralVersions, guarded so the file stays importable where there is no window.
// Every check runs before anything is written: a refused build leaves no folder behind.
//
// PINS. package.json `pins` fixes the exact version of every coral the runtime loads, today only
// `inbox-bubble`. It must be at or above APPBAR_CORAL_FLOOR (lib/appbar.mjs: the first bubble that
// joins the installed-app bar) and no newer than the bubble this engine's source holds.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tokenize, scanSource, applyExceptions, loadExceptions } from '../../scripts/runtime-scan.mjs';
import { scriptBaseReader, RUNTIME_ID } from '../sitetile/astro/src/lib/script-base.mjs';
import { APPBAR_CORAL_FLOOR } from '../sitetile/astro/src/lib/appbar.mjs';
import { ENTRIES } from './entries.mjs';
import { RUNTIME_DIR, EXACT_VERSION, readPackage, inboxFormModule, headScript } from './glue.mjs';

export { RUNTIME_DIR, readPackage, inboxFormModule, headScript };

const REPO = path.join(RUNTIME_DIR, '../..');
const ASTRO = path.join(REPO, 'packages/sitetile/astro');
export const DEFAULT_EXCEPTIONS = path.join(RUNTIME_DIR, 'runtime-scan.exceptions.json');
const ENGINE_BUBBLE = path.join(REPO, 'packages/dynamic-corals/inbox-bubble/package.json');

export class RuntimeBuildError extends Error {
  constructor(problems) {
    super(`site-runtime: the build was refused, nothing was written:\n  ${problems.join('\n  ')}`);
    this.name = 'RuntimeBuildError';
    this.problems = problems;
  }
}

// esbuild from the renderer's own install — the one Astro bundles these same sources with. Never
// whatever is on PATH: a bundler nobody chose is how two machines ship different bytes.
const requireFromAstro = createRequire(path.join(ASTRO, 'package.json'));
export function esbuildAvailable() {
  try { requireFromAstro.resolve('esbuild'); return true; } catch { return false; }
}

// ── Pins ─────────────────────────────────────────────────────────────────────────────────────────
const cmp = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
};

/** Problems with `pins` (empty when there are none). */
export function checkPins(pins, { floor, engineVersion }) {
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) return ['pins: not an object'];
  const problems = [];
  for (const k of Object.keys(pins)) if (k !== 'inbox-bubble') problems.push(`unknown pin ${JSON.stringify(k)}: the runtime loads no other coral`);
  if (!Object.hasOwn(pins, 'inbox-bubble')) return [...problems, 'no inbox-bubble pin: the bubble loader needs an exact coral version'];
  const v = pins['inbox-bubble'];
  if (typeof v !== 'string' || !EXACT_VERSION.test(v)) return [...problems, `inbox-bubble pin ${JSON.stringify(v)} is not an exact version (major.minor.patch; never a channel or a range)`];
  if (cmp(v, floor) < 0) problems.push(`inbox-bubble pin ${v} is below the floor ${floor} (APPBAR_CORAL_FLOOR: the first bubble that joins the app bar)`);
  if (cmp(v, engineVersion) > 0) problems.push(`inbox-bubble pin ${v} is newer than the engine's own inbox-bubble (${engineVersion})`);
  return problems;
}

// ── Layout ───────────────────────────────────────────────────────────────────────────────────────
// A file name is valid exactly when script-base.mjs would build a URL for it — one grammar, read
// from the module that writes the URLs, not a second copy of it here.
const NAMES = scriptBaseReader({ SCRIPT_BASE: 'https://runtime.example/corals' });
const plainName = (n) => { try { NAMES.runtimeSrc(n, '0.0.0'); return true; } catch { return false; } };
const isDot = (t) => t && t.type === 'punct' && (t.value === '.' || t.value === '?.');
const isP = (t, v) => t && t.type === 'punct' && t.value === v;

/** Every module specifier written as a literal in `text`: `import "x"`, `… from "x"`, `import("x")`. */
function specifiers(text) {
  const T = tokenize(text), out = [];
  for (let k = 0; k < T.length; k++) {
    const t = T[k], next = T[k + 1];
    if (t.type !== 'name' || isDot(T[k - 1])) continue;
    if (t.value === 'from' && next?.type === 'string') out.push(next.value);
    else if (t.value === 'import' && next?.type === 'string') out.push(next.value);
    else if (t.value === 'import' && isP(next, '(') && T[k + 2]?.type === 'string' && isP(T[k + 3], ')')) out.push(T[k + 2].value);
  }
  return out;
}

/** Problems with a built folder, given as Map<file name, text>. */
export function checkLayout(files) {
  const problems = [];
  for (const [name, text] of files) {
    if (!plainName(name)) problems.push(`${JSON.stringify(name)}: not a plain runtime file name (letters, digits, "_" or "-", then ".js"; no folder)`);
    for (const spec of specifiers(text)) {
      const m = /^\.\/([^/?#]+)$/.exec(spec);
      if (!m || !plainName(m[1]) || !files.has(m[1])) problems.push(`${name}: imports ${JSON.stringify(spec)}, which is not ./<a file of this folder>`);
    }
  }
  return problems;
}

/** Problems with a classic (parser-blocking) file: it must compile as a script and never import or export. */
export function checkClassic(name, text) {
  const problems = [];
  try { new vm.Script(text, { filename: name }); } catch (e) { problems.push(`${name}: not a valid classic script (${e.message})`); }
  const T = tokenize(text);
  for (let k = 0; k < T.length; k++) {
    const t = T[k];
    if (t.type !== 'name' || (t.value !== 'import' && t.value !== 'export')) continue;
    if (isDot(T[k - 1]) || isP(T[k + 1], ':')) continue; // `o.import`, `{ import: 1 }`
    problems.push(`${name}:${t.line}:${t.col}: a classic script must not use \`${t.value}\``);
  }
  return problems;
}

// ── Build ────────────────────────────────────────────────────────────────────────────────────────
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const VIRTUAL = 'site-runtime-entry';

/** The renderer's import aliases (astro.config.mjs `vite.resolve.alias`), so its modules bundle here
 *  as they bundle there. build.test.mjs reads the config and fails if the two lists part. */
export const ALIASES = Object.freeze({
  '@sitetile': path.join(ASTRO, '../site-core.js'),
  '@pwa': path.join(ASTRO, '../../pwa/pwa-core.mjs'),
  '@icons': path.join(ASTRO, '../icon-core.mjs'),
  '@emit': path.join(ASTRO, '../../emit'),
});

export async function buildRuntime({ outDir, entries = ENTRIES, commit, exceptionsFile = DEFAULT_EXCEPTIONS } = {}) {
  if (!outDir) throw new Error('site-runtime: pass outDir');
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error(`site-runtime: ${outDir} is not empty; a release folder is written once, whole`);
  commit ??= execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RUNTIME_DIR, encoding: 'utf8' }).trim();
  if (!/^[0-9a-z]{1,40}$/.test(commit)) throw new Error('site-runtime: the commit must be a plain hex id');

  const { version, pins } = readPackage();
  const problems = [];
  if (typeof version !== 'string' || !EXACT_VERSION.test(version)) problems.push(`package.json version ${JSON.stringify(version)} is not an exact version`);
  const engineVersion = JSON.parse(fs.readFileSync(ENGINE_BUBBLE, 'utf8')).version;
  problems.push(...checkPins(pins, { floor: APPBAR_CORAL_FLOOR, engineVersion }));
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.name)) problems.push(`entry ${e.name} is listed twice`);
    seen.add(e.name);
    if (e.kind !== 'module' && e.kind !== 'classic') problems.push(`entry ${e.name}: unknown kind ${JSON.stringify(e.kind)}`);
  }
  if (problems.length) throw new RuntimeBuildError(problems);

  const stamp = `/*! ${RUNTIME_ID}@${version} +${commit} — generated by packages/site-runtime/build.mjs, do not edit */\n`;
  const trailer = `\nif (typeof window !== 'undefined') (window.__coralVersions=window.__coralVersions||{})['${RUNTIME_ID}']='${version}';\n`;
  const files = new Map();
  const entryNames = new Set(entries.map((e) => e.name));

  // Modules: one esbuild run, so shared code is split into chunks once.
  const modules = entries.filter((e) => e.kind === 'module');
  if (modules.length) {
    const esbuild = requireFromAstro('esbuild');
    const virtual = new Map(modules.filter((e) => !e.file).map((e) => [e.name, e]));
    const result = await esbuild.build({
      entryPoints: modules.map((e) => ({ in: e.file ?? `${VIRTUAL}:${e.name}`, out: e.name.replace(/\.js$/, '') })),
      bundle: true, splitting: true, format: 'esm', platform: 'browser', target: 'es2020', charset: 'utf8',
      outdir: outDir, write: false, entryNames: '[name]', chunkNames: 'chunk-[hash]',
      absWorkingDir: REPO, logLevel: 'silent', alias: { ...ALIASES },
      plugins: [{
        name: VIRTUAL,
        setup(b) {
          b.onResolve({ filter: new RegExp(`^${VIRTUAL}:`) }, (a) => ({ path: a.path.slice(VIRTUAL.length + 1), namespace: VIRTUAL }));
          b.onLoad({ filter: /.*/, namespace: VIRTUAL }, (a) => ({ contents: virtual.get(a.path).contents, resolveDir: virtual.get(a.path).resolveDir, loader: 'js' }));
        },
      }],
    }).catch((e) => { throw new RuntimeBuildError((e.errors ?? [e]).map((x) => `esbuild: ${x.text ?? x.message}`)); });
    for (const f of result.outputFiles) {
      const name = path.relative(outDir, f.path).split(path.sep).join('/');
      files.set(name, stamp + f.text + (entryNames.has(name) ? trailer : ''));
    }
  }
  // Classic files are written as the text they are: the same bytes the layout inlines today.
  for (const e of entries.filter((x) => x.kind === 'classic')) {
    if (files.has(e.name)) { problems.push(`${e.name}: a classic entry and a module output share the name`); continue; }
    files.set(e.name, stamp + e.text + trailer);
    problems.push(...checkClassic(e.name, files.get(e.name)));
  }

  problems.push(...checkLayout(files));
  const findings = [];
  for (const [name, text] of files) for (const f of scanSource(text)) findings.push({ file: name, ...f });
  const scan = applyExceptions(findings, loadExceptions(exceptionsFile));
  for (const f of scan.failures) problems.push(`${f.file}:${f.line}:${f.col}: ${f.rule} — ${f.construct}`);
  for (const x of scan.dead) problems.push(`exception #${x.index + 1} (${x.file}, ${x.rule}) matched nothing — remove it`);
  for (const x of scan.short) problems.push(`exception #${x.index + 1} allows ${x.count} in ${x.file} but matched ${x.matched}`);
  if (problems.length) throw new RuntimeBuildError(problems);

  // Every order written to disk is UTF-16 code-unit order, never a locale's collation (which may
  // differ between machines): the same bytes for the same inputs everywhere.
  const names = [...files.keys()].sort(byCodeUnit);
  const manifest = {
    id: RUNTIME_ID, version, commit, pins,
    entries: entries.map((e) => ({ file: e.name, kind: e.kind })).sort((a, b) => byCodeUnit(a.file, b.file)),
    files: Object.fromEntries(names.map((n) => [n, { sha256: sha256(files.get(n)), bytes: Buffer.byteLength(files.get(n)) }])),
  };
  fs.mkdirSync(outDir, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(outDir, n), files.get(n));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { manifest, files: names, scan };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (flag) => { const i = process.argv.indexOf(flag); return i < 0 ? undefined : process.argv[i + 1]; };
  const outDir = path.resolve(arg('--out') ?? path.join(RUNTIME_DIR, 'dist', readPackage().version));
  try {
    const { manifest } = await buildRuntime({ outDir, commit: arg('--commit') });
    const total = Object.values(manifest.files).reduce((s, f) => s + f.bytes, 0);
    console.log(`+ ${RUNTIME_ID}@${manifest.version} → ${outDir}: ${manifest.entries.length} entries, ${Object.keys(manifest.files).length} files, ${total} bytes; pins ${JSON.stringify(manifest.pins)}`);
  } catch (e) {
    console.error(e instanceof RuntimeBuildError ? e.message : `site-runtime: ${e.message}`);
    process.exit(1);
  }
}
