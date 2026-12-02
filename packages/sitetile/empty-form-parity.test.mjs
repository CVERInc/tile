// Issue #424: an unfinished form stays editable but emits no visitor-facing markup.
// Exercise the reference renderer, the shared emitter and a real Form.astro build.
import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { emitForm } from '../emit/form.mjs';
import { parseSite, serializeSite, renderSiteToHtml, pageH1Index, inlineHtml, bodyHtml, deriveDescription, emptyFormMessage } from './site-core.js';
import { inboxFormCopy } from './astro/src/packages/lingo/locale.mjs';

// agent-artifacts.mjs reaches site-core through the `@sitetile` build alias (see agent-artifacts.test.mjs).
const SITE_CORE = new URL('./site-core.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(
  `export function resolve(spec, ctx, next) {
     if (spec === '@sitetile') return { url: ${JSON.stringify(SITE_CORE)}, shortCircuit: true };
     return next(spec, ctx);
   }`), import.meta.url);
const { pageDoc } = await import(new URL('./astro/src/lib/agent-artifacts.mjs', import.meta.url).href);

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const cases = [];
for (const inbox of [false, true]) {
  for (const [name, title, body] of [
    ['blank', '', ''],
    ['title', 'Unfinished heading', ''],
    ['body', '', 'Unfinished introduction.'],
    ['title-body', 'Unfinished heading', 'Unfinished introduction.'],
    // Field lines that miss the `### <label>` shape parse as the form's introduction, not as fields.
    ['malformed', 'Unfinished heading', '###Unfinished name\n\n#### Unfinished email {email}\n\n- Unfinished phone'],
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
    const said = [];
    const reference = renderSiteToHtml(site, { path: `/${slug}/`, report: (m) => said.push(m) });
    const emitted = emitForm(section, {
      submit: 'Send', isInbox: inbox, formAction: inbox ? '/__reef/inbox' : undefined,
      method: 'post', thanksPath: null, returnTo: `/${slug}/`, homeHref: '/', copy: inboxFormCopy('en'),
    }, { hero: true, index: 0, inline: inlineHtml, block: bodyHtml });
    cases.push({ slug, raw, site, section, populated, inbox, reference });

    // A hidden form says so to whoever renders with a sink (the build log, a checker), once.
    await test(`${slug}: the render ${populated ? 'reports nothing' : 'reports the hidden form'}`, () => {
      assert.deepEqual(said, populated ? [] : [emptyFormMessage(section, `/${slug}/`)]);
      assert.equal(renderSiteToHtml(site, { path: `/${slug}/` }), reference, 'no sink → same output, nothing said');
    });
    // Nothing a visitor cannot see reaches the page summary or the agent-readable copy of the page.
    await test(`${slug}: description and agent copy ${populated ? 'keep the form\'s introduction' : 'skip the hidden form'}`, () => {
      const doc = pageDoc({ path: `/${slug}/`, title: '', summary: '', sections: site.sections });
      if (populated) {
        assert.equal(deriveDescription(site.sections), 'Write a message.');
        assert.match(doc.body, /## Contact\n\nWrite a message\./);
      } else {
        assert.equal(deriveDescription(site.sections), '');
        assert.equal(doc.body, '');
      }
    });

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

// A hidden form is passed over exactly as if it were not in the file: when what follows it is a
// titled gallery or cta (which cannot carry an <h1>, so no later section is promoted past it), or
// nothing that writes a heading, the page has no <h1> — the same page the owner gets by deleting
// the form. The form cannot keep the <h1> without putting its heading back on the page.
await test('reference: around a hidden form the headings are those of the page without it', () => {
  const head = '---\nsitetile-page: around\nlang: en\n---\n\n';
  const hero = '##\n%% sitetile: hero bg=/img/bg.png %%\nBand.\n\n';
  const form = '## Unfinished heading\n%% sitetile: form %%\nUnfinished introduction.\n\n';
  const headings = (html) => [...html.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[1] + ':' + m[2]);
  for (const [tail, expected] of [
    ['## Pictures\n%% sitetile: gallery %%\n![One](/img/1.png)\n\n## Welcome\nHello.\n', ['h2:Pictures', 'h2:Welcome']],
    ['## Join\n%% sitetile: cta %%\nCome along.\n\n[Join](/join)\n', ['h2:Join']],
    ['', []],
  ]) {
    const withForm = parseSite(head + hero + form + tail);
    const without = parseSite(head + hero + tail);
    assert.equal(pageH1Index(withForm.sections), -1);
    assert.equal(pageH1Index(without.sections), -1);
    assert.deepEqual(headings(renderSiteToHtml(withForm)), expected);
    assert.deepEqual(headings(renderSiteToHtml(without)), expected);
  }
});

await test('the hidden-form message names the section and the page, and quotes both for a log', () => {
  assert.equal(emptyFormMessage({ type: 'form', title: 'Contact', fields: [] }, '/contact/'),
    '[sitetile] The form section "Contact" on "/contact/" has no fields, so it is not shown. A field is a line "### <label>".');
  assert.equal(emptyFormMessage({ type: 'form', title: '', fields: [] }, '/'),
    '[sitetile] The form section (untitled) on "/" has no fields, so it is not shown. A field is a line "### <label>".');
  assert.equal(emptyFormMessage({ type: 'form', title: 'A\u001b[31m\u0085B', fields: [] }, '/x/'),
    '[sitetile] The form section "A\\u001b[31m\\u0085B" on "/x/" has no fields, so it is not shown. A field is a line "### <label>".');
});

await test('description: a hidden form is passed over for the next section that has text', () => {
  const site = parseSite('---\nsitetile-page: d\nlang: en\n---\n\n'
    + '## Unfinished heading\n%% sitetile: form %%\nUnfinished introduction.\n\n## Welcome\nHello.\n');
  assert.equal(deriveDescription(site.sections), 'Hello.');
});

// The production build runs in a child process so its log can be read: Form.astro reports a hidden
// form through the build log (warnOncePerBuild), and astro's own output is inherited, not returned.
function buildCapturingLog(opts) {
  const script = 'const { buildSite } = await import(process.env.EFP_BUILD);'
    + 'const r = await buildSite(JSON.parse(process.env.EFP_OPTS));'
    + 'process.stdout.write("\\nEFP_RESULT " + JSON.stringify(r) + "\\n");';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, SITETILE_AGENT_ARTIFACTS: '1',
        EFP_BUILD: pathToFileURL(join(ENGINE, 'packages/build/index.mjs')).href, EFP_OPTS: JSON.stringify(opts) },
    });
    let log = '';
    child.stdout.on('data', (d) => { log += d; });
    child.stderr.on('data', (d) => { log += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      const m = /\nEFP_RESULT (.*)\n/.exec(log);
      resolve({ exit: code, result: m ? JSON.parse(m[1]) : null, log });
    });
  });
}

