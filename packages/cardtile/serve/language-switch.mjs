// The visitor's language switch of Cards in several languages (tile#348): the footer's Language segment, and
// the bar that offers a visitor their own language.
//
//   segment   in the page, the same bytes for everyone who is served that language: one `?lang=<tag>` link per
//             language the Cards are served in (the main file's own, and each listed one that has a file). It is
//             a <details>, so it opens with no script.
//   bar       🔴 made in the BROWSER, never here: `navigator.languages` against the segment's own links, by
//             the rule the server chose the page by (../languages.mjs matchTag). A bar decided from
//             Accept-Language would give two visitors who read the same language two different pages.
//
// The words follow the language of the file served, from tables that exist: the word for "Language" is the
// one the site footer uses (sitetile/locale.mjs, which also knows each language's name for itself), and
// "Close" the editor's (w/sandbox-i18n.mjs). A language either table does not speak gets English, whole.
//
// Cards in one language get none of this: languageSwitch answers '' and their page is the page it always was.
import { label, languageCopy } from '../../sitetile/locale.mjs';
import { chromeStrings, primaryLocale } from '../w/sandbox-i18n.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** the direction a language is written in: its script subtag when it has one, else the language's usual script */
export function dirOf(tag) {
  const [lang, ...rest] = String(tag || '').split('-');
  const script = rest.find((s) => /^[A-Za-z]{4}$/.test(s));
  if (script) return /^(?:Arab|Hebr|Thaa|Syrc|Nkoo|Adlm|Rohg)$/i.test(script) ? 'rtl' : 'ltr';
  return /^(?:ar|arc|ckb|dv|fa|he|iw|ks|nqo|ps|sd|syr|ug|ur|yi)$/i.test(lang) ? 'rtl' : 'ltr';
}

/**
 * languageNames: tags → each language's name for itself, in order. Two tags a name does not tell apart
 * (`en-US` and `en-GB` are both "English") get the fuller name Intl has, and the tag itself where that is
 * still the same: no two entries of one list ever read alike.
 */
export function languageNames(tags) {
  const names = tags.map((t) => label(t));
  const twice = (list, n) => list.filter((x) => x === n).length > 1;
  const fuller = names.map((n, i) => {
    if (!twice(names, n)) return n;
    try { return new Intl.DisplayNames([tags[i]], { type: 'language' }).of(tags[i]) || n; } catch { return n; }
  });
  return fuller.map((n, i) => (twice(fuller, n) ? `${n} (${tags[i]})` : n));
}

/**
 * switchWords: the served language → the switch's words, `{ word, close }`, ALL in one language. They come
 * from two tables that do not speak the same languages; a language only one of them speaks gets English for
 * every word, never one word of each.
 */
export function switchWords(served) {
  const english = languageCopy('en-US'), copy = languageCopy(served), key = primaryLocale(served);
  const both = copy !== english && key !== 'en';
  return { word: (both ? copy : english).word, close: chromeStrings(both ? key : 'en').modalCloseAria };
}

/**
 * languageSwitch: (the languages the Cards are served in, the one this page is in) → the segment, for the
 * renderer's footer (card-render.mjs `ctx.footerLanguages`), or '' when there is nothing to switch to.
 */
export function languageSwitch(tags, served) {
  if (!tags.some((t) => t !== served)) return '';
  const names = languageNames(tags);
  const { word, close } = switchWords(served);
  const items = tags.map((t, i) => `<li><a href="?lang=${encodeURIComponent(t)}" hreflang="${esc(t)}" lang="${esc(t)}"${t === served ? ' aria-current="true"' : ''}><bdi>${esc(names[i])}</bdi></a></li>`).join('');
  return `<style>${SWITCH_CSS}</style><details class="st-lang" dir="${dirOf(served)}" data-close="${esc(close)}"><summary>${esc(word)}</summary><ul>${items}</ul></details><script>${SWITCH_JS}</script>`;
}

