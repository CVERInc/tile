# square-shop — provenance

**The canonical source is the engine** — `packages/dynamic-corals/square-shop/square-shop.js` in
THIS repo, the public `CVERInc/tile`. It moved here from the private incubator on 2026-09-07, when
the ruling landed that the incubator keeps data and deploy config and every piece of code lives in
the engine. A pointer that still sends you to the incubator for this file is stale; there is nothing
there to find. Every other copy is downstream of this one:

| Copy | What it is |
|---|---|
| `<deployment>/registry/versions/square-shop/<x.y.z>/square-shop.js` | the immutable published artifact, written only by `build.mjs`. It lives with the deploy config, not here: a published artifact is serving data. |
| `apps/feelreef/src/lib/dynamic-corals/square-shop/square-shop.js` (repo `reef`) | a **fork**, pinned by sha256 in `vendor-pristine.test.ts` |

---

## unreleased — the sticky cart stops below a header that floats over the page

`square-shop.js`, `product-page-core.js`. Beside the products the cart sticks 16px from the top of the window.
On a page whose header floats over the hero, that header then covered the cart's heading. The cart now sticks
16px below `--rf-float-end`, which the page sets on the coral's element where a header floats and nowhere else.
Unset, the cart is where it was. Test: `packages/sitetile/real-render/hero-header.smoke.mjs`.

---

## unreleased — a cart refused for its payment provider says so, and the note under Checkout names that provider

`square-shop.js`, `README.md`, `metadata.json`. A 409 with `payment_rail_not_paired` showed the sentence for
an order already started. It now says the order has an item that cannot be paid for on this page, in the new
label `checkoutNotHere` (`data-checkout-not-here-label`). Every other refusal reads as before. The note under
the cart's Checkout named Square on every page. An explicit `data-checkout-note`, the empty string included,
still decides; otherwise `data-payment-rail`, or without it the `processor` of a catalogue the page fetched,
picks the Stripe note for `stripe` and the Square note, unchanged, for anything else. Tests:
`checkout-not-here.test.mjs`, `recurring-plans-coral.test.mjs`.

---

## unreleased (the site worker only) — a booked parcel says its shipping label exists, not that it left

`shop-function-template.js`. A parcel booked with ECPay keeps the state `booked` until the carrier reports
where it is, and the mail about it goes out when it is booked. The result page's line for that state said it
had been handed to the carrier; it now says the shipping label has been created. The note before booking
promised a mail when the parcel ships; it now promises mail about the shipment. A parcel that has arrived,
been picked up, delivered, returned or cancelled keeps its own line. Tests: `ecpay-order-result.test.mjs`,
`native-order-mail-texts.test.mjs`. A built site keeps its worker until it is emitted again.

---

## unreleased (the site worker only) — the in-page ECPay checkout says when an earlier payment is still open

`shop-function-template.js`. A 409 with `checkout_attempt_conflict` from the ECPay checkout showed the general
"please try again" line, and trying again could not help. It now shows the sentence the plain Buy button
already shows for the same answer. The button stays usable, as after every refusal of this form. Every other
answer reads as before. Test: `native-ecpay-checkout.test.mjs`. A built site keeps its worker until it is
emitted again.

---

## unreleased (the site worker only) — the account page says when sign-in cannot work without scripts

`shop-function-template.js`, `site.css`. Only the island sends the account page's two email forms. Where the
page's policy refuses scripts, or the visitor switched them off, the browser sent the sign-in form itself as a
GET: the address went into the page's URL and no mail was sent. Both forms are now a POST, and the signed-out
page shows one sentence in place of the form. The page marks `<html>` with an inline script directly before
that sentence, so a page whose scripts run never shows it. A press made before the island has started does
nothing; it used to reload the page with the address in the URL. A policy that allows script files but refuses
inline scripts gets the sentence too. A page without this `site.css` keeps the form and shows no sentence.
Tests: `account-no-script.test.mjs`. A built site keeps its worker until it is emitted again.

---

## unreleased (the site worker only) — the shop promises the order confirmation mail only where it is sent

`shop-function-template.js`, and the listing card's rules in the renderer's `site.css`. A Site may send no
confirmation for a native order paid online; its checkout answer then says `confirmation_mail: "none"`. The
ECPay result page prints its mail sentence unless the answer says so, as the general thank-you page already
does; an answer without the field is mailed, so a server that predates it keeps the sentence. The view by
link, the page that cannot tell an order's state and the email label ("Email for updates about your order")
hold in both cases. The note beside a chosen pickup store, which names the mail, shows only while pay on
pickup is chosen. A parcel to a pickup store is announced by the same shipment mail as a home delivery; no
mail is sent when it reaches the store. On the listing the control of
each native card (Buy, "Choose options", a disabled Buy) stands on the bottom of the card, below a status
line, so the controls of one row are on one line. Tests: `native-order-mail-texts.test.mjs`,
`native-card-control-presentation.test.mjs`. A built site keeps its worker until it is emitted again.

---

## unreleased (the site worker only) — a native product can be sold in options (sizes)

`shop-function-template.js`, and the row's rules in the renderer's `site.css`. The native catalogue may answer
`options` on a product: `{name, values: [{label, commerce}]}`, each `commerce` with the fields a product's own
has. The product page then lists the values under the price, each a link to the same page with
`?option=<sku>`; a sold-out one is text. A picked value is sold as the product itself under the name
"Product — M": card checkout, in-page ECPay sheet, coupon and member price get one SKU and are the code they
were, but for the card checkout's second press. After an email or address was asked for it goes on without
reading the cart; with a picked value it reads the cart and adds the shown SKU when another value has taken
its place. Without a pick, or with one that is not listed, the page prints the price range, a Buy that cannot be
pressed and no checkout script. ECPay's store map returns without the query, so the tab keeps the value of
the page it last showed (`sessionStorage`, `dc-native-option:<path>`) and goes back to it with the store. On
the listing such a card prints the range and a "Choose options" link. The product's own `commerce` in that
answer has a `status` other than `IN_STOCK`, so a worker emitted before this shows a Buy that cannot be
pressed. A product without `options` keeps its bytes. Tests: `native-options.test.mjs`,
`native-options-presentation.test.mjs`. A built site keeps its worker until it is emitted again.

---

## unreleased (the site worker only) — the mount the Worker writes asks for the delivery address

`shop-function-template.js`. A provider page with no coral div gets `data-collect-shipping="1"` on the mount
the Worker writes, for both providers and every cart place. The catalogue does not say which products ship,
and a paid order without an address cannot be sent. The cost: a seller of downloads on such a page has every
buyer asked, and Stripe takes addresses in a fixed list of countries only. A coral div the owner wrote keeps
what it says, so that is the way out; the setting's description says so. The cart of 0.11.27 already sends
the field: no new coral version is needed. Tests: `provider-script-address.test.mjs`. A built site keeps its
worker until it is emitted again.

---

## unreleased (the site worker only) — a shop page without a coral script of its own loads it from the platform

`shop-function-template.js`. Three provider pages had the Worker write the coral's script: a page with no
coral div, the same with a declared cart place, and a page with its own coral div and no script tag. Each
named a relative `/corals/` address, which a Site's own address does not serve. All three now name
`<platform origin>/corals/square-shop/v0/square-shop.js`, from `--platform-origin`. This replaces the 0.11.7
pin of the page with no coral div and no declared cart place: that mount never loaded on a Site's own
address, so no working page depends on it. Such a page still gets `data-cart="1"`. On the same three pages
the inline rail script gives the mount a `data-api-base` where it has none or an empty one, read before the
coral: the page's own origin where the Worker has an API contract, `--api` where it has none. It adds
`payment_rail` to shop requests on that backend's origin as well as the page's own. A backend the owner wrote
is kept. A page with its own script tag, and the product page, keep their bytes. No new coral version is
needed. Tests: `provider-script-address.test.mjs`. A built site keeps its worker until it is emitted again.

---

## unreleased (the site worker only) — Buy asks for the delivery address of a product that ships

`shop-function-template.js`, and the form's rules in the renderer's `site.css`. A native Site's Buy used to
end in the general failure line when the backend answered 422 `shipping_address_required`. It now opens a
form above the button: recipient, address, second line, city, state, postal code and country, with the
shipping fee and the cart total under them. The next press sends the address as `shipping_address`. Every
press with the form open reads the cart again after the coupon step; where the fee, the total or the currency
is not what the form shows, the new figures are drawn and the press stops once. `shipping_address_invalid`
keeps the form and names what is needed; `shipping_not_required` removes it. Choosing another payment method
removes it too. What was typed stays in the page's memory only and fills a form opened later. The email field
stands above the form, and both are sent. A page where no Buy can be pressed keeps its bytes. A backend that
never sends these codes sees the same requests as before. Tests: `native-checkout-address.test.mjs`. A built
site keeps its worker until it is emitted again. Publishing the coral does not change it.

---

## unreleased (the site worker only) — the in-page ECPay sheet shows and charges the member price

`shop-function-template.js`. The sheet asks for one quote as it opens and on every change of the coupon
field, now with `member_price: true`, with or without the coupon field on the page. A discount shows as
the 折扣 row does for a code. While such a quote is held the checkout carries `quoted_total_minor`, the
total on the sheet; the backend compares it and answers `price_changed` instead of charging another
amount, and the sheet then shows the new figures with one sentence and waits for a new press. A press made
while a quote is out waits for it and stops if the total rose. A refused code keeps the member price. A
rate that leaves nothing to charge keeps submit off. A backend that does not know the flag, or a failed
quote, leaves the sheet as it was, and the new field is not sent. The member-price line under the
catalogue price asks for the sheet's amount with `price_sheet=1`. Tests:
`native-ecpay-member-price.test.mjs`. A built site keeps its worker until it is emitted again. Publishing
the coral does not change it.

---

## 0.11.29 — a direct purchase can ask for the delivery address

`square-shop.js`. With `data-collect-shipping="1"` the instant Buy sends `collect_shipping: true` with
its checkout request, so the payment page asks for the delivery address. Until now the setting reached the
cart only. Without it the request is unchanged and carries no such field, and the default stays off. The
cart's request does not change. Subscriptions are not covered. A backend from before this field ignores it
on a direct purchase and sells without an address, so such a backend must be updated before this widget is
published. The setting's description in `metadata.json` and `README.md` says the same. Tests:
`instant-collect-shipping.test.mjs`.

---

## 0.11.28 — one Subscribe purchase per browser, whichever tab is pressed

`square-shop.js`, `product-page-core.js`. No new attribute; the request body keeps its shape. One new
storage key.

- The `client_request_ref` of a Subscribe is kept in `localStorage` under
  `dc-square-shop-subscribe:<price id>`, as `{ref, t}`, and used for at most 23 hours. Two tabs, or the
  shop page and a product page, send one ref, also when one names the shop by guild and the other by
  site, or they spell the API base differently. It used to be made per page load. Where storage cannot
  be used, it still is.
- 409 `already_completed`: the buyer reads that this subscription was already bought in this browser
  and that pressing again buys another one (in all five languages, the same in both files).
