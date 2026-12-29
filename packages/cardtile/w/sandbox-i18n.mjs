// cardtile-w's sandbox — persona-by-locale copy, the starter card built from it, and the editor
// CHROME strings (buttons/menus/the cell-editor sheet) that are visible while using the sandbox.
//
// Locale set: feelreef's own NINE console locales — zh-TW, ja-JP, en-US, zh-Hans, ko-KR, de-DE,
// fr-FR, es-ES, pt-BR (owner ruling, 2026-09-05: the sandbox's i18n must match the console's, not
// stop at the four the card RENDERER itself speaks — card-render.mjs's `LABELS` is a separate,
// narrower table for rendered-card chrome like "Book now", and is untouched here). Keyed by a
// locale KEY, not always the bare primary subtag: Chinese needs two keys (`zh` = Traditional,
// `zh-Hans` = Simplified) because the primary subtag `zh` alone cannot tell them apart — see
// `resolveLocaleKey` below.
//
// The original four (en/zh/ja/ko) are copied verbatim from feelreef's own `messages/{en-us,zh-tw,
// ja-jp,ko-kr}.json` — `APPDASH_AVATAR_NAME`, `CARD_DEFAULT_BIO`, `CARD_DEFAULT_LINK_APPOINTMENT`,
// `CARD_TRY_TEXT_BODY`, `CARD_TRY_IMAGE_ALT`, `CARD_TRY_BANNER_STATUS`, `CARD_TRY_BANNER_TEXT`,
// `CARD_TRY_REAL_DOOR_CTA` — already-reviewed, already-neutral, already-translated content that had
// sat unused since commit 3fcfb09ff retired the route they were written for. The five added
// 2026-09-05 (zh-Hans/de/fr/es/pt) follow the SAME shape and the same neutral premise (a family
// doctor in a small town — never a real person) rather than inventing five new, uncoordinated ideas of
// who the persona is.

/**
 * name → persona → { lang, name, bio, linkLabel, textBody, imageAlt, bannerStatus, bannerText,
 * doorCta, reset, pageTitle, hostPageTitle }. `lang` is the BCP-47 tag written into the sandbox's `<html lang>`
 * and the starter card's own frontmatter `lang:` field.
 */
