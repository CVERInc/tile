// Which links leave the site being built. Importing this module tells site-core the site's address
// (SITE_URL, as astro.config.mjs reads it), so every block and the chrome ask one question. SiteLayout
// imports it, so it has run before any page renders.
import { isOutward, setSiteAddress } from '@sitetile';

setSiteAddress(typeof process !== 'undefined' ? process.env.SITE_URL : '');

/** The attributes of an outward link, to spread onto an `<a>`; none for a link that stays. */
export const ext = (href) => (isOutward(href) ? { target: '_blank', rel: 'noopener' } : {});
