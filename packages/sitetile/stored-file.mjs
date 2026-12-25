// A file of the site that is held in a separate file store, and the pointer that stands for it.
//
// A site's media normally sits in public/ as itself. A large file may instead be kept in a file store
// that answers its address, and then public/ holds only a small pointer: the file `/a/photo.jpg` is
// recorded by `/a/photo.jpg.reef-stored`, a JSON object
//
//   { "reef-stored": 1, "sha256": "<64 lowercase hex>", "size": <bytes>, "type": "image/jpeg",
//     "width": <px>, "height": <px> }
//
// `width` and `height` are the size a browser displays the picture at (EXIF orientation applied) and
// are given together or not at all. This module is the one place that knows the suffix and the shape.
//
// The suffix is reserved: a file that carries it is a pointer or an error, never an ordinary file. A
// pointer that is not exactly this shape stops the build and is named, because reading it as anything
// else would publish a page whose picture is missing, or leave a members-only file out of the
// members-only list.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const STORED_SUFFIX = '.reef-stored';
/** The most bytes a pointer may hold. */
export const STORED_MAX_BYTES = 4096;

const KEYS = new Set(['reef-stored', 'sha256', 'size', 'type', 'width', 'height']);
const SHA256 = /^[0-9a-f]{64}$/;
// type/subtype, with parameters allowed, in printable ASCII.
const MEDIA_TYPE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+(?:\s*;[\x20-\x7e]*)?$/;

const refuse = (name, why) => new Error(`${name} is not a valid stored-file pointer: ${why}`);

/** The name a file is served under when `rel` is a pointer's name (the suffix stripped), else null. */
export function servedNameOf(rel) {
  if (!rel.endsWith(STORED_SUFFIX)) return null;
  const served = rel.slice(0, -STORED_SUFFIX.length);
  if (!served || served.endsWith('/')) throw refuse(rel, 'it names no file');
  if (served.endsWith(STORED_SUFFIX)) throw refuse(rel, `it names another pointer, and ${STORED_SUFFIX} is a reserved ending`);
  return served;
}

/** A pointer's bytes → `{ sha256, size, type, width?, height? }`. Throws, naming `name`, on any other shape. */
export function parseStoredFile(bytes, name) {
  if (bytes.length > STORED_MAX_BYTES) throw refuse(name, `it is larger than ${STORED_MAX_BYTES} bytes`);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw refuse(name, 'it is not UTF-8'); }
  let p;
  try { p = JSON.parse(text); } catch { throw refuse(name, 'it is not JSON'); }
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw refuse(name, 'it is not a JSON object');
  for (const key of Object.keys(p)) if (!KEYS.has(key)) throw refuse(name, `unknown key ${JSON.stringify(key)}`);
  if (p['reef-stored'] !== 1) throw refuse(name, '"reef-stored" must be 1');
  if (typeof p.sha256 !== 'string' || !SHA256.test(p.sha256)) throw refuse(name, '"sha256" must be 64 lowercase hex digits');
  if (!Number.isSafeInteger(p.size) || p.size < 0) throw refuse(name, '"size" must be a non-negative integer');
  if (typeof p.type !== 'string' || !MEDIA_TYPE.test(p.type)) throw refuse(name, '"type" must be a media type');
  const { sha256, size, type, width, height } = p;
  if (width === undefined && height === undefined) return { sha256, size, type };
  const isPixels = (n) => Number.isSafeInteger(n) && n > 0;
  if (!isPixels(width) || !isPixels(height)) throw refuse(name, '"width" and "height" must be positive integers, both or neither');
  return { sha256, size, type, width, height };
}

/** The pointer at `file`, parsed; `name` is what an error calls it. */
export function readStoredFile(file, name) {
  const st = lstatSync(file);
  if (!st.isFile()) throw refuse(name, 'it is not a regular file');
  if (st.size > STORED_MAX_BYTES) throw refuse(name, `it is larger than ${STORED_MAX_BYTES} bytes`);
  return parseStoredFile(readFileSync(file), name);
}

/** Every pointer among `names` (`/`-separated file paths under `dir`), by served name, each one read
 *  and checked. Throws when a pointer is not valid, or when its served name is also a file: which of
 *  the two the site means cannot be told. Names are compared in Unicode NFC, as they are served. */
export function storedFilesOf(dir, names) {
  const stored = new Map();
  for (const rel of names) {
    const served = servedNameOf(rel);
    if (served !== null) stored.set(served, readStoredFile(join(dir, rel), rel));
  }
  if (!stored.size) return stored;
  const pointed = new Set([...stored.keys()].map((served) => served.normalize()));
  const taken = new Set();
  for (const rel of names) {
    const key = (servedNameOf(rel) ?? rel).normalize();
    if (taken.has(key) && pointed.has(key)) {
      throw new Error(`${key} is in public/ both as a file and as a stored-file pointer (${key}${STORED_SUFFIX}); remove one of them`);
    }
    taken.add(key);
  }
  return stored;
}