export const SANDBOX_LOCALES = {
  en: {
    lang: 'en-US',
    coachMark: 'Tap anything on the card to change it.',
    name: 'Sam',
    bio: 'Family doctor in a small town. I write about rest, worry, and the small things that help — appointments and notes below.',
    linkLabel: 'Book an appointment',
    textBody: 'Tap any tile to edit it — everything here is just a demo.',
    imageAlt: 'Sample image',
    bannerStatus: 'Trying Card — saved in this browser only',
    bannerText: "You're trying Card — Save keeps it in this browser only. Make it yours to put it online.",
    doorCta: 'Put it online',
    reset: 'Start over',
    pageTitle: 'Try Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'Next you\'ll sign in with your email (first time? your account is made along the way, no password). Everything you made comes with you.',
    doorContinue: 'Continue',
    doorBack: 'Keep editing',
  },
  zh: {
    lang: 'zh-TW',
    coachMark: '點卡片上的任何地方，就能修改它。',
    name: '小美',
    bio: '小鎮的家庭醫師。我撰寫關於休息、煩惱，以及對生活有所幫助的小事。下方為預約與筆記。',
    linkLabel: '預約',
    textBody: '點一下任何一張牌就能編輯。這裡的內容只是示範。',
    imageAlt: '示範圖片',
    bannerStatus: '試玩中：只存在這個瀏覽器',
    bannerText: '你正在試玩 Card。儲存只會留在這個瀏覽器，按下「放上線」才會上線。',
    doorCta: '放上線',
    reset: '重新開始',
    pageTitle: '試玩 Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: '接下來會請你用 email 登入（第一次會順便建好帳號，不用密碼）。你做的內容會跟著過去。',
    doorContinue: '繼續',
    doorBack: '再改一下',
  },
  ja: {
    lang: 'ja-JP',
    coachMark: 'カードのどこでもタップすると、変更できます。',
    name: 'ゆい',
    bio: '小さな町の家庭医です。休息や悩み、そして日々の助けになる小さなことについて綴っています。予約やノートは以下から。',
    linkLabel: '予約する',
    textBody: 'どのタイルもタップすれば編集できます。ここにあるのはすべてサンプルです。',
    imageAlt: 'サンプル画像',
    bannerStatus: 'お試し中 — このブラウザにだけ保存',
    bannerText: 'Card をお試し中です。保存はこのブラウザの中だけ。「これを本物にする」を押すと公開されます。',
    doorCta: 'これを本物にする',
    reset: 'はじめからやり直す',
    pageTitle: 'Cards を試す · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'このあとメールアドレスでログインします（はじめての方はアカウントも一緒に作られます。パスワードは不要）。このカードはそのまま持っていけます。',
    doorContinue: '続ける',
    doorBack: 'もう少し直す',
  },
  ko: {
    lang: 'ko-KR',
    coachMark: '카드의 아무 곳이나 눌러서 바꿔 보세요.',
    name: '지우',
    bio: '작은 마을의 가정의학과 전문의예요. 휴식과 걱정, 그리고 도움이 되는 소소한 것들에 관해 글을 써요 — 예약과 노트는 아래에서.',
    linkLabel: '예약하기',
    textBody: '아무 타일이나 눌러서 편집해 보세요. 여기 내용은 전부 예시예요.',
    imageAlt: '예시 이미지',
    bannerStatus: '체험 중 — 이 브라우저에만 저장돼요',
    bannerText: 'Card를 체험하는 중이에요. 저장하면 이 브라우저에만 남고, ‘이 카드를 진짜로 만들기’를 눌러야 공개돼요.',
    doorCta: '이 카드를 진짜로 만들기',
    reset: '처음부터 다시',
    pageTitle: 'Cards 체험 · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: '다음에는 이메일로 로그인해요（처음이라면 계정도 함께 만들어져요. 비밀번호는 없어요）. 이 카드는 그대로 가져갈 수 있어요.',
    doorContinue: '계속하기',
    doorBack: '조금 더 고치기',
  },
  // ── added 2026-09-05 (owner ruling: nine console locales, not four) ──────────────────────────
  'zh-Hans': {
    lang: 'zh-CN',
    coachMark: '点卡片上的任何地方，就能修改它。',
    name: '小美',
    bio: '在小镇执业的家庭医生。我写一些关于休息、烦恼，以及生活里有帮助的小事。预约与笔记见下方。',
    linkLabel: '预约',
    textBody: '点一下任意一张牌即可编辑。这里的内容只是示范。',
    imageAlt: '示例图片',
    bannerStatus: '试玩中：只保存在这个浏览器',
    bannerText: '你正在试玩 Card。保存只会留在这个浏览器，按下“把这张卡片变成真的”才会上线。',
    doorCta: '把这张卡片变成真的',
    reset: '重新开始',
    pageTitle: '试玩 Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: '接下来会请你用 email 登录（第一次会顺便建好账号，不用密码）。这张卡片会跟着你过去。',
    doorContinue: '继续',
    doorBack: '再改一下',
  },
  de: {
    lang: 'de-DE',
    coachMark: 'Tippen Sie auf etwas auf der Karte, um es zu ändern.',
    name: 'Lea',
    bio: 'Hausärztin in einer Kleinstadt. Ich schreibe über Erholung, Sorgen und die kleinen Dinge, die helfen — Termine und Notizen unten.',
    linkLabel: 'Termin vereinbaren',
    textBody: 'Tippen Sie auf eine Kachel, um sie zu bearbeiten — alles hier ist nur eine Demo.',
    imageAlt: 'Beispielbild',
    bannerStatus: 'Zum Ausprobieren — nur in diesem Browser gespeichert',
    bannerText: 'Sie probieren Card gerade aus — Speichern behält sie nur in diesem Browser. Machen Sie die Karte zu Ihrer, um sie online zu stellen.',
    doorCta: 'Diese Karte echt machen',
    reset: 'Von vorn beginnen',
    pageTitle: 'Cards ausprobieren · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'Als Nächstes melden Sie sich mit Ihrer E-Mail-Adresse an (beim ersten Mal wird Ihr Konto gleich mit angelegt, ohne Passwort). Diese Karte kommt mit.',
    doorContinue: 'Weiter',
    doorBack: 'Weiter bearbeiten',
  },
  fr: {
    lang: 'fr-FR',
    coachMark: 'Touchez n’importe quel élément de la carte pour le modifier.',
    name: 'Camille',
    bio: 'Médecin de famille dans une petite ville. J’écris sur le repos, les soucis et les petites choses qui aident — rendez-vous et notes ci-dessous.',
    linkLabel: 'Prendre rendez-vous',
    textBody: 'Touchez une tuile pour la modifier — tout ceci n’est qu’une démonstration.',
    imageAlt: 'Image d’exemple',
    bannerStatus: 'Essai — enregistré dans ce navigateur seulement',
    bannerText: 'Vous essayez Card — Enregistrer la garde dans ce navigateur seulement. Faites-en la vôtre pour la mettre en ligne.',
    doorCta: 'Rendre cette carte réelle',
    reset: 'Recommencer',
    pageTitle: 'Essayer Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'Ensuite, vous vous connecterez avec votre e-mail (la première fois, votre compte est créé au passage, sans mot de passe). Cette carte vous suit.',
    doorContinue: 'Continuer',
    doorBack: 'Continuer à modifier',
  },
  es: {
    lang: 'es-ES',
    coachMark: 'Toca cualquier parte de la tarjeta para cambiarla.',
    name: 'Sofía',
    bio: 'Médica de familia en un pueblo pequeño. Escribo sobre el descanso, las preocupaciones y las pequeñas cosas que ayudan — citas y notas abajo.',
    linkLabel: 'Reservar una cita',
    textBody: 'Toca cualquier ficha para editarla — todo esto es solo una demostración.',
    imageAlt: 'Imagen de ejemplo',
    bannerStatus: 'De prueba — guardado solo en este navegador',
    bannerText: 'Estás probando Card: Guardar la deja solo en este navegador. Hazla tuya para ponerla en línea.',
    doorCta: 'Hacer real esta tarjeta',
    reset: 'Empezar de nuevo',
    pageTitle: 'Probar Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'A continuación iniciarás sesión con tu correo (la primera vez tu cuenta se crea por el camino, sin contraseña). Esta tarjeta se va contigo.',
    doorContinue: 'Continuar',
    doorBack: 'Seguir editando',
  },
  pt: {
    lang: 'pt-BR',
    coachMark: 'Toque em qualquer parte do cartão para alterá-la.',
    name: 'Beatriz',
    bio: 'Médica de família em uma cidade pequena. Escrevo sobre descanso, preocupações e as pequenas coisas que ajudam — consultas e notas abaixo.',
    linkLabel: 'Agendar uma consulta',
    textBody: 'Toque em qualquer peça para editá-la — tudo aqui é só uma demonstração.',
    imageAlt: 'Imagem de exemplo',
    bannerStatus: 'Experimentando — salvo só neste navegador',
    bannerText: 'Você está experimentando o Card — Salvar mantém tudo só neste navegador. Torne-o seu para colocá-lo no ar.',
    doorCta: 'Tornar este cartão real',
    reset: 'Começar de novo',
    pageTitle: 'Experimentar Cards · feelreef',
    hostPageTitle: 'Card · feelreef',
    doorNote: 'Em seguida você entra com o seu e-mail (na primeira vez a conta é criada junto, sem senha). Este cartão vai com você.',
    doorContinue: 'Continuar',
    doorBack: 'Continuar editando',
  },
};

