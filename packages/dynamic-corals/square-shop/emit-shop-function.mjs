// Emit a self-contained CF Pages advanced-mode _worker.js by concatenating the
// render core + the worker template with baked config. Both source files are ES
// modules with no imports. Assembly keeps their declarations, drops test-only named exports,
// and leaves `export default { fetch }` as the sole workerd entrypoint.
//
// Usage:
//   node emit-shop-function.mjs \
//     [--site-id <siteId> --guild <guildId> --api <apiBase> --name <siteName> --shops '[…]'] \
//     [--site-key <siteKey>]  ← the not-found sensor's index; absent ⇒ the worker records no misses \
//     [--storefronts '[…]']  ← --api is REQUIRED once any storefront is declared \
//     [--api-contract <path to site-api-transport.contract.json>] \
//     [--gated-manifest <path to renderer-generated private URL manifest>] \
//     [--markdown-manifest <path to renderer-generated public route→markdown map>] \
//     [--content-signal <the site's ai-usage Content-Signal, e.g. search=yes,ai-input=yes,ai-train=no>] \
//     [--query-redirects <path to the site's IR _query-redirects.md>] \
//     [--platform-origin <origin>] \
//     [--inbox-preview-claim]  ← WfP preview builds only: the inbox forward also signs a `preview` claim (needs INBOX_FORWARD_SITE_KEY) \
//     [--canonical-host <host>] \
//     [--never-redirect-host-suffixes '["-live.platform.example"]']  ← extra never-redirected host suffixes; read only with --canonical-host \
//     [--dynamic-coral-css layered] \
//     [--emitter-commit <sha>] \
//     [--split-out <dir outside dist>] \
//     [--passthrough-candidates <JSON array of request paths>]  ← only with --split-out; see below \
//     [--static-exclusions '["/_astro/*"]'] \
//     --out <dist>/_worker.js
//
// --split-out is OPT-IN and changes nothing in --out: the same `_worker.js` bytes are written either
// way. It additionally writes, into a directory that must NOT be the Pages upload directory (a
// `_routes.json` there would be uploaded and would change which requests reach the worker):
//   <dir>/site-config.json          the baked per-Site config + provenance + input digests
//   <dir>/shared/<source>           product-page-core.js, shop-function-template.js,
//                                   query-redirects.mjs — byte-identical copies of the shared code
//   <dir>/_routes.json              Pages spelling of the route table (route-table.mjs)
//   <dir>/run-worker-first.json     the same table as a Workers Static Assets run_worker_first array
// worker-assembly.mjs#assembleWorkerFromSiteConfig rebuilds `_worker.js` from those files alone.
// --passthrough-candidates <file> (only valid with --split-out; support is detected by grepping this
// source for the literal `passthrough-candidates`) additionally writes
//   <dir>/passthrough.json          { kind, schemaVersion, paths, gated, canonicalHost,
//                                     neverRedirectHostSuffixes, canonicalRedirectForm }
// `paths` is the sorted, de-duplicated subset of the candidates that this worker would hand straight
// to env.ASSETS: no worker branch claims it for GET or HEAD, it is neither the gated manifest path,
// a path the worker refuses as unreadable, a gated (members-only) path, a query-redirect source nor
// a markdown twin asset nor a markdown route (its answer depends on Accept). A path a worker matcher
// claims only with a query parameter (the checkout result's order parameter, the subscribe result's
// session parameter) is asked both with and without those parameters. A candidate is a decoded request path; one containing `?`, `#`, `%`, a
// backslash or a control character (U+0000-U+001F, U+007F) is never listed, because a URL spelling
// of it cannot be asked of the worker's matchers unambiguously: such files stay on the assets.
// Spaces and non-ASCII are allowed.
// `gated` is the candidates left out of `paths` only because an exact members-only rule matches
// them, sorted the same way and always present: this worker serves them from env.ASSETS once the
// visitor may see them. A candidate another rule also takes is in neither list. Only the paths are
// read, never a file, so a candidate need not exist on this disk. A reader of `paths` alone may
// ignore `gated`, so schemaVersion stays 1.
// The canonical fields are the redirect exactly as this run baked it into
// `_worker.js` (null when none): the host, the baked never-redirect suffixes, and the sha256 of the
// `canonicalRedirect` helper text. Without the argument nothing is written and nothing else changes.
// --static-exclusions overrides the table's static carve-outs (only read with --split-out).
//
// 🔴 EVERY site gets one of these now, not only shops. The shop flags are the
// OPTIONAL half: a site with no shop passes none of them and still needs this
// file, because /api/* and the buyer face reach RSP only through it (see
// build-deploy-sitetile.sh's "emit the site's dist/_worker.js — EVERY site").
// That is why --guild no longer exits 2 when absent.
//
// 🔴 --api-contract is the ONLY source of the RSP binding name, the forwarded
// path set and the binding-missing response. The verdict path set comes from
// the renderer-generated gated manifest, because only the build knows the
// source-faithful URL actually emitted for each private post.
// Nothing here restates any of those values; a contract that is passed but
// malformed is fatal rather than silently degraded, because degrading means
// shipping a site whose buyer face is missing while the build stays green.
//
// 🔴 --platform-origin also has nothing conditional about it: EVERY emitted
// worker serves `POST /__reef/inbox` (the form coral's `action=inbox` same-
// origin forwarder — see sitetile's Form.astro), on every site, shop or not.
// The flag only tells that route which platform origin to relay to; omitted,
// it defaults to https://feelreef.com — the same default the route falls back
// to when the flag is absent, so a build invoked by a stale caller (build-
// deploy-sitetile.sh before it started passing this flag) still serves a
// working route instead of a 404.
import { writeFileAtomicSync } from '../../sitetile/write-file-atomic.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
// The ONE canonicaliser for query-string 301s (reef#1882). Imported here to compile the site's
// file, and read as SOURCE below to be concatenated into the worker, so the build that compiles a
// rule and the worker that matches a request execute the same bytes.
import { compile as compileQueryRedirects, canonPath as canonQueryRedirectPath, countRules as countQueryRedirects, QueryRedirectError } from '../../sitetile/query-redirects.mjs';
// The worker's own route matchers — the same functions the emitted fetch runs — so the build's
// reserved_path refusal asks them rather than a re-derived list (workerClaims below).
import {
	matchShop, matchShopIndex, matchShopComplete, matchNativeCheckoutSuccess, matchSiteOwnedBuyerPage,
	matchSubscribeResult, matchForwardRule, matchVerdictRule, isGatedManifestPath, verdictPathKey, normalizeVerdictPath, YT_POSTER_PATH
} from './shop-function-template.js';
import { assembleWorker, canonicalRedirectHelperText, SITE_CONFIG_KIND, SITE_CONFIG_SCHEMA_VERSION } from './worker-assembly.mjs';
import {
	buildRouteTable, toPagesRoutes, toRunWorkerFirst, runWorkerFirstInvokesWorker, probePaths, RouteTableError
} from './route-table.mjs';