// The footer has one line (in a pile it is fixed under the cards), so the segment sits on it and wraps under it
// when the owner's name is long; the list opens upwards, centred on the page whatever side the word is on.
// In a pile the footer is under the table (deck.css), so an open list lifts it, and the bar covers it: the bar is as high
// as the room the footer has there, which leaves the button above it alone.
const SWITCH_CSS = '.st-footer>div,.st-footer>.st-lang{display:inline-block}'
  + '.st-lang{margin:0 .8em}'
  + '.st-lang summary{list-style:none;cursor:pointer;padding:12px 8px;margin:-12px 0}'
  + '.st-lang summary::-webkit-details-marker{display:none}'
  + '.st-lang summary:hover{color:var(--cp-accent)}'
  + '.st-lang ul{position:absolute;bottom:100%;left:0;right:0;width:max-content;min-width:180px;max-width:calc(100% - 32px);max-height:min(60vh,440px);box-sizing:border-box;overflow-y:auto;margin:0 auto 8px;padding:6px;list-style:none;text-align:start;letter-spacing:0;font-size:.875rem;line-height:1.4;color:var(--cp-ink);background:var(--cp-ground);border:1px solid var(--cp-line);border-radius:14px}'
  + '.st-lang li{margin:0}'
  + '.st-lang li a{display:block;padding:12px 14px;border-radius:9px;overflow-wrap:anywhere}'
  + '.st-lang li a[aria-current]{background:var(--cp-surface);font-weight:600!important}'
  + 'html.deck footer.st-footer:has(.st-lang[open]){z-index:45}'
  + '.st-lingo{position:fixed;left:0;right:0;bottom:0;z-index:46;display:flex;align-items:center;justify-content:center;gap:10px;min-height:40px;box-sizing:content-box;padding:0 52px env(safe-area-inset-bottom);font-size:.875rem;line-height:1.3;color:var(--cp-ink);background:var(--cp-ground);border-top:1px solid var(--cp-line)}'
  + '.st-lingo a{padding:10px 4px;color:var(--cp-accent);font-weight:600;text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere}'
  + '.st-lingo button{position:absolute;top:0;inset-inline-end:4px;width:44px;height:40px;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}'
  + 'html.deck.open .st-lingo{display:none}'
  + 'html:not(.deck) body:has(.st-lingo){padding-bottom:calc(40px + env(safe-area-inset-bottom))}';

/**
 * The browser's half. One constant text for every page, so the page policy names it by one hash
 * (cardtile-page-csp.mjs). It adds, and the page is complete without it:
 *   · the bar, when the visitor's first language the Cards are served in is not the one served, until they close it
 *     (localStorage, per handle). norm / script / match mirror ../languages.mjs normaliseTag / scriptOf /
 *     matchTag; language-switch.test.mjs runs both over one table, so they cannot drift apart.
 *   · the visitor's place: a language link opens the page at the tile they were on. In a pile through the
 *     deck's own carry (w3/deck.js `reef-card-window`), on the wall by scrolling to it. The place a link leaves
 *     names the tile's number in the WHOLE Cards (in a pile it is marked `lang`, and has no revision: another
 *     language is another file). A page served in windows (serve/size-tier.mjs) says which window it is the way
 *     the Worker and the deck read it (`w`, a number from 1 with no leading zero, else the first; a page served
 *     whole has no windows whatever its address says) and at which tile each window starts
 *     (`data-cardtile-starts`), so a later window adds its start to the tile it leaves. Arriving, this script
 *     runs before the deck's: on a page served in windows it rewrites the place as one of this page's own
 *     window, the only kind the deck takes there; and when the tile is in a later window it goes to that window
 *     once (the address of the page's own `rel=next` link, with the window's number), the place kept under
 *     `reef-lingo-window` meanwhile so the deck of the page being left cannot use it up. A tile the other
 *     language does not have opens its last one. A window reached this way is a window opened by its address:
 *     the pile starts at that window's first tile, as it does for anyone who opens that address.
 *   · the footer's link to its own page keeps a language that is in the address.
 *   · the open list closes on Escape and on a press elsewhere. 🔴 A press in the list or the bar, and the press that
 *     only closes the list, never reach the table: there a click fans the pile (w3/deck.js).
 */
