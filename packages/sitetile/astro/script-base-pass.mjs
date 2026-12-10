// script-base-pass — with SCRIPT_BASE set, the inline scripts that section HTML carries are taken
// out of the built pages and replaced by one module tag from the script base (reef#4008).
//
// Most of the renderer's scripts are written by the layout or a component, which can simply write a
// different tag when SCRIPT_BASE is set. One is not: the script of an `action=inbox` form is part of
// the section's HTML, a string made by packages/emit/form.mjs (and by the string renderer an editor
// previews with, which must keep it). That string is produced in dozens of places that know nothing
// of a build setting, so it is not threaded through them. Instead, AFTER the build, this pass reads
// each page the build wrote, finds the <script> elements whose text is exactly that string, removes
// them, and writes the runtime's `inbox-form.js` module tag where the first one was. The module
// drives every inbox form section of the page, so one tag is enough however many forms there are.
//
// With SCRIPT_BASE unset the pass does nothing at all: it reads no file and writes none.
//
// WHAT COUNTS AS THAT SCRIPT. A <script> ELEMENT of the parsed page (parse5, the tokenizer a browser
// uses — so not text inside a comment, a <textarea>, an attribute or a <template>), written with no
// attribute at all, whose text is byte for byte the emitter's. A site's author can write a script
// with that same text in an embed; it is then replaced like the others, by the same module that
// already serves the page. Nothing an author writes can make the pass emit anything but that one
// fixed tag, and nothing else on the page is rewritten: every other byte is copied, never decoded.
//
// The page is parsed as Latin-1, one character per byte, the way script-inventory.mjs reads it:
// HTML syntax is ASCII, so the elements are the same, every offset is a byte offset, and the edits
// are spliced into the file's bytes. A page saved in an encoding in which the script's bytes are not
// the emitter's UTF-8 simply does not match, and is left as it is.
//
// WHY a post-build hook, like noindex-pass.mjs: production runs a plain `npx astro build` and nothing
// after it, so a post-step anywhere else would be absent from every real site.
import { writeFileAtomicSync } from '../write-file-atomic.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { htmlFiles } from './noindex-pass.mjs';
import { scriptBase, scriptBaseReader } from './src/lib/script-base.mjs';
import { RUNTIME_VERSION } from './src/lib/site-data.mjs';
import { INBOX_FORM_SCRIPT } from '../inbox-form-script.js';

/** The tag that replaces a page's inline inbox-form scripts: the runtime's `inbox-form.js`, as a
 *  module, under `base`. `base` goes through the script-base grammar again here. */
export function inboxFormTag(base, version = RUNTIME_VERSION) {
  return `<script type="module" src="${scriptBaseReader({ SCRIPT_BASE: base }).runtimeSrc('inbox-form.js', version)}"></script>`;
}

/**
 * A page's bytes with every inline script named in `moves` taken out.
 * @param {Buffer} bytes the page as the build wrote it
 * @param {(html: string, opts: object) => object} parse parse5's `parse`
 * @param {{ text: string, tag: string }[]} moves for each: the exact text of the inline script to
 *        remove, and the (ASCII) tag written in place of its first occurrence on the page
 * @returns {Buffer} the same Buffer when nothing matched
 */
export function moveInlineScripts(bytes, parse, moves) {
  const source = bytes.toString('latin1');
  const wanted = moves.map((m) => {
    if (/[^\x20-\x7e]/.test(m.tag)) throw new Error('script-base-pass: a replacement tag must be plain ASCII');
    return { needle: Buffer.from(m.text, 'utf8').toString('latin1'), tag: m.tag, seen: 0 };
  });
  // cheap way out: a page that does not contain the text anywhere has no such element
  if (!wanted.some((w) => source.includes(w.needle))) return bytes;
  const found = [];
  (function walk(node) {
    const loc = node.sourceCodeLocation;
    if (node.tagName === 'script' && node.attrs.length === 0 && loc?.startTag && loc.endTag) found.push(loc);
    for (const child of node.childNodes || []) walk(child); // a <template>'s contents are not childNodes
  })(parse(source, { sourceCodeLocationInfo: true }));
  found.sort((a, b) => a.startOffset - b.startOffset);
  const parts = [];
  let at = 0;
  for (const loc of found) {
    const hit = wanted.find((w) => source.slice(loc.startTag.endOffset, loc.endTag.startOffset) === w.needle);
    if (!hit) continue;
    parts.push(bytes.subarray(at, loc.startOffset));
    if (hit.seen++ === 0) parts.push(Buffer.from(hit.tag, 'latin1'));
    at = loc.endOffset;
  }
  if (at === 0) return bytes;
  parts.push(bytes.subarray(at));
  return Buffer.concat(parts);
}

/** The pass over an output directory. Returns the pages it rewrote, for tests and the build log. */
export function applyScriptBase(dir, base, parse) {
  const moves = [{ text: INBOX_FORM_SCRIPT, tag: inboxFormTag(base) }];
  const changed = [];
  for (const rel of htmlFiles(dir)) {
    const file = join(dir, rel);
    const before = readFileSync(file);
    const after = moveInlineScripts(before, parse, moves);
    if (after !== before) { writeFileAtomicSync(file, after); changed.push(rel); }
  }
  return changed;
}

/** Astro integration: runs after the static output is written, and only when SCRIPT_BASE is set. */
export function scriptBasePass() {
  return {
    name: 'sitetile-script-base',
    hooks: {
      'astro:build:done': ({ dir }) => {
        const base = scriptBase();
        if (!base) return;
        // parse5 is loaded here, never at import: with the setting off this file needs nothing.
        const { parse } = createRequire(import.meta.url)('parse5');
        applyScriptBase(fileURLToPath(dir), base, parse);
      },
    },
  };
}
