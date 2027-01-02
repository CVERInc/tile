// What a theme draws itself, as the words of `data-theme-draws` on <body>. The base look leaves those alone
// (styles/site.css), so a theme written before the base look had them is not drawn over:
//   icon   the light/dark button's icon: paint on its empty icon element, on a child or a `::before`/`::after`
//          of the button, or a picture as the button's own background;
//   steps  the numbered steps (`prose ordered`): the theme takes the browser's own number away, or sets the
//          number beside the text itself. Anything less is an adjustment of the base look, which shows each
//          number once; without it those steps would show it twice;
//   timeline  the rows of a plain `timeline`: the theme lays out, spaces or frames a part of them. Only colour
//          and type on a part is an adjustment of the base look;
//   tail   the tail of a dialogue bubble: any rule on the bubble's `::before` or `::after`.
// Read from the rules, not from a browser. Not seen: a selector that reaches the button without naming it
// (`.rf-nav button`), or a row or a bubble (`.st-timeline > div > div`, `.st-turn > div`), and a list reset for
// every list (`ol { list-style: none }`), which is not about the steps. Paint that only a pointer or the focus brings is not the icon. `css` has no comments.

// The names as Tile writes them; in an attribute selector also a part of them.
const BUTTON = /(?:[.#]rf-|\[(?:class|id)[~|^$*]?=[\w-]*)theme-toggle(?![\w-])/gi;
const ICON = /(?:\.rf-theme-|\[class[~|^$*]?=[\w-]*)toggle-icon(?![\w-])/gi;
const STEPS = /(?:\.|\[class[~|^$*]?=)st-ord(?:(ered|-item|-num|-body)(?![\w-])|-?(?=\]))/gi;
const ROWS = /(?:\.st-|\[class[~|^$*]?=(?:st-)?)tl-/gi;
const BUBBLE = /(?:\.st-|\[class[~|^$*]?=(?:st-)?)bubble(?![\w-])/gi;
// one selector that stands for all with the same subject, for the rules nested in it
const STAND_IN = { icon: '.rf-theme-toggle-icon', button: '.rf-theme-toggle', list: '.st-ordered', item: '.st-ord-item', num: '.st-ord-num', timeline: '.st-tl-row', bubble: '.st-bubble' };
const STATE = /:(?:hover|focus|active)/i;
const TYPE = /^(?:--|color$|font|letter-spacing$|word-spacing$|line-height$|opacity$|text-(?:transform|decoration|shadow|wrap))/;
const PICTURE = /(?:url|gradient|image-set)\(/i;
const PAINT = /^(?:background(?:-color|-image)?|(?:-webkit-)?mask(?:-image)?|border(?:-(?:top|right|bottom|left))?|box-shadow|content)$/;
const NO_PAINT = /^(?:\s|none\b|normal\b|transparent\b|inherit\b|initial\b|unset\b|0(?![.\w])|#0000(?:0000)?\b|""|!important\b)*$/i;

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

/** What a selector's rule is about: the `icon`, the `button`, the steps' `list`, `item`, `num`
 *  or `marker`, the `timeline`'s rows, the `bubble` or its `tail`, or '' for anything else. */
function about(selector) {
  const named = selector.replace(EXCEPT, '');
  const s = named.replace(ANY, (_, list) => selectors(list).find((x) => [BUTTON, ICON, STEPS, ROWS, BUBBLE].some((re) => x.search(re) >= 0)) ?? '');
  // the last mention of a name, and what the selector says after it
  const last = (re) => { const m = [...s.matchAll(re)].at(-1); return m && { name: m[1], rest: s.slice(m.index + m[0].length) }; };
  const icon = last(ICON), button = last(BUTTON), step = last(STEPS);
  if (icon || button) {
    if (STATE.test(named)) return '';
    if (icon) return /[\s>+~]/.test(icon.rest) ? '' : 'icon';
    if (/^[^\s>+~]*(?:::?(?:before|after)\b|(?:\s*>\s*|\s+)(?:span\b|\*)[^\s>+~]*$)/i.test(button.rest)) return 'icon';
    return /[\s>+~]|::/.test(button.rest) ? '' : 'button';
  }
  const bubble = last(BUBBLE);
  if (!step && bubble) return /^[^\s>+~]*::?(?:before|after)\b/i.test(bubble.rest) ? 'tail' : /[\s>+~]|::/.test(bubble.rest) ? '' : 'bubble';
  if (!step) return last(ROWS) && !/\[data-style=zigzag\]|[.=]st-tl-dot/i.test(s) ? 'timeline' : '';
  if (/::marker$/i.test(step.rest)) return 'marker';
  if (/::|:(?:before|after)\b/i.test(step.rest)) return '';
  const own = { ered: 'list', '-num': 'num', '-body': '' }[step.name] ?? 'item';
  if (!/[\s>+~]/.test(step.rest)) return own;
  // the list's `li`, and a `span` directly in an item: not what an author writes inside a step
  const rest = own === 'list' ? step.rest.replace(/^[^\s>+~]*[\s>]+li(?![\w-])/i, '') : own === 'item' ? step.rest : null;
  if (rest === null || rest === step.rest && own === 'list') return '';
  if (!/[\s>+~]/.test(rest)) return 'item';
  return /^[^\s>+~]*\s*>\s*span(?![\w-])[^\s>+~]*$/i.test(rest) ? 'num' : '';
}

/** Whether a declaration on a part of the steps is the theme's own way of numbering them. */
function numbers(kind, name, value) {
  if (/^list-style(-type)?$/.test(name)) return (kind === 'list' || kind === 'item') && /\bnone\b/i.test(value);
  if (kind === 'item') return name === 'display' && !/^(list-item|inherit|unset|revert)/i.test(value);
  if (kind === 'marker') return name === 'content' && !/^normal/i.test(value);
  return kind === 'num' && ((name === 'display' && /^none/i.test(value)) || (name === 'position' && /^(absolute|fixed)/i.test(value))
    || (name === 'float' && !/^none/i.test(value)));
}

export function themeDraws(css) {
  const found = new Set();
  // No string or address may hold a brace, a semicolon or a name that is read below.
  const text = css.replace(/(\[[\w-]+[~|^$*]?=)\s*(["'])([\w-]*)\2/g, '$1$3')
    .replace(/\\[^]|"(?:\\[^]|[^"\\\n]+)*"?|'(?:\\[^]|[^'\\\n]+)*'?/g, (q) => (q[0] === '\\' ? (/[\w-]/.test(q[1]) ? q[1] : '_') : q.length > 2 ? '"s"' : '""'))
    .replace(/url\([^)]*\)?/gi, 'url()');
  // custom properties that hold a picture, so `background: var(--moon)` can be told from a colour
  const pictures = new Set([...text.matchAll(/(?<![\w-])(--[\w-]+)\s*:([^;{}]*)/g)].filter((m) => PICTURE.test(m[2])).map((m) => m[1]));
  const isPicture = (v) => PICTURE.test(v) || [...v.matchAll(/var\(\s*(--[\w-]+)/g)].some((m) => pictures.has(m[1]));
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
    const colon = part.indexOf(':'), name = part.slice(0, colon).trim().toLowerCase(), value = part.slice(colon + 1).trim();
    for (const kind of colon < 0 ? [] : kinds) {
      if (kind === 'icon' || kind === 'button') {
        if (PAINT.test(name) && (kind === 'icon' ? !NO_PAINT.test(value) && !/^border.*:\s*(0|none)(?![.\w])/i.test(`${name}:${value}`) : isPicture(value))) found.add('icon');
      } else if (kind === 'tail' || (kind === 'timeline' && !TYPE.test(name))) found.add(kind);
      else if (kind && numbers(kind, name, value)) found.add('steps');
    }
    if (c === '}') open.pop();
  }
  return ['icon', 'steps', 'timeline', 'tail'].filter((w) => found.has(w)).join(' ');
}
