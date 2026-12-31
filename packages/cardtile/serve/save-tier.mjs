// Saving Cards past the size tier (size-tier.mjs ON_DEMAND_TILES), or longer than SAVE_UNITS, inside a Worker's memory.
//
// A save used to hold the file many times over: the request's text and its parsed string, a full model of the
// file sent and of the file stored, the serialized result, the request to the handle's object, and the whole
// page rendered for its links. For the largest file Cards allows that is over a gigabyte
// (bench/every-number/STEP4.md). Here the file is one string at a time, read by the index scanCard makes: its tiles
// are parsed, checked, written and rendered a batch at a time, and the result is UTF-8 bytes, the form KV keeps.
//
// 🔴 NOTHING HERE DECIDES WHAT CARDS ARE. A batch is parsed by card-core's parseCard and written by its cellToRaw,
// everything around the tiles is serializeCard's own output (frameOf), and the advice, the diff and the links are
// gathered by the functions a small save uses. So the answer and the bytes are assembleSave's; save-tier.test.mjs
// holds the two together.
import { parseCard, serializeCard, cellToRaw, rasterCopyId, embedsOverCeiling, utf8Length, CARD_MAX_BYTES } from '../card-core.js';
import { cardWriteError, adviceFound, gatherAdvice, sayAdvice, shapeOf, addCells, diffShapes } from '../card-save.mjs';
import { ON_DEMAND_TILES, WINDOW_TILES, WINDOW_UNITS, scanCard, allAssets, backIds, backsNamed } from './size-tier.mjs';
import { cardLinkCollector } from './card-destinations.mjs';
import { languagesOf, localesRefusal } from '../languages.mjs';

const SLICE = 1048576;   // written out: the editor bundler keeps `1 << 20` in the page as a statement

/** a file longer than this is saved the large way however few its tiles are: pictures and long tiles take as much memory as many short ones */
export const SAVE_UNITS = 4194304;
/** is this file saved the large way? */
export const pastTier = (md) => md.length > SAVE_UNITS || scanCard(md, { limit: ON_DEMAND_TILES }).above;

/** UTF-8 bytes written a string at a time, at most `max` of them kept (`total` goes on counting); `room`: how many are expected, or bytes to write into */
function byteSink(room, max = Infinity) {
  const encoder = new TextEncoder();
  let buf = typeof room === 'number' ? new Uint8Array(Math.min(room, max)) : room;
  const sink = {
    total: 0, units: 0,
    write(s) {
      const at = sink.total;
      sink.units += s.length;
      if (buf && at + s.length * 3 <= buf.length) { sink.total += encoder.encodeInto(s, buf.subarray(at)).written; return; }
      sink.total += utf8Length(s);
      if (sink.total > max) buf = null;
      if (!buf) return;
      if (sink.total > buf.length) {
        const more = new Uint8Array(Math.min(max, Math.max(sink.total, Math.ceil(buf.length * 1.5))));
        more.set(buf.subarray(0, at));
        buf = more;
      }
      encoder.encodeInto(s, buf.subarray(at));
    },
    bytes: () => buf && buf.subarray(0, sink.total),
  };
  return sink;
}

/**
 * pieces of text → one string. They wait as UTF-8 and not as strings, so a file is held about once and a half on the
 * way, not twice. A piece UTF-8 cannot carry (half a surrogate pair: a cut inside one, or an author's own) → null.
 */
