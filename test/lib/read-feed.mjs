// Read an RSS document with an XML parser, the way a feed reader does. A regular expression would
// pass on a document no reader can open.
//   readFeed(xml) → { channel: { title, link, … }, self, items: [{ title, link, description, … }] }
// It throws on a document that is not well-formed. An element with no text is ''. `sax` comes with
// the renderer's packages, so a caller checks `canReadFeeds` first and says what it skipped.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ASTRO = new URL('../../packages/sitetile/astro/', import.meta.url);
export const canReadFeeds = existsSync(new URL('node_modules/sax', ASTRO));

export function readFeed(xml) {
  const sax = createRequire(fileURLToPath(new URL('package.json', ASTRO)))('sax');
  const parser = sax.parser(true);
  const feed = { channel: {}, self: '', items: [] };
  const path = [];
  parser.onerror = (e) => { throw e; };
  // The element's own text belongs to the item it is in, else to the channel.
  const owner = () => ({ item: feed.items.at(-1), channel: feed.channel })[path.at(-2)];
  parser.onopentag = (tag) => {
    path.push(tag.name);
    if (tag.name === 'item') feed.items.push({});
    else if (tag.name === 'atom:link' && tag.attributes.rel === 'self') feed.self = tag.attributes.href;
    else if (owner()) owner()[tag.name] = '';
  };
  parser.ontext = (text) => { if (owner() && path.at(-1) !== 'item') owner()[path.at(-1)] += text; };
  parser.onclosetag = () => { path.pop(); };
  parser.write(xml).close();
  return feed;
}
