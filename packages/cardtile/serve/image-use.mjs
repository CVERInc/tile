// Only a picture field can establish previous use. The broad text scan for
// advice also counts examples in prose and guesses PNG names for every id.
import { rasterCopyId, utf8Length } from '../card-core.js';
import { cardAvatar, cardRaster } from '../card-icon.mjs';
import { ASSET_RE, __splitList as splitList } from '../card-render.mjs';
import { PICTURE_PARAMS } from '../card-save.mjs';
import { frontmatter } from './card-worker.mjs';
import { scanCard, assetIndex, assetsOnDemand } from './size-tier.mjs';
import { batches, cellsOf } from './save-tier.mjs';

// Per file, including carried images. See bench/clear-images.mjs --matrix
// for the two-byte main and noncanonical language PUT measurements.
export const IMAGE_CLEANUP_BYTES = 6291456; // 6 MiB

// Keep only short owned names between files. Sliced strings can retain an
// entire language file long after its last tile was read.
export function imageUse(md, assets, index = scanCard(md)) {
  if (!index.lanes.length || (md.startsWith('---\n') && !index.fmEnd)) throw new Error('incomplete file');
  const used = new Set();
  const add = (value) => {
    const id = ASSET_RE.exec(String(value ?? '').trim())?.[1].trim();
    if (id && id.length <= 128 && !used.has(id)) used.add(JSON.parse(JSON.stringify(id)));
  };
  add(frontmatter(md, 'backdrop'));
  let profile = false;
  for (const lane of index.lanes) {
    if (lane.kind === 'assets') continue;
    for (const batch of batches(md, index, lane)) {
      for (const marker of batch.text.matchAll(/^- \[.\] %%\s*card(?:tile)?:[^\r\n]*/gm)) {
        if (marker[0].indexOf('%%', 8) === -1) throw new Error('incomplete marker');
      }
      for (const cell of cellsOf(batch)) {
        for (const field of PICTURE_PARAMS[cell.type] || []) {
          const value = cell.params[field];
          if (field === 'images') splitList(String(value || '')).forEach(add);
          else add(value);
        }
        // Only the first face profile can supply the implicit share icon.
        if (!profile && lane.kind === 'face' && cell.type === 'profile') {
          profile = true;
          const model = { cells: [cell], assets };
          const avatar = cardAvatar(model);
          if (avatar?.id) {
            const copy = rasterCopyId(avatar.id);
            if (assets[copy] && cardRaster(model)?.b64 === assets[copy].b64) used.add(copy);
          }
        }
      }
    }
  }
  return used;
}

export function previousImages(md) {
  try {
    const index = scanCard(md);
    if (!index.lanes.some((lane) => lane.kind === 'assets')) return new Set();
    return imageUse(md, assetsOnDemand(md, index), index);
  } catch { return null; }
}

// The shared lane is always written last by serializeCard. Splice only
// indexed rows so a large main file never needs a second complete model.
export function imageLane(md, streamed) {
  const index = scanCard(md);
  const lanes = index.lanes.filter((lane) => lane.kind === 'assets');
  const rows = assetIndex(md, index);
  if (lanes.length > 1 || (lanes.length && (lanes[0] !== index.lanes.at(-1)
    || rows.size !== lanes[0].t1 - lanes[0].t0))) throw new Error('ambiguous assets');
  const lane = lanes[0];
  if (lane && md.slice(lane.head - 3, lane.head) !== '\n\n\n') throw new Error('unexpected asset separator');
  const assets = assetsOnDemand(md, index);
  const used = imageUse(md, assets, index);
  function without(names) {
    const end = md.slice(0, lane.end).trimEnd().length;
    // A streamed file with no remaining assets or settings can reuse
    // the original UTF-8 prefix through the final content newline.
    if (streamed && rows.size === names.size && end === md.length - 1) {
      const units = lane.head - 2;
      return { bytes: streamed.subarray(0, utf8Length(md.slice(0, units))), units };
    }
    // Encode the surviving rows directly into one bounded buffer. Keep
    // the original intact until the second serial is durable: a failed
    // rewrite must still be able to publish the complete first commit.
    const bytes = new Uint8Array(streamed?.length ?? utf8Length(md));
    const encoder = new TextEncoder();
    let offset = 0, units = 0;
    function write(part) {
      const { read, written } = encoder.encodeInto(part, bytes.subarray(offset));
      if (read !== part.length) throw new Error('incomplete image rewrite');
      offset += written;
      units += read;
    }
    write(md.slice(0, lane.head - 3));
    let first = true;
    for (const [id, [a, b]] of rows) {
      if (names.has(id)) continue;
      write(first ? '\n\n\n## assets\n\n' : '\n');
      write(md.slice(a, b).trimEnd());
      first = false;
    }
    write(md.slice(end));
    return { bytes: bytes.subarray(0, offset), units };
  }
  return { rows, assets, used, without };
}

// Language slots contain storedLanguageFile output. Picture fields are
// confined to single-line markers. Discard prose as it arrives, retaining
// the headings and markers for the same parser used for a main file.
// A marker or heading can straddle two storage chunks.
export async function languageMarkers(chunks) {
  const lines = [];
  let carry = '', body = false, bytes = 0, high = false;
  for await (const chunk of chunks) {
    if (typeof chunk !== 'string') throw new Error('missing language chunk');
    // Older slots have no byte count. Stop before retaining an oversized
    // file's markers, even when the file is hidden or being replaced.
    // A surrogate pair split by storage costs four bytes, not two
    // replacement characters. Defer the last high surrogate's charge.
    if (high) bytes += (chunk.charCodeAt(0) & 0xfc00) === 0xdc00 ? 1 : 3;
    high = (chunk.charCodeAt(chunk.length - 1) & 0xfc00) === 0xd800;
    bytes += utf8Length(chunk) - (high ? 3 : 0);
    if (bytes > IMAGE_CLEANUP_BYTES) return null;
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf('\n', start);
      if (!body) {
        carry += chunk.slice(start, end < 0 ? chunk.length : end);
        if (carry.startsWith('\t')) body = true;
        if (carry.startsWith('- [ ] %%')) {
          const close = carry.indexOf('%%', 8);
          if (close >= 0) {
            carry = carry.slice(0, close + 2);
            body = true;
          }
        }
      }
      if (end < 0) break;
      if (!carry.startsWith('\t')) lines.push(JSON.parse(JSON.stringify(carry)));
      start = end + 1;
      carry = '';
      body = false;
    }
  }
  return carry || body ? null : lines.join('\n') + '\n';
}

export async function languageImages(chunks, assets) {
  const markers = await languageMarkers(chunks);
  if (markers == null) throw new Error('incomplete language file');
  return imageUse(markers, assets);
}
