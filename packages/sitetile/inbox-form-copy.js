// The `action=inbox` form's copy table (+ the default page language), ONE source.
//
// Lives at the top level of packages/sitetile so site-core.js can import it from its own directory
// (the reef vendor closure copies site-core's siblings); astro/src/packages/lingo/locale.mjs
// re-exports from here, so Form.astro and every existing importer keep their path. reef#1933.

/**
 * The language a page declares when its site does not say.
 *
 * 🩸 measured on a live site: `/` said zh-Hant and `/blog/`, every post and the 404 all
 * said en-US — one site, one build, two languages, because SiteLayout and PageView defaulted to
 * 'zh-Hant' while BlogIndexView, ArchiveView, PostView, search, preview and 404.astro defaulted to
 * 'en-US'. Nobody chose that; it is nine copies of a literal that drifted apart. A screen reader
 * switches voice halfway through the site and a search engine files the blog as English.
 *
 * It surfaced as "the 404 page is in English", which is the one page a visitor happens to notice —
 * and reads like a translation gap. It is not: Lingo renders that page perfectly. It
 * was a fallback disagreeing with a fallback.
 *
 * So: ONE default, named, imported. Aligned to the shell's value, which already governs the home
 * page, so no site changes what it says on the page people actually land on.
 */
export const DEFAULT_LANG = 'zh-Hant';

/**
 * Copy for the `form` coral's `action=inbox` path — required-field validation and the
 * "what happens next" success line (2026-09-03 cold-read findings #9/#10), plus the post-submit
 * feedback states (submitting / success card / inline retry error — owner ruling 2026-09-03,
 * "the standard pattern"): a same-size paragraph under a form that STAYS is too weak a signal,
 * measured as visitors resubmitting because nothing told them it had already worked.
 *
 * Deliberately its OWN small table, not folded into `LINGO_UI`/`_canon`: those recognise exactly
 * Lingo's four SITE locales (en-US/ja-JP/zh-TW/ko-KR — zh-Hant, never a genuine Simplified
 * variant), because every other consumer of them — the locale picker, hreflang, the suggestion
 * banner — enumerates that fixed set. This is a DIFFERENT question ("what script is the page's
 * own `lang` written in"), asked of the site's raw `lang:` frontmatter rather than a Lingo data
 * code, and it distinguishes Simplified (zh-Hans/zh-CN) from Traditional — which finding #15's
 * `square-shop` fix needs too. Widening `_canon` itself to a 5th locale would be a bigger, riskier
 * change than either fix calls for.
 *
 * `errorNetwork` vs `errorServer`: the AJAX enhancement in Form.astro can tell "the fetch itself
 * never completed" (offline, DNS, timeout — a `fetch()` rejection) from "the request reached the
 * forwarder and it said no" (any non-`sent` `?inbox=` outcome) — two different things a visitor
 * can act on differently (check your connection vs. just try again), so two different sentences.
 *
 * `errorNotClaimed` (reef#2204): the forwarder's `not_claimed` outcome — the OWNER never pressed
 * "claim Inbox", so every submit to this site fails until they do. Not transient, and nothing the
 * visitor can fix, so this sentence states the fact and asks for nothing: no "try again" in any
 * locale (the copy test enforces it). Explanation-class copy, no promise. Measured 2026-10-19 on
 * one live Site: the generic retry sentence sent an agent hunting a platform bug for a whole session.
 *
 * `errorInboxStorageFull` (reef#2357): the inbox cannot store new messages. State only,
 * with no retry instruction or promise of when capacity will return.
 *
 * `errorTooLong` / `errorRateLimited`: the forwarder's `too_long` and `rate_limited` refusals. A retry of
 * the same text cannot succeed for the first, and neither promises a duration (the limiter has more
 * than one bucket).
 *
 * `sentWithEmail` vs `sentWithEmailGeneric`: build time cannot know what a visitor will TYPE, only
 * whether the `{email}` field is guaranteed filled (`required`) — so the server-rendered fallback
 * (what a no-JS visitor sees after the real POST/303 round trip) uses the generic phrasing. The
 * AJAX enhancement captures the actual typed address from `FormData` at submit time and has
 * something build time never could, so it fills `sentWithEmail`'s `{email}` placeholder with it —
 * the visitor sees the address their reply goes to.
 * The sentence is neutral on purpose: the endpoint answers acknowledgement 'stored' only, and the visitor ack
 * is bounded per address and may be refused, so no sentence here may claim a confirmation mail was sent. `{email}` is a literal token this
 * table defines and Form.astro's inline script substitutes; it is not printf/template-string syntax.
 *
 * `sendAnother` (2026-09-04, a customer's production report): the success card's own escape hatch —
 * without it, a reload / back button / shared URL kept showing 「送信しました」 with the form gone
 * and nothing on the card to press. It labels a plain `<a>` back to the form's own clean path
 * (works with zero JS); the AJAX enhancement intercepts the same click to reset and re-show the
 * form in place instead of navigating.
 */
