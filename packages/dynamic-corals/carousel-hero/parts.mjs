// The layout checks the parsed slot before omitting the usual header script.
// Use the same direct children in the browser so another carousel cannot supply
// a missing control or a slide. Both DOM and parse5 nodes expose childNodes.
export function carouselHeroParts(root, hasClass = (node, name) => node.classList.contains(name)) {
  const elements = node => Array.from(node.childNodes).filter(child => child.tagName);
  const children = elements(root);
  const viewport = children.find(node => hasClass(node, 'st-car-viewport'));
  if (!viewport || hasClass(root, 'st-car-hero')) return null;
  const controls = elements(viewport);
  const track = controls.find(node => hasClass(node, 'st-car-track'));
  const prev = controls.find(node => hasClass(node, 'st-car-prev'));
  const next = controls.find(node => hasClass(node, 'st-car-next'));
  if (!track || !prev || !next) return null;
  const slides = elements(track).filter(node => hasClass(node, 'st-car-cell'));
  if (!slides.length) return null;
  return { track, prev, next, slides, leading: children[0] === viewport };
}
