// What a theme draws itself, as the words of `data-theme-draws` on <body>. The base look leaves those alone
// (styles/site.css), so a theme written before the base look had them is not drawn over:
//   icon   the light/dark button's icon: paint on its empty icon element, on a child or a `::before`/`::after`
//          of the button, or a picture as the button's own background;
//   steps  the numbered steps (`prose ordered`): the theme takes the browser's own number away or places the
//          parts itself. Colours, type and margins alone are adjustments of the base look.
// Read from the rules, not from a browser: a selector that reaches the button without naming it
// (`.rf-nav button`) is not seen. `css` has no comments.

const BUTTON = /(?:[.#]|\[class[~|^$*]?=)[\w-]*theme-toggle(?![\w-])/gi;
const ICON = /(?:\.|\[class[~|^$*]?=)[\w-]*toggle-icon(?![\w-])/i;
const STEPS = /(?:\.|\[class[~|^$*]?=)st-ord(?:ered(?![\w-])|-(?:item|num|body)(?![\w-])|-?(?=\]))/i;
// one selector that stands for all with the same subject, for the rules nested in it
const STAND_IN = { icon: '.rf-theme-toggle-icon', button: '.rf-theme-toggle', steps: '.st-ord-item' };
const PICTURE = /(?:url|gradient|image-set)\(/i;
const PAINT = /^\s*(?:(?:background(?:-color|-image)?|(?:-webkit-)?mask(?:-image)?|border(?:-(?:top|right|bottom|left))?|box-shadow)\s*:(?!\s*(?:none|transparent|0)\s*(?:!|$))|content\s*:(?!\s*(?:none|normal|"")))/i;
const PLACED = /^\s*(?:display|position|float|list-style(?:-type)?)\s*:/i;

const GROUP = (names) => new RegExp(`:(?:${names})\\(((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*)\\)`, 'gi');
const EXCEPT = GROUP('not|has');
const ANY = GROUP('is|where');

/** A selector list, cut at its own commas. */
function selectors(text) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (i === text.length || (text[i] === ',' && depth <= 0)) { out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  return out;
}

/** What a selector's rule is about: `icon`, `button`, `steps`, or '' for anything else. */
function about(selector) {
  const s = selector.replace(EXCEPT, '').replace(ANY, (_, list) => {
    const one = selectors(list).find((x) => ICON.test(x) || x.search(BUTTON) >= 0 || STEPS.test(x));
    return one ?? '';
  });
  const after = (re) => { const m = [...s.matchAll(new RegExp(re.source, 'gi'))].at(-1); return m && s.slice(m.index + m[0].length); };
  const icon = after(ICON);
  if (icon !== undefined) return /[\s>+~]/.test(icon) ? '' : 'icon';
  const button = after(BUTTON);
  if (button !== undefined) {
    if (/^[^\s>+~]*(?:::?(?:before|after)\b|(?:\s*>\s*|\s+)(?:span\b|\*)[^\s>+~]*$)/i.test(button)) return 'icon';
    return /[\s>+~]|::/.test(button) ? '' : 'button';
  }
  const step = after(STEPS);
  return step !== undefined && /^[^\s>+~]*(?:[\s>]+h2)?$/i.test(step) ? 'steps' : '';
}

export function themeDraws(css) {
  const found = new Set();
  // No string or address may hold a brace, a semicolon or a name that is read below.
  const text = css.replace(/(\[[\w-]+[~|^$*]?=)\s*(["'])([\w-]*)\2/g, '$1$3')
    .replace(/"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/g, (q) => (q.length > 2 ? '"s"' : '""'))
    .replace(/url\([^)]*\)/gi, 'url()');
  // custom properties that hold a picture, so `background: var(--moon)` can be told from a colour
  const pictures = new Set([...text.matchAll(/(--[\w-]+)\s*:([^;{}]*)/g)].filter((m) => PICTURE.test(m[2])).map((m) => m[1]));
  const showsPicture = (d) => /^\s*(?:background|content|(?:-webkit-)?mask)/i.test(d)
    && (PICTURE.test(d) || [...d.matchAll(/var\(\s*(--[\w-]+)/g)].some((m) => pictures.has(m[1])));
  const open = [];
  let from = 0;
  for (const { index, 0: c } of text.matchAll(/[{};]/g)) {
    const part = text.slice(from, index);
    from = index + 1;
    const kinds = open.at(-1) ?? new Set(['']);
    if (c === '{') {
      const head = part.trim();
      open.push(head[0] === '@' ? kinds : new Set(selectors(head).flatMap((one) => [...kinds].map((kind) => {
        const outer = STAND_IN[kind] ?? '';
        return about(one.includes('&') ? one.replaceAll('&', outer) : `${outer} ${one}`);
      }))));
      continue;
    }
    if (kinds.has('icon') && PAINT.test(part)) found.add('icon');
    if (kinds.has('button') && showsPicture(part)) found.add('icon');
    if (kinds.has('steps') && PLACED.test(part)) found.add('steps');
    if (c === '}') open.pop();
  }
  return ['icon', 'steps'].filter((w) => found.has(w)).join(' ');
}