const PASSTHROUGH_KIND = 'tile.square-shop.passthrough';
const PASSTHROUGH_SCHEMA_VERSION = 1;

function die(msg) {
	console.error('emit-shop-function: ' + msg);
	process.exit(2);
}

function parseArgs(argv) {
	const valueFlags = new Set([
		'site-id', 'guild', 'api', 'name', 'shops', 'site-key', 'storefronts',
		'api-contract', 'gated-manifest', 'markdown-manifest', 'content-signal',
		'query-redirects', 'platform-origin', 'canonical-host', 'never-redirect-host-suffixes',
		'dynamic-coral-css', 'emitter-commit', 'split-out', 'passthrough-candidates',
		'static-exclusions', 'out',
		// Accepted for existing build callers; this emitter does not use this value.
		'rsp-api-base'
	]);
	// Keep these exact strings until build callers stop searching this source
	// to detect flag support.
	// process.argv.includes('--slashless-redirects')
	// --inbox-preview-claim
	const booleanFlags = new Set(['inbox-preview-claim', 'slashless-redirects']);
	const parsed = new Map();
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i];
		const name = flag.startsWith('--') ? flag.slice(2) : '';
		if (booleanFlags.has(name)) {
			parsed.set(name, true);
		} else if (valueFlags.has(name)) {
			if (i + 1 === argv.length) die('missing value for ' + flag);
			// Consume exactly one word, even if it looks like a flag. Keep the first
			// value for repeated flags, as before, but consume every repeated value.
			const value = argv[++i];
			if (!parsed.has(name)) parsed.set(name, value);
		} else {
			die('unknown option ' + JSON.stringify(flag));
		}
	}
	return parsed;
}

const args = parseArgs(process.argv.slice(2));
function arg(name, def = '') {
	return args.get(name) || def;
}

const here = dirname(fileURLToPath(import.meta.url));
const CORE_FILE = 'product-page-core.js';
const TEMPLATE_FILE = 'shop-function-template.js';
const core = readFileSync(join(here, CORE_FILE), 'utf8');
const tmpl = readFileSync(join(here, TEMPLATE_FILE), 'utf8');
const QUERY_REDIRECTS_MODULE = join(here, '..', '..', 'sitetile', 'query-redirects.mjs');

function readRule(rule, where, wantMethods) {
	if (!rule || typeof rule !== 'object') die(where + ': entry is not an object');
	if (rule.match !== 'exact' && rule.match !== 'prefix') {
		die(where + ': match must be "exact" or "prefix", got ' + JSON.stringify(rule.match));
	}
	if (typeof rule.value !== 'string' || !rule.value.startsWith('/')) {
		die(where + ': value must be a site-absolute path, got ' + JSON.stringify(rule.value));
	}
	const out = { match: rule.match, value: rule.value };
	if (wantMethods) {
		if (!Array.isArray(rule.methods) || rule.methods.length === 0 ||
			rule.methods.some((m) => typeof m !== 'string' || !m)) {
			die(where + ' (' + rule.value + '): methods must be a non-empty array of strings');
		}
		out.methods = rule.methods.slice();
	}
	return out;
}

function normalizeSitePath(value, where) {
	if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
		die(where + ': path must be site-absolute, got ' + JSON.stringify(value));
	}
	let pathname;
	try { pathname = new URL(value, 'http://site.invalid').pathname; } catch { die(where + ': invalid path'); }
	if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
	if (pathname.endsWith('/index.html')) pathname = pathname.slice(0, -'/index.html'.length) || '/';
	return pathname;
}

