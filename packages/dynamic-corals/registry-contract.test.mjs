// The registry/channel contract, generalised over EVERY registry-participant coral — is this
// coral actually DISTRIBUTED, or does it only exist in the tree?
//   run: node packages/dynamic-corals/registry-contract.test.mjs
//
// A coral reaches a page through the registry: `/corals/<coral>/v0/<coral>.js` resolves the
// channel in registry/manifest.json to a version, then serves registry/versions/<coral>/<version>/.
// Three separate files therefore have to agree — the manifest, the artifact on disk, and the
// coral's own package.json — and each of them is edited by hand at a different moment.
//
// 🩸 The registry has been bitten by exactly this seam twice already, both recorded next door (see
// sponsor-registry.test.mjs, which held this whole file's job until now): deploy.sh verified two
// hard-coded coral names while a third was published unchecked (2026-08-19), and release.mjs exists
// because a fresh version number was shipped over a stale bundle three times in a row. Both
// failures pass every check that reads only ONE of the three files.
//
// This generalises that same check from sponsor alone to every registry participant — read from
// corals.mjs, never hand-listed, so the day a fifth one is added it is covered automatically and
// `qr`/`drawer` (Cardtile-served, no channels) cannot silently drift in.
//
// 🔴 LAG IS TOLERATED ON PURPOSE. A release that moves several layered corals' channel pointers
// together may legitimately hold one coral's channel behind its own package version for a while —
// a held pointer is not a stale one, and requiring channel == package version here would be wrong
// for three of the four registry corals as this is written. What still has to be true regardless:
// the version a coral claims is actually published, not just bumped in package.json; every channel
// points at something actually published, not a version name nobody built; a channel is never AHEAD
// of the version it is meant to describe, because a channel cannot serve a version its own source
// does not yet describe; and the source manifest — even while it legitimately lags the package
// version — agrees with the immutable published manifest once the SAME package-version
// normalisation build.mjs applies is applied to it. Strict channel == package-version equality is
// not the rule and is not coming back: `latest` is the dogfood channel a release is allowed to lead
// with, and a coral may legitimately be published on one major only.
//
// 🔴 WHAT A HELD POINTER MAY NOT DO IS BREAK A DECLARED SITE. The rule on the channels themselves is
// wholeness (see "channel wholeness" below): every major channel (`v<N>`) of every registry
// participant serves an artifact that layers its CSS when a site declares layered coral CSS, unless
// the coral is classified as shipping no CSS or as exempt with a reason. `latest` is not checked for
// wholeness, for the same lag reason as above.
//
// 🔴 It SKIPS BY NAME rather than passing when handed no registry, and that distinction is the
// whole reason this file exists. Every failure it was written for — a channel pointing at an
// artifact nobody built, a fresh version number over a stale bundle — is invisible to a check that
// quietly succeeds when it cannot look. "I could not look" and "I looked and it is fine" must never
// print the same thing. The synthetic fixtures below need no registry at all and always run, real
// or not; only the checks against a REAL handed registry are gated on `CORAL_REGISTRY`.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCoralManifest, normalizeManifestForVersion } from './manifest-schema.mjs';
import { REGISTRY_CORALS } from './corals.mjs';
import { DYNAMIC_CORAL_CSS_ATTR } from './shared/dynamic-coral-css.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));   // packages/dynamic-corals
const CORALS_DIR = HERE;

// 🔴 The REGISTRY is a DEPLOYMENT's, not this repo's — same reasoning as sponsor-registry.test.mjs
// and build.mjs's own --registry flag. No path to it, and nothing about it, is committed here; it
// arrives at runtime through `CORAL_REGISTRY`, the same variable build.mjs publishes into.
const REGISTRY_ROOT = process.env.CORAL_REGISTRY || join(CORALS_DIR, 'registry');
const MANIFEST_PATH = join(REGISTRY_ROOT, 'manifest.json');

/**
 * These corals use plain `major.minor.patch` numbers with no pre-release or build suffix, so a
 * numeric compare is honest here; anything else is a shape this cannot compare and should say so
 * rather than fall back to string ordering, which gets e.g. "0.10.9" vs "0.10.10" wrong.
 */