/**
 * Every OTHER string in the editor's own chrome (index.html/editor.mjs) that a sandbox visitor's
 * DOCUMENT carries — the top bar's buttons, the mobile menu, the cell-editor sheet, its confirm/
 * alert dialogs, and (since 2026-09-05) the three panels the sandbox hides rather than removes:
 * the card-address field, the raw-markdown box, and the save-to-live sheet.
 *
 * 🔴 "Can read" was the wrong test and it left two buttons in Chinese for every visitor. The
 * sandbox hides #cardurl-block/#md-block and repurposes #publish into the door, so its save sheet
 * is unreachable — and unreachable is not gone. `#md-block` un-hides itself the moment somebody
 * taps Markdown mode, and every one of those literals sat in an en-US visitor's markup regardless.
 * The scope is now WHAT SHIPS, not what is currently on screen.
 *
 * NOT the per-cell-type field labels/hints (those come from ai-ops.mjs's shared
 * `CELL_TYPES` definition, which also drives the internal-only real editor and is out of this
 * file's scope — see REPORT/AGENTS notes). `zh` here is the EXACT text the file already hard-coded
 * before this table existed, so the real editor (which never sets a locale and always reads the
 * `zh` fallback baked into editor.mjs — see editor.mjs's own `T` default) renders byte-identical to
 * before.
 */
