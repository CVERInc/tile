// rel-me.mjs — the one reader of `rel-me:` in content/_site.md, the addresses a site names as also
// being its owner: `rel-me: https://social.example/@name ; https://code.example/name`.
//
// 🔴 PURE AND IMPORT-FREE, like site-chrome-keys.mjs: the layout imports it, and a tool that checks
// the line before it is saved can run this same code.
//
// Each address becomes a <link rel="me"> in the head of the home page of every language. Only what
// the line names is used: nothing is read from the icon row, the navigation or a post.

/**
 * → { addresses, skipped }, both as written and in order, a repeated address once.
 * An address is a whole `https://` one with a host, no user name or password in it, and not on the
 * site itself (`site`: the site's own address, when the build knows it). Anything else is skipped.
 */
export function relMeOf(value, site = '') {
  const host = hostOf(site);
  const addresses = [], skipped = [];
  for (const item of typeof value === 'string' ? value.split(';') : []) {
    const text = item.trim();
    if (!text) continue;
    const at = /^https:\/\/[^\s"'<>\\]+$/i.test(text) ? hostOf(text) : '';
    const list = at && at !== host ? addresses : skipped;
    if (!list.includes(text)) list.push(text);
  }
  return { addresses, skipped };
}

function hostOf(address) {
  try {
    const url = new URL(String(address));
    return url.username || url.password ? '' : url.host;
  } catch { return ''; }
}

/** The build-log line for one skipped address. */
export function relMeWarning(text) {
  return `sitetile: rel-me in content/_site.md: ${JSON.stringify(text)} is SKIPPED — an address there is a whole https:// one on another site, and addresses are separated by " ; ".`;
}