// A members-only path in the spelling the worker's verdict rules are baked in: the name of the
// file the static build writes for that page, escaped so the URL parser keeps it intact.
//
// The renderer writes each value as the page's route param, and the build names the page's file
// after that param once Astro has sanitised it (astro 7.3.5 dist/core/routing/generator.js:6,
// `sanitizeParams`: Unicode NFC, `#` -> `%23`, `?` -> `%3F`; the file path is then the generated
// path itself, dist/core/build/generate.js:350 `encodeURI` + common.js:28). The same three steps
// are applied here first. Every `%` left is then a literal character of the name — a value whose
// escapes would decode to a different string fails that build — so it is spelled `%25`, and a
// control character or space is escaped too, because the URL parser would drop one at the end
// of the path. The baked rule then decodes to the file's own name (verdictRuleKey). Before this,
// `/100%` had no key, `/100%-%41` keyed as `/100%-A`, `/c#-tips` as `/c`, and an NFD `café`
// in its decomposed form, and a spelling of each that reaches the file was served without its
// verdict. A path with none of these characters is baked exactly as before. Only the gated set
// is respelled: a page's own URL and every other path keep their spelling.
function normalizeGatedPath(value, where) {
	if (typeof value !== 'string') return normalizeSitePath(value, where);
	const named = value.normalize().replace(/#/g, '%23').replace(/\?/g, '%3F');
	const literal = named.replace(/%/g, '%25')
		.replace(/[\x00-\x20\x7F]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
	return normalizeSitePath(literal, where);
}

function loadGatedManifest(path) {
	if (!path) return [];
	let raw;
	try { raw = readFileSync(path); } catch { die('--gated-manifest not readable: ' + path); }
	let manifest;
	try { manifest = JSON.parse(raw.toString('utf8')); } catch { die('--gated-manifest is not valid JSON: ' + path); }
	const paths = Array.isArray(manifest) ? manifest : manifest && manifest.paths;
	if (!Array.isArray(paths)) die('--gated-manifest needs a paths array');
	return [...new Set(paths.map((value, i) => normalizeGatedPath(value, 'gated-manifest.paths[' + i + ']')))]
		.map((value) => ({ match: 'exact', value }));
}

// The build's own public-static-route → markdown-asset map (the renderer writes it;
// see sitetile's agent-artifacts `buildMarkdownMapping`). Only the bounded
// `{path: asset}` pairs are baked: the worker looks a path up, it never rebuilds a
// URL family from them.
//
// 🔴 A route that is ALSO in the gated manifest is FATAL, by path, at emit time.
// A private post whose markdown twin were mapped would hand the paywalled body out
// on a path the verdict branch never sees, and it would do it with the build green.
// Both sides go through normalizeGatedPath first, so the two sets are compared in one
// spelling and a trailing slash cannot hide a collision. The gated set is read here
// rather than taken from the contract, so the refusal does not depend on --api-contract
// also being present.
//
// 🔴 An EDGE-RENDERED route is DROPPED here, not refused. The renderer's mapping is
// built from the build's public content pages, and a storefront page IS a content
// page — so a storefront site's mapping legitimately arrives carrying `/shop` (and
// each locale's `/xx/shop`). The generator cannot know which of its pages the worker
// will answer itself; this emitter is where both facts meet, so this is where the
// mapping is reduced to the routes ASSETS really serves. Dropping rather than dying
// is the point: a storefront site must still build, and a stale markdown twin of a
// shop page would otherwise answer a markdown Accept with build-time HTML the shop
// branch has since replaced. Every drop is named on stderr — silently shrinking the
// mapping would make a missing twin look like a renderer bug.
//
// An empty routes array bakes nothing at all, so a site with the flag but no public
// page keeps the config a flagless build would have produced.
function loadMarkdownManifest(path, edgeRendered) {
	if (!path) return null;
	let raw;
	try { raw = readFileSync(path); } catch { die('--markdown-manifest not readable: ' + path); }
	let manifest;
	try { manifest = JSON.parse(raw.toString('utf8')); } catch { die('--markdown-manifest is not valid JSON: ' + path); }
	if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) die('--markdown-manifest is not an object: ' + path);
	if (manifest.schemaVersion !== 1) {
		die('--markdown-manifest schemaVersion must be 1, got ' + JSON.stringify(manifest.schemaVersion));
	}
	if (!Array.isArray(manifest.routes)) die('--markdown-manifest needs a routes array');
	const gated = new Set(loadGatedManifest(arg('gated-manifest')).map((rule) => rule.value));
	// Both already normalized by the descriptor/contract loaders above, so the shop
	// path is compared in the one spelling normalizeSitePath produces — `/shop`, never
	// `/shop/`. `<shopPath>/…` is the same prefix the worker's own shop branch owns.
	const shopPaths = (edgeRendered && edgeRendered.shopPaths) || [];
	const buyerPages = new Set((edgeRendered && edgeRendered.buyerPagePaths) || []);
	const isEdgeRendered = (value) => buyerPages.has(value) ||
		shopPaths.some((shopPath) => value === shopPath || value.startsWith(shopPath + '/'));
	const routes = {};
	const dropped = [];
	manifest.routes.forEach((entry, i) => {
		const where = 'markdown-manifest.routes[' + i + ']';
		if (!entry || typeof entry !== 'object') die(where + ': entry is not an object');
		const value = normalizeSitePath(entry.path, where + '.path');
		const asset = normalizeSitePath(entry.asset, where + '.asset');
		// Compared in the gated set's spelling, so a `%` cannot hide a collision either.
		if (gated.has(normalizeGatedPath(entry.path, where + '.path'))) {
			die('--markdown-manifest maps the gated path ' + value + ' (also in --gated-manifest); a private route must have no markdown twin');
		}
		if (isEdgeRendered(value)) {
			if (!dropped.includes(value)) dropped.push(value);
			return;
		}
		if (routes[value] !== undefined && routes[value] !== asset) {
			die(where + ': ' + value + ' is already mapped to ' + routes[value]);
		}
		routes[value] = asset;
	});
	if (dropped.length) {
		console.error('emit-shop-function: dropped ' + dropped.length + ' edge-rendered route(s) from --markdown-manifest: ' +
			dropped.join(', ') + ' (this worker answers them itself; ASSETS has no twin to negotiate)');
	}
	return Object.keys(routes).length > 0 ? { routes } : null;
}

// The site owner's `ai-usage` declaration as a Content-Signal value (reef#2874), carried on every
// markdown response the worker negotiates. The build resolves it with the SAME function that writes
// the `Content-Signal:` line into robots.txt (Reef's ai-usage.js) and hands over only the finished
// value — this emitter owns no policy vocabulary and never maps a level name to a signal.
// Validated as the grammar both sides spell (`key=value` pairs, comma-separated) because the value
// becomes a response header: a malformed one is FATAL, never baked, never silently dropped — a
// dropped signal would read to an agent as "no declaration", which is not what the owner said.
// Absent flag ⇒ absent key ⇒ the same bytes as before the flag existed.
const CONTENT_SIGNAL_RE = /^[a-z][a-z0-9-]*=[a-z0-9-]+(?:, ?[a-z][a-z0-9-]*=[a-z0-9-]+)*$/;
function loadContentSignal(value) {
	if (!value) return null;
	const v = String(value).trim();
	if (!CONTENT_SIGNAL_RE.test(v)) {
		die('--content-signal: ' + JSON.stringify(value) + ' is not a Content-Signal value (comma-separated key=value pairs, e.g. search=yes,ai-input=yes,ai-train=no)');
	}
	return v;
}

// The site's query-string 301 table (reef#1882): `_query-redirects.md` from the site's IR, in the
// three-column `_redirects` grammar with `?k=v` allowed in `from`. Cloudflare never reads that
// file — `_redirects` cannot match a query string — so it is compiled HERE into a map the worker
// consults before the static assets.
//
// Same posture as --markdown-manifest: absent flag ⇒ absent key ⇒ byte-identical worker; a file
// with no rules bakes nothing either; malformed or refused ⇒ FATAL, with the refusal's name and
// line, because a build that silently dropped a rule would ship a site that lost a 301 while
// staying green. Every refusal lives in packages/sitetile/query-redirects.mjs — this loader only
// adds what the module cannot know: which requests THIS worker answers itself (workerClaims,
// below). A rule on one of those could never fire, so it is refused by path, early and by name.
function loadQueryRedirects(path, reserved) {
	if (!path) return null;
	let text;
	try { text = readFileSync(path, 'utf8'); } catch { die('--query-redirects not readable: ' + path); }
	let map;
	try {
		map = compileQueryRedirects(text, reserved);
	} catch (e) {
		if (e instanceof QueryRedirectError) die('--query-redirects ' + path + ': ' + e.message);
		throw e;
	}
	return countQueryRedirects(map) > 0 ? map : null;
}

// Which worker branch claims this request, or null when it would reach env.ASSETS — asked with the
// worker's OWN matchers, imported from the template, against the config it bakes. 🩸 tile#158 r3/r4:
// the reservation used to be lists re-derived here (storefront prefixes, contract values), and each
// round found a matcher the lists spelled or scoped differently — `/api` forwards `/apix` by
// startsWith, the completion matcher claims `/fr/shop/complete` with no `/fr/shop` storefront.
// The order is fetch's own, up to the ASSETS fall-through. Unlike fetch, a match counts even when
// its handler may still decline (a subscribe-result candidate RSP does not confirm, a completion
// asked with HEAD): refusing such a rule early is friendlier than shipping one that half-fires.
function workerClaims(request, cfg) {
	let pathname;
	try { pathname = new URL(request.url).pathname; } catch { return null; }
	const shopDescriptors = cfg.shops || [];
	const shops = shopDescriptors.slice().sort((a, b) => b.shopPath.length - a.shopPath.length);
	const transport = cfg.apiTransport;
	if (pathname === '/__reef/inbox') return 'the inbox';
	if (YT_POSTER_PATH.test(pathname)) return 'the YouTube poster relay';
	if (matchNativeCheckoutSuccess(request, shopDescriptors, transport && transport.checkoutResult)) return 'the checkout result';
	if (matchSiteOwnedBuyerPage(request, transport && transport.siteOwnedBuyerPages)) return 'a site-owned buyer page';
	if (matchSubscribeResult(request, transport && transport.subscribeResult)) return 'the subscribe result';
	if (transport && matchForwardRule(transport.forward, pathname, request.method)) return 'a forward to ' + transport.bindingName;
	if (transport && matchVerdictRule(transport.verdict, pathname)) return 'the verdict gate';
	if (matchShopComplete(pathname, shops)) return 'checkout completion';
	let product = null;
	try { product = matchShop(pathname, shops); } catch { product = null; }
	if (product || matchShopIndex(pathname, shops)) return 'a storefront';
	return null;
}

// Reduce the contract to exactly the fields the worker executes. The prose
// (reason/ruling/notes) stays in the contract file and out of the bundle; the
// sha256 below is over the WHOLE file, so the bundle still names the exact
// contract it was baked from.
function loadApiTransport(path) {
	let raw;
	try { raw = readFileSync(path); } catch (e) { die('--api-contract not readable: ' + path); }
	let contract;
	try { contract = JSON.parse(raw.toString('utf8')); } catch (e) { die('--api-contract is not valid JSON: ' + path); }
	if (!contract || typeof contract !== 'object') die('--api-contract is not an object: ' + path);

	if (typeof contract.bindingName !== 'string' || !contract.bindingName) {
		die('--api-contract has no bindingName');
	}
	if (!Array.isArray(contract.forward) || contract.forward.length === 0) {
		die('--api-contract has no forward rules');
	}
	const obm = contract.onBindingMissing;
	if (!obm || typeof obm !== 'object') die('--api-contract has no onBindingMissing');
	if (typeof obm.status !== 'number' || !Number.isInteger(obm.status)) {
		die('--api-contract onBindingMissing.status must be an integer');
	}
	if (typeof obm.cacheControl !== 'string' || !obm.cacheControl) {
		die('--api-contract onBindingMissing.cacheControl must be a non-empty string');
	}

	const forward = contract.forward.map((r, i) => readRule(r, 'forward[' + i + ']', true));
	const verdict = loadGatedManifest(arg('gated-manifest'));

	const ve = contract.verdictEndpoint;
	if (!ve || typeof ve !== 'object') {
		die('--api-contract has no verdictEndpoint');
	}
	if (ve.version !== 2) {
		die('--api-contract verdictEndpoint.version must be supported v2 (2), got ' + JSON.stringify(ve.version));
	}
	if (ve.path !== '/seam/site-verdict-v2') {
		die('--api-contract verdictEndpoint.path must be /seam/site-verdict-v2, got ' + JSON.stringify(ve.path));
	}
	if (ve.param !== 'path') {
		die('--api-contract verdictEndpoint.param must be path, got ' + JSON.stringify(ve.param));
	}
	const verdictEndpoint = { version: ve.version, path: ve.path, param: ve.param };
	let checkoutResult = null;
	if (contract.checkoutResult != null) {
		const cr = contract.checkoutResult;
		if (!cr || typeof cr !== 'object') die('--api-contract checkoutResult is not an object');
		const path = normalizeSitePath(cr.path, 'checkoutResult.path');
		const outcomePath = normalizeSitePath(cr.outcomePath, 'checkoutResult.outcomePath');
		if (cr.method !== 'GET') die('--api-contract checkoutResult.method must be GET');
		if (typeof cr.orderParam !== 'string' || !/^[A-Za-z0-9_]+$/.test(cr.orderParam)) {
			die('--api-contract checkoutResult.orderParam must be a non-empty query parameter name');
		}
		checkoutResult = { path, method: cr.method, orderParam: cr.orderParam, outcomePath };
	}

	// The pages the contract assigns to the SITE's own presentation: which path,
	// which facts endpoint behind the binding, and which body renderer serves it.
	// Absent (an older contract) bakes nothing, so those paths keep the generic
	// forward behaviour already-emitted workers have.
	let siteOwnedBuyerPages = [];
	if (contract.siteOwnedBuyerPages != null) {
		if (!Array.isArray(contract.siteOwnedBuyerPages)) die('--api-contract siteOwnedBuyerPages must be an array');
		siteOwnedBuyerPages = contract.siteOwnedBuyerPages.map((entry, i) => {
			const where = 'siteOwnedBuyerPages[' + i + ']';
			if (!entry || typeof entry !== 'object') die(where + ': entry is not an object');
			if (entry.method !== 'GET') die(where + ': method must be GET, got ' + JSON.stringify(entry.method));
			// `kind` names the body renderer this emitter HAS. An unknown one would
			// ship a page with nothing in it while the build stayed green, so it is
			// fatal here — a new kind arrives with the renderer that serves it.
			if (entry.kind !== 'membership' && entry.kind !== 'account') {
				die(where + ': kind must be a renderer this emitter has (membership|account), got ' + JSON.stringify(entry.kind));
			}
			return {
				path: normalizeSitePath(entry.path, where + '.path'),
				method: entry.method,
				kind: entry.kind,
				factsPath: normalizeSitePath(entry.factsPath, where + '.factsPath')
			};
		});
	}

	// The subscribe result landing — the same site-owned presentation class as the
	// pages above, but one entry rather than a list because there is one such page
	// and it selects no renderer by `kind`. Absent (every contract before this
	// capability) bakes nothing, so the path keeps the generic forward.
	let subscribeResult = null;
	if (contract.subscribeResult != null) {
		const sr = contract.subscribeResult;
		if (!sr || typeof sr !== 'object') die('--api-contract subscribeResult is not an object');
		const path = normalizeSitePath(sr.path, 'subscribeResult.path');
		const factsPath = normalizeSitePath(sr.factsPath, 'subscribeResult.factsPath');
		if (sr.method !== 'GET') die('--api-contract subscribeResult.method must be GET, got ' + JSON.stringify(sr.method));
		// The worker puts this name straight into the facts query string, so a value
		// that is not a bare parameter name would be a different request than the
		// contract declared. Fatal here rather than silently escaped there.
		if (typeof sr.sessionParam !== 'string' || !/^[A-Za-z0-9_]+$/.test(sr.sessionParam)) {
			die('--api-contract subscribeResult.sessionParam must be a non-empty query parameter name, got ' + JSON.stringify(sr.sessionParam));
		}
		subscribeResult = { path, method: sr.method, sessionParam: sr.sessionParam, factsPath };
	}

	return {
		transport: {
			bindingName: contract.bindingName,
			forward,
			verdictEndpoint,
			...(checkoutResult ? { checkoutResult } : {}),
			...(siteOwnedBuyerPages.length > 0 ? { siteOwnedBuyerPages } : {}),
			...(subscribeResult ? { subscribeResult } : {}),
			...(verdict.length > 0 ? { verdict } : {}),
			onBindingMissing: { status: obm.status, cacheControl: obm.cacheControl }
		},
		verdictTransport: 'exact-v2',
		sha256: createHash('sha256').update(raw).digest('hex'),
		path
	};
}

function emitterCommit() {
	const given = arg('emitter-commit');
	if (given) return given;
	try {
		return execFileSync('git', ['-C', here, 'rev-parse', 'HEAD'], {
			encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
		}).trim() || 'unknown';
	} catch (e) {
		// git archive / a runner image has no .git — say so instead of guessing.
		return 'unknown';
	}
}

const contractPath = arg('api-contract');
const loaded = contractPath ? loadApiTransport(contractPath) : null;

const guildId = arg('guild');
const siteId = arg('site-id');
// The site's key, for the not-found sensor only (shop-function-template.js, NOT-FOUND EVENTS): it
// is the Analytics Engine index each page miss is recorded under. Optional — absent ⇒ absent from
// the config ⇒ the worker records nothing. Anything outside the platform's site-key grammar
// (lowercase letters, digits and hyphens, 1–63 characters) is dropped to absent with a warning
// rather than baked: a malformed key would only file misses under a key no reader asks for, and a
// sensor must never fail a site's build.
const SITE_KEY_SHAPE = /^[a-z0-9-]{1,63}$/;
const siteKeyArg = arg('site-key');
const siteKey = SITE_KEY_SHAPE.test(siteKeyArg) ? siteKeyArg : '';
if (siteKeyArg && !siteKey) {
	console.error('emit-shop-function: --site-key ' + JSON.stringify(siteKeyArg) + ' is not a site key; the not-found sensor stays off');
}
// Build-only input: never put signing keys in argv, logs, or provenance.
const inboxForwardKey = (process.env.INBOX_FORWARD_SITE_KEY || '').trim();
if (inboxForwardKey && !arg('out')) die('INBOX_FORWARD_SITE_KEY requires --out to keep the key out of stdout');
// Opt-in and boolean: absent ⇒ no key in the baked config ⇒ the emitted bytes are unchanged.
const inboxPreviewClaim = args.has('inbox-preview-claim');
// reef#4156, same terms: the build passes it only when the `_redirects` it ships has no splat or
// placeholder rule (fetchStaticOrRedirect in the template says why that is the condition).
const slashlessRedirects = args.has('slashless-redirects');
let legacyShops = [];
try { legacyShops = JSON.parse(arg('shops', '[]')); } catch { legacyShops = []; }
if (!Array.isArray(legacyShops)) legacyShops = [];

// A locator names a site; it does not declare a buyer surface. Structured page
// descriptors are the only input that can put a path in this dispatch table.
// `--shops` supplies locale/label metadata only after a descriptor selected it.
let storefronts = [];
try { storefronts = JSON.parse(arg('storefronts', '[]')); } catch { die('--storefronts must be valid JSON'); }
if (!Array.isArray(storefronts)) die('--storefronts must be an array');
const shops = storefronts.flatMap((entry, index) => {
	if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') die(`--storefronts[${index}] needs a path`);
	const shopPath = normalizeSitePath(entry.path, `--storefronts[${index}]`);
	const legacy = legacyShops.find((shop) => shop && typeof shop.shopPath === 'string' && normalizeSitePath(shop.shopPath, '--shops') === shopPath) || {};
	if (entry.source !== 'native' && entry.source !== 'provider') {
		if (entry.source == null) die(`--storefronts[${index}] source is required`);
		die(`--storefronts[${index}] source must be native or provider, got ${JSON.stringify(entry.source)}`);
	}
	if (entry.source === 'provider' && (entry.provider !== 'stripe' && entry.provider !== 'square')) {
		die(`--storefronts[${index}] provider must be stripe or square`);
	}
	// Where a provider page's cart goes, when the page declared it (see providerMount: a page that
	// declares nothing gets the side cart). A native page has no cart panel to place, so the value
	// is not carried for one.
	if (entry.cart != null && entry.cart !== 'side' && entry.cart !== 'header' && entry.cart !== 'bottom') {
		die(`--storefronts[${index}] cart must be side, header or bottom, got ${JSON.stringify(entry.cart)}`);
	}
	const descriptor = {
		shopPath,
		source: entry.source,
		...(entry.source === 'provider' ? { provider: entry.provider } : {}),
		...(entry.source === 'provider' && entry.cart ? { cart: entry.cart } : {}),
		labels: legacy.labels || {},
		...(legacy.locale ? { locale: legacy.locale } : {})
	};
	return [descriptor];
});

// 🔴 The site's OWN inbox forwarder route (`POST /__reef/inbox`) is baked into
// EVERY emitted worker regardless of any flag — see shop-function-template.js.
// `--platform-origin` only names where that route relays to; it always defaults
// to https://feelreef.com so a stale invocation (no flag at all) still serves
// the route correctly instead of 404ing the form. Never omitted from config: an
// absent flag must bake the SAME default the route falls back to on its own, so
// the two can never read differently.
// The origin the SHOP branch falls back to when a site does not proxy /api itself
// (shop-function-template.js#fetchProductJson tries same-origin first, then this).
//
// 🔴 It used to be a baked default naming one deployment's legacy backend. That literal cannot
// live in this repo: this is public and MIT, and which backend a particular deployment runs is a
// fact about somebody's infrastructure, not about this emitter. It comes from the caller now —
// `--api`, or `SQUARE_SHOP_API_BASE` for a caller that would rather configure than pass a flag.
//
// 🔴 FATAL when a storefront is configured and no base was given, rather than emitting an empty
// one. An empty base is not "no fallback": in a Worker, `fetch('/api/…')` with a relative URL
// THROWS, so a shop whose same-origin proxy is absent would lose its product pages while the
// build stayed green. This file's own rule (see --api-contract above) is that a missing input is
// fatal rather than silently degraded, because degrading ships a site with no buyer face. A
// shopless site never reads apiBase — that branch is unreachable for it — so it still builds
// with the empty value, exactly as inert as the baked hostname was.
const apiBase = arg('api', process.env.SQUARE_SHOP_API_BASE || '');
if (!apiBase && shops.length) {
	die('a storefront is configured but no shop API base was given — pass --api <origin> '
		+ '(or set SQUARE_SHOP_API_BASE). Emitting an empty one would lose the product-detail '
		+ 'fallback on any site that does not proxy /api itself.');
}

// The shop's display name is plain text. Control characters and the Unicode line and paragraph
// separators have no place in it, so refuse them here instead of baking them.
const siteName = arg('name', '');
if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(siteName)) {
	die('--name must not contain control characters or line separators');
}

