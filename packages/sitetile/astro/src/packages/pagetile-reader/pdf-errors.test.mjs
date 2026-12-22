// Which failure state each PDF.js error becomes.
//   run: node --test packages/sitetile/astro/src/packages/pagetile-reader/pdf-errors.test.mjs
//
// The first half hands the classifier errors written by hand. The second half gets them from the
// real PDF.js, the files the site is served, with only fetch() replaced: its worker protocol is what
// rewrites an error, and an imitation of it could agree with the classifier and be wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { classifyPdfError } from './pdf-errors.js';
import { PDF_STRINGS } from './pdf-strings.js';

const named = (name, message = '', more = {}) => Object.assign(new Error(message), { name }, more);
const wrapped = (message, type = 'TypeError') => named('UnknownErrorException', message, { details: `${type}: ${message}` });

test('HTTP statuses: 404 and 410 are missing, every other one is generic', () => {
  const response = (status) => named('ResponseException', `Unexpected server response (${status})`, { status, missing: status === 404 });
  for (const status of [404, 410]) {
    assert.equal(classifyPdfError(response(status)), 'missing');
    assert.equal(classifyPdfError(status), 'missing');
  }
  for (const status of [0, 401, 403, 429, 500, 502, 503]) {
    assert.equal(classifyPdfError(response(status)), 'generic', String(status));
    assert.equal(classifyPdfError(status), 'generic', String(status));
    assert.equal(classifyPdfError(response(status), { online: false }), 'generic', `${status}: the server did answer`);
  }
});

test('a password and unreadable bytes', () => {
  assert.equal(classifyPdfError(named('PasswordException', 'No password given', { code: 1 })), 'locked');
  assert.equal(classifyPdfError(named('InvalidPDFException', 'Invalid PDF structure.')), 'invalid');
});

const LOST = [
  'Failed to fetch', 'network error',                                               // Chromium
  'NetworkError when attempting to fetch resource.', 'Error in input stream',       // Firefox
  'Load failed', 'The network connection was lost.', 'The Internet connection appears to be offline.', // Safari
];

test('a lost connection, wrapped by PDF.js and not', () => {
  for (const message of LOST) {
    assert.equal(classifyPdfError(wrapped(message)), 'network', `wrapped: ${message}`);
    assert.equal(classifyPdfError(new TypeError(message)), 'network', `bare: ${message}`);
  }
});

test('PDF.js itself did not load', () => {
  for (const message of ['Failed to fetch dynamically imported module: https://site.example/pdf.min.mjs',
    'error loading dynamically imported module: https://site.example/pdf.min.mjs', 'Importing a module script failed.']) {
    assert.equal(classifyPdfError(new TypeError(message)), 'network', message);
  }
});

test('a fault inside PDF.js is a TypeError too, and is not a lost connection', () => {
  assert.equal(classifyPdfError(wrapped("Cannot read properties of undefined (reading 'get')")), 'generic');
  assert.equal(classifyPdfError(new TypeError('x is not a function')), 'generic');
});

test('a server that answered PDF.js for one of its own files is not a lost connection', () => {
  assert.equal(classifyPdfError(wrapped('Failed to fetch file "https://site.example/a.bcmap" with "Not Found".', 'Error')), 'generic');
  assert.equal(classifyPdfError(wrapped('Failed to fetch (site.example)')), 'network');
});

test('a browser that says it is offline settles an error nothing else names, and only that', () => {
  const localized = wrapped('La connexion réseau a été perdue.');
  assert.equal(classifyPdfError(localized), 'generic');
  assert.equal(classifyPdfError(localized, { online: true }), 'generic');
  assert.equal(classifyPdfError(localized, { online: false }), 'network');
  assert.equal(classifyPdfError(named('InvalidPDFException'), { online: false }), 'invalid');
  assert.equal(classifyPdfError(named('PasswordException'), { online: false }), 'locked');
});

