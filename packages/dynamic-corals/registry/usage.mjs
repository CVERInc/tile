// Bundle the same metadata used by the README generator. A request can only
// select a known path, never supply a module name or an asset key.
import { renderUsage } from '../catalog-markdown.mjs';
import carousel from '../carousel/metadata.json' with { type: 'json' };
import carouselHero from '../carousel-hero/metadata.json' with { type: 'json' };
import countdown from '../countdown/metadata.json' with { type: 'json' };
import dock from '../dock/metadata.json' with { type: 'json' };
import drawer from '../drawer/metadata.json' with { type: 'json' };
import events from '../events/metadata.json' with { type: 'json' };
import gridFilter from '../grid-filter/metadata.json' with { type: 'json' };
import gridMasonry from '../grid-masonry/metadata.json' with { type: 'json' };
import heroParallax from '../hero-parallax/metadata.json' with { type: 'json' };
import inboxBubble from '../inbox-bubble/metadata.json' with { type: 'json' };
import qr from '../qr/metadata.json' with { type: 'json' };
import repoFacts from '../repo-facts/metadata.json' with { type: 'json' };
import sponsor from '../sponsor/metadata.json' with { type: 'json' };
import squareShop from '../square-shop/metadata.json' with { type: 'json' };
import textEdit from '../text-edit/metadata.json' with { type: 'json' };

const byPath = new Map([
  carousel, carouselHero, countdown, dock, drawer, events, gridFilter, gridMasonry,
  heroParallax, inboxBubble, qr, repoFacts, sponsor, squareShop, textEdit,
].map(metadata => [`/corals/${metadata.id}.md`, metadata]));

export function usageMarkdown(pathname) {
  const metadata = byPath.get(pathname);
  if (metadata) return `# ${metadata.id}\n\n${renderUsage(metadata)}\n`;
}
