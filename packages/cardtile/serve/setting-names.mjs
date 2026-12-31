// The settings that have two names. The name that begins `CARDS_` is read when it is set; otherwise the
// name that begins `CARD_` is. Every reader asks setting(), so the older names are read in one place.
// No imports: the Worker, the editor's bundle and the browser all load this file. The table is marked pure,
// so the editor's bundle, which reads no setting, leaves it out and keeps its bytes.
export const OLDER_NAMES = /* @__PURE__ */ Object.freeze({
  CARDS_LIFETIMES: 'CARD_LIFETIMES',
  CARDS_CANONICAL_HOST: 'CARD_CANONICAL_HOST',
  CARDS_PATH_HOSTS: 'CARD_PATH_HOSTS',
  CARDS_EDITOR_PARENT: 'CARD_EDITOR_PARENT',
  CARDS_NOINDEX_ALL: 'CARD_NOINDEX_ALL',
});

/**
 * setting: env, a `CARDS_` name → the chosen name's value, unchanged. A name is not set when it is absent,
 * or when its value is text that is empty or blank. That test only decides which name is read: trimming
 * and every other check stay with the reader.
 */
export function setting(env, name) {
  const value = env?.[name];
  const unset = value === undefined || value === null || (typeof value === 'string' && !value.trim());
  return unset ? env?.[OLDER_NAMES[name]] : value;
}
