import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Astro constructs the client build options itself. Override them at Vite's environment
// hook, after that construction; changing the top-level build options is insufficient.
export function noPublicCopyPlugin() {
  return {
    name: 'sitetile-public-dir',
    apply: 'build',
    configEnvironment(name) {
      if (name === 'client') return { build: { copyPublicDir: false } };
    },
  };
}

export function linkPublicDir(source, destination) {
  if (!existsSync(source)) return;
  // Build outputs win collisions, just as when Vite copies public/ before rendering.
  if (existsSync(destination) && !statSync(destination).isDirectory()) return;
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    const src = join(source, name);
    if (src === destination) continue; // An outDir nested directly under public/.
    const dst = join(destination, name);
    if (statSync(src).isDirectory()) {
      linkPublicDir(src, dst);
    } else if (!existsSync(dst)) {
      // Vite copies symlink targets, not symlinks. Keep that behavior (including relative
      // symlinks whose target would mean something different inside dist/).
      if (!lstatSync(src).isSymbolicLink()) {
        try { linkSync(src, dst); continue; } catch { /* EXDEV, permissions, unsupported links: copy. */ }
      }
      copyFileSync(src, dst);
    }
  }
}

// First integration: subsequent build passes must see public files, including collision
// checks and header merges. Those passes must replace files atomically before editing.
export function publicAfterBuild() {
  let publicDir;
  return {
    name: 'sitetile-public-dir',
    hooks: {
      'astro:config:done': ({ config }) => { publicDir = fileURLToPath(config.publicDir); },
      'astro:build:done': ({ dir }) => { linkPublicDir(publicDir, fileURLToPath(dir)); },
    },
  };
}
