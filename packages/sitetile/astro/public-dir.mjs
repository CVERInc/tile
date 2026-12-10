import { copyFileSync, linkSync, lstatSync, mkdirSync, readdirSync, readlinkSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Astro constructs the client build options itself. Override them at Vite's environment
// hook, after that construction; changing the top-level build options is insufficient.
export function noPublicCopyPlugin(enabled = false) {
  return {
    name: 'sitetile-public-dir',
    apply: 'build',
    configEnvironment(name) {
      if (enabled && name === 'client') return { build: { copyPublicDir: false } };
    },
  };
}

export function linkPublicDir(source, destination) {
  // Never traverse a symlink, including one used as the public directory itself.
  if (!lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) return;
  // Build outputs win collisions, just as when Vite copies public/ before rendering.
  const output = lstatSync(destination, { throwIfNoEntry: false });
  if (output && !output.isDirectory()) return;
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    const src = join(source, name);
    if (src === destination) continue; // An outDir nested directly under public/.
    const dst = join(destination, name);
    const entry = lstatSync(src);
    if (entry.isDirectory()) {
      linkPublicDir(src, dst);
    } else if (!lstatSync(dst, { throwIfNoEntry: false })) {
      // Opt-in preserves the link text. No target is traversed, even for directory
      // links, dangling links or cycles. Only regular files can gain a hard link.
      if (entry.isSymbolicLink()) {
        symlinkSync(readlinkSync(src), dst);
      } else if (entry.isFile()) {
        try { linkSync(src, dst); continue; } catch { /* EXDEV, permissions, unsupported links: copy. */ }
        copyFileSync(src, dst);
      }
    }
  }
}

// First integration: subsequent build passes must see public files, including collision
// checks and header merges. Those passes must replace files atomically before editing.
export function publicAfterBuild(enabled = false) {
  let publicDir;
  return {
    name: 'sitetile-public-dir',
    hooks: {
      'astro:config:done': ({ config }) => { publicDir = fileURLToPath(config.publicDir); },
      'astro:build:done': ({ dir }) => {
        if (enabled) linkPublicDir(publicDir, fileURLToPath(dir));
      },
    },
  };
}
