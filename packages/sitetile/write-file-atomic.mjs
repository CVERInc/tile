// Public assets can share an inode with build output. Replace output paths instead of
// truncating them, so a post-build edit never writes back into public/.
import { mkdtempSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function writeFileAtomicSync(file, data, encoding) {
  let mode;
  try { mode = statSync(file).mode; } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // A sibling temp directory keeps rename on the same filesystem and avoids collisions.
  const tempDir = mkdtempSync(join(dirname(file), '.tile-write-'));
  try {
    const temp = join(tempDir, 'file');
    writeFileSync(temp, data, { encoding, mode });
    renameSync(temp, file);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}
