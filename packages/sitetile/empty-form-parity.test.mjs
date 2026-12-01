// Issue #424: an unfinished form stays editable but emits no visitor-facing markup.
// Exercise the reference renderer, the shared emitter and a real Form.astro build.
import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import { emitForm } from '../emit/form.mjs';
import { parseSite, serializeSite, renderSiteToHtml, pageH1Index, inlineHtml, bodyHtml } from './site-core.js';
import { inboxFormCopy } from './astro/src/packages/lingo/locale.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const cases = [];
for (const inbox of [false, true]) {
  for (const [name, title, body] of [
    ['blank', '', ''],
    ['title', 'Unfinished heading', ''],
    ['body', '', 'Unfinished introduction.'],
    ['title-body', 'Unfinished heading', 'Unfinished introduction.'],
    ['populated', 'Contact', 'Write a message.'],
  ]) {
    const populated = name === 'populated';
    const slug = `${name}-${inbox ? 'inbox' : 'unwired'}`;
    const raw = serializeSite({ meta: { 'sitetile-page': slug, lang: 'en' }, sections: [{
      title, type: 'form', params: inbox ? 'action=inbox' : '', hasTypeLine: true, body,
      ...(populated ? { fields: [{ label: 'Email', kind: 'email' }] } : {}),
    }] });
    const site = parseSite(raw);
    const section = site.sections[0];
    const reference = renderSiteToHtml(site, { path: `/${slug}/` });
    const emitted = emitForm(section, {
      submit: 'Send', isInbox: inbox, formAction: inbox ? '/__reef/inbox' : undefined,
      method: 'post', thanksPath: null, returnTo: `/${slug}/`, homeHref: '/', copy: inboxFormCopy('en'),
    }, { hero: true, index: 0, inline: inlineHtml, block: bodyHtml });
    cases.push({ slug, raw, site, section, populated, inbox, reference });

    await test(`${slug}: source survives rendering and can acquire a field`, () => {
      assert.equal(site.sections.length, 1);
      assert.equal(section.type, 'form');
      assert.equal(section.fields.length, populated ? 1 : 0);
      assert.equal(serializeSite(site), raw);
      const editable = parseSite(serializeSite(site));
      editable.sections[0].fields.push({ label: 'Message', kind: 'textarea' });
      const saved = parseSite(serializeSite(editable));
      assert.equal(saved.sections[0].fields.length, populated ? 2 : 1);
      assert.match(renderSiteToHtml(saved), /<textarea/);
    });
    for (const [renderer, html] of [['reference', reference], ['emitter', emitted]]) {
      await test(`${slug}: ${renderer} ${populated ? 'keeps the populated form' : 'emits nothing'}`, () => {
        if (populated) assertPopulated(html, inbox);
        else assert.equal(html, '');
      });
    }
  }
}

function assertPopulated(html, inbox) {
  assert.equal((html.match(/<form\b/g) || []).length, 1);
  assert.equal((html.match(/class="st-form-field"/g) || []).length, 1);
  assert.match(html, /type="email"/);
  assert.match(html, /method="post"/);
  assert.match(html, inbox
    ? /<button class="st-form-submit" type="submit">Send<\/button>/
    : /<button class="st-form-submit" type="submit" disabled>Send<\/button>/);
  if (inbox) {
    assert.match(html, /action="\/__reef\/inbox"/);
    assert.match(html, /name="visitor_email"/);
    assert.match(html, /required aria-required="true" data-required-msg=/);
    assert.match(html, /name="return_to"/);
    assert.match(html, /<script>/);
  } else {
    assert.doesNotMatch(html, /aria-required|data-required-msg|<script>/);
  }
}

// A hidden form writes no heading, so after a text-free hero the page's <h1> goes to the next
// section that does write one, not to the form nobody can see.
const H1_SLUG = 'h1-after-empty-form';
const H1_RAW = `---\nsitetile-page: ${H1_SLUG}\nlang: en\n---\n\n`
  + '##\n%% sitetile: hero bg=/img/bg.png %%\nBand.\n\n'
  + '## Unfinished heading\n%% sitetile: form %%\nUnfinished introduction.\n\n'
  + '## Welcome\nHello.\n';
const assertH1Handoff = (html) => {
  assert.doesNotMatch(html, /Unfinished|st-form-/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'exactly one <h1> on the page');
  assert.match(html, /<h1>Welcome<\/h1>/);
};
await test('reference: the h1 passes over an empty titled form', () => {
  const site = parseSite(H1_RAW);
  assert.equal(pageH1Index(site.sections), 2);
  assertH1Handoff(renderSiteToHtml(site, { path: `/${H1_SLUG}/` }));
});

const hasAstro =existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'));
await test('Form.astro build and reference parity', {
  skip: !hasAstro && 'renderer dependencies absent; production build was not tested',
}, async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'empty-form-parity-'));
  try {
    const ir = join(work, 'ir');
    const out = join(work, 'out');
    mkdirSync(ir);
    for (const c of cases) writeFileSync(join(ir, `${c.slug}.md`), c.raw);
    writeFileSync(join(ir, `${H1_SLUG}.md`), H1_RAW);
    const result = await buildSite({ irDir: ir, engineDir: ENGINE, outDir: out, siteUrl: 'https://example.com' });
    assert.equal(result.code, 0, 'production Astro build must succeed');
    await t.test('production: the h1 passes over an empty titled form', () => {
      const html = readFileSync(join(out, H1_SLUG, 'index.html'), 'utf8');
      assertH1Handoff(/<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '');
    });
    for (const c of cases) {
      const html = readFileSync(join(out, c.slug, 'index.html'), 'utf8');
      const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1];
      assert.ok(main !== undefined, 'the built page must have a main element');
      await t.test(`${c.slug}: production output`, () => {
        if (c.populated) assertPopulated(main, c.inbox);
        else {
          assert.doesNotMatch(main, /<section\b|<form\b|<button\b|st-form-|Unfinished/);
          assert.doesNotMatch(html, /data-inbox-copy|name="_hp"/);
        }
      });
      await t.test(`${c.slug}: both paths agree`, () => {
        const forms = (s) => [...s.matchAll(/<section class="st-form-section"[\s\S]*?<\/section>/g)]
          .map((m) => m[0].replace(/>\s+</g, '><').replace(/\s+<\//g, '</').replace(/>\s+/g, '>'));
        assert.deepEqual(forms(main), forms(c.reference));
      });
      assert.equal(readFileSync(join(ir, `${c.slug}.md`), 'utf8'), c.raw, 'build preserves editable source');
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
