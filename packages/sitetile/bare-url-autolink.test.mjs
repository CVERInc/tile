// Guard for reef#5153: body text links a bare http(s) address written straight into it.
//   run: node packages/sitetile/bare-url-autolink.test.mjs   (wired into scripts/test.sh by glob)
//
// A customer's agent found that a page's Markdown showed `https://…` as plain text, so every address
// in an imported social post (114 on one site) had to be rewritten as `[u](u)` by hand before a visitor
// could click an order form. The scope (the ticket's 預期): an address starting `http(s)://` and ending
// at whitespace links, sentence punctuation after it stays text, the link text is the address as
// written, an external address opens a new tab; an address in code or in an existing link is left alone.
// Where an address starts and ends is ONE rule, shared with the blog excerpt (URL_SOURCE/splitUrlTail).

import assert from 'node:assert/strict';
import { bodyHtml, inlineHtml, gridCellBodyHtml, URL_SOURCE, URL_FLAGS, splitUrlTail } from './site-core.js';
import { readFileSync } from 'node:fs';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n    ' + String(e.message).split('\n').join('\n    ')); }
}
const A = (url, text = url) => '<a href="' + url + '" target="_blank" rel="noopener">' + text + '</a>';

console.log('bare http(s) address in body text (reef#5153)');

test('a bare address in a paragraph is a link that opens a new tab; its text is the address', () => {
  assert.equal(bodyHtml('Order here: https://forms.gle/abc123 today'),
    '<p>Order here: ' + A('https://forms.gle/abc123') + ' today</p>');
});

test('sentence punctuation after the address stays text (the shared GFM tail rule)', () => {
  assert.equal(bodyHtml('Shop: https://shop.example/p/1.'), '<p>Shop: ' + A('https://shop.example/p/1') + '.</p>');
  assert.equal(bodyHtml('(see https://x.example/a)'), '<p>(see ' + A('https://x.example/a') + ')</p>');
  assert.equal(bodyHtml('https://x.example/wiki/A_(b), next'), '<p>' + A('https://x.example/wiki/A_(b)') + ', next</p>');
});

test('CJK prose written flush against the address: the run stops at CJK punctuation', () => {
  assert.equal(bodyHtml('訂購表單：https://forms.gle/abc。謝謝'),
    '<p>訂購表單：' + A('https://forms.gle/abc') + '。謝謝</p>');
});

// round 2 (review P2-1): an escaped character is part of the address, never its end.
test('a backslash-escaped character inside an address stays in it; the backslash is dropped from href and text', () => {
  assert.equal(bodyHtml('IG https://instagram.com/\\_exampleshop\\_/ 追蹤'),
    '<p>IG ' + A('https://instagram.com/_exampleshop_/') + ' 追蹤</p>');
  // an escaped trailing character is literal: never trimmed as sentence punctuation, never a bracket
  assert.equal(bodyHtml('https://x.example/a\\_ next'), '<p>' + A('https://x.example/a_') + ' next</p>');
  assert.equal(bodyHtml('https://x.example/\\(a)'), '<p>' + A('https://x.example/(a') + ')</p>');
  // inside a code span the text is literal, backslash and all
  assert.equal(bodyHtml('`https://x.example/\\_a`'),
    '<p><span class="st-code"><span class="st-mk">`</span>https://x.example/\\_a<span class="st-mk">`</span></span></p>');
  // a lone backslash (no address character after it) still ends the address
  assert.equal(bodyHtml('https://x.example/a\\'), '<p>' + A('https://x.example/a') + '\\</p>');
});

// round 2 (review P2-2): a non-ASCII letter belongs to the address; CJK punctuation still ends it.
test('a non-ASCII path is one address', () => {
  assert.equal(bodyHtml('https://zh.wikipedia.org/wiki/臺灣'), '<p>' + A('https://zh.wikipedia.org/wiki/臺灣') + '</p>');
  assert.equal(bodyHtml('tag https://x.example/#標籤 more'), '<p>tag ' + A('https://x.example/#標籤') + ' more</p>');
  assert.equal(bodyHtml('https://例子.測試/路徑'), '<p>' + A('https://例子.測試/路徑') + '</p>');
});

test('CJK and full-width punctuation ends the address, letters before it do not', () => {
  for (const p of '。，、：；！？）」』】…\u3000') {
    assert.equal(bodyHtml('https://x.example/臺灣' + p + '後'), '<p>' + A('https://x.example/臺灣') + p + '後</p>', JSON.stringify(p));
  }
  for (const [o, c] of [['（', '）'], ['「', '」'], ['『', '』'], ['【', '】']]) {
    assert.equal(bodyHtml(o + 'https://x.example/臺灣' + c), '<p>' + o + A('https://x.example/臺灣') + c + '</p>', o + c);
  }
});

// round 2 (review P3-2): GFM's entity rule.
test('an entity right after an address is not part of its href', () => {
  assert.equal(bodyHtml('&lt;https://x.example&gt;'), '<p>&amp;lt;' + A('https://x.example') + '&amp;gt;</p>');
  assert.equal(bodyHtml('https://x.example/a&nbsp; next'), '<p>' + A('https://x.example/a') + '&amp;nbsp; next</p>');
  assert.equal(bodyHtml('https://x.example/a&#62;.'), '<p>' + A('https://x.example/a') + '&amp;#62;.</p>');
  assert.equal(bodyHtml('https://x.example/?a=1&b=2'), '<p>' + A('https://x.example/?a=1&amp;b=2', 'https://x.example/?a=1&amp;b=2') + '</p>');
});

