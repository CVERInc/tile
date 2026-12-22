// No real host appears in a fixture unless somebody said it may.
//
// 🩸 WHY. On 2026-08-12 this package was audited for graduation to a public repo and ~40 customer
// identifiers came out of it — comments, a measurement table, a runbook, and the two that mattered
// most: a creator's own subdomain sitting in an allowlist test, and the same host as a render input.
// A customer's domain in a public test does not read as history. It reads as sample data.
//
// 🔴 THE LIST HERE IS THE ALLOWED ONES, NOT THE FORBIDDEN ONES, and the inversion is the whole
// point. A denylist of the customers you must not name is itself a list of your customers — it
// cannot live in a repo that may be published, and it only ever catches the names somebody thought
// to add. An allowlist catches the next one too, and it is safe to publish because it says nothing
// about who our customers are: RFC 2606 reserved names, the platforms whose favicons we fetch, and
// our own hosts.
//
// Adding an entry is cheap and that is fine — the gate is that you have to look at it and say why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = dirname(fileURLToPath(import.meta.url));

/** Hosts a fixture may name, each because of something other than "it was there already". */
const ALLOW = new Set([
  // ours
  'card.feelreef.com', 'feelreef.com', 'saas.feelreef.com', 'cver.net',
  'reef.cards',             // the Cards' own domain (reef#2725), named by the Worker's switch
  'cards-alt.feelreef.com', 'cards-other.feelreef.com',   // stand-in platform-zone names in the CARD_PATH_HOSTS tests
  'cards.feelreef.com',     // the service's own host, named by the Worker's switch (CARDS_SERVICE_HOST)
  'cards-staging.feelreef.com', 'card-staging.feelreef.com', 'staging.reef.cards',   // stand-ins for the three host roles (CARDS_HOST_STANDINS)
  'staging.feelreef.com',   // an allowed host-mode parent (/edit?host=), named by the contract
  // platforms the renderer knows by name — their marks, their embeds, their oEmbed
  'www.youtube.com', 'youtube.com', 'youtu.be', 'instagram.com', 'www.instagram.com',
  'x.com', 'twitter.com', 'www.facebook.com', 'facebook.com', 'patreon.com', 'www.patreon.com',
  'store.line.me', 'line.me', 'icons.duckduckgo.com', 't1.gstatic.com', 'goo.gl', 'plausible.io',
  'm.youtube.com',   // the phone share-link shape the Video sheet accepts (youtubeRef)
  'www.youtube-nocookie.com',   // the player a video tile opens on a click — the page policy's one frame-src (tile#372)
  // Cloudflare Web Analytics — the page policy allows the beacon script in script-src and its collector in connect-src
  'static.cloudflareinsights.com', 'cloudflareinsights.com',
  'i.ytimg.com',     // the ONE upstream the /_yt/ poster relay fetches; its test asserts that exact address (tile#150 L3)
  'threads.net', 'www.threads.net', 'threads.com', 'www.threads.com',   // named hosts in the live-icons / link tests (reef#2011, reef#2026)
  // reef#2011's measured sample of a `.com.tw` site — a public retailer, not anybody's card
  'books.com.tw', 'www.books.com.tw',
  // stand-ins we minted, kept because a card needs to look like a card
  'card.inkbrush.com', 'vip.paperloom.com', 'shop.example.co.uk', 'placehold.co',
  // 🔴 Each of these was surfaced by this gate on its first run, and each is here for a reason that
  // is NOT "it was already there". That is the workflow: the check does not know what is innocent,
  // it only insists somebody looked.
  'evil.com',        // the hostile-input fixture — a link that must NOT be trusted needs a host
  'bit.ly',          // a shortener, tested as the real-world shape it is; nobody's card
  'www.w3.org',      // the SVG namespace URI. Never fetched — it is an identifier, not an address
  'cdn',             // a bare single-label host in synthetic markdown, not a real name
  // near-Instagram / near-Threads names (reef#2011), kept for the board's host-chain tests
  'foo.instagram.com', 'notinstagram.com', 'instagram.com.evil.tld', 'foo.threads.net',
]);