- 409 `checkout_expired`: retried once by itself with a new ref, or the one another tab already made.
- Any 409 removes the entry, only while it still holds the refused ref. A 5xx or a lost answer keeps it.
  The completion page leaves it.
- A backend that sends neither code is answered as before. The Buy buttons and the cart are untouched.

The product page's button reaches a built site when its worker is emitted again
(`recurring-plan-parity.test.mjs`).

## 0.11.27 — a basket in two currencies: one subtotal each, and no checkout that can only fail

`square-shop.js`, and the same price rules in `product-page-core.js` for the grid the edge draws. No
request, storage key or stored byte changes. One new attribute, `data-mixed-currency-message`.

| defect | effect |
|---|---|
| the panel and the bottom bar added every line's amount and printed the sum in the last line's currency | ¥1,500 and $10 read as one total, and Checkout sent a basket the backend refuses under "try again" |
| a price the catalog did not send counted as 0 | the line read ¥0 and the total was too low |
| a line without a currency was printed in USD and added to whatever the total was in | the line and the total disagreed; a changed price without a currency was divided by 100 on a yen shop |
| an option without a price took the product's price under its own currency | ¥1,500 read as USD 1,500.00 |
| a product card without a currency was printed in USD | USD 1,500.00 beside a Buy button in a yen shop |
| an option whose `display_price` is `''` counted as 0 | the card and the line read USD 0.00 |
| options that carry only `price_minor`, in a product without a currency, were divided by 100 | ¥2,200 read as JPY 22 in a yen shop |
| on a narrow screen with several pictures the bar cut the total short | an amount with its end missing |

**Totals.** One subtotal per currency, in basket order, each through `formatPrice` in its own
decimals; the JPY one alone carries the tax label. The panel is the node the header drawer takes, so
the drawer shows the same. The bar joins them with ` + `. While a line has no amount no total is
shown: a sum without it would be too low. The header badge counts products and shows no amount.

**Checkout.** With more than one currency in the basket the button is shut and one sentence says why;
a line without a price counts too. The sentence is an alert, and the shut button points to it with
`aria-describedby`.
The click asks again, because the catalog read after a refused checkout can change a line's currency
without the panel being drawn.

**An item without a currency** takes the one its own options name; otherwise the shop's when the catalog
names exactly one, USD when it names none (as before), and unknown when it names several: no amount is
shown. The line, the product card in cart and instant mode, and the card the edge draws all follow this
(`shopCurrency`, `withShopCurrency`, in both files). It is settled before a price in minor units is
converted. An unknown currency does not shut the button. `itemsFromSsr` therefore no longer fills a
missing `data-currency` with USD.

**A price nobody sent** (`null`, `''`, not a number) is no amount and no tax word, on a card, a line and
the product page, as it opens, after another option is chosen and after a reload that restored one.
A price of 0 is a price.

**A sold-out item** (the next entry) follows the same price rules: its card keeps the price, in its own
currency, and it still counts as naming one of the shop's currencies.

**Not covered.** A product whose own options are priced in several currencies still shows one price
range on its card; the edge draws the same range (`product-page-core.js#renderShopGrid`), so both
have to change together. The product page reads one product and never the shop's other items, so an
option without a currency is still printed in USD there.

Tests: `cart-mixed-currency.test.mjs`; `product-page-price.test.mjs`; `cart-bottom.smoke.mjs` (320px arm).

A page on a channel URL gets this when the version is published and the channel is pointed at it. A
page pinned to an exact version keeps what it has. The edge's own half (the first paint of the grid, and
the product page's prices) reaches a site when its worker is emitted again. Until then the coral
corrects the currency on the cards it takes over, but an option's amount is the one the older worker
wrote into the card: JPY 22 for a `price_minor` of 2200, 0 for `''`.

---

## 0.11.27 — a variation the catalog marks unavailable is shown as sold out

`square-shop.js`, `product-page-core.js`, `shop-function-template.js`. This is the first coral version
that has it; the edge's half reaches a site when its worker is emitted again. The catalog's per-variation
`available` now reaches the shop grid and the product page's Add button. Only an explicit `false` is
sold out; an absent field means available.

A backend that does not send the field draws what it drew, except for the prices the entry above
changes (an item without a currency, a price nobody sent). For every item that names both and can be
bought, with `available: true` or with no field at all, the served grid, the cards the browser draws from a
fetched catalog and from the served grid, and what a press on them sends are byte for byte those of
the commit before this entry (`available-cards-identity.test.mjs`, against
`fixtures/available-cards-before.json`), and the product page's markup is unchanged. The product
page's script is the one thing that differs on such a page: it sets Add from the selected option, and
after a reload that left the control on another option than the one the page was drawn on, it shows
that option's price (before, the price stayed the drawn option's while Add added the restored one).

A card whose every variation is sold out keeps its picture, name, price and links and has one
disabled button with the sold-out word the cart already uses (`data-sold-out-label`, else the
locale's own). A linked card with some variations left still leads to the options. The product page
opens on the first available option, with that option's own picture when it has one, and Add is shut
while the selected option is sold out. A flat item (no `variants`) that carries `available: false`
itself is sold out on the grid, on its product page and in that page's structured data alike. A
press asks the page's own data again, so nothing is sent for an item that data says is sold out; an
item that sold out after the page was drawn is still refused by the checkout's 409 and by nothing
earlier. The basket panel, its 409 handling and every request are unchanged.

The edge says it in the markup: `"available":false` on a sold-out entry of `data-variants`. A linked
multi-variation card already carried that attribute; any other card carries it only when its button
is the sold-out one, and then it names that one variation.

One case is left exactly as it was. A multi-variation item with no product link (a mount without
`data-detail-base`, or an item without a slug) is served with a button for its default variation and
without `data-variant-count` or a sibling list, so the hydrated card has that button too, while the
browser's own fetched grid draws no control for the same item. The two disagreed before this entry.
Which of them is right is a product question that is not decided here, and neither side was moved.
The one addition there: when that default variation is explicitly sold out, the served and hydrated
card show the disabled sold-out button in its place, never a button for another variation, even
though other variations may still be available; the fetched card has no control, as before.

The two halves ship separately: an older coral on a new worker, or this coral on cards an older worker
drew, shows the live control it showed before, and the checkout's 409 still refuses the sale
(`cart-variant-collapse.test.mjs`, `available-cards-identity.test.mjs`, `shop-grid-core.test.mjs`,
`product-page-core.test.mjs`, `product-page-price.test.mjs`).

---

## unreleased (the site worker, the product page and the coral source; the coral stays 0.11.25) — Korean buyer pages read Korean

`shop-function-template.js`, `product-page-core.js`, `square-shop.js`. Every buyer copy table that
has an English row now has a `ko-KR` row with the same keys and placeholders: the order result, the
ECPay order result, the membership, account and subscribe result pages, the native shop and its
ECPay checkout, the plan intervals and plan button text, and the coral's label dictionary. The
locale choosers (`localeFromHint`, `copyLocaleOf`, `completionLocale`, both `planLocaleKey`s,
`localeDictionary`, `taxWord` in both copies, `soldOutLabel`) read a Korean tag, path or return
language as Korean, so a Korean page is no longer the English copy under an English declaration:
the order result keeps the shell's `ko` or declares `ko-KR`. Korean text uses the polite
-습니다 / -해 주세요 forms and never addresses the buyer as 당신 or 너. A language with no copy still
reads English. Amounts keep `formatMoney`'s form (`₩15,000`; JPY carries 세금 포함)
(`korean-copy.test.mjs`, `korean-pages.test.mjs`, `product-page-price.test.mjs`). A built site keeps
its worker until it is emitted again; the coral's Korean dictionary reaches a site only when a
version carrying it is published.

---

## 0.11.25 — neutral mobile tap-target class names for hosted cart slot and close button

`square-shop.js` only. No attribute, request, storage key or stored byte changes.

In the `@media (max-width: 640px)` stylesheet injected by `injectStyles()`, the hosted cart close selector is renamed directly to `.dc-square-shop-cart-close` (no site uses the legacy class), and the hosted cart slot selector adds `.dc-square-shop-cart-slot` alongside the legacy class for the transition window until no site CSS relies on the legacy name (`shop-grid-client-parity.test.mjs`).

---

## unreleased (the site worker only) — a signed-in member sees the price the button would charge

`shop-function-template.js`. A shop grid or product page with at least one Buy that can be pressed
gains a script after the others. It reads `/api/me` once with the SKUs of those buttons and, where
the answer carries a member price for the way the buyer would pay (the checked payment method, the
method the button names, the Owner's first method for a button that names none, or the in-page ECPay
sheet), adds a block line inside the catalogue price's paragraph, directly under the amount: 會員價 / 会员价 / Member price / 会員価格 and the amount
from the page's own `formatMoney`. The line follows the payment choice, is absent wherever that press
would be refused or the answer is missing, late or odd. A page restored from the back/forward cache
loses every line at once and reads again as at load. The page keeps its cached bytes for every
viewer. Pages with no Buy that can be pressed keep their bytes (`native-member-price.test.mjs`,
`storefront-source-routing.test.mjs`, `pages-behaviour-identity.test.mjs`). A built site keeps its
worker until it is emitted again. Publishing the coral does not change it.

---

## unreleased (the site worker only) — the buy-now email field follows the payment choice, and the account's change-email form says what it does

`shop-function-template.js`, `site.css`. On a page with a payment choice, choosing a method other
than ECPay removes the email field ECPay asked for, with its value and its message, and the status
line stands between the field and the button while the field is open. The choice, coupon field,
email field, status line and button read top to bottom, and the choice loses the browser's frame.
Pages without a payment choice keep their bytes and styles. On the account page the change-email
form gains a heading and a sentence, its button reads 寄確認信 / 发送确认邮件 / Send confirmation
email, and zh-CN says 电子邮箱 throughout (`native-email-field-follows-rail.test.mjs`,
`native-rail-choice-presentation.test.mjs`, `buyer-page-locale.test.mjs`). A built site keeps its
worker until it is emitted again. Publishing the coral does not change it.

---

## unreleased (the site worker only) — the order result and subscription result pages address the buyer as 你

`shop-function-template.js`. In zh-TW and zh-CN the order result and subscription result pages say 你,
not the honorific 您, wherever they speak to the buyer. No other wording, attribute or request changes
(`buyer-address.test.mjs`). A built site keeps its worker until it is emitted again. Publishing the
coral does not change it.

---

## unreleased (the site worker only) — the product page sets its price as text

`product-page-core.js`. When a shopper picks another option, the product page's script sets the
price as text and appends the JPY tax label as a node. Prices read as before; a currency `Intl` does
not know is shown as written (`product-page-price.test.mjs`). A built site keeps its worker until it
is emitted again. Publishing the coral does not change it.

---

## unreleased (the site worker only) — a shop page whose checkout is off says it is not taking payments

`shop-function-template.js`. When a shop page's catalogue read is answered 403 with
`error: "checkout_module_not_activated"`, the page carries the sentence the 0.11.24 coral shows for
that answer (`NATIVE_COPY.checkoutNotOpen`): the native grid and product page put it in `<main>`
with status 503, and the provider grid puts it in place of the page's coral div (of `<main>` when
there is none) with status 200, adding no coral script and writing nothing to the edge cache. Every
other status, body or thrown read answers as before, as do a native page with no shell and the
provider product page's redirect to the shop. A built site keeps its worker until it is emitted
again (`native-checkout-off-shop.test.mjs`). Publishing the coral does not change it.