const platformOrigin = arg('platform-origin', 'https://feelreef.com');
const canonicalHostArg = arg('canonical-host');
let canonicalHost = '';
if (canonicalHostArg) {
	canonicalHost = canonicalHostArg.trim().toLowerCase();
	if (canonicalHost !== canonicalHostArg || canonicalHost.includes('://') || canonicalHost.includes('/') ||
		canonicalHost.includes(':') || !canonicalHost.includes('.') ||
		!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(canonicalHost)) {
		die('--canonical-host must be a lowercase bare host, got ' + JSON.stringify(canonicalHostArg));
	}
}

// Host suffixes the canonical-host 301 must never fire on, on top of the generic preview and service
// hosts the worker already exempts. The calling platform owns them (its own preview and live names)
// and passes them in; this emitter bakes whatever list it is given and names none itself. Each entry
// is a lowercase hostname tail that starts with `.` or `-`, so it can only match the end of a label
// boundary the caller chose. Read only together with --canonical-host: without a canonical host
// there is no redirect to exempt from. Absent flag or empty list ⇒ absent key ⇒ the same bytes as
// before the flag existed.
const neverRedirectHostSuffixesArg = arg('never-redirect-host-suffixes');
let neverRedirectHostSuffixes = [];
if (neverRedirectHostSuffixesArg) {
	try { neverRedirectHostSuffixes = JSON.parse(neverRedirectHostSuffixesArg); } catch { die('--never-redirect-host-suffixes must be a JSON array of host suffixes'); }
	if (!Array.isArray(neverRedirectHostSuffixes)) die('--never-redirect-host-suffixes must be a JSON array of host suffixes');
	for (const suffix of neverRedirectHostSuffixes) {
		if (typeof suffix !== 'string' || !/^[.-][a-z0-9.-]*[a-z0-9]$/.test(suffix) || suffix.includes('..')) {
			die('--never-redirect-host-suffixes: ' + JSON.stringify(suffix) + ' is not a lowercase host suffix starting with "." or "-"');
		}
	}
}

