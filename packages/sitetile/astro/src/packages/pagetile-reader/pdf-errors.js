// Which failure state a PDF book's reader shows for an error. Pure: no DOM, no PDF.js import.
//
//   'missing'   the server answered 404 or 410
//   'locked'    the file has a password
//   'invalid'   the bytes are not a readable PDF
//   'network'   the connection was lost
//   'generic'   everything else: 403, 5xx, a cancelled load, a fault nobody named
//
// Each is a key of `states` in pdf-strings.js.
//
// Errors are told apart by `name`, never by `instanceof`. PDF.js passes a failure through its
// worker, which rebuilds the few errors it knows and turns every other one into an
// UnknownErrorException: `message` is the original message and `details` the original as text
// ("TypeError: Failed to fetch"). So a dropped connection, a TypeError where fetch() threw it, is
// not a TypeError when the reader catches it. `details` alone cannot decide either: a fault inside
// PDF.js is a TypeError too. What is left is the message, and each browser has its own.

const NETWORK_MESSAGES = [
  // Chromium: the request (some versions add the host), then the body part-way through. PDF.js has a
  // message of its own that starts the same, `Failed to fetch file "…" with "Not Found"`: an answer.
  /\bFailed to fetch\b(?! file ")/i,
  /^(?:TypeError: )?network error$/i,
  // Firefox: the same two
  /\bNetworkError when attempting to fetch resource\b/i,
  /^(?:TypeError: )?Error in input stream$/i,
  // Safari
  /^(?:TypeError: )?Load failed\b/i,
  /\bThe network connection was lost\b/i,
  /\bThe Internet connection appears to be offline\b/i,
  // PDF.js itself could not be loaded: Firefox and Safari (Chromium's says "Failed to fetch")
  /\berror loading dynamically imported module\b/i,
  /\bImporting a module script failed\b/i,
];

const CANCELLED = /^(?:Abort(?:Error|Exception)|RenderingCancelledException)\b/;

/**
 * @param {unknown} error  what `import()`, `getDocument().promise` or a page's render rejected with,
 *                         or an HTTP status as a number
 * @param {object} [o]
 * @param {boolean} [o.online]  the browser's `navigator.onLine` at the time. `false` settles an error
 *   nothing else names (Safari words some network errors in the visitor's language). `true` settles
 *   nothing: a browser on a network with no way out reports it too.
 * @returns {'missing'|'locked'|'invalid'|'network'|'generic'}
 */
export function classifyPdfError(error, { online } = {}) {
  const status = typeof error === 'number' ? error : error?.status;
  if (status === 404 || status === 410) return 'missing';
  if (typeof status === 'number') return 'generic';

  const name = String(error?.name ?? '');
  if (name === 'PasswordException') return 'locked';
  if (name === 'InvalidPDFException') return 'invalid';

  const message = String(error?.message ?? error ?? '');
  const details = String(error?.details ?? '');
  if (CANCELLED.test(name) || CANCELLED.test(details)) return 'generic';
  if (NETWORK_MESSAGES.some((re) => re.test(message) || re.test(details))) return 'network';
  return online === false ? 'network' : 'generic';
}