const EN = {
  fieldRequired: 'This field is required.',
  sentWithEmail: "Your message was received. The reply will go to {email}.",
  sentWithEmailGeneric: "Your message was received. The reply will go to the address you entered.",
  sentNoEmail: "Leave an email if you'd like a reply.",
  submitting: 'Sending…',
  successHeading: 'Sent',
  backHome: 'Back to homepage',
  errorNetwork: 'Your connection seems to be having trouble — check it and try again.',
  errorServer: "Couldn't send that — please try again.",
  errorNotClaimed: "This site isn't taking messages right now.",
  errorInboxStorageFull: "This site's inbox is full and can't take new messages right now.",
  errorTooLong: 'That message is too long — please shorten it and send again.',
  errorRateLimited: 'Too many messages were sent just now — please wait a moment and try again.',
  sendAnother: 'Send another',
};

// One row per locale the platform ships — the nine of cardtile's SANDBOX_LOCALES, the same nine the
// inbox-bubble coral carries (tile#318). inbox-form-locales.test.mjs asks that list, not this one.
const INBOX_FORM_LOCALE = {
  ja: {
    fieldRequired: 'この項目は必須です。',
    sentWithEmail: 'メッセージを受け付けました。返信は {email} に届きます。',
    sentWithEmailGeneric: 'メッセージを受け付けました。返信はご入力のメールアドレスに届きます。',
    sentNoEmail: '返信をご希望の場合はメールアドレスをご記入ください。',
    submitting: '送信中…',
    successHeading: '送信しました',
    backHome: 'ホームに戻る',
    errorNetwork: 'ネット接続が不安定なようです。確認してもう一度お試しください。',
    errorServer: '送信できませんでした。もう一度お試しください。',
    errorNotClaimed: 'このサイトは現在メッセージを受け付けていません。',
    errorInboxStorageFull: 'このサイトの受信箱はいっぱいで、現在新しいメッセージを受け取れません。',
    errorTooLong: 'メッセージが長すぎます。短くしてからもう一度送信してください。',
    errorRateLimited: '送信が多すぎます。しばらく待ってからもう一度お試しください。',
    sendAnother: 'もう一度送る',
  },
  'zh-tw': {
    fieldRequired: '這是必填欄位。',
    sentWithEmail: '訊息已收到。回覆會寄到 {email}。',
    sentWithEmailGeneric: '訊息已收到。回覆會寄到你填的信箱。',
    sentNoEmail: '如需回覆，請留下 email。',
    submitting: '送出中…',
    successHeading: '已送出',
    backHome: '回首頁',
    errorNetwork: '網路連線好像不穩，請檢查後再試一次。',
    errorServer: '暫時無法送出，請再試一次。',
    errorNotClaimed: '這個網站目前沒有開放留言。',
    errorInboxStorageFull: '這個網站的收件匣已滿，目前無法接收新訊息。',
    errorTooLong: '訊息太長了，請縮短後再送出。',
    errorRateLimited: '送出太頻繁了，請稍候再試。',
    sendAnother: '再送一則',
  },
  'zh-cn': {
    fieldRequired: '这是必填字段。',
    sentWithEmail: '消息已收到。回复会发送到 {email}。',
    sentWithEmailGeneric: '消息已收到。回复会发送到你填写的邮箱。',
    sentNoEmail: '如需回复，请留下 email。',
    submitting: '发送中…',
    successHeading: '已发送',
    backHome: '返回首页',
    errorNetwork: '网络连接好像不稳定，请检查后再试一次。',
    errorServer: '暂时无法发送，请再试一次。',
    errorNotClaimed: '这个网站目前没有开放留言。',
    errorInboxStorageFull: '这个网站的收件箱已满，目前无法接收新消息。',
    errorTooLong: '消息太长了，请缩短后再发送。',
    errorRateLimited: '发送太频繁了，请稍后再试。',
    sendAnother: '再发一条',
  },
  ko: {
    fieldRequired: '필수 입력 항목입니다.',
    sentWithEmail: '메시지를 받았습니다. 답변은 {email}(으)로 전달됩니다.',
    sentWithEmailGeneric: '메시지를 받았습니다. 답변은 입력하신 메일 주소로 전달됩니다.',
    sentNoEmail: '답변을 받고 싶다면 이메일을 남겨 주세요.',
    submitting: '전송 중…',
    successHeading: '전송 완료',
    backHome: '홈으로 돌아가기',
    errorNetwork: '네트워크 연결이 불안정한 것 같습니다. 확인 후 다시 시도해 주세요.',
    errorServer: '전송하지 못했습니다. 다시 시도해 주세요.',
    errorNotClaimed: '이 사이트는 현재 메시지를 받지 않고 있습니다.',
    errorInboxStorageFull: '이 사이트의 받은편지함이 가득 차서 현재 새 메시지를 받을 수 없습니다.',
    errorTooLong: '메시지가 너무 깁니다. 줄여서 다시 보내 주세요.',
    errorRateLimited: '너무 자주 보냈습니다. 잠시 후 다시 시도해 주세요.',
    sendAnother: '다시 보내기',
  },
  en: EN,
  de: {
    fieldRequired: 'Dieses Feld ist erforderlich.',
    sentWithEmail: 'Ihre Nachricht ist eingegangen. Die Antwort geht an {email}.',
    sentWithEmailGeneric: 'Ihre Nachricht ist eingegangen. Die Antwort geht an die eingegebene Adresse.',
    sentNoEmail: 'Geben Sie eine E-Mail-Adresse an, wenn Sie eine Antwort wünschen.',
    submitting: 'Wird gesendet…',
    successHeading: 'Gesendet',
    backHome: 'Zurück zur Startseite',
    errorNetwork: 'Ihre Verbindung scheint gestört zu sein – bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
    errorServer: 'Konnte nicht gesendet werden – bitte versuchen Sie es erneut.',
    errorNotClaimed: 'Diese Website nimmt derzeit keine Nachrichten entgegen.',
    errorInboxStorageFull: 'Das Postfach dieser Website ist voll und kann derzeit keine neuen Nachrichten annehmen.',
    errorTooLong: 'Diese Nachricht ist zu lang – bitte kürzen Sie sie und senden Sie sie erneut.',
    errorRateLimited: 'Gerade wurden zu viele Nachrichten gesendet – bitte warten Sie einen Moment und versuchen Sie es erneut.',
    sendAnother: 'Weitere Nachricht senden',
  },
  fr: {
    fieldRequired: 'Ce champ est obligatoire.',
    sentWithEmail: 'Votre message a bien été reçu. La réponse sera envoyée à {email}.',
    sentWithEmailGeneric: 'Votre message a bien été reçu. La réponse sera envoyée à l’adresse indiquée.',
    sentNoEmail: 'Indiquez une adresse e-mail si vous souhaitez une réponse.',
    submitting: 'Envoi en cours…',
    successHeading: 'Envoyé',
    backHome: 'Retour à l’accueil',
    errorNetwork: 'Votre connexion semble poser problème — vérifiez-la et réessayez.',
    errorServer: 'Impossible d’envoyer le message — veuillez réessayer.',
    errorNotClaimed: 'Ce site n’accepte pas de messages pour le moment.',
    errorInboxStorageFull: 'La boîte de réception de ce site est pleine et ne peut pas recevoir de nouveaux messages pour le moment.',
    errorTooLong: 'Ce message est trop long — veuillez le raccourcir et le renvoyer.',
    errorRateLimited: 'Trop de messages ont été envoyés — veuillez patienter un instant et réessayer.',
    sendAnother: 'Envoyer un autre message',
  },
  es: {
    fieldRequired: 'Este campo es obligatorio.',
    sentWithEmail: 'Tu mensaje se ha recibido. La respuesta se enviará a {email}.',
    sentWithEmailGeneric: 'Tu mensaje se ha recibido. La respuesta se enviará a la dirección indicada.',
    sentNoEmail: 'Deja un correo electrónico si quieres recibir una respuesta.',
    submitting: 'Enviando…',
    successHeading: 'Enviado',
    backHome: 'Volver al inicio',
    errorNetwork: 'Tu conexión parece tener problemas — revísala y vuelve a intentarlo.',
    errorServer: 'No se ha podido enviar — inténtalo de nuevo.',
    errorNotClaimed: 'Este sitio no acepta mensajes en este momento.',
    errorInboxStorageFull: 'El buzón de este sitio está lleno y no puede recibir mensajes nuevos en este momento.',
    errorTooLong: 'El mensaje es demasiado largo — acórtalo y vuelve a enviarlo.',
    errorRateLimited: 'Se han enviado demasiados mensajes — espera un momento y vuelve a intentarlo.',
    sendAnother: 'Enviar otro mensaje',
  },
  'pt-br': {
    fieldRequired: 'Este campo é obrigatório.',
    sentWithEmail: 'Sua mensagem foi recebida. A resposta será enviada para {email}.',
    sentWithEmailGeneric: 'Sua mensagem foi recebida. A resposta será enviada para o endereço informado.',
    sentNoEmail: 'Deixe um e-mail se quiser receber uma resposta.',
    submitting: 'Enviando…',
    successHeading: 'Enviado',
    backHome: 'Voltar ao início',
    errorNetwork: 'Sua conexão parece estar com problemas — verifique-a e tente novamente.',
    errorServer: 'Não foi possível enviar — tente novamente.',
    errorNotClaimed: 'Este site não está recebendo mensagens no momento.',
    errorInboxStorageFull: 'A caixa de entrada deste site está cheia e não pode receber novas mensagens no momento.',
    errorTooLong: 'Esta mensagem é muito longa — reduza o texto e envie novamente.',
    errorRateLimited: 'Muitas mensagens foram enviadas agora há pouco — aguarde um momento e tente novamente.',
    sendAnother: 'Enviar outra mensagem',
  },
};