// 🔴 Where this site's dynamic-coral package CSS sits in the cascade, baked so the Worker's own
// emitted <style> blocks land in the same layer the statically-built pages declared. The caller
// derives it from the site's BASE `_site.md` — the same read the renderer's document-root stamp
// comes from — so the stamp and this config cannot disagree; a site is wholly legacy or wholly
// layered. Flag absent ⇒ key absent from the baked config ⇒ today's unlayered bytes, so a site
// that never declares is emitted exactly as it was before this flag existed.
//
// Fatal on an unrecognised value rather than defaulted: the renderer already fails its own build
// closed on one, and if this side quietly chose legacy instead, a typo would ship a worker whose
// CSS layer contradicts the very document root it injects into, with the build green.
const DYNAMIC_CORAL_CSS_LAYERED = 'layered';
const dynamicCoralCss = arg('dynamic-coral-css');
if (dynamicCoralCss && dynamicCoralCss !== DYNAMIC_CORAL_CSS_LAYERED) {
	die('--dynamic-coral-css: invalid value ' + JSON.stringify(dynamicCoralCss) +
		'. The only accepted value is ' + JSON.stringify(DYNAMIC_CORAL_CSS_LAYERED) +
		'; omit the flag for the legacy unlayered default.');
}

// The two sets of paths this worker answers ITSELF, read from what was already
// resolved above: the storefront descriptors and the contract's site-owned buyer
// pages. Nothing else reaches the mapping — the gated set is read inside.
const markdown = loadMarkdownManifest(arg('markdown-manifest'), {
	shopPaths: shops.map((shop) => shop.shopPath),
	buyerPagePaths: [
		...((loaded && loaded.transport.siteOwnedBuyerPages) || []).map((entry) => entry.path),
		// Claimed unconditionally when the capability is baked, so ASSETS has no twin
		// to negotiate for it either.
		...((loaded && loaded.transport.subscribeResult) ? [loaded.transport.subscribeResult.path] : [])
	]
});