// round 2 (review P3-4): `_` and `*` around an address behave the same.
test('`_url_` and `*url*` are both an address in italics; `a_https://` is still not an address', () => {
  const em = (mk) => '<p><span class="st-i"><span class="st-mk">' + mk + '</span>' + A('https://x.example') + '<span class="st-mk">' + mk + '</span></span></p>';
  assert.equal(bodyHtml('_https://x.example_'), em('_'));
  assert.equal(bodyHtml('*https://x.example*'), em('*'));
  assert.equal(bodyHtml('a_https://x.example'), '<p>a_https://x.example</p>');
});

test('an address with `_x_` in it is not shredded into italics', () => {
  assert.equal(bodyHtml('https://instagram.com/_exampleshop_/ and *em*'),
    '<p>' + A('https://instagram.com/_exampleshop_/') + ' and <span class="st-i"><span class="st-mk">*</span>em<span class="st-mk">*</span></span></p>');
});

test('lists, task items, quotes, tables and headings in a body link too', () => {
  assert.equal(bodyHtml('- item https://l.example/1'), '<ul class="st-list"><li>item ' + A('https://l.example/1') + '</li></ul>');
  assert.equal(bodyHtml('> quote https://q.example/'), '<blockquote class="st-quote"><p>quote ' + A('https://q.example/') + '</p></blockquote>');
  assert.match(bodyHtml('| a |\n|---|\n| https://t.example/ |'), /<td><a href="https:\/\/t\.example\/" target="_blank" rel="noopener">https:\/\/t\.example\/<\/a><\/td>/);
  assert.equal(bodyHtml('## head https://h.example/'), '<h2>head ' + A('https://h.example/') + '</h2>');
});

test('an entity in the address: the href asks for the real address, the text shows what was written', () => {
  assert.equal(bodyHtml('q https://x.example/?a=1&amp;b=2&c=3'),
    '<p>q ' + A('https://x.example/?a=1&amp;b=2&amp;c=3', 'https://x.example/?a=1&amp;amp;b=2&amp;c=3') + '</p>');
});

console.log('left alone');

test('an address inside an inline code span or a fenced block stays code', () => {
  assert.equal(bodyHtml('`https://code.example/x`'),
    '<p><span class="st-code"><span class="st-mk">`</span>https://code.example/x<span class="st-mk">`</span></span></p>');
  assert.equal(bodyHtml('```\nhttps://fence.example/\n```'), '<pre class="st-code"><code>https://fence.example/</code></pre>');
});

test('an address that is already a link label is not linked a second time', () => {
  assert.equal(bodyHtml('[https://a.example](https://a.example) and [shop](https://s.example)'),
    '<p>' + A('https://a.example') + ' and ' + A('https://s.example', 'shop') + '</p>');
});

test('an address in an image alt stays in the alt', () => {
  assert.match(bodyHtml('![see https://a.example](https://img.example/i.png)'), /alt="see https:\/\/a\.example"/);
});

test('an address inside an HTML comment goes with the comment (it cannot eat the closing -->)', () => {
  assert.equal(bodyHtml('<!-- https://x.example--> after'), '<p>after</p>');
});

test('no scheme, another scheme, or a scheme with no host: text, as before', () => {
  assert.equal(bodyHtml('www.example.com ftp://f.example/x https:// alone'), '<p>www.example.com ftp://f.example/x https:// alone</p>');
});

test('a 4-space-indented paragraph (CommonMark "literal") is not linked', () => {
  assert.equal(bodyHtml('    https://indented.example/x'), '<p>https://indented.example/x</p>');
});

test('inside a whole-cell link (inLink) nothing is linked: no <a> inside the cell\'s <a>', () => {
  assert.equal(bodyHtml('visit https://x.example', { inLink: true }), '<p>visit https://x.example</p>');
  assert.equal(gridCellBodyHtml('- a https://x.example<br>- b', { inLink: true }), '<ul class="st-list"><li>a https://x.example</li><li>b</li></ul>');
  assert.equal(gridCellBodyHtml('- a https://x.example<br>- b'), '<ul class="st-list"><li>a ' + A('https://x.example') + '</li><li>b</li></ul>');
});

test('inline text outside a body (a title, a label) is unchanged: inlineHtml alone does not autolink', () => {
  assert.equal(inlineHtml('https://x.example'), 'https://x.example');
});

console.log('one rule');

test('the blog excerpt reads the same URL_SOURCE and splitUrlTail (no second copy)', () => {
  const blog = readFileSync(new URL('./astro/src/lib/blog.mjs', import.meta.url), 'utf8');
  assert.ok(!/function splitUrlTail\b/.test(blog), 'blog.mjs defines its own splitUrlTail again');
  assert.ok(!/const URL_SOURCE\s*=/.test(blog), 'blog.mjs defines its own URL_SOURCE again');
  assert.match(blog, /URL_SOURCE, URL_FLAGS, splitUrlTail \} from '@sitetile'/);
  // every regex blog.mjs builds from URL_SOURCE carries URL_FLAGS (the source needs `u`)
  const built = blog.match(/new RegExp\([^;]*URL_SOURCE[^;]*\)/g) || [];
  assert.ok(built.length >= 2 && built.every((b) => /URL_FLAGS/.test(b)), 'a RegExp from URL_SOURCE without URL_FLAGS: ' + built.join(' | '));
  assert.deepEqual(splitUrlTail('https://x.example/a).'), ['https://x.example/a', ').']);
  assert.ok(new RegExp(URL_SOURCE, URL_FLAGS).test('https://x.example'));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
