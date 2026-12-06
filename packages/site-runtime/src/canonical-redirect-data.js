/* site-runtime helper (reef#4008 T2-3). Populates `window.__canonicalRedirect` from `<head>`'s
   `#rf-site-data` block before the untouched canonical-redirect module evaluates. */
import { readSiteData, own } from './site-data.js';

const PARAM_RE = /^[A-Za-z0-9_]+$/;
const data = readSiteData();
const raw = data && own(data, 'canonicalRedirect') && Array.isArray(data.canonicalRedirect)
  ? data.canonicalRedirect
  : [];
const params = raw.filter((p) => typeof p === 'string' && PARAM_RE.test(p));
if (typeof window !== 'undefined') window.__canonicalRedirect = params;
