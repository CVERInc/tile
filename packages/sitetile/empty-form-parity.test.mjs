// Issue #424: a form with no fields keeps its content and omits submission controls.
// Exercise the reference renderer, the shared emitter and a real Form.astro build.
import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { emitForm } from '../emit/form.mjs';
import { parseSite, serializeSite, renderSiteToHtml, pageH1Index, inlineHtml, bodyHtml, deriveDescription } from './site-core.js';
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
// SHA-256 of the complete, unnormalized one-field HTML from origin/main at
// 6f598307110585dcc7498c09441d178bab7e249b. Keep both rendering paths byte-identical.
const populatedHashes = {
  'populated-unwired': {
    reference: 'de4da807d49adaaa9db5fe6a2e559fa03485864a4dae14eba389f28eb35cfdad',
    emitter: 'bf021534954f496a9e069161b027e348903a4f8c0f561369779ff40f2d7f3838',
  },
  'populated-inbox': {
    reference: '73f10ebf7b25f4485457b011c1838e3ad832e8546654f76758082d88be09397a',
    emitter: '1f4e5368afa9a4383f4c2fe7bec609068a3af71163f6af00433f2b47f961fecd',
  },
};
const cases = [];
for (const inbox of [false, true]) {
  for (const [name, title, body] of [
    ['blank', '', ''],
    ['title', 'Unfinished heading', ''],
    ['body', '', 'Unfinished introduction.'],
    ['title-body', 'Unfinished heading', 'Unfinished introduction.'],
    // Field lines that miss the `### <label>` shape parse as the form's introduction, not as fields.
    ['malformed', 'Unfinished heading', '###Unfinished name\n\n#### Unfinished email {email}\n\n- Unfinished phone'],
    ['mistyped', 'Contact', '###\u59d3\u540d'],
    ['contact', 'Contact', 'Call [555-0100](tel:5550100).\n\n123 Example Street.\n\n[Directions](/directions/)\n\n![Office](/img/office.png)'],
    ['populated', 'Contact', 'Write a message.'],
  ]) {
    const populated = name === 'populated';
    const slug = `${name}-${inbox ? 'inbox' : 'unwired'}`;
    const raw = serializeSite({ meta: { 'sitetile-page': slug, lang: 'en' }, sections: [{
      title, type: 'form', params: [inbox ? 'action=inbox' : '', name === 'contact' ? 'eyebrow=Visit' : ''].filter(Boolean).join(' '), hasTypeLine: true, body,
      ...(populated ? { fields: [{ label: 'Email', kind: 'email' }] } : {}),
    }] });
    const site = parseSite(raw);
    const section = site.sections[0];
    const said = [];
    const reference = renderSiteToHtml(site, { path: `/${slug}/`, report: (m) => said.push(m) });
    const emitted = emitForm(section, {
      eyebrow: name === 'contact' ? 'Visit' : undefined, submit: 'Send', isInbox: inbox, formAction: inbox ? '/__reef/inbox' : undefined,
      method: 'post', thanksPath: null, returnTo: `/${slug}/`, homeHref: '/', copy: inboxFormCopy('en'),
    }, { hero: true, index: 0, inline: inlineHtml, block: bodyHtml });
    cases.push({ slug, raw, site, section, populated, inbox, reference });

    await test(`${slug}: no hidden-section warning`, () => {
      assert.deepEqual(said, []);
      assert.equal(renderSiteToHtml(site, { path: `/${slug}/` }), reference);
    });
    await test(`${slug}: descriptions and agent copy retain visible text`, () => {
      const doc = pageDoc({ path: `/${slug}/`, title: '', summary: '', sections: site.sections });
      assert.equal(deriveDescription(site.sections), deriveDescription([{ type: 'prose', body: section.body }]));
      if (title) assert.ok(doc.body.includes('## ' + title));
      if (body) assert.ok(doc.body.includes(body));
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
      await test(`${slug}: ${renderer} ${populated ? 'keeps byte-identical populated HTML' : 'keeps content without controls'}`, () => {
        if (populated) {
          assertPopulated(html, inbox);
          assert.equal(createHash('sha256').update(html).digest('hex'), populatedHashes[slug][renderer]);
        } else assertEmpty(html, section, name === 'contact');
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

function assertEmpty(html, section, contact = false) {
  assert.match(html, /<section class="st-form-section"/);
  assert.ok(html.includes(`id="${section.id}"`), 'the section anchor survives');
  assert.doesNotMatch(html, /<form\b|<button\b|<input\b|<script\b|data-inbox-copy|data-inbox-success/);
  if (section.title) assert.ok(html.includes(`<h1>${inlineHtml(section.title)}</h1>`));
  if (section.body) assert.ok(html.includes(bodyHtml(section.body)), 'the complete description survives');
  if (contact) {
    assert.match(html, /class="st-form-eyebrow">Visit<\/p>/);
    assert.match(html, /href="tel:5550100"/);
    assert.match(html, /123 Example Street/);
    assert.match(html, /href="\/directions\/"/);
    assert.match(html, /<img[^>]*src="\/img\/office.png"/);
  }
}

const H1_SLUG = 'h1-empty-form';
const H1_RAW = `---\nsitetile-page: ${H1_SLUG}\nlang: en\n---\n\n`
  + '##\n%% sitetile: hero bg=/img/bg.png %%\nBand.\n\n'
  + '## Contact\n%% sitetile: form %%\nContact introduction.\n\n'
  + '## Welcome\nHello.\n';
const assertH1 = (html) => {
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<h1>Contact<\/h1>/);
  assert.match(html, /Contact introduction\./);
  assert.doesNotMatch(html, /<form\b|class="st-form-submit"/);
};
await test('reference: an empty form keeps h1 after a text-free hero', () => {
  const site = parseSite(H1_RAW);
  assert.equal(pageH1Index(site.sections), 1);
  assertH1(renderSiteToHtml(site));
});
await test('reference: an empty form keeps h1 before any following section', () => {
  const head = '---\nsitetile-page: around\nlang: en\n---\n\n';
  const hero = '##\n%% sitetile: hero bg=/img/bg.png %%\nBand.\n\n';
  const form = '## Contact\n%% sitetile: form %%\nContact introduction.\n\n';
  for (const prefix of ['', hero]) {
    for (const tail of [
      '## Pictures\n%% sitetile: gallery %%\n![One](/img/1.png)\n',
      '## Pictures\n%% sitetile: carousel %%\n![One](/img/1.png)\n',
      '## Join\n%% sitetile: cta %%\nCome along.\n\n[Join](/join)\n',
      '',
    ]) {
      const site = parseSite(head + prefix + form + tail);
      assert.equal(pageH1Index(site.sections), prefix ? 1 : 0);
      assertH1(renderSiteToHtml(site));
    }
  }
});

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

// `thanks=` on an inbox form: the target page of a form with no fields stays indexable; the populated
// form's target is the control, proving the thanks manifest worked in the same build.
const THANKS = [
  { slug: 'thanks-empty-form', target: 'thanks-empty', populated: false },
  { slug: 'thanks-populated-form', target: 'thanks-populated', populated: true },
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
    await t.test('production: the empty form keeps its h1', () => {
      const html = readFileSync(join(out, H1_SLUG, 'index.html'), 'utf8');
      assertH1(/<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '');
    });
    await t.test('production: an empty form\'s thanks page stays indexable; the shown form\'s is noindex', () => {
      const robots = (c) => /<meta name="robots" content="[^"]*noindex/.test(readFileSync(join(out, c.target, 'index.html'), 'utf8'));
      assert.equal(robots(THANKS[0]), false);
      assert.equal(robots(THANKS[1]), true, 'control: the populated form\'s thanks page is noindex');
      for (const c of THANKS) assert.doesNotMatch(readFileSync(join(out, c.slug, 'index.html'), 'utf8'), /data-sitetile-thanks/);
      assert.doesNotMatch(readFileSync(join(out, THANKS[0].slug, 'index.html'), 'utf8'), /thanks_to/);
    });
    await t.test('production: agent copy retains all visible introductions', () => {
      const full = readFileSync(join(out, 'llms-full.txt'), 'utf8');
      assert.match(full, /Write a message\./, 'control: a shown form\'s introduction is in the corpus');
      assert.match(full, /Unfinished introduction/);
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
          assertEmpty(main, c.section, c.slug.startsWith('contact-'));
          assert.doesNotMatch(html, /data-inbox-copy|name="_hp"/);
          if (c.slug.startsWith('title-body-')) {
            assert.match(html, /<meta name="description" content="Unfinished introduction\.">/);
            assert.match(html, /<meta property="og:description" content="Unfinished introduction\.">/);
          }
        }
      });
      await t.test(`${c.slug}: no hidden-form build warning`, () => {
        assert.doesNotMatch(log, /has no fields, so it is not shown/);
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