function compareVersions(a, b) {
  const toParts = (v) => {
    const parts = String(v).split('.');
    if (parts.length !== 3 || !parts.every((part) => /^\d+$/.test(part))) {
      throw new Error(`not a plain major.minor.patch version: ${v}`);
    }
    return parts.map(Number);
  };
  const [aMajor, aMinor, aPatch] = toParts(a);
  const [bMajor, bMinor, bPatch] = toParts(b);
  if (aMajor !== bMajor) return aMajor - bMajor;
  if (aMinor !== bMinor) return aMinor - bMinor;
  return aPatch - bPatch;
}

const artifactPath = (registryRoot, coral, version) =>
  join(registryRoot, 'versions', coral, version, `${coral}.js`);
const versionManifestPath = (registryRoot, coral, version) =>
  join(registryRoot, 'versions', coral, version, 'manifest.json');

/**
 * The one guard: does `name`'s registry/channel state, read from `registryRoot`, actually hold?
 * Shared between the real four registry participants (below, gated on a real handed registry) and
 * every synthetic fixture (further below, gated on nothing) — one implementation of "does the
 * contract hold", not a copy for corals and a second copy for the tests that probe it.
 *
 * Reads, never writes — see "the guard never writes to the registry it is handed" further down.
 */
function checkRegistryContract({ name, coralDir, registryRoot }) {
  const pkg = JSON.parse(readFileSync(join(coralDir, 'package.json'), 'utf8'));
  const version = pkg.version;

  // (1) the coral's OWN current version has an immutable published artifact.
  assert.ok(existsSync(artifactPath(registryRoot, name, version)),
    `${name}@${version} (from package.json) has no published artifact under versions/${name}/${version}/ — bumped but never published`);

  const registryManifest = JSON.parse(readFileSync(join(registryRoot, 'manifest.json'), 'utf8'));
  const channels = registryManifest[name];
  assert.ok(channels && typeof channels === 'object',
    `${name} has no channel entry in registry/manifest.json — no site can load it`);

  // (2)+(3)+(4) `latest` and the channel of the coral's OWN major (`v0` for 0.x, `v1` for 1.x) both
  // exist; every channel resolves to something published and none is ahead of the coral's own
  // current version — a channel cannot serve a version its own source does not yet describe. Behind
  // is fine (see the lag-tolerance note at the top of this file).
  // (4b) tile#284 — 🔴 A CHANNEL IS A MAJOR. Every channel named `v<N>` resolves to an N.x version:
  // a breaking release is a new major on a new channel, and `v0` keeps serving the 0.x contract its
  // hosts were written for. Without this, `{ v0: '1.0.0' }` (an old host silently handed the breaking
  // release) or a swapped `{ v0: '1.0.0', v1: '0.1.0' }` passed every check above.
  const majorOf = (v) => Number(String(v).split('.')[0]);
  const ownChannel = `v${majorOf(version)}`;
  const majorChannels = Object.keys(channels).filter((c) => /^v\d+$/.test(c));
  for (const channel of [...new Set(['latest', ownChannel, ...majorChannels])]) {
    const channelVersion = channels[channel];
    assert.ok(channelVersion,
      `${name} has no ${channel} channel in registry/manifest.json — no site can load it`);
    assert.ok(existsSync(artifactPath(registryRoot, name, channelVersion)),
      `${name} ${channel} points at ${channelVersion}, which has no published artifact under versions/${name}/${channelVersion}/`);
    assert.ok(compareVersions(channelVersion, version) <= 0,
      `${name} ${channel} points at ${channelVersion}, which is ahead of this coral's own version ${version} — `
      + 'a channel cannot serve a version its own source does not yet describe');
    const named = /^v(\d+)$/.exec(channel);
    assert.ok(!named || majorOf(channelVersion) === Number(named[1]),
      `${name} ${channel} points at ${channelVersion}, a ${majorOf(channelVersion)}.x version — channel ${channel} serves ${named && named[1]}.x only `
      + '(a breaking release is a new major on a new channel; an old major\'s channel is never repointed to it)');
  }

  const sourceManifest = JSON.parse(readFileSync(join(coralDir, 'manifest.json'), 'utf8'));
  const sourceVersion = String(sourceManifest.version ?? '');

  // (5) the RAW source manifest is schema-valid at its OWN stored identity. It is not compared to
  // the package version here — package.json is release-version authority, and the raw source
  // manifest is free to still lag it right up until the next build (see normalizeManifestForVersion
  // for the rewrite that happens between here and publication).
  const ownIdentity = validateCoralManifest(sourceManifest, { name, version: sourceVersion });
  assert.ok(ownIdentity.ok,
    `${name} source manifest.json is not schema-valid at its own stored identity (${sourceVersion}): `
    + [...ownIdentity.missing.map((f) => `missing ${f}`), ...ownIdentity.mismatches].join('; '));

  // (6) the source manifest, after EXACTLY build.mjs's package-version normalisation (shared, not
  // reimplemented — see the import above), equals the immutable manifest published beside the
  // coral's own current version. Comparing the RAW source manifest's stored version/source against
  // the package version directly would be wrong: it would be red whenever the source manifest
  // legitimately still lags, which today is three of the four registry corals.
  const { manifest: normalized } = normalizeManifestForVersion(sourceManifest, version);
  const publishedManifestPath = versionManifestPath(registryRoot, name, version);
  assert.ok(existsSync(publishedManifestPath),
    `${name}@${version} has a published artifact but no manifest.json beside it under versions/${name}/${version}/`);
  const publishedManifest = JSON.parse(readFileSync(publishedManifestPath, 'utf8'));
  assert.deepEqual(publishedManifest, normalized,
    `${name}@${version}'s published manifest.json does not equal its source manifest after build.mjs's own package-version normalisation`);
}

