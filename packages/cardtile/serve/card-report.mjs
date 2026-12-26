// `reef.cards/report`: the door for reporting Cards. It leads to the platform's own form and holds none.
//
// WHERE IT LIVES, AND WHY HERE. reef.cards is answered by the cardtile Worker and nothing else
// (card-worker.mjs: the host is dark until CARD_CANONICAL_HOST says `reef.cards`, and there is no
// fall-through to the feelreef app on it). So the address is this Worker's, on that host only.
//
// 🔴 WHAT TRAVELS: the public address of the Cards being reported, and nothing else. No other field,
// header or typed text goes into the redirect, and nothing is sent, stored or logged here.

export const REPORT_PATH = '/report';

// A Cards address: reef.cards/<handle> is under 90 characters, Cards on their own domain are a
// hostname (≤ 253) plus a path; 512 leaves room.
export const REPORT_MAX_CARD_CHARS = 512;
// card-api's handle grammar
const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const CARDS_ORIGIN = 'https://reef.cards';
const DEFAULT_PLATFORM_ORIGIN = 'https://feelreef.com';

// ── the doors' URL contract ──────────────────────────────────────────────────────────────────────
// reef.cards' own footer links to `https://reef.cards/report`; each /draw card back links with its
// handle. `?card=<address>` carries a whole address (Cards on their own domain).
/** reportHref({ handle?, card? }) → the report door's address. */
export function reportHref({ handle, card } = {}, origin = CARDS_ORIGIN) {
  const u = new URL(REPORT_PATH, origin);
  const h = String(handle ?? '').trim().toLowerCase();
  if (HANDLE.test(h)) u.searchParams.set('handle', h);
  else if (card) u.searchParams.set('card', String(card));
  return u.href;
}

// ── input ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `?card=` → a normalised absolute http(s) URL, or null. Pure.
 * A pasted `reef.cards/x` (no scheme) is read as https — that is how people copy addresses.
 */
function readCardAddress(raw) {
  const v = String(raw ?? '').trim();
  if (!v || v.length > REPORT_MAX_CARD_CHARS) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`); } catch { return null; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
  return u.href.length > REPORT_MAX_CARD_CHARS ? null : u;
}

/**
 * The public https address of the Cards a request names, or ''. `?handle=` (a /draw card back) wins
 * over `?card=`, which counts only when its host serves Cards (`handleOf` finds a handle).
 */
async function reportedCards(params, handleOf) {
  const h = String(params.get('handle') ?? '').trim().toLowerCase();
  if (HANDLE.test(h)) return `${CARDS_ORIGIN}/${h}`;
  const u = readCardAddress(params.get('card'));
  if (!u) return '';
  let handle = null;
  try { handle = await handleOf(u); } catch { handle = null; }
  return handle ? `https://${u.hostname}${u.pathname}` : '';
}

/** The body, read with a ceiling. `null` = over it (a declared length is judged before reading). */
export async function readCapped(request, max) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

// ── the handler ──────────────────────────────────────────────────────────────────────────────────

/** the platform's origin, for every call this Worker makes to it (INBOX_PLATFORM_ORIGIN, https only) */
export const platformOrigin = (env) => {
  const v = String(env?.INBOX_PLATFORM_ORIGIN ?? '').trim();
  try { if (v && new URL(v).protocol === 'https:') return new URL(v).origin; } catch { /* the default */ }
  return DEFAULT_PLATFORM_ORIGIN;
};

/**
 * handleReport(request, env, { handleOf }) → Response. The caller has already decided this request is
 * `/report` on reef.cards with the switch on. `handleOf(url)` → the handle a Cards address names, or
 * null (card-worker.mjs knows the hosts and the domain bindings; this file does not).
 */
export async function handleReport(request, env, { handleOf = async () => null } = {}) {
  // POST is a page opened while the form was still here. Its body is not read: what was typed cannot
  // be delivered from here. From any Origin: that page posts `null` (it was served with
  // `Referrer-Policy: no-referrer`), and nothing is written. That page also carries `form-action 'self'`,
  // which Chromium applies to this redirect: there the submit stays where it is until a reload.
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) {
    return new Response('', { status: 405, headers: { Allow: 'GET, HEAD, POST', 'Cache-Control': 'no-store' } });
  }
  const reported = await reportedCards(new URL(request.url).searchParams, handleOf);
  return new Response(null, { status: 303, headers: {
    Location: `${platformOrigin(env)}/report?about=suspicious${reported ? `&reported=${encodeURIComponent(reported)}` : ''}`,
    'Cache-Control': 'no-store',
  } });
}
