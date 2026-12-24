import { readFileSync } from 'node:fs';

/**
 * The JSON body of a save of the file at `path`, as bytes: `extra`'s members, then `markdown`. Made from the file's
 * bytes, because the caller's side is not what is measured: the file is never one string here. `change`: the first tile
 * says 1 where the sample says 0, so a second save is not the first again.
 */
export function requestBody(path, extra, change) {
  const bytes = readFileSync(path);
  if (change) bytes[bytes.indexOf('%% 0') + 3] = 0x31;
  const out = Buffer.allocUnsafe(bytes.length * 2 + 4096);
  let at = out.write(`${JSON.stringify(extra).slice(0, -1)}${Object.keys(extra).length ? ',' : ''}"markdown":"`);
  for (const b of bytes) {
    if (b === 10) { out[at++] = 92; out[at++] = 110; } else if (b === 9) { out[at++] = 92; out[at++] = 116; } else {
      if (b === 34 || b === 92) out[at++] = 92;
      out[at++] = b;
    }
  }
  at += out.write('"}', at);
  return Uint8Array.from(out.subarray(0, at));
}