export const CHROME_STRINGS = {
  en: {
    menu: 'Menu',
    undo: 'Undo',
    openFile: 'Open .md',
    download: 'Download .md',
    addCellHeader: 'Add a tile',
    faceTabLabel: 'Card front',
    addDrawerButton: '+ Back side',
    addDrawerTitleAttr: 'Add a back side',
    addDrawerPrompt: 'Title of the back side (visitors will see this)',
    addDrawerPromptDefault: 'More',
    addDrawerDuplicateAlert: "There's already a back side with that name.",
    modalCloseAria: 'Close',
    modalRawSummary: 'Advanced',
    modalRawNote: 'The form changes only what it knows — anything else on this tile stays exactly as it is.',
    modalDelete: 'Delete this tile',
    modalSave: 'Done',
    deleteConfirm: 'Delete this tile?',
    selectDefaultOption: '(default)',
    unknownCellHint: 'This kind of tile has no form yet — you can only change its original settings.',
    unknownCellBodyLabel: 'Content',
    canvasTitle: 'Card',
    assetPick: 'Choose a picture',
    assetReplace: 'Replace',
    assetUrl: 'Picture address',
    assetFromFile: 'Upload',
    assetFromUrl: 'Address',
    assetTooBig: 'That picture is too big — try another, or make it smaller.',
    assetUnreadable: 'That file couldn\'t be read — try another one.',
    targetUrl: 'An address',
    targetDrawer: 'Back side: ',
    needAddress: 'Needs an address',
    needValue: 'Please fill this in',
    linkUnset: 'No address yet',
    imgUnset: '+ Add a picture',
    moveUp: 'Move up',
    moveDown: 'Move down',
    mdMode: 'Markdown',
    mdBack: 'Back to the card',
    mdBroken: 'Line {n} doesn\'t read as part of a card — nothing has been changed.',
    cardUrlHeader: 'Card address',
    cardUrlNote: 'The QR code points here, and a social link to this same domain becomes the hand-drawn house icon. It is not kept in the file — the address decides it when the card goes live.',
    mdHeader: 'markdown (exactly what gets saved)',
    mdNote: 'Change the text here and the card follows — both directions are the same one file.',
    pubTitle: 'Save it online',
    pubBackup: 'Save a .md copy to the downloads folder first',
    pubNote: 'Press this and it is exactly what’s online — there is no other step.',
    pubCancel: 'Cancel',
    pubSave: 'Save',
  },
  zh: {
    menu: '選單',
    undo: '復原',
    openFile: '開啟 .md',
    download: '下載 .md',
    addCellHeader: '加一張牌',
    faceTabLabel: '卡片正面',
    addDrawerButton: '＋背面',
    addDrawerTitleAttr: '新增背面',
    addDrawerPrompt: '背面的標題（訪客會看到）',
    addDrawerPromptDefault: '更多',
    addDrawerDuplicateAlert: '已經有同名的背面了。',
    modalCloseAria: '關閉',
    modalRawSummary: '進階',
    modalRawNote: '表單只改它認得的部分，這張牌上的其他東西原封不動留著。',
    modalDelete: '刪除這張牌',
    modalSave: '完成',
    deleteConfirm: '刪除這張牌？',
    selectDefaultOption: '（預設）',
    unknownCellHint: '這種牌還沒有表單，只能改它原本的設定。',
    unknownCellBodyLabel: '內容',
    canvasTitle: '卡片',
    assetPick: '選擇圖片',
    assetReplace: '換圖片',
    assetUrl: '圖片網址',
    assetFromFile: '上傳',
    assetFromUrl: '網址',
    assetTooBig: '圖片太大了，換別的或縮小再試。',
    assetUnreadable: '讀不到這個檔案，換一張試試。',
    targetUrl: '網址',
    targetDrawer: '背面：',
    needAddress: '要有網址',
    needValue: '這一欄要填',
    linkUnset: '還沒填網址',
    imgUnset: '＋ 加一張圖片',
    moveUp: '往上移',
    moveDown: '往下移',
    mdMode: 'Markdown',
    mdBack: '回到卡片',
    mdBroken: '第 {n} 行看不懂，卡片沒有改。',
    cardUrlHeader: '卡片網址',
    cardUrlNote: 'QR 碼指向這裡，社群列裡連到同一個網域的那個也會換成手繪的房子圖示。它不存在檔案裡 — 上線時由網址決定。',
    mdHeader: 'markdown（就是存起來的那份）',
    mdNote: '改這裡的文字，卡片會跟著變 — 兩個方向都是同一份檔案。',
    pubTitle: '存到線上',
    pubBackup: '先存一份 .md 到下載資料夾',
    pubNote: '按下去，線上就是這個樣子，沒有別的步驟。',
    pubCancel: '取消',
    pubSave: '存',
  },
  ja: {
    menu: 'メニュー',
    undo: '元に戻す',
    openFile: '.md を開く',
    download: '.md をダウンロード',
    addCellHeader: 'タイルを追加',
    faceTabLabel: 'カードの表面',
    addDrawerButton: '＋裏面',
    addDrawerTitleAttr: '裏面を追加',
    addDrawerPrompt: '裏面のタイトル（訪問者に表示されます）',
    addDrawerPromptDefault: 'もっと見る',
    addDrawerDuplicateAlert: '同じ名前の裏面がすでにあります。',
    modalCloseAria: '閉じる',
    modalRawSummary: '詳細設定',
    modalRawNote: 'フォームが変えるのは、わかる部分だけです — それ以外はそのまま残ります。',
    modalDelete: 'このタイルを削除',
    modalSave: '完了',
    deleteConfirm: 'このタイルを削除しますか？',
    selectDefaultOption: '（デフォルト）',
    unknownCellHint: 'この種類のタイルにはまだフォームがありません。元の設定だけ変更できます。',
    unknownCellBodyLabel: '内容',
    canvasTitle: 'カード',
    assetPick: '画像を選ぶ',
    assetReplace: '差し替える',
    assetUrl: '画像の URL',
    assetFromFile: 'アップロード',
    assetFromUrl: 'URL',
    assetTooBig: 'この画像は大きすぎます。別のものにするか、小さくしてお試しください。',
    assetUnreadable: 'このファイルは読み込めませんでした。別のものでお試しください。',
    targetUrl: 'URL',
    targetDrawer: '裏面：',
    needAddress: 'URL が必要です',
    needValue: 'この欄は必須です',
    linkUnset: 'URL がまだです',
    imgUnset: '＋ 画像を追加',
    moveUp: '上へ',
    moveDown: '下へ',
    mdMode: 'Markdown',
    mdBack: 'カードに戻る',
    mdBroken: '{n} 行目がカードの一部として読み取れません。カードは変更していません。',
    cardUrlHeader: 'カードの URL',
    cardUrlNote: 'QR コードはここを指します。同じドメインへのソーシャルリンクは、手描きの家のアイコンに変わります。ファイルには保存されません — 公開するときに URL が決めます。',
    mdHeader: 'markdown（保存されるのはこれです）',
    mdNote: 'ここの文字を変えるとカードも変わります — どちらの向きも同じ一つのファイルです。',
    pubTitle: 'オンラインに保存',
    pubBackup: '先に .md をダウンロードフォルダへ保存する',
    pubNote: '押した時点で、それがオンラインの姿です。ほかの手順はありません。',
    pubCancel: 'キャンセル',
    pubSave: '保存',
  },
  ko: {
    menu: '메뉴',
    undo: '실행 취소',
    openFile: '.md 열기',
    download: '.md 다운로드',
    addCellHeader: '타일 추가',
    faceTabLabel: '카드 앞면',
    addDrawerButton: '＋뒷면',
    addDrawerTitleAttr: '뒷면 추가',
    addDrawerPrompt: '뒷면 제목（방문자에게 보여요）',
    addDrawerPromptDefault: '더 보기',
    addDrawerDuplicateAlert: '같은 이름의 뒷면이 이미 있어요.',
    modalCloseAria: '닫기',
    modalRawSummary: '고급',
    modalRawNote: '이 양식은 아는 부분만 바꿔요 — 나머지는 그대로 남아요.',
    modalDelete: '이 타일 삭제',
    modalSave: '완료',
    deleteConfirm: '이 타일을 삭제할까요?',
    selectDefaultOption: '（기본값）',
    unknownCellHint: '이 종류의 타일은 아직 양식이 없어요. 원래 설정만 바꿀 수 있어요.',
    unknownCellBodyLabel: '내용',
    canvasTitle: '카드',
    assetPick: '사진 선택',
    assetReplace: '바꾸기',
    assetUrl: '사진 주소',
    assetFromFile: '업로드',
    assetFromUrl: '주소',
    assetTooBig: '이 사진은 너무 커요. 다른 사진을 고르거나 크기를 줄여 주세요.',
    assetUnreadable: '이 파일을 읽을 수 없어요. 다른 파일로 해 보세요.',
    targetUrl: '주소',
    targetDrawer: '뒷면: ',
    needAddress: '주소가 필요해요',
    needValue: '이 칸은 채워 주세요',
    linkUnset: '주소가 아직 없어요',
    imgUnset: '＋ 사진 추가',
    moveUp: '위로',
    moveDown: '아래로',
    mdMode: 'Markdown',
    mdBack: '카드로 돌아가기',
    mdBroken: '{n}번째 줄을 카드의 일부로 읽을 수 없어요. 아무것도 바뀌지 않았어요.',
    cardUrlHeader: '카드 주소',
    cardUrlNote: 'QR 코드는 여기를 가리켜요. 같은 도메인으로 가는 소셜 링크는 손으로 그린 집 아이콘으로 바뀌고요. 파일에는 저장되지 않아요 — 공개할 때 주소가 정해요.',
    mdHeader: 'markdown（저장되는 건 이거예요）',
    mdNote: '여기 글을 고치면 카드도 따라 바뀌어요 — 어느 쪽이든 같은 파일 하나예요.',
    pubTitle: '온라인에 저장',
    pubBackup: '먼저 .md 사본을 다운로드 폴더에 저장',
    pubNote: '누르는 순간 그게 온라인의 모습이에요. 다른 단계는 없어요.',
    pubCancel: '취소',
    pubSave: '저장',
  },
  'zh-Hans': {
    menu: '菜单',
    undo: '撤销',
    openFile: '打开 .md',
    download: '下载 .md',
    addCellHeader: '添加一张牌',
    faceTabLabel: '卡片正面',
    addDrawerButton: '＋背面',
    addDrawerTitleAttr: '新增背面',
    addDrawerPrompt: '背面的标题（访客会看到）',
    addDrawerPromptDefault: '更多',
    addDrawerDuplicateAlert: '已经有同名的背面了。',
    modalCloseAria: '关闭',
    modalRawSummary: '高级',
    modalRawNote: '表单只改它认得的部分，这张牌上的其他东西原样保留。',
    modalDelete: '删除这张牌',
    modalSave: '完成',
    deleteConfirm: '删除这张牌？',
    selectDefaultOption: '（默认）',
    unknownCellHint: '这种牌还没有表单，只能改它原本的设置。',
    unknownCellBodyLabel: '内容',
    canvasTitle: '卡片',
    assetPick: '选一张图片',
    assetReplace: '换一张',
    assetUrl: '图片网址',
    assetFromFile: '上传',
    assetFromUrl: '网址',
    assetTooBig: '这张太大了，换一张或缩小再试。',
    assetUnreadable: '读不到这个文件，换一张试试。',
    targetUrl: '网址',
    targetDrawer: '背面：',
    needAddress: '要有网址',
    needValue: '这一栏要填',
    linkUnset: '还没填网址',
    imgUnset: '＋ 加一张图片',
    moveUp: '往上移',
    moveDown: '往下移',
    mdMode: 'Markdown',
    mdBack: '回到卡片',
    mdBroken: '第 {n} 行看不懂，卡片没有改。',
    cardUrlHeader: '卡片网址',
    cardUrlNote: 'QR 码指向这里，社群列里连到同一个网域的那个也会换成手绘的房子图示。它不存在文件里 — 上线时由网址决定。',
    mdHeader: 'markdown（就是保存起来的那份）',
    mdNote: '改这里的文字，卡片会跟着变 — 两个方向都是同一份文件。',
    pubTitle: '保存到线上',
    pubBackup: '先保存一份 .md 到下载文件夹',
    pubNote: '按下去，线上就是这个样子，没有别的步骤。',
    pubCancel: '取消',
    pubSave: '保存',
  },
  de: {
    menu: 'Menü',
    undo: 'Rückgängig',
    openFile: '.md öffnen',
    download: '.md herunterladen',
    addCellHeader: 'Kachel hinzufügen',
    faceTabLabel: 'Kartenvorderseite',
    addDrawerButton: '+ Rückseite',
    addDrawerTitleAttr: 'Rückseite hinzufügen',
    addDrawerPrompt: 'Titel der Rückseite (für Besucher sichtbar)',
    addDrawerPromptDefault: 'Mehr',
    addDrawerDuplicateAlert: 'Es gibt bereits eine Rückseite mit diesem Namen.',
    modalCloseAria: 'Schließen',
    modalRawSummary: 'Erweitert',
    modalRawNote: 'Das Formular ändert nur, was es kennt — alles andere bleibt unverändert.',
    modalDelete: 'Diese Kachel löschen',
    modalSave: 'Fertig',
    deleteConfirm: 'Diese Kachel löschen?',
    selectDefaultOption: '(Standard)',
    unknownCellHint: 'Für diese Art von Kachel gibt es noch kein Formular — Sie können nur die ursprünglichen Einstellungen ändern.',
    unknownCellBodyLabel: 'Inhalt',
    canvasTitle: 'Karte',
    assetPick: 'Bild auswählen',
    assetReplace: 'Ersetzen',
    assetUrl: 'Bildadresse',
    assetFromFile: 'Hochladen',
    assetFromUrl: 'Adresse',
    assetTooBig: 'Dieses Bild ist zu groß — nehmen Sie ein anderes oder verkleinern Sie es.',
    assetUnreadable: 'Diese Datei ließ sich nicht lesen — versuchen Sie eine andere.',
    targetUrl: 'Eine Adresse',
    targetDrawer: 'Rückseite: ',
    needAddress: 'Braucht eine Adresse',
    needValue: 'Bitte ausfüllen',
    linkUnset: 'Noch keine Adresse',
    imgUnset: '+ Bild hinzufügen',
    moveUp: 'Nach oben',
    moveDown: 'Nach unten',
    mdMode: 'Markdown',
    mdBack: 'Zurück zur Karte',
    mdBroken: 'Zeile {n} lässt sich nicht als Teil einer Karte lesen — es wurde nichts geändert.',
    cardUrlHeader: 'Kartenadresse',
    cardUrlNote: 'Der QR-Code zeigt hierher, und ein Social-Link auf dieselbe Domain wird zum handgezeichneten Haus-Symbol. Es steht nicht in der Datei — die Adresse entscheidet das, wenn die Karte online geht.',
    mdHeader: 'markdown (genau das, was gespeichert wird)',
    mdNote: 'Ändern Sie hier den Text, und die Karte folgt — beide Richtungen sind dieselbe eine Datei.',
    pubTitle: 'Online speichern',
    pubBackup: 'Vorher eine .md-Kopie im Download-Ordner sichern',
    pubNote: 'Ein Druck darauf, und genau so steht sie online — ohne weiteren Schritt.',
    pubCancel: 'Abbrechen',
    pubSave: 'Speichern',
  },
  fr: {
    menu: 'Menu',
    undo: 'Annuler',
    openFile: 'Ouvrir un .md',
    download: 'Télécharger le .md',
    addCellHeader: 'Ajouter une tuile',
    faceTabLabel: 'Recto de la carte',
    addDrawerButton: '+ Verso',
    addDrawerTitleAttr: 'Ajouter un verso',
    addDrawerPrompt: 'Titre du verso (visible par les visiteurs)',
    addDrawerPromptDefault: 'Plus',
    addDrawerDuplicateAlert: 'Il existe déjà un verso portant ce nom.',
    modalCloseAria: 'Fermer',
    modalRawSummary: 'Avancé',
    modalRawNote: 'Le formulaire ne change que ce qu’il connaît — le reste ne bouge pas.',
    modalDelete: 'Supprimer cette tuile',
    modalSave: 'Terminé',
    deleteConfirm: 'Supprimer cette tuile ?',
    selectDefaultOption: '(par défaut)',
    unknownCellHint: 'Ce type de tuile n’a pas encore de formulaire — vous ne pouvez modifier que ses réglages d’origine.',
    unknownCellBodyLabel: 'Contenu',
    canvasTitle: 'Carte',
    assetPick: 'Choisir une image',
    assetReplace: 'Remplacer',
    assetUrl: 'Adresse de l’image',
    assetFromFile: 'Importer',
    assetFromUrl: 'Adresse',
    assetTooBig: 'Cette image est trop lourde — essayez-en une autre ou réduisez-la.',
    assetUnreadable: 'Ce fichier n’a pas pu être lu — essayez-en un autre.',
    targetUrl: 'Une adresse',
    targetDrawer: 'Verso : ',
    needAddress: 'Il faut une adresse',
    needValue: 'À remplir',
    linkUnset: 'Pas encore d’adresse',
    imgUnset: '+ Ajouter une image',
    moveUp: 'Monter',
    moveDown: 'Descendre',
    mdMode: 'Markdown',
    mdBack: 'Retour à la carte',
    mdBroken: 'La ligne {n} ne se lit pas comme une partie de carte — rien n’a été modifié.',
    cardUrlHeader: 'Adresse de la carte',
    cardUrlNote: 'Le QR code pointe ici, et un lien social vers ce même domaine devient l’icône de maison dessinée à la main. Ce n’est pas conservé dans le fichier — c’est l’adresse qui le décide à la mise en ligne.',
    mdHeader: 'markdown (exactement ce qui est enregistré)',
    mdNote: 'Modifiez le texte ici et la carte suit — les deux sens sont un seul et même fichier.',
    pubTitle: 'Enregistrer en ligne',
    pubBackup: 'Enregistrer d’abord une copie .md dans le dossier des téléchargements',
    pubNote: 'Appuyez, et c’est ce qui est en ligne — sans autre étape.',
    pubCancel: 'Annuler',
    pubSave: 'Enregistrer',
  },
  es: {
    menu: 'Menú',
    undo: 'Deshacer',
    openFile: 'Abrir un .md',
    download: 'Descargar .md',
    addCellHeader: 'Añadir una ficha',
    faceTabLabel: 'Frente de la tarjeta',
    addDrawerButton: '+ Reverso',
    addDrawerTitleAttr: 'Añadir un reverso',
    addDrawerPrompt: 'Título del reverso (lo verán los visitantes)',
    addDrawerPromptDefault: 'Más',
    addDrawerDuplicateAlert: 'Ya existe un reverso con ese nombre.',
    modalCloseAria: 'Cerrar',
    modalRawSummary: 'Avanzado',
    modalRawNote: 'El formulario solo cambia lo que conoce — todo lo demás se conserva tal cual.',
    modalDelete: 'Eliminar esta ficha',
    modalSave: 'Listo',
    deleteConfirm: '¿Eliminar esta ficha?',
    selectDefaultOption: '(predeterminado)',
    unknownCellHint: 'Este tipo de ficha todavía no tiene formulario: solo puedes cambiar sus ajustes originales.',
    unknownCellBodyLabel: 'Contenido',
    canvasTitle: 'Tarjeta',
    assetPick: 'Elegir una imagen',
    assetReplace: 'Cambiarla',
    assetUrl: 'Dirección de la imagen',
    assetFromFile: 'Subir',
    assetFromUrl: 'Dirección',
    assetTooBig: 'Esta imagen es demasiado grande: prueba con otra o redúcela.',
    assetUnreadable: 'No se pudo leer ese archivo: prueba con otro.',
    targetUrl: 'Una dirección',
    targetDrawer: 'Reverso: ',
    needAddress: 'Hace falta una dirección',
    needValue: 'Rellena este campo',
    linkUnset: 'Todavía sin dirección',
    imgUnset: '+ Añadir una imagen',
    moveUp: 'Subir',
    moveDown: 'Bajar',
    mdMode: 'Markdown',
    mdBack: 'Volver a la tarjeta',
    mdBroken: 'La línea {n} no se lee como parte de una tarjeta: no se ha cambiado nada.',
    cardUrlHeader: 'Dirección de la tarjeta',
    cardUrlNote: 'El código QR apunta aquí, y un enlace social a este mismo dominio se convierte en el icono de casa dibujado a mano. No se guarda en el archivo: lo decide la dirección cuando la tarjeta sale en línea.',
    mdHeader: 'markdown (exactamente lo que se guarda)',
    mdNote: 'Cambia el texto aquí y la tarjeta lo sigue: en ambos sentidos es el mismo archivo.',
    pubTitle: 'Guardar en línea',
    pubBackup: 'Guardar antes una copia .md en la carpeta de descargas',
    pubNote: 'Al pulsarlo, así queda en línea: no hay ningún paso más.',
    pubCancel: 'Cancelar',
    pubSave: 'Guardar',
  },
  pt: {
    menu: 'Menu',
    undo: 'Desfazer',
    openFile: 'Abrir .md',
    download: 'Baixar .md',
    addCellHeader: 'Adicionar uma peça',
    faceTabLabel: 'Frente do cartão',
    addDrawerButton: '+ Verso',
    addDrawerTitleAttr: 'Adicionar verso',
    addDrawerPrompt: 'Título do verso (os visitantes verão isso)',
    addDrawerPromptDefault: 'Mais',
    addDrawerDuplicateAlert: 'Já existe um verso com esse nome.',
    modalCloseAria: 'Fechar',
    modalRawSummary: 'Avançado',
    modalRawNote: 'O formulário só altera o que conhece — o resto permanece exatamente como está.',
    modalDelete: 'Excluir esta peça',
    modalSave: 'Concluído',
    deleteConfirm: 'Excluir esta peça?',
    selectDefaultOption: '(padrão)',
    unknownCellHint: 'Esse tipo de peça ainda não tem formulário — você só pode alterar os ajustes originais.',
    unknownCellBodyLabel: 'Conteúdo',
    canvasTitle: 'Cartão',
    assetPick: 'Escolher uma imagem',
    assetReplace: 'Trocar',
    assetUrl: 'Endereço da imagem',
    assetFromFile: 'Enviar',
    assetFromUrl: 'Endereço',
    assetTooBig: 'Esta imagem é grande demais — escolha outra ou reduza o tamanho.',
    assetUnreadable: 'Não deu para ler esse arquivo — tente outro.',
    targetUrl: 'Um endereço',
    targetDrawer: 'Verso: ',
    needAddress: 'Precisa de um endereço',
    needValue: 'Preencha este campo',
    linkUnset: 'Ainda sem endereço',
    imgUnset: '+ Adicionar uma imagem',
    moveUp: 'Subir',
    moveDown: 'Descer',
    mdMode: 'Markdown',
    mdBack: 'Voltar ao cartão',
    mdBroken: 'A linha {n} não se lê como parte de um cartão — nada foi alterado.',
    cardUrlHeader: 'Endereço do cartão',
    cardUrlNote: 'O QR code aponta para cá, e um link social para este mesmo domínio vira o ícone de casa desenhado à mão. Não fica guardado no arquivo — o endereço decide isso quando o cartão entra no ar.',
    mdHeader: 'markdown (exatamente o que é salvo)',
    mdNote: 'Altere o texto aqui e o cartão acompanha — os dois sentidos são o mesmo arquivo.',
    pubTitle: 'Salvar on-line',
    pubBackup: 'Salvar antes uma cópia .md na pasta de downloads',
    pubNote: 'Ao apertar, é assim que ele fica on-line — sem nenhuma outra etapa.',
    pubCancel: 'Cancelar',
    pubSave: 'Salvar',
  },
};