---

## 0.11.24 — the sold-out and price-changed notices: item names separated the shop language's way, and an instant Buy names the product; a shop whose checkout is not active says it is not taking payments

No request, storage key or stored byte changes. One label and its attribute are new (`notOpen`,
`data-not-open-label`, below). The two notices' sentences are unchanged; what goes into their
`{items}` is repaired.

| defect | in | effect |
|---|---|---|
| the sold-out and price-changed notices joined the item names with `, ` in every language | the coral through 0.11.23 | a Japanese or Chinese sentence listed its items with a Latin comma and space |
| the instant Buy put the variation id into those two notices | the coral through 0.11.23 | a buyer read an internal id where the product's name belongs |
| the basket put the names into those two notices as a replacement pattern | the coral through 0.11.23 | a product name holding `$$`, `$&` or the like read differently from how it is written |

The separator is a field of the label row (`listSeparator`) the two messages come from: `、` for
ja-JP, zh-TW (including a bare `zh`) and zh-CN (including `zh-Hans`), `, ` for en-US and for every
language that falls back to it. A single name takes no separator. A message overridden with
`data-sold-out-message` or `data-price-changed-message` gets the separator of the shop's locale
(`conflict-list-separator.test.mjs`). The basket writes the joined names literally, `$` sequences
included (`conflict-literal-names.test.mjs`).

The instant Buy names the item its button belongs to, read the way a basket line reads it (`name`,
else `title`), and writes the name literally (`$` sequences included). `startCheckout` takes that
item as a new optional last argument; without it, or with an item that has no name, the notice
carries the variation id as before (`instant-conflict-name.test.mjs`).

A catalogue read answered 403 with `error: "checkout_module_not_activated"` says the shop is not
taking payments yet, where it said the shop could not be loaded. The sentence is the one the site
worker shows (`NATIVE_COPY.checkoutNotOpen`) in en-US, ja-JP, zh-TW and zh-CN; every other language
reads the row it already falls back to. `data-not-open-label` overrides it. Every other status, body
or thrown read answers as before, and a page holding edge-rendered cards keeps its browse-only grid
(`checkout-not-open-label.test.mjs`).

The basket's "kept for you" sentence (`unavailableNote`) says 你 in zh-TW and zh-CN, not the honorific
您. No attribute or request changes (`buyer-address.test.mjs`).

---

## unreleased (the emitter and the site worker; the coral stays 0.11.23) — a page can declare where its cart goes

`emit-shop-function.mjs`, `shop-function-template.js`. A `--storefronts` descriptor may carry
`cart: "side" | "header" | "bottom"`: what the page declared in its frontmatter.

- A provider page with no coral div of its own, whose descriptor carries `cart`, is mounted with
  that placement (`side` is `data-cart="1"`) on the registry channel (`v0`).
- A descriptor without `cart` is mounted exactly as before: `data-cart="1"` on the pinned 0.11.7
  compatibility asset. The emitted worker for such a site is byte for byte what it was.
- A page that has its own coral div keeps it; the div wins over the declaration.
- A native descriptor does not carry `cart`: a native page has no cart panel to place.
- Any other value is refused at emit.

🔴 `bottom` needs a coral that draws it (0.11.23). The emitter cannot see which version a channel
serves: a deployment must not pass `cart: "bottom"` while its `v0` is older, or the page is drawn
as an instant shop.

---

## unreleased (the site worker only; the coral stays 0.11.23) — the edge draws `data-cart="bottom"` as a cart

`shop-function-template.js`, `product-page-core.js`. 0.11.23 taught the coral the value and not
the worker that draws the shop page first.

| defect | in | effect |
|---|---|---|
| `parseCoralDiv` read cart mode as `"1"` or `"header"` only | the worker as of 0.11.23 | a page with `data-cart="bottom"` was drawn at the edge as an instant shop (Buy buttons, no layout, no panel), and the coral then redrew it as a cart on every load |

The worker now reads `"bottom"` as cart mode and `renderShopGrid` marks the layout
`dc-square-shop-layout--bottom-cart`, with the same two layout rules the coral's stylesheet has. Those
rules are added to the served stylesheet only on a page that asked for the mode; every other shop
page is served the bytes it was (`pages-behaviour-identity.test.mjs`, unchanged).
`"1"`, `"header"` and unknown values are drawn as before (`storefront-source-routing.test.mjs`).

---

## 0.11.23 — `data-cart="bottom"`: the cart under the products, and a bar at the bottom of the screen that leads to it

`square-shop.js` only. No request, storage key, stored byte or label changes. `data-cart` absent,
`"1"` and `"header"` build the same nodes and send the same requests as 0.11.22
(`cart-bottom.test.mjs`, the control case; `cart-bottom.smoke.mjs`, the control arm).

- `data-cart="bottom"` is cart mode with the panel as a full-width block under the grid. It is the
  same panel node, with the same lines, notices and Checkout as the other cart modes.
- A bar fixed to the bottom of the screen shows the pictures of the lines (most recently added
  first, at most five), the item count, the total and the existing `viewCart` label. Pressing it
  scrolls to the panel and moves focus there. It is shown while the basket has something in it and
  the panel is not on screen. It has no checkout and holds no state of its own.
- The count and the total are computed from the same lines the panel draws; a row the catalog in
  hand does not confirm is in neither.
- The most-recent-first order lives in memory for the page view. The stored basket keeps its own
  order and format.
- On an add from a product card the product's picture travels to the bar and the bar nudges. Neither
  happens under `prefers-reduced-motion`, or while the panel is on screen. There is no attribute to
  switch it off.
- Position: 16px off the bottom edge plus the safe area, plus the owner's `--dc-dock-reserve`
  (validated the way `shared/dock.mjs#dockReserve` validates it), plus 3.5rem when the renderer
  switched the installed-app bar on (`<html data-dc-dock-bar>`), plus one corner bubble when a
  corner `dc-dock` holds a visible item and the screen is under 900px wide. `z-index: 1000`: under
  the dock and the page's overlays.
- The bar is appended to `<body>` (a fixed box inside a transformed ancestor is positioned against
  that ancestor). It is removed by the mount's existing stop function: on a second render of the
  same mount, and when a `storage` event finds the mount gone.

Not in this version:

- The panel's default empty hint still says "on the left" (as it does in a header drawer). A site
  using `bottom` can set `data-empty-cart-label`.
- A page that has BOTH `data-cart="bottom"` and sitetile's header cart drawer wired gets the panel
  moved into the header drawer by that island, as with `"header"`; the bar then scrolls to a panel
  that is inside a closed drawer. Use one or the other.
- A product page (no coral mounted) has no bar: the bar needs the catalog to draw anything.

---

## 0.11.22 — recurring plans show with their interval and a Subscribe button

`square-shop.js`, `product-page-core.js`, `shop-function-template.js`. No new attribute is needed to
turn it on; `data-subscribe-label` renames the button like the other per-label overrides.

- The catalog read always adds `include=recurring`. A catalogue with no plans (a Square shop, an
  empty list, or an older backend that does not know the parameter) is drawn exactly as before.
