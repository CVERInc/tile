// Publish a WHOLE card — pictures and all — through the write API.
//
// 🩸 WHY THIS EXISTS. `save_cards` takes a THIN card and re-attaches the assets **from the store**.
// That is deliberate and it is the right default (an agent doing the obvious thing must not blank a
// live page's images), but it has a corollary that is easy to miss: **the save door cannot create a
// card that has pictures**. Send a fat card to a handle the store has never seen and the assets lane
// is discarded, silently, with a 200.
//
// Measured 2026-07-30, and caught only by the byte count: three demo cards of 116KB / 2,723KB /
// 200KB published as 1,677 / 5,715 / 707 bytes. Every response said `created: true`.
//
// The three steps below already existed — inside `w/serve.mjs`, where the human editor needed them.
// This is that logic extracted rather than written a second time, so a fix lands in one place.
import { parseCard, serializeCard } from './card-core.js';
import { uploadMime } from './assets/mime.mjs';

/**
 * publishCard(api, handle, fatMd, { baseVersion, create, removeLanguages }) → the save response, plus `uploaded`.
 *
 * `create: true` — ONLY from a caller that knows the handle is brand new (it just reserved it in the
 * registry). It is sent with the seed save, and is what lets a card be made on a handle the Worker's
 * object has never seen (tile#209 r5/r6: a store miss is not proof that no card exists). It can never
 * erase one, nor update one: a card the first read finds is refused here (409, the save door's create
 * conflict) before anything is written, and a card seen anywhere else turns the seed into that same
 * 409 from the API, returned as is. Without it, a
 * 404 is not taken as permission — the seed save's own answer (a 409 retry) comes back unchanged.
 *
 * `api(method, path, body)` is the caller's authenticated transport — a tiny seam so this file needs
 * no opinion about where the bearer lives (the editor's is on a loopback server; a script's is in
 * the Keychain; neither belongs here).
 *
 * Order matters and is asserted by comment because getting it wrong is silent:
 *   1. read the stored card — for its version and its asset manifest;
 *   2. 🔴 CHECK THE LOCK, before anything is written. An upload IS a write, so a stale caller must
 *      be refused before step 3 modifies the card it is not allowed to touch;
 *   3. upload every image the caller has that the store does not;
 *   4. save the THIN card, guarded by the version read AFTER those uploads — an upload changes the
 *      card, so the caller's version is stale by construction the moment step 3 does anything.
 */
export async function publishCard(api, handle, fatMd, { baseVersion, create = false, removeLanguages } = {}) {
  const model = parseCard(String(fatMd ?? ''));
  const assets = model.assets || {};
  // Never infer permission from the draft or a previous read.
  const removal = removeLanguages === undefined ? {} : { remove_languages: removeLanguages };

  const current = await api('GET', `/_api/card/${encodeURIComponent(handle)}`);
  const exists = current.status === 200;
  if (!exists && current.status !== 404) return current;

  // 🔴 r7 (codex r6 P1): a create never becomes an update. A card is there, so this is not a create:
  // refuse before anything is uploaded or saved, with the conflict the save door gives a create on a
  // handle that has a card (expected: null, current: its version) — the caller's assertion was wrong.
  if (exists && create === true) {
    return {
      status: 409,
      json: {
        conflict: true, expected: null, current: current.json.version,
        why: 'This handle already has a card, so this is not a create. Read it and save with its version.',
      },
    };
  }

  if (exists && baseVersion && current.json.version !== baseVersion) {
    return {
      status: 409,
      json: {
        conflict: true, expected: baseVersion, current: current.json.version,
        why: 'This card changed after you read it. Re-read it, redo your change, and save again.',
      },
    };
  }

  // A card that does not exist yet has to be created before an asset can be attached to it — and it
  // is created THIN, because that is the only shape the save door accepts. The pictures arrive next.
  let have = new Set();
  if (exists) {
    have = new Set((current.json.assets || []).map((a) => a.id));
  } else {
    const seed = await api('PUT', `/_api/card/${encodeURIComponent(handle)}`, {
      markdown: serializeCard({ ...model, assets: {} }),
      ...removal,
      ...(create === true ? { create: true } : {}),
    });
    if (seed.status !== 200) return seed;
  }

  const uploaded = [];
  for (const [id, a] of Object.entries(assets)) {
    if (have.has(id)) continue;
    const up = await api('PUT', `/_api/card/${encodeURIComponent(handle)}/asset/${encodeURIComponent(id)}`,
      { base64: a.b64, mime: uploadMime(a) });
    if (up.status !== 200) return up;
    uploaded.push(id);
  }

  const after = await api('GET', `/_api/card/${encodeURIComponent(handle)}`);
  const res = await api('PUT', `/_api/card/${encodeURIComponent(handle)}`, {
    markdown: serializeCard({ ...model, assets: {} }),
    ...removal,
    base_version: after.status === 200 ? after.json.version : undefined,
  });
  if (res.status === 200) res.json.uploaded = uploaded;
  return res;
}

/**
 * 🔴 The check the byte count would have made for us. A publish that lands far lighter than the file
 * it came from has dropped something — and "dropped the pictures" is the only way that happens here.
 * Returns null when the sizes are consistent, or a sentence when they are not.
 */
export function assertNotThinned(fatMd, storedBytes) {
  const thin = serializeCard({ ...parseCard(String(fatMd ?? '')), assets: {} }).length;
  const fat = String(fatMd ?? '').length;
  if (fat <= thin * 1.05) return null;              // the card carries no meaningful assets anyway
  if (storedBytes >= fat * 0.95) return null;
  return `Published ${storedBytes} bytes from a ${fat}-byte card (its text alone is ${thin}). `
    + 'The images did not land — a save alone cannot create a card that has pictures.';
}

/**
 * 🩸 The check that was missing, and it cost a live demo card.
 *
 * `assertNotThinned` catches a publish that LOST its pictures. It cannot catch a card that never had
 * them — one whose import went over budget, kept the remote URLs, and published cleanly at 12,399
 * bytes while the store happily re-attached 20 assets from the previous version that nothing
 * referenced any more. Every status was 200. Nothing rendered wrong (the images still load from the
 * platform's CDN). The card had simply stopped being a card you can leave with.
 *
 * Measured 2026-07-30 on Incrediville: 34 images, 9.3MB embedded, against a 3,000KB budget.
 *
 * 🔴 Returns a sentence, never a throw. A card that hot-links is a real state — sometimes the only
 * possible one — and the decision to publish it anyway belongs to a person. What must not happen is
 * publishing it without anybody being told.
 */
export function assertSelfContained(fatMd) {
  const remote = (String(fatMd ?? '').match(/\b(?:img|avatar|bg|poster|iconimg|images)=["']?https?:/g) || []).length;
  if (!remote) return null;
  return `This card still points at ${remote} REMOTE image(s) — it is not self-contained, so closing the `
    + 'source account blanks it. Either it went over the embed budget (a Site, not a Card) or --embed '
    + 'was never run.';
}
