/** Identify the original picture type when embedding keeps its bytes. */
export function sniff(buf) {
  const ascii = (from, to) => String.fromCharCode(...buf.subarray(from, to));
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (ascii(8, 12) === 'WEBP') return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
  if (buf.length >= 16 && ascii(4, 8) === 'ftyp') {
    const size = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0);
    if (size >= 16 && size <= buf.length && size % 4 === 0) {
      for (let at = 8; at < size; at += 4) {
        if (at !== 12 && ['avif', 'avis'].includes(ascii(at, at + 4))) return 'image/avif';
      }
    }
  }
  if (ascii(0, 5) === '<?xml' || ascii(0, 4) === '<svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

/** Older embedded GIF/AVIF originals used the generic type; recover it at upload. */
export function uploadMime(asset) {
  if (asset.mime !== 'application/octet-stream') return asset.mime;
  let bytes;
  try { bytes = Uint8Array.from(atob(asset.b64), (c) => c.charCodeAt(0)); }
  catch { return asset.mime; }
  const type = sniff(bytes);
  return type === 'image/gif' || type === 'image/avif' ? type : asset.mime;
}