- Each recurring plan price renders as `<amount> / month` (or `/ 3 months`, `/ year`, in the
  shopper's language) with a Subscribe button.
- Subscribe posts `{guild_id|site_id, price_id, client_request_ref, redirect_url}` to
  `/api/v2/shop/subscribe` and follows the returned `url`. No amount, currency or quantity is sent.
  A refusal shows the existing checkout messages.
- A plan is never an item: it has no variation id, never enters the cart or the stored basket, and a
  paid return takes nothing off the basket.
- The generated site's worker asks a Stripe catalogue for its plans and server-renders them into the
  shop grid (`data-plans-ssr`) and the matching product page; the page adds a small separate script
  for Subscribe. A shop on another provider is not asked.
- A grid the edge drew without a plans block is left as it is: plans come from the edge or from the
  coral's own catalog read, never from an extra request.

---

## 0.11.21 — a shop tab that loaded the basket before an order no longer writes the paid lines back (tile#328)

`square-shop.js` only. The completion page, the checkout request, prices and currency do not change.

| defect | in | effect |
|---|---|---|
| the coral reads the basket once, on mount, and every add/±/remove wrote that whole in-memory copy back (`persistCart`) | every version through 0.11.20 | a shop tab that loaded the basket before the order put back the lines the paid completion page had taken off; its Checkout sent them again. Measured on 0.11.20 in `settle.smoke.mjs`: basket `[[zine,2],[printA,3]]`, order settles to `[[printA,3]]`, + on Print A in the stale tab writes `[[zine,2],[printA,4]]`, and Checkout posts both lines |

**The fix.** Two parts, both synchronous; no lock and no async protocol.

1. `renderCart` listens for `storage` on the cart key (a `null` key, from `clear()`, included) and for
   `pageshow` with `persisted` (a page restored from the back/forward cache missed every `storage`
   event; Checkout leaves this same tab for the payment page, so Back from the receipt is the common
   way to meet this). It re-reads the basket and redraws. It never writes: two tabs holding
   different catalogs would otherwise rewrite each other's bytes. It does nothing while a cart
   checkout request is in flight (the pending button would be redrawn live); the next action
   re-reads anyway.
2. `rebaseCart` re-reads the stored basket immediately before every write on a shopper's action, and
   before a checkout is sent. It catches the change whose `storage` event has not been handled yet.

**Merge, not refuse.** Refusing the write when the stored basket moved would lose the click that
caused it (an Add that does nothing). The write is a three-way merge (`mergeCartEntries`): `base` is
the stored bytes this in-memory basket is built from (`cart.seen`: bytes this tab read and took in,
or bytes it wrote itself), `ours` is the in-memory basket with the action applied, `theirs` is
stored now. Right after every write the key is read once more and merged the same way (`base` is
then exactly what was written, so the result is exactly what is stored), so a write another tab
made in between is taken in and drawn at once.

| line | result |
|---|---|
| this tab did not change it | `theirs` — so a line another tab removed (the settle) stays removed, and a line another tab added stays |
| this tab removed it | removed |
| this tab changed its quantity | `theirs + (ours − base)`, clamped to 1..99, dropped below 1 — so + on a line whose 2 were paid for elsewhere adds one, not three; a line this tab added is always written |

Rows that are not `[id, qty]` come from `theirs` byte for byte. Order: `theirs`, then lines only this
tab has. With no other writer (`stored === cart.seen`) the write is exactly what 0.11.20 wrote.

**The baseline is what this tab wrote, not what it reads back** (review round 1 of this change). The
first draft read the key back after each write and kept those bytes as `cart.seen`. When another
process wrote in between (the settle, in the instant after this tab's write), `cart.seen` named
bytes the in-memory basket was never built from: the settle's own `storage` event and the Checkout
re-read both compared equal to it and did nothing, the panel kept the paid zines, and Checkout sent
`VZINE × 2` with `VPRINTA × 4` (measured in Chromium, `settle.smoke.mjs`, last arm, on that draft). A
key that reads back `null` after this tab's write is the completion page's whole-key `removeItem`
(a settle that leaves nothing, or the no-record clear), and is taken in like any other write. A
storage double that accepts writes and keeps nothing therefore now reads as "another tab cleared
the basket"; a browser's storage always reads back what it was just given in the same task.

**Checkout on a stale screen** sends nothing: if the re-read changes the basket, the stored basket is
drawn and the shopper presses again. What is sent is always what the screen showed.

**Not covered.** The re-read and the write are two adjacent synchronous calls; a write from another
browser process can still land between them. Closing that needs a lock every writer of the key
takes, and those writers ship on three different deploys. A storage that refuses writes keeps its
lines in memory as before (`cart.seen` does not move, so nothing looks removed). The product page's
own Add (`product-page-core.js`) reads and writes in one step and is unchanged. The completion page's
comments still describe this as open; they ship in the site's worker and are left for the next
change there.

Tests: `cart-cross-tab.test.mjs` (the merge rule, and the real `renderCart` against a storage double
with the event not yet handled, the `storage` and `pageshow` listeners, a refusing storage,
re-mount and detach, and another process writing between this tab's write and its next read);
`settle.smoke.mjs` three new arms with the real coral in a second tab, and one with the real
settle function run inside the shop tab's own write.

---

## unreleased (completion page only; the coral stays 0.11.20) — a settled order stays settled (tile#84)

Only `shop-function-template.js` changes, so this arrives with a site rebuild. `square-shop.js` is
byte for byte 0.11.20, so there is no new coral version.

| defect | in | effect |
|---|---|---|
| `settleCartAfterOrder` re-read the basket in the same task it read it in, "retrying" up to eight times | 0.11.19 | a browser applies another tab's write only between tasks, so the loop never ran a second time. It is removed: one read, one write |
| the sold record is consumed by the first paid render, and a render with no record removes the whole basket key | 0.11.16 | reloading the receipt, or opening it again later, emptied a basket the visitor had filled since the order |

**The fix.** The paid render writes `dc-square-shop-settled:<storeId>:<client_request_ref>` (the
time, read only for its presence) in the same synchronous step that takes the lines off. A render
that finds it touches nothing. It is never removed: the coral's one-week sweep matches
`dc-square-shop-sold:` only, and a receipt URL can be reopened at any time, so any expiry would
bring the whole-basket clear back for that reopen.

**Order of writes** (all in one task, after the `paid` answer, before the receipt is drawn):
tombstone, basket, record removal. Tombstone after the basket would let a stop between the two
subtract twice on reload; record removal before the tombstone would let a stop between them take
the whole-key clear on reload. A stop between tombstone and basket leaves the paid lines in the
basket, visible, and marked settled. `paid-settlement.test.mjs` stops the page after each write.

**Refused writes** keep the behaviour from before, with no new machinery:

- tombstone refused: the order settles as before, without one; a later render of its receipt
  finds neither record nor tombstone and takes the whole-key clear (the old reload behaviour);
- basket write refused: the tombstone is taken back, nothing comes off, the record stays, and the
  next render of the receipt tries again (as before); the receipt still says paid;
- the sold record refused at checkout (by the coral): that order's paid render takes the whole-key
  clear, once (as before, but now only once per order);
- storage unavailable altogether: nothing is read or written (as before).

**Not addressed:** a shop tab that loaded the basket before the order and writes its whole basket
back after the settle (tile#328; addressed in the coral at 0.11.21, above). Two renders of the same receipt in two tabs in the very same
moment can both find no tombstone; that needs the same order opened twice at once.

An earlier draft of this fix (PR #327, two review rounds, never released) moved the settle behind
a wait and a paid-intent key the coral applied later. Review showed that this split could leave
paid lines chargeable (a closed tab with an older coral, a refused reconcile, cross-tab overlap) and
it was withdrawn in favour of the synchronous step above.

---

## 0.11.19 — 2026-09-29 — a paid order takes its lines off the basket as it is now (tile#40)

0.11.16 made a paid completion remove only the rows the order carried. It still wrote its answer
back as the **whole value** of the basket key, and it removed a sold row **whole**. Two writes
could be lost that way:

| lost write | why |
|---|---|
| an add-to-cart another tab lands between the completion page's `getItem` and its `setItem` | the `setItem` carried an array computed without it; localStorage has no compare-and-swap |
| more of a line that is IN the order, added in another tab while the shopper was on the hosted payment page | the sold record named ids only, so the row went — with the later add inside it. The record is the earlier snapshot: written as the checkout left, while the row kept moving |

Other devices are not in play — the basket is per-browser localStorage.

What changed:

- **the record** (`square-shop.js#recordSoldLines`) now carries `lines: [[variationId, qty], …]`
  beside `ids`. `ids` stays, so a 0.11.16–0.11.18 completion page reads the new record exactly as
  it read the old one.
- **the decision** (`shop-function-template.js#cartAfterOrder`) takes that many off each row as it
  stands, dropping a row only when it reaches zero. A record without `lines` (or with a malformed
  one) is read the 0.11.16 way; no record at all still removes the whole key.
- **the write** (`#settleCartAfterOrder`, new, shipped into the page by its own source text like
  `cartAfterOrder`) re-reads the key immediately before writing and recomputes if it moved. That
  shrinks the window to two adjacent synchronous calls; closing it completely would need a lock
  every writer of the key takes, and those writers ship on three different deploys.

**Still open, not this change:** a second tab that loaded the basket BEFORE the order landed keeps
it in memory, and its next add/±/remove writes that whole in-memory basket back
(`persistCart`) — which can resurrect the sold rows. That is the coral's own whole-key write, and
the repair is for that tab to re-read on the `storage` event — proposed as a follow-up on the PR, not tracked yet.

Deploy needs both halves, as 0.11.16 did: the registry publish of 0.11.19 (the record) and a
rebuild of each site's `_worker.js` (the completion page). Either order degrades to 0.11.16's
behaviour.

---

## 0.11.17 — 2026-09-15 — the default apiBase moves off the backend being retired

**No source change.** `square-shop.js` is byte-identical to 0.11.16 — 0.11.17 exists to carry a
corrected deployment default under a version number of its own, because the registry is immutable
and 0.11.16 cannot be edited in place. `manifest.json` and `package.json` moved their version and
`source` fields; nothing else did.

0.11.16 was published with a deployment `--defaults` file whose `apiBase` named the legacy
mixfairy backend on Heroku — the one being retired. Every embed with no `data-api-base` of its
own, the out-of-the-box shape, inherits `DEFAULT_API_BASE` from that file, so the day the legacy
backend is retired those embeds would silently stop working with no source change anywhere to
point at. 0.11.17's own `--defaults` sets `apiBase` to the RSP surface, `https://rsp.feelreef.com`;
an embed naming no `data-api-base` now resolves there.

### The guard this needed

`build.mjs` now refuses to build square-shop at all when `--defaults`' `apiBase` names a
`*.herokuapp.com` host — checked by hostname (`namesLegacyHerokuBackend`, parsed with `URL`, not a
substring match, so `https://example.com/herokuapp.com` is not the guarded host), with a one-line
message naming the RSP surface so the deployment does not have to go looking for it. It is a
build-time refusal, not a runtime one: the mistake 0.11.16 shipped was a `--defaults` file, and the
only place that file is ever read is here, before a byte reaches the registry. Tested both ways in
`legacy-api-base-guard.test.mjs`: red on the herokuapp default (bare host, trailing slash, and mixed
case), green on the RSP surface with the published artifact asserted to carry
`DEFAULT_API_BASE = 'https://rsp.feelreef.com'`, and a control confirming a host that merely
*contains* `herokuapp.com` in its path is not mistaken for the guarded one.

---

## 0.11.16 — 2026-09-14 — the marking comes off the disk, and "held" becomes something this page works out

0.11.15 was reviewed before it was published and, like 0.11.14 before it, did not survive the
review — and for the same shape of reason: the repair was right and the place it was written down
was not. Its non-destructive reconcile stays, every word of it. What comes back out is the
**second on-disk shape** that reconcile invented, `[id, 0, qty]`.

| | |
|---|---|
| the format | back to `[id, qty]`, the one shape every writer of this key has ever written — byte compatible with 0.11.5 (the feelreef fork), 0.11.12 (what is on `main`), the product detail page, and anything else holding this key |
| "held" | DERIVED per page load from the catalog in hand, published on the mount as `data-cart-held`, and never written to the shopper's machine |
| the badge | reads that derived set, so it still counts exactly what the checkout will carry |
| a paid order | clears the rows that were IN it, and leaves a row that was not |

### Why a marking on disk could not work from here

The marking existed for a good reason: two readers this file cannot change — sitetile's header
badge and the product page's own inline script — both summed `e[1]`, so a `0` there was a row they
counted as nothing while the id and the quantity stayed written down. That bought "the badge says
what the checkout will carry" without deleting anything.

What it missed is that those two are not only readers. **Three programs write this key**, and the
new shape was taught to one of them:

| writer | ships with | what it did with `[id, 0, qty]` |
|---|---|---|
| `square-shop.js` | the coral, through the registry | wrote it, read it |
| `product-page-core.js` — the detail page's Add | every site's own `dist/_worker.js` | added 1 to the `0` and wrote `[id, 1, qty]`, a shape NOBODY defines. The next read took slot 1: a shopper who had **3** and pressed Add once reached the till with **1** (round 3, P2-1 — worse than `origin/main`, which answered 4) |
| `shop-function-template.js` — the paid completion page | the same `dist/_worker.js` | `removeItem` on the whole key: a paid order deleted rows that were never in it (round 3, P2-2), contradicting this file's own "**Only the shopper deletes a row**" |

Both of those files are in this repo, so "cannot be changed from here" was true about DEPLOYMENT
and false about EDITING — and the deployment half is the part that bites, because they ride a
different pipeline from the coral and arrive on a different day.

**A fact that every writer of a key has to agree about cannot be established from inside one of
them.** So the disk goes back to recording what the shopper did — ids and quantities — and the
question "can this be sold right now?", which is a question about the catalog THIS page load was
handed, is answered where that catalog is: at render time, thrown away afterwards, and published
for the badge on the mount (`data-cart-held`) rather than on the shopper's machine.

`cartRowQty` is the one rule for what a stored row means, and it still reads both 0.11.15 shapes —
`[id, 0, qty]` and the `[id, 1, qty]` that version's own Add could produce — as the LARGER of the
two slots. A basket that met 0.11.15 keeps its quantity, and the next persist writes it back as
two elements, once. (0.11.15 was never published from this lane; the migration is there because
"never published" is not something this file can verify about somebody else's registry.)

### One badge count, and what a mixed fleet does with it

Round 3's P3-4: "sum `e[1]`" had THREE implementations — the header island, the product page's
inline script, and a copy inside the test asserting the badge equals the POST. The ruler was a
transcription of the thing it measured, so the two could drift together and stay green.

`packages/dynamic-corals/shared/cart-badge-count.mjs` is now the one implementation. sitetile's
island imports it (it is bundled by Vite). The two files that CANNOT import — this one, published
as a raw artifact and vendored into feelreef unmodified, and `product-page-core.js`, concatenated
into every site's `_worker.js` by a script whose contract is "no imports" — carry a mirror that
`shared/cart-badge-count.test.mjs` pins to the module's own `toString()`, character for character.
Same arrangement, same reason, as `shared/close-button.mjs` and the QR coral.

🔴 **The mixed-fleet behaviour, stated so nobody has to discover it.** During a rollout the site's
`_worker.js` (which carries the header island and the product page) and the coral are independent:

| the page's island | the coral on it | the badge counts | vs. the POST |
|---|---|---|---|
| 0.11.16 | 0.11.16 | sendable rows (reads `data-cart-held`) | **equal** |
| 0.11.16 | older, or none on this page | every row (no attribute to read) | over-counts while a row is held |
| older | 0.11.16 | every row (sums `e[1]`, which every row now carries) | over-counts while a row is held |

Every disagreement is in the same direction: **the badge can say MORE than the checkout will
carry, never less, and never a charge.** The POST is built from the confirmed rows alone, and the
cart panel shows the held ones separately, in words, on the page where the shopper is deciding.
A badge that said less would be the dangerous one — it would hide a line the shopper is about to
pay for — and no combination above produces it.

The same table is why P3-5 closes: an older coral reading a 0.11.16 basket sees rows in the shape
it has always seen, so the "sold at quantity 1" degradation 0.11.15 introduced is gone. It sells
the row at the quantity the shopper chose, which is what that coral would have done all along.

### What a paid order clears

The completion page could not answer "which rows were in this order?" from the outcome payload:
its `lines` carry `name`, `qty` and `amount_minor` and no variation id at all (reef
`apps/rsp/src/commerce/provider-orders.ts#shopCheckoutOutcomeFromProjection`). The only page that
knows is the one that sent them. So `startCartCheckout` writes
`dc-square-shop-sold:<client_request_ref>` — the ids on the wire, stamped — as the last thing it
does before handing the shopper to the payment page, and the completion page reads it back under
the ref it returns with, keeps every row that is not in it, and deletes the record. Records of
attempts nobody finished are swept after a week on the next write.

🔴 **No record means clear the whole key**, deliberately: an older coral writes none, and a
shopper on that coral must get the behaviour they already had rather than a basket that is never
cleared. A native-checkout return, which names a provider order id instead of our client ref,
lands in the same place for the same reason.

### Also in this version

- `connected: false` falls back to `renderBrowseOnly` when the edge has already SSR'd a grid into
  this root, like every other unreadable answer (round 3, P3-1). The arm was already safe — no
  till, storage untouched; it was not honest to the seller.
- The backend truncation account now names `reef#593` (round 3, P3-3), which is the only
  place that defect can actually be repaired.
- The repo-root guard reads `.json`/`.ts` as well as the `.js` family and counts files rather than
  directory entries (round 3, P3-2). Not a client change — no bearing on this version number.

### Still true, and still not fixed here

- **Two tabs, last writer wins** (0.11.15's own note). Unchanged, and slightly smaller: there is
  no marking left for two tabs to disagree about, only quantities.
- **An instant (single-item) checkout still clears the whole basket** on its paid completion. It
  writes no sold-lines record, so it takes the no-record path above. Instant mode and cart mode do
  not coexist on a page today (a cart-mode card has Add, not Buy), so the basket it clears is
  normally empty — but this is the same defect as P2-2 wearing different clothes, and it is
  recorded rather than fixed because the fix belongs with whoever decides what an instant buy is
  supposed to do to a basket it did not sell.
- **What a truncated catalog costs a shopper is still measured on the client only.** How many
  items it takes to truncate is `reef#593`'s question, and nobody has answered it in four rounds.

---

## 0.11.15 — 2026-09-14 — the reconcile stops deleting, and a broken catalog stops closing the shop

0.11.14 was reviewed before it was published and did not survive the review. Two of its five
changes were right in intent and wrong in blast radius; this version is what they should have
been. The repaired code needs a number of its own either way: the registry is immutable and
`build.mjs` refuses a version whose content differs from what that version already published, so
0.11.14 cannot carry this. (Whether 0.11.14 ever reached the real registry was NOT checked from
this lane — publishing and reading the live registry are both out of bounds here.)

| | |
|---|---|
| the rows | the reconcile no longer writes deletions back. A row whose variation the catalog in hand does not confirm is KEPT, shown in the panel with its quantity and its own remove button, left out of the POST, and sellable again — with the same quantity — the moment the catalog names it |
| the shop | a catalog that cannot be read no longer replaces an edge-rendered storefront with one line of error text (or with "Nothing in the shop right now"): the grid stays browsable, without a till |

### Why the write-back had to go — a premise that arrived exactly when it was needed

0.11.14 wrote the reconciled basket back so that the header badge (raw rows, painted on every page)
and the checkout POST would stop being two truths. The write was guarded by a sentence in its own
comment: *"Only safe because the catalog handed in here is WHOLE … the fetch path answers with the
seller's whole catalog by definition."*

Nothing held that premise up, and it is false on the backend a live shop runs on today.
`apps/mixfairy/services/payments/byo/square_catalog.py#fetch_catalog_items` (repo `reef`) POSTs
Square's `search-catalog-items` **once** and discards the cursor — the string `cursor` does not
occur anywhere in that file — while RSP's own `fetchSquareCatalogItems`
(`apps/rsp/src/site-payment.ts`) loops the cursor and says in its comment that stopping early
"would silently TRUNCATE a catalog". So a seller with more items than one page is answered HTTP
200, non-empty and **short**, with no error anywhere. Every row off that page then looked exactly
like a product the seller had deleted.

🔴 **That backend defect has a ticket of its own: `reef#593`, OPEN.** It is the only place
it can actually be repaired — everything in this file is a client defending itself, and no client
can fetch back the half of a catalog it was never sent. Whoever reads this section next should
land there rather than concluding the premise is simply false and unowned. (#593's own text names
the two sites that take this path, and reports the seller with 81 items as the one most likely to
be over a page.)

Measured (review round 2, P1-1): four sibling rows deleted from the shopper's own machine in one
load, and **not recoverable** — the next load against a whole catalog had nothing to read back.
`ssrCatalogMissesSiblings` could not catch it either: it asks whether a card names its own
siblings, not whether a whole item is missing.

**The repair is a different split, not a better threshold.** A short catalog and a real delisting
are indistinguishable from here, so the question "was this deleted?" cannot be answered on this
page — and a question that cannot be answered must not be answered by deleting. Storage holds every
row the shopper put there; the *sendable set* — the rows the catalog confirms — is what the POST,
the total, the ref key and the line cap are computed from.

> ⚠️ **Superseded by 0.11.16.** The `[id, 0, qty]` encoding described in the next paragraph was
> taken back out; "held" is derived per page load and never written down. The reasoning below is
> kept because it is the argument 0.11.16 had to answer, not because it still describes the file.

The badge still agrees with the POST, and no deletion buys the agreement. An unconfirmed row is
re-encoded as `[id, 0, qty]`: the two readers that cannot be changed from this file — sitetile's
`header-actions-cart.js#count` and the product page's own inline script — both sum `e[1]` over the
rows, so a `0` there counts as nothing while the id and the quantity stay on disk. It is a marker,
not a tombstone, and the only automatic write is that re-encoding (same ids, same quantities,
written only when the bytes change, so a clean basket is still not rewritten). Rows this file does
not understand are carried through verbatim. **Only the shopper deletes a row.**

The same change closes P3-1: RSP's catalog (`apps/rsp/src/commerce/square-catalog.ts`) drops any
variation whose `sellable` is false and returns nothing for an item left with none, so "out of
stock until Monday" and "deleted forever" are one answer on the wire. A seller flipping a switch on
Friday no longer empties a basket over the weekend.

### Why the fall-through needed a floor

Cart mode refuses to hydrate a basket from an SSR grid whose cards claim sibling variations and
name none — a worker that predates `data-variants` — and falls through to the fetch. 0.11.14 then
let a failed fetch replace the whole storefront: the `catch` wrote one error line over a grid the
edge had already rendered, and an `items: []` 200 wrote "Nothing in the shop right now" over it.

Before that fall-through existed, the same page made zero requests and stayed browsable. So the
change handed a page a failure mode it had never had, in precisely the window this work exists for
— coral deployed, site worker not yet — which is the only state that takes the path at all.

Now both arms fall back to `renderBrowseOnly`: the edge's own cards, prices and product links, with
no reconcile, no cart panel, no checkout button, and a localized line naming the missing half.
Nothing is fabricated (the grid is the seller's catalog, rendered by the edge into this root) and
nothing is sold from a basket that could not be reconciled. Storage is not touched on any of those
paths.

### Four new label strings, and what a site can override

`unavailable`, `unavailableNote`, `cartUnavailable` (plus the `remove` label reused for the held
rows' buttons) in all four dictionaries — en-US, ja-JP, zh-TW, zh-CN — and each overridable like
every other label here: `data-unavailable-label`, `data-unavailable-note`,
`data-cart-unavailable-note`.

### Measured while reviewing, and deliberately not acted on

**SSR page weight** (review round 2, P3-3, measuring `renderShopGrid`'s output for one catalog, not
a real HTTP response). `data-variants` is the only thing that grew, and only on cards that stand
for more than one variation: a 5-item × 4-variant grid went 2,962 → 6,942 bytes raw (+134%) but
435 → 649 gzipped (+214 B, +49%), and a **single-variation shop grew by zero bytes**. The raw/gzip
gap is the JSON living in an HTML attribute, where every `"` becomes `&quot;`. Single-quoting the
attribute delimiter would cut about a third of the raw size and roughly nothing off the wire, so it
is recorded here rather than done — the cost lands precisely on the cards that need the fix.

**Two tabs, last writer wins** (P3-4, pre-existing, not introduced here). This file listens for no
`storage` event; the header island listens but only repaints. So there is no ping-pong — measured —
but a tab that mounted before another tab's write still holds an older Map, and its next
`persistCart` writes that Map whole. With the reconcile no longer deleting, this is the last seam
left in the area: two tabs that saw two different catalogs can still overwrite each other's
marking. Not repaired here because the repair is a `storage` listener and a merge, which is a
change of its own size.

---

## 0.11.14 — 2026-09-14 — the basket of sibling variants, and everything around it that agreed

A buyer on a live shop put one hardcover zine and all FOUR designs of a four-variant art-print item
in the basket. The header badge said 5; Square's hosted checkout listed 2. Nothing failed anywhere
in between — the POST body was already short. The cart's catalog index was keyed by each item's
DEFAULT variation, the product detail page writes the variation the shopper actually PICKED, and
the ghost-reconcile read the three siblings as products the seller had deleted.
`cart-variant-collapse.test.mjs` is that basket, and it is the file to port with this one.

What this version carries:

| | |
|---|---|
| the index | one rule for 0, 1 and many variants: every variation id an item NAMES is a key. The count decides only the value. Two catalog shapes used to fall between the old `<= 1` split and be deleted on sight |
| the SSR half | the grid card carries `data-variants`, so the hydrate path knows the siblings too — and cart mode now refuses to hydrate from a card that claims siblings and names none |
| the rows | the reconcile writes the reconciled basket back, so the header badge (raw rows, painted on every page) and the checkout POST stop being two truths |
| the cap | RSP's 50-line limit is said in the panel, with the numbers in it, before a request that could only be refused with "try again" |
| the price | a variant is priced from its own `display_price` on both hydrate paths, and inherits its item's currency — an empty currency read as non-zero-decimal made ¥2,200 render as ¥22 |

🔴 **The fix does not ship in one artifact.** `data-variants` is written by `product-page-core.js`,
which reaches a live shop inside that site's own `dist/_worker.js` (built by `emit-shop-function.mjs`
at SITE BUILD time), not inside the published coral. Publishing this version rebuilds no worker, and
no version links the two. The cart-mode fall-through above is what makes a coral-only deploy
*correct* — one extra request on that page — and it is not a reason to skip the second deploy: until
the worker is rebuilt, every shopper on `/shop` pays for a round trip the SSR was there to save.

The fork in `reef` is still 0.11.5 and still loses this basket — see § "Still open" 1 and
`reef#592`.

(The per-version log below skips 0.11.7–0.11.13, which were published without entries. This one is
written because the version is about money that was actually lost.)

---

## 0.11.6 — 2026-08-29 — two of three calls move to the processor-neutral surface

This version publishes drift that had been sitting on `main` unpublished since `012c2d7`
(2026-08-26, from the payment-surface lane, by the collaborating agent). **It is not a wording change** — two of the
coral's three backend calls now address a different API surface:

| # | call | 0.11.5 | **0.11.6** |
|---|---|---|---|
| 1 | catalog read (`fetchCatalog`) | `GET {apiBase}/api/v2/**square**/catalog?guild_id=…` | `GET {apiBase}/api/v2/**shop**/catalog?guild_id=…` |
| 2 | cart checkout (`startCartCheckout`) | `POST {apiBase}/api/v2/**square/catalog/cart**` | `POST {apiBase}/api/v2/**shop/cart**` |
| 3 | instant Buy (`startCheckout`) | `POST {apiBase}/api/v2/square/catalog/checkout` | **unchanged** — still the Square-specific route |

Nothing else in the versioned contract moved, and this was checked rather than assumed: all 34
`data-*` attribute reads/writes are byte-identical to 0.11.5, no default label string moved, the
`export { … }` block is untouched, and no hunk reaches the style block or the `--gd-*` tokens.

### Why the routes are safe to address — verified against production, not inferred

The neutral surface is served *everywhere a site can point `data-api-base`*, which is the whole
question a coral version has to answer. Both backends were probed:

| host | request | result |
|---|---|---|
| the legacy Python backend (the deployment's `apiBase` default) | `GET /api/v2/shop/catalog?guild_id=0` | 200 `{"connected": false, "items": []}` |
| " | `GET /api/v2/shop/cart` | 405 — route exists, POST-only |
| " | control `GET /api/v2/shop/nonsense` | 404 HTML SPA fallback |
| `rsp.feelreef.com` (production RSP) | `GET /api/v2/shop/catalog?guild_id=<a live JP seller>` | **200, connected, 81 items** — the same 81 as `/api/v2/square/catalog`, plus `processor` and `catalog_read` keys |
| " | `POST /api/v2/shop/cart` with `{}` | **400 `lines is required`** — the route exists and validates |
| " | control — a nonsense path | 404 |

The controls are the load-bearing part: an unregistered path answers 404, so the 200/400/405 above
are registered routes and not a catch-all. RSP additionally distinguishes *route* from *tenant* —
`GET /api/v2/shop/catalog?guild_id=0` answers 404 `{"error":"site not found"}` while
`GET /api/v2/shop/banana` answers 404 `{"error":"not found"}`, which is the route existing and
failing to resolve a site, not the route being absent.

### 🔴 Known limitation — Stripe sellers in the default mode

Call #1 moved and call #3 did not, and that produces a state 0.11.5 could not: a seller on **Stripe**
now gets a catalog that renders, with a Buy button that reaches the honest-failure path. On 0.11.5
they got no catalog at all. Instant mode is the **default** (`data-cart` absent), so this is the
out-of-the-box shape for that class of seller.

This is deliberate and the source says so at `square-shop.js:531-545`: the neutral surface registers
exactly `catalog`, `catalog/item` and `cart`. There is no `shop/catalog/checkout`, because RSP's
site routes are `square/catalog-checkout`, `square/catalog-cart-checkout` and
`stripe/catalog-cart-checkout` — single-item cardinality exists for Square and for nothing else.
Closing it is a **backend** change (a `/api/v2/shop/catalog/checkout` route plus a Stripe
single-item sale), or a deliberate decision to fall instant mode through to the cart path. Naming it
here rather than letting a future reader discover it from a support ticket.

### One field grew, and the widget still does not read it

The neutral surface answers `{connected, processor, items}`; `processor` is new. The widget ignores
it — asserted, not assumed, in `stripe-catalog.test.mjs`. It is recorded anyway because this
package's own `description` scopes the version to "the feelreef catalog API shape it consumes".

### The sibling SSR template moved too, and this bump does not cover it

`shop-function-template.js:157` — the `_worker.js` grid emitter, same package directory — made the
same move in the same commit:

```js
-	const path = `/api/v2/square/catalog?guild_id=…`
+	const path = `/api/v2/shop/catalog?guild_id=…`
```

(Its *item* fetch at line 66 was already neutral at 0.11.5; only the list fetch moved.) It is **left
exactly as `main` has it — no source change, and none is wanted.** What is worth writing down is that
it is *not covered by this version*: `build.mjs` publishes only `square-shop.js` into
`registry/versions/square-shop/<v>/`, so the template carries no version stamp, is not gated by the
registry's immutability check, and ships whenever a site's worker is re-emitted by
`emit-shop-function.mjs`. Bumping the coral is therefore not the whole story for this endpoint move,
and no site's worker was re-emitted in the course of publishing 0.11.6.

### What this release does *not* change

`v0` — the channel every site rides by default — stays **0.10.11**, which is on the Square-only
surface for all three calls. No channel was repointed and no site was repinned, so publishing 0.11.6
changes nothing live by itself; it only matters at the moment someone pins a site or moves a
channel, which is exactly when the Stripe-instant gap above bites.

---

## 0.11.5 — 2026-08-29 — two bytes that made this file invisible to grep

`cartRefKey()` joined its parts with **literal** U+0000 and U+0001 control bytes:

```js
.map(([variationId, qty]) => `${variationId}<the raw byte>${qty}`)
.sort()
.join('<the raw byte>');
```

Two bytes, in the largest file in this package. What they cost is not runtime behaviour — it is
every grep-shaped answer *about* this file. `file(1)` classified 53KB of JavaScript as `data`, and
grep, seeing binary input, stops reporting matches: BSD grep prints `Binary file … matches` with no
lines, and ugrep (this machine's grep) returns **nothing at all**, exit 1, no message.

🔴 That is not a hypothetical. It happened while preparing this very change: `grep -n 'mountAll'
square-shop.js` — asked in order to find out whether the mount exports existed — answered `Binary
file matches` for a file that exports them on a line it could have named. Every "is X in here?"
question about this file had been coming back confidently wrong for as long as the bytes were there,
and this file's own §"grep 税込 answers differently depending on who feeds it" is an earlier person
hitting the same wall and writing down the symptom rather than the cause.

The fix is the escape — `\u0000`, `\u0001`. **Identical value at runtime**, so no cart key, no
`client_request_ref` and no stored basket changes; the file simply stays text. `file(1)` now reports
`Unicode text, UTF-8 text`.

### Why it is a published version and not just a source tidy

`square-shop.js` is vendored byte-for-byte into feelreef, and feelreef's `qa-lint` has carried a
`raw-nul-byte` rule since 2026-08-20 — from its own version of this bruise, in `$lib/inbox/store.ts`,
found the same way. Vendoring 0.11.4 tripped that rule immediately. The alternatives there were to
baseline the violation (recording a defect as accepted, in a file that repo is forbidden to edit) or
to fix it where the code actually lives. It lives here.

### Tests

`checkout-ref.test.mjs`, +2 assertions (66 → 68):

- the **value** is unchanged, asserted against explicitly-written escapes rather than by comparing
  `cartRefKey` to itself — a self-comparison is green whatever the function emits, which is exactly
  the check that would let a silent separator change through;
- the **distribution**: the shipped bytes contain no raw U+0000/U+0001. That test file states the
  escapes and never the bytes, so it cannot satisfy its own check.

---

## 0.11.4 — 2026-08-29 — a checkout button that says where it is taking you

Both checkout paths — `startCheckout` (per-item Buy) and `startCartCheckout` (whole-cart Checkout) —
set `btn.textContent = '…'` for the length of the request. That is not a loading state, it is the
button **vanishing**: on a live shop the Checkout button collapsed to three dots and stayed there while
the request ran (measured at up to 36s), and the buyer's honest reading of that is "it broke, do I
press it again?" — on a payment button, at the moment a second press is most tempting.

🔴 The recheck behind this item **overturned its assumed cause**. The theory was a Heroku cold start;
three measurements put the backend at <1.1s. So nothing here tries to make the request faster — the
defect being fixed is that a button said nothing for as long as it took, whatever that turns out to
be. A fast backend does not repair a control that goes blank.

Both paths now go through one `beginPending(btn, label)`, which sets a real sentence, keeps
`disabled`, adds `aria-busy="true"` so a screen reader hears the wait rather than watching a control
go quiet, and adds a `dc-square-shop-pending` class. It returns `settle(label)`, which puts the
original label back and clears all three. The label comes from the new **`data-checkout-pending-label`**
(default `"Taking you to payment…"`), the same `data-*` contract every other string in `readLabels`
uses, so a zh-TW page passes its own and a bare embed stays self-contained in English.

The new CSS rule is one line: `.dc-square-shop-pending { white-space: nowrap; overflow: hidden;
text-overflow: ellipsis; }`. Both buttons are stretched by their container, so a longer label cannot
change their **width** — only wrapping to a second line could change the height. One clipped line
keeps the button exactly the size it was, and hiding the overflow also stops the longer text raising
the card's min-content width.

**The failure path is unchanged.** This file answers a refused checkout in the `role="alert"`
`.dc-square-shop-msg` node (0.11.0's per-status mapping), so both call sites here call a bare
`settle()` and the button simply gets its own label back. `settle(label)` still accepts the optional
override because the **feelreef fork's** copy writes `checkoutError` into the button instead — the
fork has no `-msg` node. Keeping the helper byte-identical across the two files leaves only the call
sites diverging, and they diverge for that real reason. The override is asserted directly on the
exported `beginPending` so it is a pinned contract rather than an untested parameter.

### Where this came from, and what it does NOT reach

Ported from the feelreef fork (reef PR #171, gap sweep 2026-08-28 #22), where it shipped first.
This is the canonical repaying half of the back-port debt that fork's `PROVENANCE.md` records.

🔴 The shop this item was raised about is a **sitetile static embed** of this
widget, and it does **not** get the fix by publishing 0.11.4. It gets it when that embed is
re-vendored to a version that carries this, and it gets the fix in **zh-TW** only when that embed
also passes `data-checkout-pending-label`. Until then its buyers would read the English default.
Neither was done here: no site IR was touched.

### Tests

Extended `checkout-ref.test.mjs`, the file that already drives the real `startCheckout` /
`startCartCheckout`, rather than adding a parallel suite. 36 → **66** assertions.

🔴 Every arm that file already had stubs an **instant** response, which is exactly the shape that
cannot see this: the pending state exists and is over before anything can look at it. That is why the
bare `'…'` sat unmeasured through five versions with the suite green. The new arms hold the response
open and assert **mid-flight** — and assert `sent.length === 1` first, so "pending" means "the POST is
out", not "we got there before it started".

Control runs, each measured before commit, each restored afterwards (`cmp` against the saved copy →
identical):

| arm | reddened |
|---|---|
| `btn.textContent = '…'` restored inside `beginPending` | the 5 label assertions, nothing else |
| `classList.add` dropped | the 2 `-pending`-class assertions |
| `setAttribute('aria-busy')` dropped | the 2 aria-busy assertions |
| the CSS rule deleted from the stylesheet | the 1 distribution check |

The `classList` shim in that test is backed by `el.className` rather than a separate Set, because in
a real DOM they are two views of one string; two stores would let an assertion pass where a browser
diverges.

🔴 There is **no size assertion**, deliberately. The fork's version of this test runs in jsdom and
compares `getBoundingClientRect()` before and during. This file has a hand-rolled fake DOM with no
layout engine at all, so an assertion here that the button "keeps its size" would be measuring
nothing and would read like proof. The size guarantee lives in the CSS rule; what is proved here is
that the rule ships (a **distribution** check, labelled as one in the test) and that the class
reaches the button (driven, mid-flight).

### Channels

🔴 `manifest.json` is **untouched**. `v0` and `latest` still point at `0.10.11`; only a site pinning
`/corals/square-shop/0.11.4/square-shop.js` reaches this version.

## 0.11.3 — 2026-08-29 — the basket says it too:「合計（税込）」

0.11.2 closed the gap between the SSR card and the hydrated card and left one surface open, which
it recorded below as a deliberate omission: the cart panel. A JPY shopper therefore read `¥1,400税込`
on the card and, one click later, a bare `¥2,800` for two of them in the basket beside it — two
different claims about the same money on the same screen. The product owner's tax decision (2026-08-28) is
one tax-inclusive price shown **everywhere** for JPY, so the omission is now closed rather than
flagged.

**Line prices** take the card's markup verbatim — `cartLinePriceHtml()` is
`escHtml(formatPrice(…)) + taxInclusiveSuffix(…)`, the same pair `itemCard()` builds, so a line reads
`¥2,800<small class="dc-tax-inclusive">税込</small>` in the same class the card and the SSR grid use.
That is an assignment to `innerHTML` where 0.11.2 assigned `textContent`, and `escHtml` is load-bearing
in that switch, not decoration: `formatPrice`'s Intl-throws fallback interpolates `currency` — a
catalog-controlled string — into its return value.

**The total** does NOT take the suffix. Japanese EC states a total's tax status in the label,
「合計（税込）」, so hanging 税込 off the amount as well would say it twice in one row. The label is a
new `<p class="dc-square-shop-cart-subtotal">` sitting immediately above the amount, and it is
**not** overridable by `data-subtotal-label` — unlike every other string in `readLabels`, because
whether a price is tax-inclusive follows the merchant's currency (「稅的定案」), not a per-site wording
preference, and an override is a way to quietly un-say it. (Separately: `data-subtotal-label` has
been read-but-never-rendered since 0.9.0. 0.11.3 does not wire it — that would change how a USD
panel renders — but the header comment now says so instead of implying a label nobody prints.)

`renderPanel` grew one structural change to make this possible: the hint/lines tail is now **built**
before it is appended, because the lines loop is what settles which currency the cart is in and the
label is a function of that currency. Page order is unchanged.

**Non-JPY is unchanged node-for-node**, and the test says it that way rather than as "no 税込": a USD
panel is asserted to be exactly `cart-h · cart-total · cart-lines · checkout`, which is what it was
before this version. `subtotalLabel()` returns `''` and no label node is created at all.

### Parity, when one side renders nothing

「extend the parity test」 cannot mean 'render the cart on both sides' — the SSR core still emits an
empty `<div class="dc-square-shop-cart">`, which is the same reason 0.11.2 gave for leaving the cart
alone. The parity that does exist is **cart line ↔ card**: the panel is driven for a JPY basket and
its first line is compared byte-for-byte against what `renderShopGrid` prints for that same ¥2,800.
Three surfaces, one price display.

🔴 And it is driven through the **real `renderCart`**, which is why that function is now exported. A
helper that is exported, correct and covered while `renderPanel` quietly keeps assigning
`textContent` is a green light over an unchanged bug — the exact shape of the 0.11.1 defect. Control
runs, both measured: reverting the line to `textContent` reddens the three line-price assertions
(plus the USD line-markup one); forcing `subtotalLabel` to `''` reddens the three label assertions
and nothing else.

🔴 The source-text checks (`合計（税込）` is in the file, `-cart-subtotal {` is in the stylesheet) are
**distribution** checks only and are labelled as such in the test. This file and that one both
contain those strings in prose, so they stay green against a fully reverted `renderPanel` — the same
trap 0.11.2 documented for a bare `税込` grep. The driven assertions are what carry the weight.

The new CSS rule lives only in `square-shop.js`'s injected stylesheet, not in `product-page-core.js`'s
`gridCss`. `gridCss` exists so an edge-SSR'd page is styled on first paint, and at first paint the
cart panel is empty — there is no label to style until the client has built one.

### Channels

🔴 `manifest.json` is **untouched**. `v0` and `latest` still point at `0.10.11`; only a site pinning
`/corals/square-shop/0.11.3/square-shop.js` reaches this version.

## 0.11.2 — 2026-08-29 — the 税込 label, on the side that is actually published

0.11.1 put the JPY rule in `product-page-core.js` and nowhere else. `square-shop` is a
`bundle: false` coral — `build.mjs` **stamps** `square-shop.js` and serves that, so
`registry/versions/square-shop/0.11.1/square-shop.js` came out **byte-identical to 0.11.0** and a
site pinning `0.11.1` got the same client bytes as one pinning `0.11.0` (PR #10 measured
this; PR #6 never ran the build at all). The rule had shipped into a file the registry does not
serve.

The 404 mattered less than the second half, which PR #10 flagged and did not fix:

🔴 **hydration was erasing the label the edge had just painted.** `renderInstant` and `renderCart`
both open with `root.innerHTML = ''` and rebuild every card from the SSR card's own `data-*`
attributes via `itemCard()`. So on an edge-SSR'd JPY page the label appeared and then vanished a
moment later, and on a client-only mount — a static build, or `data-api-base` pointed straight at
RSP, which is what that seller runs — it was never there at all. The only surface where 0.11.1's label
survived was a page with JavaScript off.

So `taxInclusiveSuffix()` now lives in `square-shop.js` too, byte-for-byte the same helper, applied
at `itemCard()`'s two price paragraphs (single price and multi-variant range), plus the
`.dc-tax-inclusive` CSS rule in the injected stylesheet. That class is deliberately **not**
`${PREFIX}`-prefixed: it is the same literal class `product-page-core.js` emits and styles, because
the SSR grid and the hydrated grid are the same pixels a moment apart and must not have two looks.
`formatPrice` is unchanged — still plain text — so the cart panel, which assigns to `textContent`,
is untouched and USD renders byte-for-byte as before.

**Not changed, deliberately:** the cart panel's line prices and subtotal carry no label. The SSR
core renders no cart at all (`renderShopGrid` emits an empty `<div class="dc-square-shop-cart">`),
so there is nothing there to agree *with*, and 「稅的定案」 recorded the rule for the catalog price
display, not for a basket line. Widening it is a pricing-display decision, not a parity fix — it is
flagged here rather than made here. **(Superseded: that decision was taken and shipped in 0.11.3,
above. This paragraph is the record of 0.11.2, not current behaviour.)**

`shop-grid-client-parity.test.mjs` is the new gate, and it is a **parity** test, not an existence
test: it renders one fixture through `renderShopGrid` and through `itemCard` and compares the price
paragraphs byte-for-byte, so a client that emits the label with a different tag, class or position
is red. Control run (client suffix reverted): the two JPY assertions fail, the USD one stays green.
It also holds the published artifact for whatever version `package.json` names to the same bar —
against the 0.11.1 artifact that check is **red**, which is the shape of the whole defect. 🔴 Note
that a plain "the source contains 税込" check stays GREEN with the client suffix reverted, because
the helper's own source string satisfies it; that is why the byte-comparison carries the weight.

### 🔴 `grep 税込` on this file answers differently depending on who feeds it

`square-shop.js` has contained literal `\x00` / `\x01` bytes since 0.11.0 — `cartRefKey()`'s field
separators, deliberate, and they never leave the page. macOS's BSD grep (2.6.0-FreeBSD) decides
text-vs-binary from its **first read buffer**, and a multibyte pattern silently matches **nothing**
in input it has classified as binary — no warning, count 0, exit 1, and `-a` does not help.

Whether that first buffer contains the NUL (at byte 23304, *after* all three 税込 at 8925 / 17095 /
18320) depends on the writer's chunk size, not on the file. Measured 2026-08-29, one identical
46178-byte artifact:

| how the same bytes reach grep | `grep -c 税込` |
|---|---|
| `grep -c 税込 square-shop.js` (direct) | **0** (exit 1) |
| `cat square-shop.js \| grep -c 税込` | **0** — macOS `cat` hands over one big block |
| `head -c 46178 square-shop.js \| grep -c 税込` | 3 — same bytes, small chunks |
| `curl -s <url> \| grep -c 税込` | 3, stable over 8 runs |
| `tr -d '\000\001' \| grep -c 税込` | 3 |
| Python `.count()` | 3 |

So `curl … | grep -c 税込` happens to answer correctly — for a reason that has nothing to do with
the deploy being good, and the same pattern against a **saved** copy of the very same bytes answers
0. Do not read either number as evidence. Use a ruler that cannot be confused:

```
curl -s <url> | tr -d '\000\001' | grep -c 税込     # → 3
```

(`grep -c 税込 product-page-core.js` → 6 with no trouble at all: no NUL bytes. That is why this had
never been noticed.)

### Channels

🔴 `manifest.json` is **untouched** again. `v0` and `latest` still point at `0.10.11`; only a site
pinning `/corals/square-shop/0.11.2/square-shop.js` reaches this version.

## 0.11.1 — 2026-08-28 — JPY tax-inclusive price label

Japanese sellers show ONE tax-inclusive price (税込) with no per-site setting — the rule follows the
merchant's currency, not a toggle (RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md,
「稅的定案」). When `currency === 'JPY'`, every server-rendered price (the product-detail page and
the shop-grid card, including the multi-variant min~max range, where the label is appended once at
the end rather than after both bounds) and the client-side variant-switch price update now append a
small, muted `<small class="dc-tax-inclusive">税込</small>` after the formatted amount. `fmtPrice`
itself is unchanged — still plain text — so every other caller keeps its existing contract; USD and
other non-JPY currencies render byte-for-byte as before.

## 0.11.0 — 2026-08-28 — the RSP cutover

The version a live site loads today (`0.10.11`) **physically cannot drive RSP's checkout**. This
release is what makes `data-api-base="https://rsp.feelreef.com"` a working switch instead of a shop
that lists products and silently fails every Buy click. Context and measurements:
`reef/docs/RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md` (§4.1, §5.2, §7) and reef PR #107.

### 1. `client_request_ref`, on BOTH paths

RSP's durable checkout hard-requires a non-empty `client_request_ref` and answers
`400 {"error":"client_request_ref is required","code":"client_request_ref_required"}` without it —
on the instant route **and** on the cart route (`reef/apps/rsp/src/site-do/site-durable-object.ts`,
`handleSquareCatalogSaleCheckout` / `handleSquareCatalogCartSaleCheckout`).

It does **not** mint one server-side, deliberately: a double-click is two separate HTTP requests
with no shared server-side state, so a server-minted ref would give each of them its own and create
**two** payment links. Minting it in the browser is what makes the boundary idempotent. So:

- **instant** — a per-mount `Map` keyed on `variation_id`. A re-click or a lost-response retry of
  the same variation replays the same ref (RSP returns the SAME link); a different variation gets a
  different ref, so separate purchases never collide into RSP's `409 client_request_ref already in
  use`.
- **cart** — the same map, keyed on the cart's own contents: the sorted `variation×quantity` join.
  A double-click on Checkout replays one link; a basket the shopper edited in between is a new
  intent and mints a fresh ref. That key is a **join, not a hash** — it never leaves the page, so a
  hash would buy nothing and would introduce the one failure that matters here, two different
  baskets colliding onto one ref.
- Both maps are per-mount, so a reload (coming back from a completed hosted checkout) starts clean
  and the same item can be bought again.
- A `409` **drops** the cached ref, so the next click mints a fresh one instead of replaying a ref
  that can only ever fail again. That cannot duplicate a paid order: a 409 means the ref is bound to
  *different* contents.

mixfairy ignores the field, so sending it is safe against both backends.

### 2. The item-detail shape

`product-page-core.js#renderProductPage` reads `title`, `images[]`, `variants[]` — the shape
mixfairy answers and the one RSP gained in reef PR #107. An RSP older than that PR answers only the
flat fields (`name`, `variation_id`, `price_minor`, `display_price`, `currency`, `image_url`), and
read literally that is a product with **zero variants**: `buyDisabled` is true, so `/shop/<slug>`
renders a blank title, an empty gallery and a disabled **"Sold out"** button on a page every grid
card links to (RUNBOOK §7 #2).

`normalizeProduct()` now reads the flat fields as a **one-variant floor** — never an override. A
backend that sends `variants[]` is believed about every one of them. Also:

- `available` **absent** now means buyable. It is not in the flat shape at all, and reading a missing
  field as `false` is how a whole catalog renders sold out. An explicit `false` is still honoured.
- `display_price` and `price_minor` are each other's fallback, so one missing field never reaches
  the page as an empty price span or a `NaN`.
- The grid (`renderShopGrid`, and `itemCard` in the client) reads `name || title`, so a card cannot
  render blank against either shape.

### 3. Buyer-facing failures

`0.10.11` failed **silently**: the instant path restored the button label and rendered nothing, and
the cart path overwrote the button's own label with an error sentence. Both are gone.

A refusal is now mapped — on the machine-readable `code` first and the HTTP status second, never by
parsing a message string — to a plain-language line rendered in a `role="alert"` node beside the
button. RSP's own `error` sentence ("client_request_ref is required", "square not connected", "rate
limited") **never reaches a shopper**; `checkout-ref.test.mjs` asserts that by word list.

Every message is overridable per site, so a zh-TW page is not answered in English:
`data-checkout-error-label`, `data-checkout-busy-label` (429), `data-checkout-closed-label` (404),
`data-checkout-again-label` (409), `data-checkout-unavailable-label` (5xx).

### 4. Additive named exports

`mount` / `mountAll` plus the pure helpers are now exported, and the self-mount tail is guarded on
`typeof document !== 'undefined'`. A browser sees no change — a sitetile `<script type="module" src>`
embed still auto-mounts with no caller. What the guard buys is that Node can **import** this file, so
the ref and error logic is unit-tested instead of only being reachable through a real page.

### Channels

🔴 `manifest.json` is **untouched**. `v0` and `latest` both still point at `0.10.11`, so the whole
fleet stays on mixfairy and only a site that pins `/corals/square-shop/0.11.0/square-shop.js`
reaches this version. That pin is the per-site flag; leaving the channels alone is what keeps the
blast radius at one site.

---

## Back-port debt

### Repaid here

The fork's `PROVENANCE.md` § "Back-port debt" asked for two things at the canonical source. Item 1 —
`client_request_ref` minting **and** the additive `mount`/`mountAll` exports — is done, and the cart
path is covered too, which the fork's version is not.

### 🔴 A false premise in the fork's note, corrected

`reef/apps/feelreef/src/lib/dynamic-corals/square-shop/PROVENANCE.md` says:

> The cart path (`startCartCheckout` → `POST .../square/catalog/cart`) is **UNCHANGED**: RSP
> (ejecta) exposes no `/api/v2/square/catalog/cart` route […]

**That is no longer true.** RSP registers `POST /api/v2/square/catalog/cart` at
`reef/apps/rsp/src/index.ts:1641` → `handleSquareCartCheckout`, and the DO behind it refuses a
missing `client_request_ref` with the same 400 as the instant route. The premise that justified
leaving the cart path alone is gone — and the cart path is the one a live seller with
`data-cart="header"` actually uses, so it was the half that mattered.

That note lives in the `reef` repo and is **not corrected by this PR**; it needs its own change
there. Until then, treat the fork as a tracked divergence that is now BEHIND this source on the cart
path.

### The mount contract is now under test (2026-08-29)

`mount` / `mountAll` have been exported since **0.11.0** — and until now **nothing in this repo drove
either of them**: `grep mountAll packages/dynamic-corals/square-shop/*.test.mjs` returned zero hits.
The exports existed to repay item 1 above, so the assertion that they *work* lived only in the
downstream fork, in a file that was about to be replaced by this one. That is the wrong place for it.

`mount-idempotency.test.mjs` now drives both, through the real exports:

- `mountAll()` mounts a host that is on the page, and stamps it `data-dynamic-coral-mounted="1"`;
- calling it again re-mounts **nothing** — the property feelreef's `Render.svelte` leans on, since it
  re-runs `mountAll()` on every client-navigation `onMount` and therefore re-scans every card that is
  already mounted;
- **idempotent is not inert**: a host that appeared since the last scan *is* mounted, while the
  already-mounted one is skipped in that same pass. Both halves are asserted in one arm, because a
  test that checks only one of them stays green on either bug;
- the control: clearing the stamp makes the host mountable again, which is what proves the stamp is
  the mechanism rather than a cached node list or an "already ran" flag.

Mounts are counted at the **catalog fetch**, not at a DOM side effect — a second mount of the same
host writes the same nodes over the first, so the host itself cannot tell one mount from two.

🔴 Recorded because it is the opposite of what "idempotent mount" invites you to assume: the guard is
in `mountAll`, **not** in `mount`. `mount(el)` re-fetches and re-renders whatever it is handed — that
is what makes it the imperative entry point the tests (and feelreef's
`cart-client-request-ref.svelte.test.ts`) drive directly. Asserted as-is, so that if it ever does
become a no-op, that contract change is caught here rather than as a card silently failing to redraw.

Control arms, both measured before commit and both restored (`cmp` against the saved copy →
identical):

| arm | reddened |
|---|---|
| the `data-dynamic-coral-mounted` check dropped from `mountAll` | 5 assertions — the idempotency one plus the stamp control |
| `mountAll` made inert after its first call | 5 assertions — the "a new host still mounts" ones |

Note the two sets are **not** the same five. Over-mounting and inertness are opposite bugs, and
neither hides behind the other here.

**No version bump for this.** `square-shop.js` is unchanged — this is a test and this note. A new
registry version would publish an artifact byte-identical to 0.11.4 apart from its stamp, and a
version number in this registry means the client contract moved.

### Still open

1. **Re-vendor this file into the feelreef fork** (and re-pin its sha256 in
   `vendor-pristine.test.ts`) — `reef#592`, OPEN.

   `apps/feelreef/src/lib/dynamic-corals/square-shop/square-shop.js` in `reef` is this file at
   **0.11.5**, pinned by sha256 in `apps/feelreef/src/lib/corals/square_shop/vendor-pristine.test.ts`.
   Two debts, one repair, which is why they are one entry: the ref contract on both paths, and —
   found 2026-09-14 — the cart-collapse defect. The fork's `loadPersistedCart` still holds the
   ghost-reconcile against a per-ITEM index (`itemsById`), so feelreef's own SPA cart drops every
   sibling variation the shopper picked: the same defect, on a second live surface, with a buyer's
   order behind it. Reproduced mechanically against a copy of the fork (md5-identical to the file
   in `reef`; nothing there was written).

   The repair is a **re-vendor of this file at 0.11.15 or later plus a new sha**, never a
   hand-patch of the one line: a hand-patched copy makes the pin guard a file no build can
   reproduce, which is the opposite of what the pin is for. Port `cart-variant-collapse.test.mjs`
   with it — that basket is what decides the question either way.

   **In progress 2026-08-29** on reef branch `chore/square-shop-vendor-0.11.5`, vendoring **0.11.5**
   — which predates every fix above and is no longer the version to land.

   🔴 Read the version numbers here carefully, because they moved for two different reasons. The
   reconcile was scoped as "publish 0.11.5, adding the `mount`/`mountAll` exports". Those exports had
   been here since **0.11.0** — the fork's `PROVENANCE.md` listed them as its one un-repaid
   feelreef-only feature right up to the day of the reconcile, and the "Repaid here" paragraph above
   had already contradicted it. Measured on the trees rather than read off either note: zero
   fork-only functions, the same three RSP endpoints, all 18 of the fork's `data-*` attributes
   present here. **0.11.4 was already a superset of the fork**, so there was nothing to port and no
   reason to publish.

   0.11.5 exists anyway, for a reason found by doing the vendor rather than by planning it: the
   vendored file tripped feelreef's `raw-nul-byte` lint, and the two literal control bytes behind
   that are a real defect in this file (see the 0.11.5 entry). So the branch name turned out right,
   and the version it names is not the one it was named for.

🩸 This section read **3, 2** — the 2026-09-14 entry was inserted above a `2.` that was already the
same debt, so one obligation was written down twice, in two places that would drift apart, under a
numbering that told you the list had been edited and not read. Merged 2026-09-14 (review round 2,
P3-2). One debt, one entry.