export async function joinText(pieces, size) {
  const sink = byteSink(size);
  for await (const piece of pieces) {
    if (!piece.isWellFormed()) return null;
    sink.write(piece);
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(sink.bytes());
}

// ── the request ──────────────────────────────────────────────────────────────────────────────────

/**
 * literalReader() → read(bytes, last): the text of the inside of a JSON string literal, handed over in pieces of any
 * size. JSON.parse reads each piece, so an escape means here what it means in any body; a piece is cut where
 * neither an escape nor a character is open (nor a surrogate pair spelled as two escapes), and what is left over
 * opens the next one.
 */
function literalReader() {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let rest = new Uint8Array(0);
  return (bytes, last = false) => {
    let b = bytes;
    if (rest.length) { b = new Uint8Array(rest.length + bytes.length); b.set(rest); b.set(bytes, rest.length); }
    let cut = 0, run = 0, high = false;   // run: bytes in a row that open no character; high: the escape before this one is the first half of a pair
    for (let i = 0; i < b.length; i += b[i] !== 92 ? 1 : b[i + 1] === 117 ? 6 : 2) {
      run = (b[i] & 0xc0) === 0x80 ? run + 1 : 0;
      if (b[i] !== 92) {
        // not inside a character: a character has three such bytes at most, a fourth is broken UTF-8
        if (run === 0 || run > 3) cut = i;
        high = false;
      } else if (i + 3 < b.length) {
        // an escape: once it is seen not to be the second half (\udc00–\udfff) of the one before it
        const half = b[i + 1] === 117 && (b[i + 2] | 32) === 100 ? parseInt(String.fromCharCode(b[i + 3]), 16) : 0;
        if (!(high && half > 11)) cut = i;
        high = half > 7 && half < 12;
      }
    }
    if (last) cut = b.length;
    rest = b.slice(cut);
    return cut ? JSON.parse(`"${decoder.decode(b.subarray(0, cut))}"`) : '';
  };
}

/** where the string that opens at `i` ends (past its closing quote) */
function stringEnd(b, i) {
  for (i++; i < b.length; i += b[i] === 92 ? 2 : 1) if (b[i] === 34) return i + 1;
  throw new SyntaxError('unterminated string');
}
/** [from, to] of the inside of the last top-level `key` whose value is a string, or null */
function memberLiteral(b, key) {
  const decoder = new TextDecoder();
  const ws = (i) => { while (b[i] === 32 || b[i] === 10 || b[i] === 13 || b[i] === 9) i++; return i; };
  let found = null;
  let i = ws(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0);
  if (b[i] !== 123) return null;
  do {
    const k = ws(i + 1);
    if (b[k] !== 34) return found;
    const colon = ws(i = stringEnd(b, k));
    const name = JSON.parse(decoder.decode(b.subarray(k, i)));
    const v = i = ws(colon + 1);
    if (b[v] === 34) i = stringEnd(b, v);
    else for (let depth = 0; i < b.length && (depth || (b[i] !== 44 && b[i] !== 125));) {
      if (b[i] === 34) { i = stringEnd(b, i); continue; }
      if (b[i] === 123 || b[i] === 91) depth++; else if (b[i] === 125 || b[i] === 93) depth--;
      i++;
    }
    if (name === key) found = b[v] === 34 ? [v + 1, i - 1] : null;
    i = ws(i);
  } while (b[i] === 44);
  return found;
}

/** a string as the inside of the JSON literal that spells it */
export const literalOf = (text) => new TextEncoder().encode(JSON.stringify(text)).subarray(1, -1);

/**
 * a save's JSON body, or null when it is not JSON. For a file past the tier `markdown` is absent and `literal` is the
 * inside of its JSON string, as the bytes it arrived in: the handle's object reads them (sendable, textFrom).
 * A long body is counted by its lines and its bytes, which can only take a file a little under the tier for one past it:
 * both ways of saving give the same answer.
 */
export async function readSave(request) {
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const at = bytes.length > SLICE ? memberLiteral(bytes, 'markdown') : null;
    if (!at) {
      const body = JSON.parse(new TextDecoder().decode(bytes));
      if (!body || typeof body.markdown !== 'string' || !pastTier(body.markdown)) return body;
      return { ...body, markdown: undefined, literal: literalOf(body.markdown) };
    }
    const decode = (b) => new TextDecoder('utf-8', { ignoreBOM: b.byteOffset !== bytes.byteOffset }).decode(b);
    const body = JSON.parse(decode(bytes.subarray(0, at[0])) + decode(bytes.subarray(at[1])));
    const literal = bytes.subarray(at[0], at[1]);
    const read = literalReader();
    let pieces = [], tiles = literal.length > SAVE_UNITS ? Infinity : 0;
    for (let a = 0; a < literal.length; a += SLICE) {
      const piece = read(literal.subarray(a, a + SLICE), a + SLICE >= literal.length);
      if (tiles <= ON_DEMAND_TILES) { tiles += (piece.match(/^- \[.\]/gm) || []).length; pieces.push(piece); }
      if (tiles > ON_DEMAND_TILES) pieces = [];
    }
    return tiles > ON_DEMAND_TILES ? { ...body, markdown: undefined, literal } : { ...body, markdown: pieces.join('') };
  } catch {
    return null;
  }
}

/** bytes as a request body that is not copied whole to be sent */
export const sendable = (bytes) => {
  let a = 0;
  return new ReadableStream({
    pull(c) {
      if (a >= bytes.length) c.close();
      else c.enqueue(bytes.subarray(a, a += SLICE));
    },
  });
};
/**
 * the text of a literal arriving as a stream (the other end of `sendable`), and the bytes it waited in: `{ text, room }`,
 * so the save writes its result into them instead of asking for as many again. `size`: the literal's length in bytes.
 */
