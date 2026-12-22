// Every visible string of the PDF book reader, in the two languages it is written in. Pure: no DOM.
//
// A zh-TW site gets Chinese. Every other language, German included, gets English.
//
// `states` holds what each reader state says; the remaining keys are the reader's labels.
//   opening   the file is being fetched: `text`, then loaded and total size joined by `of`
//   drawing   a page not drawn yet: its label (`{n}` is the page number)
//   missing   the file is not there (404, 410)
//   locked    the file has a password
//   invalid   the bytes are not a readable PDF
//   network   the connection was lost
//   generic   any other failure; says the same as `invalid`
//   nojs      JavaScript is off; the title is the book's own
// A failure state has a `title`, a `text`, and an `action`: 'file' (a link to the PDF, labelled
// `file`), 'retry' (a button, labelled `retry`) or '' (no button).

const freeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v);
  return Object.freeze(o);
};

const CANNOT_SHOW = { zh: '這份 PDF 在這裡打不開', en: "This PDF can't be shown here" };
const TRY_BROWSER = { zh: '可以試試直接用瀏覽器打開。', en: 'You can try opening it in your browser.' };

export const PDF_STRINGS = freeze({
  'zh-TW': {
    book: '書',
    back: '目錄',
    all: '目錄',
    prev: '上一頁',
    next: '下一頁',
    file: '打開 PDF 檔案',
    full: '全螢幕',
    exit: '離開全螢幕',
    spread: '雙頁／單頁',
    mode: '捲動／翻頁',
    page: '第 {n} 頁',
    retry: '再試一次',
    states: {
      opening: { text: '正在打開', of: '／' },
      drawing: { text: '第 {n} 頁' },
      missing: { title: '找不到這份 PDF', text: '檔案可能已經移走了。', action: '' },
      locked: { title: CANNOT_SHOW.zh, text: '這份檔案有密碼。直接用瀏覽器打開，就可以輸入密碼。', action: 'file' },
      invalid: { title: CANNOT_SHOW.zh, text: TRY_BROWSER.zh, action: 'file' },
      network: { title: '連線中斷了', text: '檔案還沒下載完。', action: 'retry' },
      generic: { title: CANNOT_SHOW.zh, text: TRY_BROWSER.zh, action: 'file' },
      nojs: { text: '這本書是一份 PDF。', action: 'file' },
    },
  },
  en: {
    book: 'Book',
    back: 'Contents',
    all: 'Contents',
    prev: 'Previous page',
    next: 'Next page',
    file: 'Open the PDF',
    full: 'Full screen',
    exit: 'Exit full screen',
    spread: 'Two pages / one page',
    mode: 'Scroll / pages',
    page: 'Page {n}',
    retry: 'Try again',
    states: {
      opening: { text: 'Opening', of: ' / ' },
      drawing: { text: 'Page {n}' },
      missing: { title: "This PDF can't be found", text: 'The file may have been moved.', action: '' },
      locked: { title: CANNOT_SHOW.en, text: 'This file has a password. Open it in your browser to enter it.', action: 'file' },
      invalid: { title: CANNOT_SHOW.en, text: TRY_BROWSER.en, action: 'file' },
      network: { title: 'The connection was lost', text: 'The file did not finish downloading.', action: 'retry' },
      generic: { title: CANNOT_SHOW.en, text: TRY_BROWSER.en, action: 'file' },
      nojs: { text: 'This book is a PDF.', action: 'file' },
    },
  },
});

// How a zh-TW site's language is spelled: what its settings say (`zh-TW`, or bare `zh`, which means
// zh-TW in this renderer), and what its pages say (`zh-Hant` on <html>, see locale-tags.mjs).
const ZH_TW = new Set(['zh-tw', 'zh', 'zh-hant', 'zh-hant-tw']);

/** The strings for a site's language, as its settings or its `<html lang>` spell it. */
export function pdfStrings(lang) {
  return PDF_STRINGS[ZH_TW.has(String(lang ?? '').trim().toLowerCase()) ? 'zh-TW' : 'en'];
}
