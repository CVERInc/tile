import { parseFragment } from 'parse5';
import { carouselHeroParts } from '../../../../dynamic-corals/carousel-hero/parts.mjs';

const attr = (node, name) => node.attrs.find(a => a.name === name)?.value;
const hasClass = (node, name) => attr(node, 'class')?.split(/\s+/).includes(name);

// The standalone embed ships its own script instead of using Carousel.astro.
function loadsClient(node) {
  if (node.tagName !== 'script' || attr(node, 'nomodule') != null) return false;
  const type = (attr(node, 'type') || '').trim().toLowerCase();
  const src = (attr(node, 'src') || '').split(/[?#]/)[0];
  return ['', 'module', 'text/javascript', 'application/javascript'].includes(type)
    && src.split('/').pop() === 'carousel-hero.js';
}

// Only parse candidate pages. Text, comments and template contents are not mounts.
export function firstCarouselHero(html, hasClient) {
  if (!hasClient && !html.includes('carousel-hero.js')) return null;
  const { childNodes } = parseFragment(html);
  const first = childNodes.find(node => node.tagName);
  let hero = null;
  const pending = [...childNodes].reverse();
  while (pending.length) {
    const node = pending.pop();
    if (!node.tagName) continue;
    if (!hasClient) hasClient = loadsClient(node);
    if (!hero && attr(node, 'data-dynamic-coral') === 'carousel-hero') {
      const parts = carouselHeroParts(node, hasClass);
      if (parts) hero = { leading: node === first && parts.leading };
    }
    if (hero && hasClient) return hero;
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
  }
  return null;
}