// ── synthetic fixtures — never touch the real registry, always run, registry or no registry ────
//
// Build every fixture in a mkdtemp directory (never a real coral dir, never the real registry).
function buildFixture({
  name = 'fixture-coral',
  packageVersion,
  sourceVersion = packageVersion,
  channelVersion = packageVersion,
  publishPackageVersion = true,
  publishChannelVersionArtifact = true,
  mutateImmutableManifest = null,
  channels = null,          // the fixture's channel table; default: v0, latest and its own major at channelVersion
  extraVersions = [],       // more already-published versions (a v0 kept on 0.x while v1 serves 1.x)
}) {
  const tmp = mkdtempSync(join(tmpdir(), 'registry-contract-fixture-'));
  const coralDir = join(tmp, 'coral');
  const registryRoot = join(tmp, 'registry');
  mkdirSync(coralDir, { recursive: true });

  writeFileSync(join(coralDir, 'package.json'),
    JSON.stringify({ name: `@example/${name}`, version: packageVersion, private: true, type: 'module' }, null, 2) + '\n');

  // RFC 2606 reserved name only — this repo is public and MIT, and this fixture is never published.
  const sourceManifest = {
    name, version: sourceVersion, author: 'Example', license: 'MIT',
    source: `https://example.test/corals/${name}/${sourceVersion}/${name}.js`,
    requires: [], calls: ['GET https://example.test/data'], stores: ['none'],
    paid: false, funding: null, without: 'No fallback.', capabilities: [],
  };
  writeFileSync(join(coralDir, 'manifest.json'), JSON.stringify(sourceManifest, null, 2) + '\n');

  mkdirSync(registryRoot, { recursive: true });

  if (publishPackageVersion) {
    const dir = join(registryRoot, 'versions', name, packageVersion);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.js`), '/* fixture bundle */\n');
    const { manifest: normalized } = normalizeManifestForVersion(sourceManifest, packageVersion);
    const immutableManifest = mutateImmutableManifest ? mutateImmutableManifest(normalized) : normalized;
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(immutableManifest, null, 2) + '\n');
  }

  if (channelVersion !== packageVersion && publishChannelVersionArtifact) {
    // A historical already-published version names ITSELF, not the current package version — at
    // the moment IT was published, package.json and the source manifest agreed.
    const dir = join(registryRoot, 'versions', name, channelVersion);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.js`), '/* fixture bundle (historical channel version) */\n');
    const historicalManifest = {
      ...sourceManifest, version: channelVersion,
      source: `https://example.test/corals/${name}/${channelVersion}/${name}.js`,
    };
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(historicalManifest, null, 2) + '\n');
  }

  for (const v of extraVersions) {
    const dir = join(registryRoot, 'versions', name, v);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.js`), '/* fixture bundle (older major) */\n');
  }

  // Default: `latest` and the channel of channelVersion's own major (a channel is a major, tile#284).
  const table = channels ?? { latest: channelVersion, [`v${String(channelVersion).split('.')[0]}`]: channelVersion };
  writeFileSync(join(registryRoot, 'manifest.json'), JSON.stringify({ [name]: table }, null, 2) + '\n');

  return { tmp, name, coralDir, registryRoot };
}

function withFixture(opts, run) {
  const fx = buildFixture(opts);
  try {
    run(fx);
  } finally {
    rmSync(fx.tmp, { recursive: true, force: true });
  }
}

test('CONTROL on the lag tolerance: channel behind package version, package version published, immutable manifest matching the normalised source manifest — green', () => {
  // Exactly today's legitimate shape (see square-shop/inbox-bubble/sponsor's real state): the
  // channel still points at an older already-published version while a newer package version has
  // also been published and not yet promoted to the channel. Without this control, a guard that
  // simply refused everything would look correct.
  withFixture({ packageVersion: '1.0.1', sourceVersion: '1.0.0', channelVersion: '1.0.0' }, (fx) => {
    assert.doesNotThrow(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }));
  });
});

test('a channel pointing at an unpublished version is red', () => {
  withFixture({
    packageVersion: '1.1.0', channelVersion: '1.0.0', publishChannelVersionArtifact: false,
  }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /has no published artifact under versions\//);
  });
});

test('a channel ahead of the package version is red', () => {
  withFixture({ packageVersion: '1.0.0', channelVersion: '1.1.0' }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /is ahead of this coral's own version/);
  });
});

test('the package version having no published artifact is red', () => {
  withFixture({
    packageVersion: '2.0.0', channelVersion: '1.9.0', publishPackageVersion: false,
  }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /bumped but never published/);
  });
});

test('a normalised source manifest that disagrees with the immutable version manifest is red', () => {
  withFixture({
    packageVersion: '1.0.0',
    mutateImmutableManifest: (manifest) => ({ ...manifest, capabilities: ['money'] }),
  }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /does not equal its source manifest after build\.mjs's own package-version normalisation/);
  });
});

// tile#284 — a breaking release is a new major on a new channel: 1.x needs `v1`, and `v0` keeps the
// 0.x contract its hosts were written for. (text-edit itself was never published on v0: it is on v1
// and latest only. The fixtures below are synthetic.)
test('tile#284: a 1.x coral with no v1 channel is red, even when v0 and latest exist', () => {
  withFixture({ packageVersion: '1.0.0', channels: { v0: '1.0.0', latest: '1.0.0' } }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /has no v1 channel in registry\/manifest\.json/);
  });
});

test('tile#284 (codex r2): v0 repointed to the breaking 1.0.0 while v1 exists is red', () => {
  withFixture({ packageVersion: '1.0.0', channels: { v0: '1.0.0', v1: '1.0.0', latest: '1.0.0' } }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /v0 points at 1\.0\.0, a 1\.x version — channel v0 serves 0\.x only/);
  });
});

test('tile#284 (codex r2): swapped majors — v0 on 1.0.0, v1 on 0.1.0 — is red', () => {
  withFixture({ packageVersion: '1.0.0', extraVersions: ['0.1.0'], channels: { v0: '1.0.0', v1: '0.1.0', latest: '1.0.0' } }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /channel v[01] serves [01]\.x only/);
  });
  // and each half alone is red with its own name
  withFixture({ packageVersion: '1.0.0', extraVersions: ['0.1.0'], channels: { v0: '0.1.0', v1: '0.1.0', latest: '1.0.0' } }, (fx) => {
    assert.throws(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }),
      /v1 points at 0\.1\.0, a 0\.x version — channel v1 serves 1\.x only/);
  });
});

test('tile#284 CONTROL: a 0.x coral on v0 and latest — green', () => {
  withFixture({ packageVersion: '0.3.0', channelVersion: '0.2.0' }, (fx) => {
    assert.doesNotThrow(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }));
  });
});

test('tile#284 CONTROL: v0 kept on 0.1.0 while v1 and latest serve 1.0.0 — green', () => {
  withFixture({ packageVersion: '1.0.0', extraVersions: ['0.1.0'], channels: { v0: '0.1.0', v1: '1.0.0', latest: '1.0.0' } }, (fx) => {
    assert.doesNotThrow(() =>
      checkRegistryContract({ name: fx.name, coralDir: fx.coralDir, registryRoot: fx.registryRoot }));
  });
});

test('CONTROL: the participant set really is the eight from the table, derived, not hand-listed', () => {
  // Without this, a guard that iterated an accidentally-wrong list would look correct. Derived from
  // corals.mjs — the same table build.mjs itself reads — never hand-listed here, so a fifth
  // registry participant is covered automatically and qr/drawer cannot silently drift in.
  assert.deepEqual([...REGISTRY_CORALS].sort(), ['countdown', 'dock', 'events', 'inbox-bubble', 'repo-facts', 'sponsor', 'square-shop', 'text-edit']);
});

// ── channel wholeness — a site that declares layered coral CSS gets it from EVERY coral ─────────
//
// A site that declares layered coral CSS is stamped `data-dynamic-coral-css="layered"` on its
// document root, and a layer-capable coral then wraps its package CSS in `@layer reef.corals { … }`,
// below the site's own theme (shared/dynamic-coral-css.mjs). A coral whose major channel still
// serves a legacy build injects its CSS unlayered, and unlayered CSS outranks every layer: that one
// coral's rules beat the site's theme, and the declaration no longer holds for the site as a whole.
// Sites load a coral from its major channel (`v<N>`), so every major channel is checked; `latest`
// is the dogfood channel and may lead (the lag tolerance at the top of this file), so it is not.
//
// 🔴 CLASSIFICATION IS TOTAL. Layer capability is detected POSITIVELY in the served bytes: the
// declaration attribute the wrap reads, and the wrap itself. An artifact that does not show both
// passes only when its coral is named in WHOLENESS_CLASSIFICATION — as `no-css` (and then its
// artifact must inject no stylesheet: checked, not assumed) or as `exempt` with the reason no
// declared site's page loads it. "No stylesheet detected" never passes an unclassified coral: a
// detector that misses a new way of injecting CSS would otherwise wave a new CSS-shipping coral
// through, which is exactly the failure this check exists for.
const WHOLENESS_CLASSIFICATION = {
  'repo-facts': { kind: 'no-css' },
  'text-edit': {
    kind: 'exempt',
    reason: 'editing affordances for a host\'s own framed preview, not CSS a visitor\'s page loads: '
      + 'the host injects it into the preview it frames (metadata `listed: false`, served on `v1` only), '
      + 'and the renderer emits no text-edit script into a generated site',
  },
};

const LAYER_WRAP = '@layer reef.corals';

/** Layer-capable: the served bytes read the declaration attribute AND carry the wrap. */
const isLayerCapable = (js) => js.includes(DYNAMIC_CORAL_CSS_ATTR) && js.includes(LAYER_WRAP);

/** Every way a coral artifact here puts a stylesheet on a page (a `<style>` element, markup, a
 *  constructed sheet, a stylesheet link). Used only to prove a `no-css` classification and to say
 *  more in a failure message — never to pass an unclassified coral. */
const STYLESHEET_INJECTION =
  /createElement\(\s*["'`]style["'`]\s*\)|<style[\s>]|adoptedStyleSheets|\bCSSStyleSheet\b|\.insertRule\(|rel=["']?stylesheet/;

/**
 * The wholeness guard for one coral, read from `registryRoot`. Shared, like checkRegistryContract,
 * between the real participants (gated on a handed registry) and the synthetic fixtures below.
 * Reads, never writes.
 */
function checkChannelWholeness({ name, registryRoot, classification = WHOLENESS_CLASSIFICATION }) {
  const registryManifest = JSON.parse(readFileSync(join(registryRoot, 'manifest.json'), 'utf8'));
  const channels = registryManifest[name];
  assert.ok(channels && typeof channels === 'object',
    `${name} has no channel entry in registry/manifest.json — its wholeness cannot be checked`);
  const majorChannels = Object.keys(channels).filter((c) => /^v\d+$/.test(c)).sort();
  assert.ok(majorChannels.length > 0,
    `${name} has no major channel (v<N>) in registry/manifest.json — no site loads it, and nothing here was checked`);
  const entry = Object.prototype.hasOwnProperty.call(classification, name) ? classification[name] : null;
  for (const channel of majorChannels) {
    const version = channels[channel];
    const path = artifactPath(registryRoot, name, version);
    assert.ok(existsSync(path),
      `${name} ${channel} points at ${version}, which has no published artifact under versions/${name}/${version}/`);
    const js = readFileSync(path, 'utf8');
    if (isLayerCapable(js)) continue;
    const injects = STYLESHEET_INJECTION.test(js);
    if (!entry) {
      assert.fail(`${name} ${channel} serves ${version}, which is not layer-capable (no \`${LAYER_WRAP}\` wrap `
        + `behind \`${DYNAMIC_CORAL_CSS_ATTR}\`)${injects ? ' and injects a stylesheet' : ''}: legacy unlayered CSS `
        + `on a major channel breaks the wholeness of every site that declares layered coral CSS, because this `
        + `coral's rules outrank the site's theme. Repoint ${channel} at a layer-capable published version, or `
        + `classify ${name} in WHOLENESS_CLASSIFICATION; it is unclassified, and an unclassified coral never `
        + 'passes because no stylesheet was detected');
    }
    if (entry.kind === 'no-css') {
      assert.ok(!injects,
        `${name} is classified no-css, but ${channel} serves ${version}, which injects a stylesheet and is not `
        + 'layer-capable: legacy unlayered CSS on a major channel breaks the wholeness of every site that declares '
        + `layered coral CSS. Publish a layer-capable build and repoint ${channel}, or reclassify ${name}`);
      continue;
    }
    assert.ok(entry.kind === 'exempt' && typeof entry.reason === 'string' && entry.reason.trim() !== '',
      `${name} has a WHOLENESS_CLASSIFICATION entry that is neither no-css nor exempt with a reason: ${JSON.stringify(entry)}`);
  }
}

// Fixture bundles: a legacy one injecting unlayered CSS, a layer-capable one carrying the SAME wrap
// source the bundled corals ship (the shared helper's own text, not a string written to pass), and
// one with no CSS at all.
const LEGACY_CSS_JS = '(() => { const s = document.createElement("style"); s.textContent = ".x{color:red}"; document.head.appendChild(s); })();\n';
const LAYERED_CSS_JS = readFileSync(join(CORALS_DIR, 'shared', 'dynamic-coral-css.mjs'), 'utf8') + LEGACY_CSS_JS;
const NO_CSS_JS = '(() => { const el = document.querySelector("[data-dynamic-coral]"); if (el) el.textContent = "ok"; })();\n';

/** A synthetic registry: `channels` for one coral, and `artifacts` mapping each version to its bytes. */
function withWholenessFixture({ name = 'fixture-coral', channels, artifacts }, run) {
  const tmp = mkdtempSync(join(tmpdir(), 'registry-wholeness-fixture-'));
  try {
    const registryRoot = join(tmp, 'registry');
    for (const [version, js] of Object.entries(artifacts)) {
      mkdirSync(join(registryRoot, 'versions', name, version), { recursive: true });
      writeFileSync(artifactPath(registryRoot, name, version), js);
    }
    writeFileSync(join(registryRoot, 'manifest.json'), JSON.stringify({ [name]: channels }, null, 2) + '\n');
    run({ name, registryRoot });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test('wholeness CONTROL: the capability ruler sees the real wrap in every source that ships it, and not in a legacy bundle', () => {
  // Without this, a ruler that matched nothing (or everything) would make every arm below meaningless.
  for (const rel of ['shared/dynamic-coral-css.mjs', 'square-shop/square-shop.js', 'inbox-bubble/inbox-bubble.js']) {
    assert.ok(isLayerCapable(readFileSync(join(CORALS_DIR, rel), 'utf8')), `${rel} carries the wrap and must read as layer-capable`);
  }
  assert.equal(isLayerCapable(LEGACY_CSS_JS), false);
  assert.equal(STYLESHEET_INJECTION.test(LEGACY_CSS_JS), true, 'the stylesheet detector must see a <style> injection');
  assert.equal(STYLESHEET_INJECTION.test(NO_CSS_JS), false);
});

test('wholeness: a legacy artifact on a major channel is red, named by coral, channel and version — even while latest leads with a layer-capable one', () => {
  withWholenessFixture({
    channels: { v0: '0.2.1', latest: '0.2.2' },
    artifacts: { '0.2.1': LEGACY_CSS_JS, '0.2.2': LAYERED_CSS_JS },
  }, (fx) => {
    assert.throws(() => checkChannelWholeness({ ...fx, classification: {} }),
      /fixture-coral v0 serves 0\.2\.1, which is not layer-capable .* and injects a stylesheet: legacy unlayered CSS on a major channel breaks the wholeness/);
  });
});

test('wholeness: every major channel is checked — a legacy v1 is red while v0 is layer-capable', () => {
  withWholenessFixture({
    channels: { v0: '0.3.0', v1: '1.0.0', latest: '1.0.0' },
    artifacts: { '0.3.0': LAYERED_CSS_JS, '1.0.0': LEGACY_CSS_JS },
  }, (fx) => {
    assert.throws(() => checkChannelWholeness({ ...fx, classification: {} }),
      /fixture-coral v1 serves 1\.0\.0, which is not layer-capable/);
  });
});

test('wholeness CONTROL: layer-capable on every major channel is green, and latest is not checked (it may lead or lag)', () => {
  withWholenessFixture({
    channels: { v0: '0.2.2', latest: '0.2.1' },
    artifacts: { '0.2.1': LEGACY_CSS_JS, '0.2.2': LAYERED_CSS_JS },
  }, (fx) => {
    assert.doesNotThrow(() => checkChannelWholeness({ ...fx, classification: {} }));
  });
});

test('wholeness CONTROL: a coral classified no-css whose artifact injects no stylesheet is green', () => {
  withWholenessFixture({ channels: { v0: '0.1.1', latest: '0.1.1' }, artifacts: { '0.1.1': NO_CSS_JS } }, (fx) => {
    assert.doesNotThrow(() => checkChannelWholeness({ ...fx, classification: { [fx.name]: { kind: 'no-css' } } }));
  });
});

test('wholeness: an unclassified CSS-shipping coral is red, and an exempt classification with a reason is what passes it', () => {
  withWholenessFixture({ channels: { v1: '1.1.0', latest: '1.1.0' }, artifacts: { '1.1.0': LEGACY_CSS_JS } }, (fx) => {
    assert.throws(() => checkChannelWholeness({ ...fx, classification: {} }),
      /fixture-coral v1 serves 1\.1\.0, which is not layer-capable .* it is unclassified/);
    assert.doesNotThrow(() =>
      checkChannelWholeness({ ...fx, classification: { [fx.name]: { kind: 'exempt', reason: 'a host-only preview tool' } } }));
    assert.throws(() =>
      checkChannelWholeness({ ...fx, classification: { [fx.name]: { kind: 'exempt', reason: ' ' } } }),
      /neither no-css nor exempt with a reason/);
  });
});

test('wholeness: an unclassified non-capable coral with NO detected stylesheet is still red', () => {
  withWholenessFixture({ channels: { v0: '0.1.0', latest: '0.1.0' }, artifacts: { '0.1.0': NO_CSS_JS } }, (fx) => {
    assert.throws(() => checkChannelWholeness({ ...fx, classification: {} }),
      /fixture-coral v0 serves 0\.1\.0, which is not layer-capable \(.*\): legacy unlayered CSS .* it is unclassified/);
  });
});

test('wholeness: a coral classified no-css whose artifact injects a stylesheet is red', () => {
  withWholenessFixture({ channels: { v0: '0.1.2', latest: '0.1.2' }, artifacts: { '0.1.2': LEGACY_CSS_JS } }, (fx) => {
    assert.throws(() => checkChannelWholeness({ ...fx, classification: { [fx.name]: { kind: 'no-css' } } }),
      /fixture-coral is classified no-css, but v0 serves 0\.1\.2, which injects a stylesheet/);
  });
});

test('wholeness CONTROL: the classification table names only registry participants, each no-css or exempt with a reason', () => {
  for (const [name, entry] of Object.entries(WHOLENESS_CLASSIFICATION)) {
    assert.ok(REGISTRY_CORALS.includes(name), `${name} is classified but is not a registry participant`);
    assert.ok(entry.kind === 'no-css' || (entry.kind === 'exempt' && typeof entry.reason === 'string' && entry.reason.trim() !== ''),
      `${name}: ${JSON.stringify(entry)} is neither no-css nor exempt with a reason`);
  }
});

// ── against a REAL handed registry — SKIP BY NAME when none is given ────────────────────────────
if (existsSync(MANIFEST_PATH)) {
  const registryManifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

  for (const name of REGISTRY_CORALS) {
    test(`${name}: registry/channel contract holds (own version published; latest and own-major channel resolve, never lead; every vN serves N.x; source-manifest identity valid and agrees with the immutable copy after normalisation)`, () => {
      checkRegistryContract({ name, coralDir: join(CORALS_DIR, name), registryRoot: REGISTRY_ROOT });
    });
  }

  test('every coral the manifest carries has the artifact it promises', () => {
    // Not participant-specific on purpose: the 2026-08-19 failure was a deploy that checked two
    // names by hand while a third shipped unverified. Read the manifest, so a coral cannot be added
    // without being checked.
    for (const [coral, channels] of Object.entries(registryManifest)) {
      if (!channels || typeof channels !== 'object') continue;   // the "//" documentation key
      for (const [channel, version] of Object.entries(channels)) {
        assert.ok(existsSync(artifactPath(REGISTRY_ROOT, coral, version)),
          `${coral}@${channel} points at ${version}, which has no artifact under versions/`);
      }
    }
  });

  test('CONTROL: the channel lookup returns nothing for a coral the registry does not carry — qr and drawer are never in the channel table', () => {
    // The live example: qr/drawer are built and versioned under versions/ (Cardtile serves them),
    // and deliberately on no channel at all — see corals.mjs's LOCAL_ONLY_CORALS.
    assert.equal(registryManifest.qr, undefined,
      'qr is Cardtile-served and must never appear in the registry channel table');
    assert.equal(registryManifest.drawer, undefined,
      'drawer is Cardtile-served and must never appear in the registry channel table');
  });

  test('the guard never writes to the registry it is handed', () => {
    const snapshot = (dir) => {
      const out = [];
      const walk = (d, prefix) => {
        for (const entry of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          const full = join(d, entry.name);
          if (entry.isDirectory()) { walk(full, rel); continue; }
          const stat = statSync(full);
          out.push(`${rel}:${stat.size}:${stat.mtimeMs}`);
        }
      };
      walk(dir, '');
      return out;
    };
    // Self-contained — runs every real-registry check itself rather than relying on the tests above
    // having already run in this order, so the proof does not depend on node:test's scheduling.
    const before = snapshot(REGISTRY_ROOT);
    for (const name of REGISTRY_CORALS) {
      checkRegistryContract({ name, coralDir: join(CORALS_DIR, name), registryRoot: REGISTRY_ROOT });
    }
    const after = snapshot(REGISTRY_ROOT);
    assert.deepEqual(after, before,
      'the handed registry changed shape or mtimes after running every check against it — the guard must be read-only');
  });

  for (const name of REGISTRY_CORALS) {
    test(`${name}: channel wholeness holds (every major channel serves layer-capable CSS, or the coral is classified no-css or exempt)`, () => {
      checkChannelWholeness({ name, registryRoot: REGISTRY_ROOT });
    });
  }
} else {
  console.log(`SKIP - no coral registry at ${REGISTRY_ROOT} (set CORAL_REGISTRY=<the deployment's registry dir>).`);
  console.log('       These did NOT run: the per-coral registry/channel contract for events, square-shop,');
  console.log('       inbox-bubble and sponsor; the registry-wide "every channel points at a real artifact"');
  console.log('       check; the qr/drawer channel-table scope control; and the no-write check. Every');
  console.log('       synthetic-fixture assertion above this line — including both green controls — still ran.');
  console.log('       Nor did the per-coral channel wholeness check against a real registry; its synthetic');
  console.log('       fixtures and controls above still ran.');
}