// `thanks=` on an inbox form: the target page of a hidden form stays indexable; the populated
// form's target is the control, proving the thanks manifest worked in the same build.
const THANKS = [
  { slug: 'thanks-hidden-form', target: 'thanks-hidden', populated: false },
  { slug: 'thanks-shown-form', target: 'thanks-shown', populated: true },
].map((c) => ({ ...c, raw: `---\nsitetile-page: ${c.slug}\nlang: en\n---\n\n## ${c.populated ? 'Contact us' : 'Unfinished heading'}\n`
  + `%% sitetile: form action=inbox thanks=/${c.target}/ %%\n${c.populated ? 'Write to us.\n\n### Email {email}\n' : 'Unfinished introduction.\n'}` }));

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
    for (const c of THANKS) {
      writeFileSync(join(ir, `${c.slug}.md`), c.raw);
      writeFileSync(join(ir, `${c.target}.md`), `---\nsitetile-page: ${c.target}\nlang: en\n---\n\n## Thank you\nWe got it.\n`);
    }
    const { exit, result, log } = await buildCapturingLog({ irDir: ir, engineDir: ENGINE, outDir: out, siteUrl: 'https://example.com' });
    assert.equal(exit, 0, `build process failed:\n${log.slice(-4000)}`);
    assert.equal(result?.code, 0, 'production Astro build must succeed');
    await t.test('production: the h1 passes over an empty titled form', () => {
      const html = readFileSync(join(out, H1_SLUG, 'index.html'), 'utf8');
      assertH1Handoff(/<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '');
    });
    await t.test('production: a hidden form\'s thanks page stays indexable; the shown form\'s is noindex', () => {
      const robots = (c) => /<meta name="robots" content="[^"]*noindex/.test(readFileSync(join(out, c.target, 'index.html'), 'utf8'));
      assert.equal(robots(THANKS[0]), false);
      assert.equal(robots(THANKS[1]), true, 'control: the populated form\'s thanks page is noindex');
      for (const c of THANKS) assert.doesNotMatch(readFileSync(join(out, c.slug, 'index.html'), 'utf8'), /data-sitetile-thanks/);
      assert.doesNotMatch(readFileSync(join(out, THANKS[0].slug, 'index.html'), 'utf8'), /Unfinished|thanks_to/);
    });
    await t.test('production: agent copy has the shown forms\' introductions and none of the hidden ones', () => {
      const full = readFileSync(join(out, 'llms-full.txt'), 'utf8');
      assert.match(full, /Write a message\./, 'control: a shown form\'s introduction is in the corpus');
      assert.doesNotMatch(full, /Unfinished/);
    });
    for (const c of cases) {
      const html = readFileSync(join(out, c.slug, 'index.html'), 'utf8');
      const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1];
      assert.ok(main !== undefined, 'the built page must have a main element');
      await t.test(`${c.slug}: production output`, () => {
        if (c.populated) {
          assertPopulated(main, c.inbox);
          assert.match(html, /<meta name="description" content="Write a message\.">/);
        } else {
          assert.doesNotMatch(main, /<section\b|<form\b|<button\b|st-form-/);
          assert.doesNotMatch(html, /data-inbox-copy|name="_hp"|Unfinished/);
        }
      });
      await t.test(`${c.slug}: production build log ${c.populated ? 'says nothing' : 'reports the hidden form once'}`, () => {
        // astro prints its per-page progress without a newline, so a warning can share its line.
        const times = (needle) => log.split(needle).length - 1;
        if (c.populated) assert.equal(times(`on ${JSON.stringify(`/${c.slug}/`)} has no fields`), 0, log.slice(-4000));
        else assert.equal(times(emptyFormMessage(c.section, `/${c.slug}/`)), 1, log.slice(-4000));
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