// Only a worker that negotiates markdown carries the signal: it is a header on the markdown variant,
// and a site with no twins has no variant to put it on.
const contentSignal = loadContentSignal(arg('content-signal'));
if (markdown && contentSignal) markdown.contentSignal = contentSignal;

const config = {
	guildId,
	// Omitted entirely when absent, so a guild-only site's baked config is the
	// same bytes it was before site identity reached this emitter.
	...(siteId ? { siteId } : {}),
	// Same discipline: absent flag ⇒ absent key ⇒ the config bytes are unchanged.
	...(siteKey ? { siteKey } : {}),
	...(inboxForwardKey ? { inboxForwardKey } : {}),
	...(inboxPreviewClaim ? { inboxPreviewBuild: 'latest' } : {}),
	...(slashlessRedirects ? { slashlessRedirects: true } : {}),
	// 🔴 A **SITE** coral — no Card can embed it. See ./README.md before concluding otherwise.
	// 🔴 Belongs to the SHOP branch only. The forward/verdict branches never read
	// it: they go over the service binding, whose target is the contract's
	// bindingName and nothing else.
	//
	// 🔴 NO HOSTNAME LIVES HERE, and the empty string is not a fallback — it is the
	// absence of one. See `apiBase` above the config for why a shop that names none
	// is fatal rather than degraded.
	apiBase,
	siteName,
	shops,
	verdictTransport: loaded ? loaded.verdictTransport : null,
	apiTransport: loaded ? loaded.transport : null,
	platformOrigin,
	...(canonicalHost ? { canonicalHost } : {}),
	...(canonicalHost && neverRedirectHostSuffixes.length > 0 ? { neverRedirectHostSuffixes } : {}),
	// Absent flag ⇒ absent key, so an undeclared site's baked config is the same bytes it was
	// before this flag existed. Only the coral-CSS emission sites read it.
	...(dynamicCoralCss ? { dynamicCoralCss } : {}),
	// Absent flag ⇒ absent key, so a worker emitted without --markdown-manifest is
	// the same bytes this emitter produced before the flag existed.
	...(markdown ? { markdown } : {})
};

// Compiled against the config just assembled, so the refusal asks the worker's matchers about the
// exact shops and transport it will bake: a `from` the worker would claim for GET or HEAD is
// `reserved_path`. Appended LAST — absent flag (or a file with no rules) ⇒ absent key ⇒ the same
// bytes as before the flag existed.
const claimedBy = (href) => workerClaims(new Request(href), config) || workerClaims(new Request(href, { method: 'HEAD' }), config);
// The query parameters the worker's matchers read to decide a claim (the checkout result's order
// parameter, the subscribe result's session parameter), taken from the baked config.
function claimQueryParams() {
	const transport = config.apiTransport || {};
	return [transport.checkoutResult && transport.checkoutResult.orderParam, transport.subscribeResult && transport.subscribeResult.sessionParam]
		.filter((name) => typeof name === 'string' && name !== '');
}
const queryRedirects = loadQueryRedirects(arg('query-redirects'), { claimedBy });
if (queryRedirects) config.queryRedirects = queryRedirects;