async function textFrom(stream, size) {
  const read = literalReader();
  const room = new Uint8Array(size);
  const sink = byteSink(room);
  let got = 0;
  for (const reader = stream.getReader(); ;) {
    const { done, value } = await reader.read();
    // a file cut where a line ends reads as a whole one: only its length says that some of it is missing
    if (done ? got !== size : (got += value.length) > size) throw new Error(`save tier: a file of ${size} bytes arrived as ${got}`);
    // a lone surrogate becomes U+FFFD here, as it does in every UTF-8 copy of a card
    sink.write(done ? read(new Uint8Array(0), true) : read(value));
    if (done) return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(sink.bytes()), room };
  }
}

// ── the file, a batch at a time ──────────────────────────────────────────────────────────────────

/** a lane's tiles as text, at most a window's worth at a time (always whole tiles, at least one) */
export function* batches(s, idx, lane) {
  const end = (i) => (i + 1 < lane.t1 ? idx.starts[i + 1] : lane.end);
  for (let i = lane.t0; i < lane.t1;) {
    let j = i + 1;
    while (j < lane.t1 && j - i < WINDOW_TILES && end(j) - idx.starts[i] <= WINDOW_UNITS) j++;
    yield { text: `## grid\n${s.slice(idx.starts[i], end(j - 1))}`, count: j - i };
    i = j;
  }
}
export function cellsOf({ text, count }) {
  const { cells } = parseCard(text);
  if (cells.length !== count) throw new Error(`save tier: ${count} tiles read as ${cells.length}`);
  return cells;
}

/**
 * frameOf(s, idx) → { model, lanes, mark }: the file with one tile, `mark`, standing for all the tiles of each lane that
 * has any, parsed by parseCard, so what stands before, between and after the tiles is read and written by the code
 * that does it for a small file. `lanes`: the index's lanes in the order serializeCard writes them, faces then backs.
 */
function frameOf(s, idx) {
  const lanes = [...idx.lanes.filter((l) => l.kind === 'face'), ...idx.lanes.filter((l) => l.kind === 'back')];
  // scanCard stops at the archive rule; the settings block may stand after it
  let { settings } = idx;
  if (settings < 0) {
    const re = /[\r\n]%% (?:kanban|tugtile):settings/g;
    re.lastIndex = idx.laneEnd;
    const m = re.exec(s);
    if (m) settings = m.index + 1;
  }
  const mark = { type: 'text', params: {}, rawParams: '', body: crypto.randomUUID() };
  const model = parseCard(s.slice(0, idx.preEnd)
    + lanes.map((l) => `## ${l.title}\n${l.t1 > l.t0 ? `${cellToRaw(mark)}\n` : ''}`).join('')
    + (settings < 0 ? '' : s.slice(settings)));
  return { model, lanes, mark: cellToRaw(mark) };
}

/** what a save needs of the stored file, once its text is let go: { shape, assets } (assembleLarge's `stored`) */
export function storedPart(md) {
  const idx = scanCard(md);
  const { model, lanes } = frameOf(md, idx);
  const shape = shapeOf({ ...model, cells: [] });
  for (const lane of lanes) if (lane.kind === 'face') for (const batch of batches(md, idx, lane)) addCells(shape, cellsOf(batch));
  return { shape, assets: allAssets(md, idx) };
}

/**
 * assembleSave (card-save.mjs) for a file past the tier, with the checks a save makes of the whole file.
 * `stored`: storedPart of the stored file, or null. `room`: bytes the result may be written into (textFrom). `base` given: `links` is cardLinkReport's answer for the result.
 * → { fieldError } (cardWriteError's sentence), { badLocales } (languages.mjs localesRefusal), or { md, bytes, orphans, advice, carried, diff, links, named, languages }, where
 * `md` is { bytes, units }, the UTF-8 and its length in UTF-16 units — null when `bytes` is over the ceiling, and
 * then `named` is embedsOverCeiling's sentences. `languages` is languagesOf the file (its frontmatter is all that is read).
 */