/** …and whole families that can never belong to anyone: RFC 2606 / 6761. */
const ALLOW_RE = [
  /^(.+\.)?example(\.com|\.org|\.net)?$/,   // example.com, a.example, sub.example.org
  /^(.+\.)?(invalid|test|localhost)$/,
  /^127\.0\.0\.1$/, /^0\.0\.0\.0$/, /^localhost$/,
  /^[a-z]$/,                                 // single-letter hosts in synthetic markdown (a, b, c…)
  /^(a|b|c|d|e|f|g|h|i|j)\.com$/,            // the alphabet hosts cell-layer builds its grid from
];

const allowed = (host) => ALLOW.has(host) || ALLOW_RE.some((re) => re.test(host));

/** Files whose content is FIXTURE — things a reader would copy as an example. */
function fixtureFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'out' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { fixtureFiles(p, out); continue; }
    if (/\.test\.(mjs|js)$/.test(name) || /\.card\.md$/.test(name)) out.push(p);
  }
  return out;
}

/** Every hostname in a URL literal, with the line it sits on. */
function hostsIn(text) {
  const found = [];
  // A host may be written outside ASCII (an IDN in a stress fixture). Stopping at the first such
  // character would judge a prefix of the host instead of the host: "exämple.example" read as "ex",
  // and a real name that starts with one ASCII letter read as an allowed single-letter host.
  const re = /https?:\/\/([A-Za-z0-9.\-\u0080-\uffff]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    found.push({ host: m[1].toLowerCase(), line: text.slice(0, m.index).split('\n').length });
  }
  return found;
}

test('no fixture names a host that has not been allowed', () => {
  const files = fixtureFiles(PKG);
  assert.ok(files.length >= 5, `only ${files.length} fixture file(s) found — the walk is not finding them`);

  let seen = 0;
  const bad = [];
  for (const f of files) {
    for (const { host, line } of hostsIn(readFileSync(f, 'utf8'))) {
      seen++;
      if (!allowed(host)) bad.push(`${relative(PKG, f)}:${line}  ${host}`);
    }
  }

  // 🔴 CONTROL for the scan itself: a run that found no hosts would pass on nothing at all, and
  // that is exactly how this file would rot — a walk that stops matching, reporting a clean tree.
  assert.ok(seen > 40, `only ${seen} host(s) seen across ${files.length} files — the extractor is not matching`);

  // 🔴 CONTROL for the verdict: a host that is obviously somebody's must be rejected. Without this,
  // an ALLOW_RE that accidentally matched everything would look identical to a clean tree.
  assert.equal(allowed('shop.somebodyelse.tw'), false, 'CONTROL: the allowlist accepts an arbitrary host');
  assert.equal(allowed('example.com'), true, 'CONTROL: and it does accept the reserved ones');
  // 🔴 CONTROL for the extractor: a host written outside ASCII is read whole, so it is judged by its
  // real ending and not by whatever ASCII happens to come first.
  assert.deepEqual(hostsIn('x https://a\u00e4b.somebodyelse.tw/p y').map((h) => h.host), ['a\u00e4b.somebodyelse.tw']);
  assert.equal(allowed('a\u00e4b.somebodyelse.tw'), false, 'CONTROL: a non-ASCII host of somebody is rejected');
  assert.equal(allowed('ex\u00e4mple.example'), true, 'CONTROL: a non-ASCII host under a reserved name is accepted');

  assert.deepEqual(bad, [], `${bad.length} fixture host(s) nobody has allowed:\n    ${bad.join('\n    ')}\n`
    + '  → move it to example.com / a.example, or add it to ALLOW with a reason. A real host in a\n'
    + '    fixture reads as sample data, and somebody\'s card is not our sample.');
});
