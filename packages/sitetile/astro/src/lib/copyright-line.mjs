/** The footer's `copyright` line. Every `{year}` in it is the year of this build (UTC); the rest is the
 *  author's text as written. `now` is for the tests. */
export function copyrightLine(value, now = new Date()) {
  return value ? String(value).trim().replaceAll('{year}', String(now.getUTCFullYear())) : '';
}