export function assembleLarge(text, stored, { base, room } = {}) {
  const idx = scanCard(text);
  for (const lane of idx.lanes) for (const batch of batches(text, idx, lane)) {
    const fieldError = cardWriteError(batch.text);
    if (fieldError) return { fieldError };
  }
  const preamble = text.slice(0, idx.preEnd);
  const badLocales = localesRefusal(preamble);
  if (badLocales) return { badLocales };
  const { model, lanes, mark } = frameOf(text, idx);
  const assets = stored ? stored.assets : {};
  const thin = serializeCard({ ...model, assets: {} });
  // Keep the frame small even when the shared lane fills the file. Let
  // serializeCard write the sorted markers, then splice the single-line
  // bodies into the sink in that same order. Multiline bodies still need
  // the serializer's indentation.
  const placeholder = crypto.randomUUID();
  const bodies = [];
  const frame = Object.create(null);
  for (const id of Object.keys(assets).sort()) {
    const asset = assets[id];
    if (asset.b64 && !/[\r\n]/.test(asset.b64)) {
      bodies.push(asset.b64);
      frame[id] = { ...asset, b64: placeholder };
    } else frame[id] = asset;
  }
  const around = serializeCard({ ...model, assets: frame }).split(mark);
  const bodyUnits = bodies.reduce((n, s) => n + s.length, 0);
  const capacity = text.length + around.reduce((n, s) => n + s.length, 0) + bodyUnits + SLICE;
  const sink = byteSink(room && room.length >= bodyUnits ? room : capacity, CARD_MAX_BYTES);
  const shape = shapeOf({ ...model, cells: [] });
  const found = adviceFound();
  gatherAdvice(found, thin, [], []);
  const links = base ? cardLinkCollector(thin, { base }) : null;
  const named = backIds(model.drawers.map((d) => d.id));
  const byId = new Map(model.drawers.map((d) => [d.id, { id: d.id, title: d.title, cells: [] }]));
  const piece = (cells, label, drawers) => ({ ...model, blocks: [{ label, start: 0, count: cells.length }], cells, drawers, assets });
  // the page's own parts (its backdrop) come before every tile, as on the page
  links?.add(piece([], '', []));

  let at = 0;
  lanes.forEach((lane, n) => {
    const face = lane.kind === 'face';
    let first = true;
    for (const batch of batches(text, idx, lane)) {
      const cells = cellsOf(batch);
      const raw = cells.map(cellToRaw).join('\n');
      sink.write(first ? around[at++] : '\n');
      sink.write(raw);
      gatherAdvice(found, raw, face ? cells : [], face ? [] : cells);
      if (face) addCells(shape, cells);
      if (links) {
        links.add(face
          ? piece(cells, first ? model.blocks[n].label : '', backsNamed(batch.text, named).map((id) => byId.get(id)))
          : piece([], '', [{ id: lane.id, title: '', cells }]));
      }
      first = false;
    }
  });
  const tail = around[at].split(placeholder);
  if (tail.length !== bodies.length + 1) throw new Error('incomplete asset frame');
  sink.write(tail[0]);
  for (let i = 0; i < bodies.length; i++) {
    sink.write(bodies[i]);
    sink.write(tail[i + 1]);
  }

  const referenced = new Set([...found.refs].flatMap((id) => [id, rasterCopyId(id)]));
  const over = sink.total > CARD_MAX_BYTES;
  return {
    md: over ? null : { bytes: sink.bytes(), units: sink.units },
    bytes: sink.total,
    orphans: Object.keys(assets).filter((id) => !referenced.has(id)).sort(),
    advice: sayAdvice(found, assets),
    carried: Object.keys(assets).length,
    diff: diffShapes(stored ? stored.shape : shapeOf({}), shape),
    links: links ? links.report() : null,
    named: over ? embedsOver(text, idx, lanes, sink.total) : [],
    languages: languagesOf(preamble),
  };
}

/**
 * assembleLarge for a file still arriving. Its text lives in this call alone, so it is gone before the caller hashes
 * and stores the result: hashing takes a copy of the bytes, and the three together are more than a Worker holds.
 */
export async function assembleArriving(stream, size, stored, opts) {
  const { text, room } = await textFrom(stream, size);
  return assembleLarge(text, stored, { ...opts, room });
}

/** embedsOverCeiling over the file's embeds alone, each kept at its own place so the sentence names it */
function embedsOver(text, idx, lanes, total) {
  const model = { cells: [], drawers: [] };
  let faces = 0;
  for (const lane of lanes) {
    const into = lane.kind === 'face' ? model.cells : [];
    if (into !== model.cells) model.drawers.push({ id: lane.id, cells: into });
    let i = into === model.cells ? faces : 0;
    for (const batch of batches(text, idx, lane)) for (const c of cellsOf(batch)) {
      const b = c.type === 'embed' ? utf8Length(c.body) : 0;
      if (b > CARD_MAX_BYTES || (b && total - b <= CARD_MAX_BYTES)) into[i] = c;
      i++;
    }
    if (into === model.cells) faces = i;
  }
  return embedsOverCeiling(model, total);
}

// ── what the object and the Worker say to each other about the links ─────────────────────────────

/** one short name for a set of destinations, so the save after the check can say which set was checked */
export async function linkKey(destinations) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([...destinations].sort().join('\n')));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