// The canonical-host and query-string 301 fragments, and the concatenation itself, live in
// worker-assembly.mjs#assembleWorker now (the same text, moved, so a Site's split output can be
// reassembled without this script). Both keep their flagless discipline there: nothing baked ⇒ the
// placeholder disappears ⇒ the same bytes as before the capability existed.
//
// Query-string 301s (reef#1882): when rules ARE baked, the shared module is concatenated in as a
// third source (it is an import-free ES module like the other two), the glue turns its
// `lookupQueryRedirect` into a Response, and the branch runs LAST in fetch: at the one point where
// the request would otherwise be handed to env.ASSETS (before markdown negotiation, which only
// re-serves the same static page), after every worker-owned matcher — inbox, YouTube poster,
// checkout and subscribe results, buyer pages, forwards of every match kind, the verdict gate,
// storefronts and checkout completion, locale fallback included — has declined. 🔴 That placement
// IS the guarantee that a rule can never take a page away from the worker (tile#158 r4): two rounds
// of reservation-list holes showed a list compiled beside the matchers cannot keep up with them.
// The compile-time `reserved_path` refusal (workerClaims, above) is the early, friendly half and
// asks those same matchers; this half holds even when it misses. The completion family is skipped
// for every method, not only the GET it renders, so one path never answers HEAD with a 301 and GET
// with a page. The canonical-host hop is still first, so the 301 lands on the canonical host, and
// nothing before this point rewrites `request`, so the key is still read off the ORIGINAL request.
// Cost on a request with no query: one string scan of request.url, no URL constructed (a
// serialised URL can only carry `?` as the query delimiter). On a path not in the map: one URL
// parse and one object index. GET/HEAD only, like the canonical-host 301. The
// query is the KEY and is not re-appended to Location — doing so would mint a second URL for the
// target. 🔴 This branch never turns a request into an error: anything that throws while building
// the 301 (a baked Location no Headers accepts, tile#158 r2) falls through to the static path.
const queryRedirectsSource = readFileSync(QUERY_REDIRECTS_MODULE, 'utf8');
const provenance = {
	emitterCommit: emitterCommit(),
	apiContract: loaded ? { path: loaded.path, sha256: loaded.sha256 } : null
};
const out = assembleWorker({ core, template: tmpl, queryRedirectsRuntime: queryRedirectsSource, provenance, config });

const outFile = arg('out');
const splitOut = arg('split-out');
const passthroughCandidatesFile = arg('passthrough-candidates');
if (passthroughCandidatesFile && !splitOut) die('--passthrough-candidates requires --split-out (the list is only written beside the split output)');
if (splitOut) writeSplit(splitOut);
if (!outFile) {
	process.stdout.write(out);
} else {
	mkdirSync(dirname(outFile), { recursive: true });
	writeFileAtomicSync(outFile, out);
	console.error('emit-shop-function: wrote ' + outFile +
		' (site=' + (siteId || 'none') + ', guild=' + (guildId || 'none') +
		', shops=' + (shops.map((s) => s.shopPath).join(',') || 'none') +
		', transport=' + (loaded ? loaded.transport.bindingName + ' ' + loaded.transport.forward.length + ' forward/' + (loaded.transport.verdict || []).length + ' verdict' : 'none') +
		', markdown=' + (markdown ? Object.keys(markdown.routes).length + ' routes' : 'none') +
		(queryRedirects ? ', queryRedirects=' + countQueryRedirects(queryRedirects) + ' rules' : '') + ')');
}

// ─── --split-out (opt-in; WfP preparation) ────────────────────────────────────────────────────────
// writeSplit runs only when --split-out is given (called just after `outFile` is read, so a refused
// split fails the build before any file is written), and it never touches `out` or --out: a build
// that does not pass the flag writes exactly what it wrote before the flag existed.