/** Every locale key both tables above must carry — the single list the tests check against. */
export const LOCALE_KEYS = Object.keys(SANDBOX_LOCALES);

/**
 * A single BCP-47 tag (already split off `Accept-Language`, or a bare `?lang=`/`?locale=` value) →
 * the locale KEY this editor knows, or `null` when nothing matches.
 *
 * Chinese needs its own disambiguation: the primary subtag `zh` is not enough to tell Traditional
 * from Simplified apart, so a full-tag check runs first — `hans`/`cn`/`sg` anywhere in the tag (script
 * or region subtag) means Simplified; anything else beginning `zh` (`zh-TW`, `zh-Hant`, `zh-HK`,
 * `zh-MO`, or bare `zh`) keeps meaning Traditional, matching this table's ORIGINAL single `zh` key
 * before Simplified existed — so a plain `zh` never silently switches meaning underneath existing
 * links/bookmarks.
 */
function resolveLocaleKey(tag) {
  const t = String(tag || '').trim().toLowerCase();
  if (!t) return null;
  const subtags = t.split(/[-_]/);
  const primary = subtags[0];
  if (primary === 'zh') {
    return (subtags.includes('hans') || subtags.includes('cn') || subtags.includes('sg')) ? 'zh-Hans' : 'zh';
  }
  return SANDBOX_LOCALES[primary] ? primary : null;
}

