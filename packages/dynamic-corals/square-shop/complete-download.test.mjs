import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderCompletion } from './shop-function-template.js';
import { LANGS, RETURN, TAB, VIEWS, all, page, run } from './fixtures/completion-views.mjs';

// A sold file on the page after payment: the download first once the order is paid, where the
// delivery mail went, and when the file will be there before that.

const before = JSON.parse(readFileSync(new URL('./fixtures/completion-views-before.json', import.meta.url), 'utf8'));
const FILE = { product_id: 'p1', name: 'Guide', file_name: 'guide.zip', size: 12_400_000 };
const OWNER = { order_id: 'order-1', downloads: [FILE], delivery_mail_to: 'buyer@example.com' };
const PAID = ['paid summary', 'paid without facts', 'paid, no confirmation', 'paid ECPay return', 'paid ECPay in this tab', 'paid ECPay by link'];
const COD = ['cash on delivery in this tab', 'cash on delivery by link', 'cash on delivery still pending'];

// language → the shell's language, then each sentence
const TEXTS = {
	en: ['Download guide.zip · 12.4 MB', 'A link to your download was emailed to buyer@example.com.', 'A link to the download was sent by email.', 'You can also download it later from your account.', 'Your download appears here once the payment is confirmed.', 'The file is yours once you have collected and paid for the parcel.', 'Preparing your download', 'This download is no longer available.', 'Too many tries. Try again in 42 seconds.', 'The download did not start. Try again.'],
	ja: ['guide.zip · 12.4 MB をダウンロード', 'ダウンロード用のリンクを buyer@example.com にメールでお送りしました。', 'ダウンロード用のリンクはメールでお送りしました。', '後でアカウントからもダウンロードできます。', 'お支払いが確認されると、ここからダウンロードできます。', '荷物を受け取ってお支払いいただくと、ファイルをご利用いただけます。', 'ダウンロードを準備しています', 'このダウンロードはご利用いただけなくなりました。', '操作が多すぎます。42 秒後にもう一度お試しください。', 'ダウンロードを開始できませんでした。もう一度お試しください。'],
	'zh-Hant-TW': ['下載 guide.zip · 12.4 MB', '下載連結已寄到 buyer@example.com\u3002', '下載連結已用電子郵件寄出。', '之後也可以到帳戶下載。', '付款確認後，可以在這裡下載。', '包裹取貨付款後，就能取得檔案。', '準備下載中', '這個下載已無法使用。', '嘗試太頻繁，請等 42 秒再試一次。', '下載沒有開始，請再試一次。'],
	'zh-Hans': ['下载 guide.zip · 12.4 MB', '下载链接已发到 buyer@example.com\u3002', '下载链接已通过电子邮件发出。', '之后也可以到账户下载。', '付款确认后，可以在这里下载。', '包裹取货付款后，即可获得文件。', '正在准备下载', '这个下载已无法使用。', '尝试太频繁，请等 42 秒再试一次。', '下载没有开始，请再试一次。'],
	ko: ['guide.zip · 12.4 MB 다운로드', '다운로드 링크를 buyer@example.com 주소로 보내 드렸습니다.', '다운로드 링크를 이메일로 보내 드렸습니다.', '나중에 계정에서도 다운로드할 수 있습니다.', '결제가 확인되면 여기에서 다운로드할 수 있습니다.', '택배를 받고 결제하시면 파일을 이용할 수 있습니다.', '다운로드를 준비하고 있습니다', '이 다운로드는 더 이상 이용할 수 없습니다.', '시도가 너무 많습니다. 42초 후에 다시 시도해 주세요.', '다운로드가 시작되지 않았습니다. 다시 시도해 주세요.']
};
const button = (label, i = 0) => `<p><button type="button" class="st-runtime-action" data-dc-download="${i}">${label}</button></p>`;
const note = (text) => `<p class="st-note">${text}</p>`;
const STATUS = '<p class="st-note" role="status" data-dc-download-status></p>';
const ACCOUNT = /<a class="st-runtime-action" href="\/account">[^<]*<\/a>/g;

