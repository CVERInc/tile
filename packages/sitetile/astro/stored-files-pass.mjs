// Stored-file pointers in public/ (../stored-file.mjs), for the build as a whole.
//
// Before a page is rendered, every pointer is read and checked, so that a broken one stops every
// build and not only a build that happens to show the file.
//
// After the build, a pointer takes the address it stands for, as a file in public/ does. Astro skips
// a route whose name a public/ file already has, but it does not know a pointer's served name, so the
// route has written its own file there: the platform's /apple-touch-icon.png beside the owner's
// stored one. That file is removed here. A text file is refused instead (the sitemap, the
// members-only list, a page): the build and the site worker read those, and a pointer has no text.
//
// The pointers themselves stay in the output, where whoever publishes it reads them. They are not
// files of the site and must not be published.
//
// With no pointer in public/ neither step changes anything.
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { storedFilesOf, STORED_SUFFIX } from '../stored-file.mjs';
import { TEXT_EXT } from './members-files-pass.mjs';

/** The platform's own files at the root, which the build reads or merges. */
const ROOT_RULES = new Set(['_headers', '_redirects', '_routes.json']);

/** Every file name under `dir`, `/`-separated. A linked directory is not entered: it can lead back
 *  to itself, and the build refuses links in a site's files. */
function namesUnder(dir, prefix = '', out = []) {
  let entries;
  try { entries = readdirSync(join(dir, prefix), { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return out; throw e; }
  for (const e of entries) {
    if (e.isDirectory()) namesUnder(dir, `${prefix}${e.name}/`, out);
    else out.push(prefix + e.name);
  }
  return out;
}

/** The pointers of `publicDir` by served name, all checked. */
export function checkStoredFiles(publicDir) {
  const stored = storedFilesOf(publicDir, namesUnder(publicDir));
  for (const served of stored.keys()) {
    if (ROOT_RULES.has(served)) throw new Error(`${served}${STORED_SUFFIX}: the build has to read ${served}, so it cannot be a stored file; put the file itself in public/`);
  }
  return stored;
}

/** Remove from the output `dir` each file the build generated at a pointer's address. */
export function yieldToStoredFiles(dir, stored) {
  const removed = [];
  for (const served of stored.keys()) {
    const file = join(dir, served);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (TEXT_EXT.test(served)) throw new Error(`${served}${STORED_SUFFIX}: the build writes its own ${served}, and a stored file cannot take the place of a text file; remove the pointer or put the file itself in public/`);
    rmSync(file);
    removed.push(served);
  }
  return removed;
}

/** Astro integration: registered right after the public/ pass, so later passes read the settled output. */
export function storedFilesPass() {
  let publicDir;
  let stored;
  return {
    name: 'sitetile-stored-files',
    hooks: {
      'astro:config:done': ({ config }) => { publicDir = fileURLToPath(config.publicDir); },
      'astro:build:start': () => { stored = checkStoredFiles(publicDir); },
      'astro:build:done': ({ dir }) => { yieldToStoredFiles(fileURLToPath(dir), stored); },
    },
  };
}