/** Any BCP-47 tag → the locale key this editor knows, or `'en'` when we have nothing. */
export function primaryLocale(tag) {
  return resolveLocaleKey(tag) || 'en';
}

// Only this many ranges of an `Accept-Language` header are read, and only this many parameters of
// each range: a real browser sends a handful, and a hostile 1 MB header must cost no more than a
// real one.
const MAX_LANGUAGE_RANGES = 32;
const MAX_RANGE_PARAMS = 8;

/**
 * One range's `q` parameter (the text after `q=`) → its weight in 0..1. A missing `q` is 1. A value
 * that is not a plain non-negative decimal (`abc`, empty, `-1`, `1e0`) is MALFORMED and reads as 0,
 * i.e. the range is ignored — guessing at what a broken weight meant could pick a language the
 * visitor excluded. Values above 1 clamp to 1. Checked character by character: no regex, so no
 * backtracking on a hostile value.
 */
function parseQuality(value) {
  const v = value.trim();
  let dots = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (c === 46 /* . */) { if (++dots > 1 || i === 0) return 0; } else if (c < 48 || c > 57) return 0;
  }
  if (!v) return 0;
  const q = Number(v);
  return Number.isFinite(q) ? Math.min(1, Math.max(0, q)) : 0;
}

/**
 * `Accept-Language` (as the header arrives — `ja,en-US;q=0.9,zh-TW;q=0.8`) → the best locale key we
 * speak. Each range's quality weight is read (`q`, default 1; see `parseQuality`); a range with q=0
 * is EXCLUDED, never chosen; of the ranges we speak, the highest q wins, and ties keep header order.
 * Written order alone is not enough: `ja;q=0,en` names Japanese only to refuse it, and
 * `en;q=0.1,ja` prefers the later range. The wildcard `*` is not a language we speak and is
 * ignored like any other unrecognised tag. Only the first MAX_LANGUAGE_RANGES ranges count.
 *
 * Each candidate is checked as a FULL tag (not just its primary subtag), so `zh-CN` in the header
 * resolves to Simplified even though `zh-TW` earlier/later in the same header resolves to
 * Traditional.
 */