async function view(lang, name, extra, account = true) {
	const [outcome, at] = VIEWS[name];
	const r = await run(await page(renderCompletion, { lang, query: at.query, account }), [{ ...outcome, ...extra }], { session: at.session });
	return r;
}

test('without the sold-file fields every view is what the renderer drew before them', async () => {
	assert.deepEqual(await all(renderCompletion), before);
});

for (const lang of LANGS) {
	const [label, mailed, elsewhere, later, pending, collect] = TEXTS[lang];
	test(`${lang}: a paid view starts with the download, names the delivery address and the account`, async () => {
		for (const name of PAID) {
			const plain = (await view(lang, name, {})).root.innerHTML;
			const body = (await view(lang, name, OWNER)).root.innerHTML;
			const link = (before[`${lang}, account, paid summary`].body.match(ACCOUNT) || [])[0];
			const block = button(label) + STATUS + note(mailed) + note(later + ' ' + link);
			assert.ok(body.startsWith(block), `${name}: ${body}`);
			assert.equal(body.match(ACCOUNT).length, 1, `${name}: one account link`);
			// The rest is the view as it was, less the account link the block now carries.
			const rest = plain.replace('<p>' + link + '</p>', '').replace(' ' + link, '');
			assert.equal(body.slice(block.length), rest, name);
		}
	});

	test(`${lang}: another browser reads that the download was mailed, without an address`, async () => {
		for (const name of PAID) {
			const plain = (await view(lang, name, {})).root.innerHTML;
			const body = (await view(lang, name, { delivery_mail: true })).root.innerHTML;
			assert.equal(body, note(elsewhere) + plain, name);
		}
	});

	test(`${lang}: before payment is confirmed the download is said to appear here, through the last poll`, async () => {
		const r = await view(lang, 'pending', { downloads_pending: true });
		assert.ok(r.root.innerHTML.includes(`<p>${pending}</p>`), r.root.innerHTML);
		assert.equal(r.timers.length, 1);
		while (r.timers.length) await r.tick();
		assert.equal(r.asked.length, 40);
		assert.ok(r.root.innerHTML.includes(`<p>${pending}</p>`), r.root.innerHTML);
	});

	test(`${lang}: cash on delivery says the file comes after collection and payment`, async () => {
		for (const name of COD) {
			const body = (await view(lang, name, { downloads_pending: true })).root.innerHTML;
			assert.ok(body.includes(note(collect)), `${name}: ${body}`);
		}
	});
}

test('an order with no mail due says nothing about one, and a page with no account page has no link', async () => {
	const body = (await view('en', 'paid summary', { order_id: 'order-1', downloads: [FILE] }, false)).root.innerHTML;
	assert.ok(body.startsWith(button(TEXTS.en[0]) + STATUS + note(TEXTS.en[3]) + '<ul'), body);
	assert.doesNotMatch(body, /emailed to buyer|sent by email|href="\/account"/);
});

test('refunded, canceled, unknown and pending answers offer no download', async () => {
	for (const name of ['refunded', 'pending', 'canceled', 'unknown', ...COD]) {
		const body = (await view('en', name, OWNER)).root.innerHTML;
		assert.doesNotMatch(body, /data-dc-download|sent by email|emailed to buyer/, name);
	}
});

test('file names and the address are text, and each file has its button', async () => {
	const downloads = [{ ...FILE, file_name: '<img src=x onerror=a()>{file}$&.zip', size: 999 }, { ...FILE, product_id: 'p2', file_name: 'b.pdf', size: 2_000_000_000 }];
	const body = (await view('en', 'paid summary', { order_id: 'order-1', downloads, delivery_mail_to: '<b>@example.com' })).root.innerHTML;
	assert.ok(body.startsWith(button('Download &lt;img src=x onerror=a()&gt;{file}$&amp;.zip · 999 B') + button('Download b.pdf · 2 GB', 1)), body);
	assert.ok(body.includes('&lt;b&gt;@example.com'), body);
	assert.doesNotMatch(body, /<img|<b>/);
});

