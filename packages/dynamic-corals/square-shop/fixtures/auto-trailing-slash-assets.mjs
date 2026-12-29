// A stand-in for the asset server a Site is deployed behind, with its default `html_handling`
// (auto-trailing-slash): `/a` with `a/index.html` on disk is a 307 to `/a/`, `/a.html` and
// `/a/index.html` are a 307 to the address without the file name, and an address spelled in other
// percent-escapes than the server's own is a 307 to its own. The order of the questions is the asset
// server's (workers-sdk, asset-worker: htmlHandlingAutoTrailingSlash, safeRedirect, encodePath).
//
// files      { '/a/index.html': 'body' | bytes, … }, keyed by decoded path
// redirects  { '/from': [status, '/to'], … }, static `_redirects` rules: asked first, by the path as
//            sent; a target without a query gets the request's
// headers    { '/a/index.html': { name: value }, … }, extra headers of that file's 200
// `asked` is every request in order, `path?query`.
import { createHash } from 'node:crypto';

const decodePath = (p) => p.split('/').map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/').replace(/\/+/g, '/');
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

export function autoTrailingSlashAssets({ files = {}, redirects = {}, headers = {} } = {}) {
	const has = (p) => Object.hasOwn(files, p);
	// { file } or { to }, or null for nothing there. `final`: answer with a file only.
	function lookup(p, final = false) {
		const hop = (file, to) => (!final && !has(to) && lookup(to, true)?.file === file && has(file) ? { to } : null);
		const cut = (suffix) => p.slice(0, -suffix.length);
		let found = null;
		if (p.endsWith('/index.html')) found = hop(p, cut('index.html')) || hop(cut('/index.html') + '.html', cut('/index.html'));
		else if (p.endsWith('/')) {
			if (has(p + 'index.html')) return { file: p + 'index.html' };
			found = hop(cut('/') + '.html', cut('/'));
		} else if (p.endsWith('.html')) found = hop(p, cut('.html')) || hop(cut('.html') + '/index.html', cut('.html') + '/');
		if (found) return found;
		if (has(p)) return { file: p };
		if (has(p + '.html')) return { file: p + '.html' };
		return hop(p + '/index.html', p + '/');
	}
	const asked = [];
	return { asked, async fetch(request) {
		const url = new URL(request.url);
		asked.push(url.pathname + url.search);
		const bodyFor = (body) => (request.method === 'HEAD' ? null : body);
		if (Object.hasOwn(redirects, url.pathname)) {
			const [status, to] = redirects[url.pathname];
			return new Response(null, { status, headers: { location: to.includes('?') ? to : to + url.search } });
		}
		const path = decodePath(url.pathname);
		const found = lookup(path);
		if (!found) return new Response(bodyFor('NOT FOUND'), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
		const own = encodePath(found.to ?? path);
		if (found.to || own !== url.pathname) return new Response(null, { status: 307, headers: { location: own + url.search } });
		const etag = '"' + createHash('md5').update(files[found.file]).digest('hex') + '"';
		const answer = {
			etag, 'cache-control': 'public, max-age=0, must-revalidate',
			'content-type': found.file.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8', ...headers[found.file]
		};
		if ((request.headers.get('if-none-match') || '').replace(/^W\//, '') === etag) return new Response(null, { status: 304, headers: answer });
		return new Response(bodyFor(files[found.file]), { status: 200, headers: answer });
	} };
}