export function localeFromAcceptLanguage(header) {
  return pickAcceptLanguage(header, resolveLocaleKey) || 'en';
}

/**
 * The walk above with the matcher handed in: `Accept-Language` + `resolve(tag) → a value or null` → the
 * value of the best range that resolves, or null. Same weights, same caps, same tie rule. tile#304 asks
 * it which of a Card's own listed languages a visitor reads (packages/cardtile/languages.mjs
 * chooseLanguage) — a set that is any BCP 47 tag, not only the nine this editor speaks.
 */
export function pickAcceptLanguage(header, resolve) {
  const h = String(header || '');
  let best = null;
  let bestQ = 0;
  let start = 0;
  for (let n = 0; n < MAX_LANGUAGE_RANGES && start <= h.length; n++) {
    let end = h.indexOf(',', start);
    if (end === -1) end = h.length;
    const range = h.slice(start, end);
    start = end + 1;

    let semi = range.indexOf(';');
    const tag = (semi === -1 ? range : range.slice(0, semi)).trim();
    if (!tag) continue;
    let q = 1;
    for (let p = 0; semi !== -1 && p < MAX_RANGE_PARAMS; p++) {
      const next = range.indexOf(';', semi + 1);
      const param = range.slice(semi + 1, next === -1 ? range.length : next);
      semi = next;
      const eq = param.indexOf('=');
      if (eq !== -1 && param.slice(0, eq).trim().toLowerCase() === 'q') { q = parseQuality(param.slice(eq + 1)); break; }
    }
    if (q <= bestQ) continue; // q=0 never wins; an equal q never displaces an earlier range
    const key = resolve(tag);
    if (key) { best = key; bestQ = q; }
  }
  return best;
}