test('a download that arrives on a later poll is offered and can be pressed', async () => {
	const posted = [];
	const html = await page(renderCompletion);
	const r = await run(html, [{ state: 'pending', downloads_pending: true }, { state: 'paid', ...OWNER }], { post: async (url, init) => (posted.push([url, init]), { ok: true, status: 200, json: async () => ({ url: '/api/my/downloads/t1' }) }) });
	assert.equal(r.root.onclick, undefined);
	await r.tick();
	assert.ok(r.root.innerHTML.startsWith(button(TEXTS.en[0])), r.root.innerHTML);
	await press(r).done;
	assert.equal(posted.length, 1);
});

function press(r, index = '0') {
	const attrs = { 'data-dc-download': index };
	const el = { disabled: false, textContent: 'label', attrs, getAttribute: (k) => attrs[k], setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; }, closest: () => el };
	return { el, done: r.root.onclick({ target: el }) };
}
const answering = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });

test('a press posts the order and product, shows it is busy, and goes to the one-time address', async () => {
	let release;
	const posted = [];
	const r = await run(await page(renderCompletion), [{ state: 'paid', ...OWNER }], { post: (url, init) => (posted.push([url, init]), new Promise((done) => { release = done; })) });
	const { el, done } = press(r);
	assert.equal(el.disabled, true);
	assert.equal(el.attrs['aria-busy'], 'true');
	assert.equal(el.textContent, TEXTS.en[6]);
	await r.root.onclick({ target: el });
	assert.equal(posted.length, 1, 'a second press while busy asks nothing');
	release({ ok: true, status: 200, json: async () => ({ url: '/api/my/downloads/t1', expires_at: '2027-01-01T00:00:00Z' }) });
	await done;
	const [url, init] = posted[0];
	assert.equal(url, '/api/my/downloads');
	assert.equal(init.method, 'POST');
	assert.equal(init.credentials, 'same-origin');
	assert.equal(init.headers['content-type'], 'application/json');
	assert.deepEqual(JSON.parse(init.body), { order_id: 'order-1', product_id: 'p1' });
	assert.deepEqual(r.went, ['/api/my/downloads/t1']);
	assert.deepEqual([el.disabled, el.textContent, el.attrs['aria-busy'], r.status.textContent], [false, 'label', undefined, '']);
});

for (const lang of LANGS) {
	test(`${lang}: a press that gets no link says why`, async () => {
		const [, , , , , , busy, ended, tooSoon, failed] = TEXTS[lang];
		assert.ok(busy);
		const cases = [
			[answering(409, { error: 'download_ended' }), ended, true],
			[answering(429, { error: 'too_soon', retry_after_seconds: 41.2 }), tooSoon, false],
			[answering(404, { error: 'not_found' }), failed, false],
			[answering(503, { error: 'storage_unavailable' }), failed, false],
			[answering(200, { url: 'https://elsewhere.example/x' }), failed, false],
			[async () => { throw new Error('offline'); }, failed, false]
		];
		for (const [post, text, disabled] of cases) {
			const r = await run(await page(renderCompletion, { lang }), [{ state: 'paid', ...OWNER }], { post });
			const { el, done } = press(r);
			await done;
			assert.equal(r.status.textContent, text);
			assert.equal(r.status.attrs['data-ejecta-status-tone'], 'error');
			assert.equal(el.disabled, disabled, text);
			assert.equal(el.textContent, 'label');
			assert.deepEqual(r.went, []);
		}
	});
}

test('the outcome read asks for the sold-file fields', async () => {
	for (const [query, session] of [['', {}], [RETURN, TAB]]) {
		const r = await run(await page(renderCompletion, { query }), [{ state: 'paid' }], { session });
		assert.equal(new URL(r.asked[0], 'https://shop.example').searchParams.get('downloads'), '1');
	}
});