/** The table's row keys, in table order. */
export const INBOX_FORM_LOCALES = Object.freeze(Object.keys(INBOX_FORM_LOCALE));

/**
 * A site's raw `lang:` (BCP-47-ish, whatever an author wrote) → one of the table's keys.
 * Same routing as the inbox-bubble coral's `resolveLocale`, so both corals pick one row per page:
 *   - `zh` with `hans` / `-cn` / `-sg` → `zh-cn`; any other `zh` → `zh-tw`
 *   - any `pt` tag (`pt`, `pt-BR`, `pt-PT`) → `pt-br`, the one Portuguese row
 *   - otherwise the primary subtag when it has a row (`ja`, `ko`, `de`, `fr`, `es`, `en`), else `en`
 */
export function inboxFormLocaleKey(lang) {
  const tag = String(lang || '').toLowerCase();
  const primary = tag.split('-')[0];
  if (primary === 'zh') return /hans|-cn\b|-sg\b/.test(tag) ? 'zh-cn' : 'zh-tw';
  if (primary === 'pt') return 'pt-br';
  return Object.hasOwn(INBOX_FORM_LOCALE, primary) ? primary : 'en';
}
export function inboxFormCopy(lang) {
  return INBOX_FORM_LOCALE[inboxFormLocaleKey(lang)];
}