/** The editor CHROME strings for a locale key, falling back to English for anything unrecognised. */
export function chromeStrings(localeKey) {
  return CHROME_STRINGS[localeKey] || CHROME_STRINGS.en;
}

/**
 * The sandbox's starter card, seeded fresh — a neutral persona, never a real person, same shape as
 * the retired route's `buildSandboxCard`: a profile with the one-line bio, and one link.
 *
 * 🔴 NO "tap to edit" TEXT TILE. It used to be the third cell, and it was an instruction wearing a
 * tile's clothes — a visitor who claimed the card took a sentence about the editor home with them.
 * Instructions about the editor live in the EDITOR (`coachMark`, shown once beside the card by
 * the editor); the card holds only what a card would hold. `textBody` stays in the table because
 * the vocabulary tests read the unit word from it, but nothing seeds it any more.
 */
export function buildSandboxCard(localeKey) {
  const p = SANDBOX_LOCALES[primaryLocale(localeKey)];
  return [
    '---',
    'card-page: try',
    `title: ${p.name}`,
    `lang: ${p.lang}`,
    '---',
    '',
    '## cards',
    '',
    `- [ ] %% card: profile w=6 %% ${p.bio}`,
    `- [ ] %% card: link w=3 %% [${p.linkLabel}](https://example.com)`,
  ].join('\n') + '\n';
}
