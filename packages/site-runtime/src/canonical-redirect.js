/* site-runtime entry (reef#4008 T2-3). Reads `canonicalRedirect` from `<head>`'s `#rf-site-data`
   and runs the renderer's existing canonical-redirect module untouched. Static import order
   guarantees `canonical-redirect-data.js` evaluates before `canonical-redirect.js`. */
import './canonical-redirect-data.js';
import '../../sitetile/astro/src/packages/canonical-redirect/canonical-redirect.js';