test('a cancelled load is generic, wrapped or not, offline or not', () => {
  for (const error of [named('AbortException', 'Worker was terminated'), named('AbortError', 'The user aborted a request.'),
    named('RenderingCancelledException', 'Rendering cancelled, page 1'), wrapped('The user aborted a request.', 'AbortError')]) {
    assert.equal(classifyPdfError(error), 'generic', error.name);
    assert.equal(classifyPdfError(error, { online: false }), 'generic', error.name);
  }
});

test('anything can be thrown, and every answer is a state that has strings', () => {
  for (const error of [undefined, null, '', 'text', {}, new Error('x')]) assert.equal(classifyPdfError(error), 'generic');
  for (const state of ['missing', 'locked', 'invalid', 'network', 'generic']) assert.ok(PDF_STRINGS.en.states[state].title, state);
});

// ── the real PDF.js ──────────────────────────────────────────────────────────────────────────────

const PDFJS = new URL('../../../node_modules/pdfjs-dist/legacy/build/pdf.min.mjs', import.meta.url);
if (!existsSync(PDFJS)) {
  console.log('  · pdf-errors against the real PDF.js SKIPPED — no packages/sitetile/astro/node_modules (run npm install there)');
} else {
  const { getDocument } = await import(PDFJS);

  // A one-page PDF. With `locked` it names an encryption key no password was given for.
  const pdf = ({ locked = false } = {}) => {
    const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>'];
    if (locked) objects.push(`<</Filter/Standard/V 1/R 2/P -4/O<${'11'.repeat(32)}>/U<${'22'.repeat(32)}>>>`);
    let out = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    const id = `<${'33'.repeat(16)}>`;
    out += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R${locked ? `/Encrypt 4 0 R/ID[${id}${id}]` : ''}>>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(out);
  };

  /** What the reader catches when the file's request is answered by `answer`; null when it opens. */
  const failure = async (answer) => {
    const real = globalThis.fetch;
    globalThis.fetch = async () => answer();
    const task = getDocument({ url: 'https://site.example/book.pdf', verbosity: 0 });
    try {
      await task.promise;
      return null;
    } catch (error) {
      return error;
    } finally {
      await task.destroy();
      globalThis.fetch = real;
    }
  };
  const refuse = (message) => () => { throw new TypeError(message); };
  const cutOff = (message) => () => new Response(new ReadableStream({
    start(c) { c.enqueue(pdf().slice(0, 40)); },
    pull(c) { c.error(new TypeError(message)); },
  }), { headers: { 'Content-Length': '99999' } });

  test('real PDF.js: a good file opens (the cases below fail for the reason they name)', async () => {
    assert.equal(await failure(() => new Response(pdf())), null);
  });

  test('real PDF.js: statuses, a password, bytes that are not a PDF', async () => {
    for (const [status, state] of [[404, 'missing'], [410, 'missing'], [403, 'generic'], [500, 'generic'], [503, 'generic']]) {
      assert.equal(classifyPdfError(await failure(() => new Response('no', { status }))), state, String(status));
    }
    assert.equal(classifyPdfError(await failure(() => new Response(pdf({ locked: true })))), 'locked');
    assert.equal(classifyPdfError(await failure(() => new Response('<!doctype html><title>Not a PDF</title>'))), 'invalid');
    assert.equal(classifyPdfError(await failure(() => new Response(''))), 'invalid');
  });

  test('real PDF.js: a connection lost before or during the download, which is no longer a TypeError', async () => {
    for (const answer of [refuse, cutOff]) {
      for (const message of LOST) {
        const error = await failure(answer(message));
        assert.equal(error.name, 'UnknownErrorException');
        assert.ok(!(error instanceof TypeError));
        assert.equal(classifyPdfError(error), 'network', `${answer.name}: ${message}`);
      }
    }
  });

  test('real PDF.js: a load the reader cancelled', async () => {
    const task = getDocument({ data: pdf(), verbosity: 0 });
    const caught = task.promise.then(() => null, (e) => e);
    await task.destroy();
    const error = await caught;
    assert.ok(error, 'the load was cancelled before it finished');
    assert.equal(classifyPdfError(error), 'generic');
  });
}