export const SWITCH_JS = String.raw`(function(){var seg=document.currentScript.previousElementSibling,D=document,R=D.documentElement;
var as=[].slice.call(seg.querySelectorAll('a[hreflang]')),L=as.map(function(a){return a.getAttribute('hreflang')}),now=seg.querySelector('a[aria-current]'),cur=now?now.getAttribute('hreflang'):null;
function norm(t){t=String(t).trim().replace(/_/g,'-');if(!t||t.length>35||!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(t))return null;return t.split('-').map(function(s,i){return i===0?s.toLowerCase():/^[A-Za-z]{4}$/.test(s)?s[0].toUpperCase()+s.slice(1).toLowerCase():/^[A-Za-z]{2}$/.test(s)?s.toUpperCase():s.toLowerCase()}).join('-')}
function script(t){var p=t.split('-'),r=p.slice(1),s=r.find(function(x){return /^[A-Z][a-z]{3}$/.test(x)});if(s)return s;if(p[0]!=='zh')return null;r=r.find(function(x){return /^[A-Z]{2}$/.test(x)});return /^(?:TW|HK|MO)$/.test(r)?'Hant':/^(?:CN|SG|MY)$/.test(r)?'Hans':null}
function match(q){var w=norm(q);if(!w)return null;if(L.indexOf(w)>=0)return w;var p=w.split('-'),n,s=script(w);for(n=p.length-1;n>=1;n--){var c=p.slice(0,n).join('-');if(L.indexOf(c)>=0)return c}
return L.find(function(c){var t=script(c);return c.split('-')[0]===p[0]&&!(s&&t&&s!==t)})||null}
var P=location.pathname,KEY='reef-lingo:'+P,PLACE='reef-lingo-place',PILE='reef-card-window',HOP='reef-lingo-window',S=null;try{S=sessionStorage}catch(_){}
var REV=R.getAttribute('data-cardtile-rev'),W0=1,ST=[0];
if(REV!=null){try{var wq=new URLSearchParams(location.search).get('w');if(wq&&/^[1-9]\d{0,8}$/.test(wq))W0=Number(wq)}catch(_){}
var sa=R.getAttribute('data-cardtile-starts');if(sa&&/^0(?:,\d+)*$/.test(sa))ST=sa.split(',').map(Number)}
var BASE=W0>1?ST[W0-1]:0;
function win(i){var k=1;while(k<ST.length&&ST[k]<=i)k++;return k}
function hop(k){var n=D.querySelector('link[rel="next"]'),h=n&&n.getAttribute('href');if(!h||!/[?&]w=\d+/.test(h))return false;location.replace(h.replace(/([?&]w=)\d+/,'$1'+k));return true}
try{var hs=S.getItem(HOP),took=false;if(hs!=null){S.removeItem(HOP);var h=JSON.parse(hs);if(h&&h.p===P&&REV!=null&&h.rev===REV&&h.w===W0){S.setItem(PILE,JSON.stringify({p:P,rev:REV,w:W0,i:h.i}));took=true}}
var kept=S.getItem(PILE),q=kept&&JSON.parse(kept);if(!took&&q&&q.lang&&q.p===P&&REV!=null){var k=W0>1?0:win(q.i);
if(k>1){S.removeItem(PILE);S.setItem(HOP,JSON.stringify({p:P,rev:REV,w:k,i:q.i-ST[k-1]}));if(!hop(k)){S.removeItem(HOP);k=1}}
if(k===1)S.setItem(PILE,JSON.stringify({p:P,rev:REV,w:1,i:Math.min(q.i,ST.length>1?ST[1]-1:q.i)}));else if(k===0)S.removeItem(PILE)}}catch(_){}
function tiles(){return [].filter.call(D.querySelectorAll('main .st-cells > .st-cell, main .st-cells > .st-run > .st-cell, main .st-bleed > .st-cell'),function(c){return !c.closest('.dc-drawer,.deck-table')&&!c.classList.contains('vb-cover')})}
function keep(e){if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||(W0>1&&!BASE))return;try{
if(R.classList.contains('deck')){var i=BASE+(window.__deckCur?window.__deckCur():0);if(i>0)S.setItem(PILE,JSON.stringify({p:P,rev:null,lang:1,i:i}));return}
if(scrollY<=2)return;var mid=innerHeight/2,best=-1,far=Infinity;tiles().forEach(function(c,k){var r=c.getBoundingClientRect();if(!r.height)return;var d=r.top<=mid&&r.bottom>=mid?0:Math.min(Math.abs(r.top-mid),Math.abs(r.bottom-mid));if(d<far){far=d;best=k}});
if(best>=0)S.setItem(PLACE,JSON.stringify({p:P,i:BASE+best}))}catch(_){}}
function back(){try{var s=S.getItem(PLACE);if(s==null)return;S.removeItem(PLACE);var p=JSON.parse(s),t=tiles(),i=p.i;if(p.p!==P||R.classList.contains('deck')||!t.length)return;
if(REV!=null){if(p.rev!=null){if(p.rev!==REV||p.w!==W0)return}else if(W0>1)return;else{var k=win(i);if(k>1){S.setItem(PLACE,JSON.stringify({p:P,rev:REV,w:k,i:i-ST[k-1]}));if(hop(k))return;S.removeItem(PLACE)}}}
t[Math.min(i,t.length-1)].scrollIntoView({block:'center',behavior:'instant'})}catch(_){}}
function bar(){var N=navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||''],want=null,i;for(i=0;i<N.length&&!want;i++)want=match(N[i]);
if(!want||want===cur)return;try{if(localStorage.getItem(KEY)!=null)return}catch(_){}
var b=D.createElement('div'),w=D.createElement('span'),a=as[L.indexOf(want)].cloneNode(true),x=D.createElement('button'),word=seg.querySelector('summary').textContent;
b.className='st-lingo';b.setAttribute('role','region');b.setAttribute('aria-label',word);b.dir=seg.dir;w.textContent=word;x.type='button';x.textContent='✕';x.setAttribute('aria-label',seg.getAttribute('data-close'));
x.onclick=function(){b.remove();try{localStorage.setItem(KEY,'1')}catch(_){}};a.addEventListener('click',keep);b.addEventListener('click',quiet);b.append(w,a,x);D.body.appendChild(b)}
as.forEach(function(a){a.addEventListener('click',keep)});
function quiet(e){e.stopPropagation()}
seg.addEventListener('click',quiet);
D.addEventListener('click',function(e){if(!seg.open||seg.contains(e.target))return;seg.open=false;if(!e.target.closest('a,button,input,label'))quiet(e)},true);
D.addEventListener('keydown',function(e){if(e.key==='Escape'&&seg.open){seg.open=false;seg.querySelector('summary').focus()}});
D.addEventListener('DOMContentLoaded',function(){var own=D.querySelector('footer.st-footer > div > a');
if(cur&&own&&own.getAttribute('href')===location.pathname&&/[?&]lang=/.test(location.search))own.setAttribute('href',location.pathname+'?lang='+encodeURIComponent(cur));
back();bar()})})();`;