function sha256(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

function fileDigest(path) {
	if (!path) return null;
	return sha256(readFileSync(path));
}

function argDigest(name) {
	const value = arg(name);
	return value ? sha256(value) : null;
}

// Every path this Site's worker answers itself, as concrete request paths: what the route table must
// send to the worker before the assets. Read from the config just baked plus the gated set.
function workerClaimedPaths() {
	const paths = new Set(['/__reef/inbox', '/_yt/AAAAAAAAAAA.jpg']);
	const transport = config.apiTransport;
	if (transport) {
		for (const rule of transport.forward) paths.add(rule.match === 'prefix' ? rule.value + 'probe' : rule.value);
		for (const rule of transport.verdict || []) paths.add(rule.value);
		for (const page of transport.siteOwnedBuyerPages || []) paths.add(page.path);
		if (transport.subscribeResult) paths.add(transport.subscribeResult.path);
		if (transport.checkoutResult) paths.add(transport.checkoutResult.path);
	}
	const gatedRules = loadGatedManifest(arg('gated-manifest'));
	for (const rule of gatedRules) paths.add(rule.value);
	// The worker answers the build's own copy of that list as absent (shop-function-template.js).
	if (gatedRules.length > 0) paths.add('/_reef/verdict.json');
	for (const shop of config.shops || []) {
		paths.add(shop.shopPath);
		paths.add(shop.shopPath + '/probe');
		paths.add(shop.shopPath + '/complete');
	}
	if (config.markdown) for (const p of Object.keys(config.markdown.routes)) paths.add(p);
	if (config.queryRedirects && config.queryRedirects.byPath) for (const p of Object.keys(config.queryRedirects.byPath)) paths.add(p);
	return [...paths];
}

function loadPassthroughCandidates(path) {
	let raw;
	try { raw = readFileSync(path, 'utf8'); } catch { die('--passthrough-candidates not readable: ' + path); }
	let list;
	try { list = JSON.parse(raw); } catch { die('--passthrough-candidates is not valid JSON: ' + path); }
	if (!Array.isArray(list)) die('--passthrough-candidates must be a JSON array of request paths: ' + path);
	list.forEach((value, i) => {
		if (typeof value !== 'string' || !value.startsWith('/')) {
			die('--passthrough-candidates[' + i + '] must be a request path starting with /, got ' + JSON.stringify(value));
		}
	});
	return list;
}

// The candidates this worker hands straight to env.ASSETS (`paths`), and those it would if no exact
// members-only rule matched them (`gated`), each sorted and unique. Asked with the worker's own
// matchers (workerClaims: GET or HEAD), so a branch added there is honoured here too.
function passthroughLists(candidates) {
	// Read from the manifest itself, not only from the baked transport: a gated rule is baked into the
	// worker's verdict gate only beside --api-contract, and a members-only path never passes through.
	const gatedRules = loadGatedManifest(arg('gated-manifest'));
	const byPath = (config.queryRedirects && config.queryRedirects.byPath) || {};
	const twins = new Set();
	if (config.markdown) {
		for (const asset of Object.values(config.markdown.routes)) {
			twins.add(asset);
			const key = verdictPathKey(asset);
			if (key !== null) twins.add(key);
		}
	}
	// A markdown route answers Accept-dependently (the twin, or the page with Vary: Accept), so its
	// paths never pass through untouched.
	const markdownRoutes = (config.markdown && config.markdown.routes) || {};
	// Route keys are baked in the URL spelling (percent-encoded), and the worker looks a request up as
	// routes[normalizeVerdictPath(url.pathname)], so the candidate is also asked in that spelling.
	const isMarkdownRoute = (p) => Object.prototype.hasOwnProperty.call(markdownRoutes, p);
	const isMarkdownPath = (p, wire) => isMarkdownRoute(p) || isMarkdownRoute(normalizeVerdictPath(p))
		|| isMarkdownRoute(wire) || isMarkdownRoute(normalizeVerdictPath(wire));
	const has = (o, k) => k !== null && Object.prototype.hasOwnProperty.call(o, k);
	// A claim that exists only when a query parameter is present is still a claim.
	const claimQuery = claimQueryParams().map((name) => encodeURIComponent(name) + '=1').join('&');
	// The verdict rules are asked apart from every other claim, so that a path only they take is known.
	const transport = config.apiTransport;
	const ungated = transport ? { ...config, apiTransport: { ...transport, verdict: [] } } : config;
	const claimedOtherwise = (href) => workerClaims(new Request(href), ungated) || workerClaims(new Request(href, { method: 'HEAD' }), ungated);
	const claimed = (path) => claimedOtherwise('https://site.invalid' + path) || (claimQuery !== '' && claimedOtherwise('https://site.invalid' + path + '?' + claimQuery));
	const verdictRules = [...gatedRules, ...((transport && transport.verdict) || [])];
	const widerRules = verdictRules.filter((rule) => rule.match !== 'exact');
	const kept = new Set();
	const gated = new Set();
	for (const path of candidates) {
		if (/[?#%\\\u0000-\u001f\u007f]/.test(path)) continue;
		const key = verdictPathKey(path);
		if (key === null) continue;
		let wire;
		try { wire = new URL('https://site.invalid' + path).pathname; } catch { continue; }
		if (isMarkdownPath(path, wire)) continue;
		if (claimed(path)) continue;
		if (isGatedManifestPath(gatedRules, path)) continue;
		// Query-redirect keys are decoded, NFC, without a trailing slash or /index.html (canonPath).
		if (has(byPath, path) || has(byPath, key) || has(byPath, canonQueryRedirectPath(path)) || has(byPath, canonQueryRedirectPath(wire))) continue;
		if (twins.has(path) || twins.has(key)) continue;
		if (matchVerdictRule(widerRules, path)) continue;
		(matchVerdictRule(verdictRules, path) ? gated : kept).add(path);
	}
	return { paths: [...kept].sort(), gated: [...gated].sort() };
}

function writeSplit(dir) {
	if (!outFile) die('--split-out requires --out (the split output is written beside a real _worker.js, never instead of it)');
	const splitDir = resolve(dir);
	const distDir = resolve(dirname(outFile));
	const rel = relative(distDir, splitDir);
	if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
		die('--split-out ' + dir + ' is inside the --out directory ' + distDir + '; everything there is uploaded to Pages, '
			+ 'and a _routes.json in the upload changes which requests reach the worker. Write it elsewhere.');
	}

	let exclusions;
	const exclusionsArg = arg('static-exclusions');
	if (exclusionsArg) {
		try { exclusions = JSON.parse(exclusionsArg); } catch { die('--static-exclusions must be a JSON array of globs'); }
		if (!Array.isArray(exclusions)) die('--static-exclusions must be a JSON array of globs');
	}
	let table;
	try {
		table = buildRouteTable(exclusions ? { staticExclusions: exclusions } : {});
	} catch (e) {
		if (e instanceof RouteTableError) die('route table: ' + e.message);
		throw e;
	}
	const runWorkerFirst = toRunWorkerFirst(table);
	// A static exclusion that hides a path the worker answers would ship a Site whose verdict gate,
	// buyer page or forward is bypassed by the assets. Refused here, by path, rather than shipped.
	const claimed = workerClaimedPaths();
	for (const p of claimed) {
		if (!runWorkerFirstInvokesWorker(runWorkerFirst, p)) {
			die('route table: static exclusion hides ' + p + ', which this worker answers itself');
		}
	}
	for (const p of probePaths(table)) {
		if (runWorkerFirstInvokesWorker(runWorkerFirst, p)) continue;
		const by = workerClaims(new Request('https://site.invalid' + p), config) ||
			workerClaims(new Request('https://site.invalid' + p, { method: 'HEAD' }), config);
		if (by) die('route table: static exclusion hides ' + p + ', which ' + by + ' claims');
	}

	const candidates = passthroughCandidatesFile ? loadPassthroughCandidates(passthroughCandidatesFile) : null;

	const shared = {
		[CORE_FILE]: core,
		[TEMPLATE_FILE]: tmpl,
		'query-redirects.mjs': queryRedirectsSource
	};
	const siteConfig = {
		schemaVersion: SITE_CONFIG_SCHEMA_VERSION,
		kind: SITE_CONFIG_KIND,
		provenance,
		// sha256 hex of each input exactly as this run received it; null = not given.
		inputs: {
			apiContract: loaded ? loaded.sha256 : null,
			gatedManifest: fileDigest(arg('gated-manifest')),
			markdownManifest: fileDigest(arg('markdown-manifest')),
			queryRedirects: fileDigest(arg('query-redirects')),
			storefronts: argDigest('storefronts'),
			shops: argDigest('shops')
		},
		shared: Object.fromEntries(Object.entries(shared).map(([name, text]) => [name, sha256(text)])),
		routes: table,
		workerDigest: sha256(out),
		config
	};
	siteConfig.configDigest = sha256(JSON.stringify(siteConfig));

	mkdirSync(join(splitDir, 'shared'), { recursive: true });
	for (const [name, text] of Object.entries(shared)) writeFileSync(join(splitDir, 'shared', name), text);
	writeFileSync(join(splitDir, 'site-config.json'), JSON.stringify(siteConfig, null, 2) + '\n');
	writeFileSync(join(splitDir, '_routes.json'), JSON.stringify(toPagesRoutes(table), null, 2) + '\n');
	writeFileSync(join(splitDir, 'run-worker-first.json'), JSON.stringify(runWorkerFirst, null, 2) + '\n');
	if (candidates) {
		const helperText = canonicalRedirectHelperText(config);
		const passthrough = {
			schemaVersion: PASSTHROUGH_SCHEMA_VERSION,
			kind: PASSTHROUGH_KIND,
			...passthroughLists(candidates),
			canonicalHost: config.canonicalHost || null,
			neverRedirectHostSuffixes: config.neverRedirectHostSuffixes || null,
			canonicalRedirectForm: helperText ? sha256(helperText) : null
		};
		writeFileSync(join(splitDir, 'passthrough.json'), JSON.stringify(passthrough, null, 2) + '\n');
	}
	console.error('emit-shop-function: wrote split output ' + splitDir + ' (configDigest=' + siteConfig.configDigest +
		', workerDigest=' + siteConfig.workerDigest + ', exclusions=' + (table.staticExclusions.join(',') || 'none') + ')');
}
