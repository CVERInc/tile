# sponsor — the amount block

A visitor picks or types an amount and presses one button. That is the whole surface.

## Why it is not the `cta` section

Owner ruling, feelreef 金流表面主線 **D6a**. A generic action button has a destination and no
state; a sponsor block has an **amount** — a field somebody types into, a few suggested values, a
default the owner picked, and bounds. None of those grow out of a link, and the amount is the whole
shape of the thing, so it is its own coral rather than a `cta` wearing a costume.

## What it sends

It collects an amount. It does not implement a payment anything. On the press it POSTs to the
feelreef backend and follows the link the backend hands back:

```
POST <data-api-base>/api/v2/shop/sponsor
Content-Type: application/json

{
  "guild_id":           "site_…",                      // data-guild-id — who receives it
  "amount":             "5",                            // canonical decimal string, MAJOR units
  "currency":           "USD",                          // ISO 4217, data-currency (required)
  "redirect_url":       "https://site/page?dc_sponsor=done",   // omitted if the page has no location
  "client_request_ref": "0f1e…"                         // idempotency token, stable per amount
}

→ 200 { "url": "https://…" }   the coral navigates there
→ 403 { "error": "checkout_module_not_activated" }
                               the button comes back and the block says payments are not on yet
→ anything else                the button comes back with the generic error; nobody is sent anywhere
```

When the site's free `checkout` module is not active, the backend returns the specific 403 above.
The coral then says **“This site hasn't turned on payments yet.”** rather than presenting that
expected setup state as a generic failure. The sentence follows the page's language (see
[Language](#language)). A site can replace it with `data-not-activated-label`, following the same
pattern as `data-error-label`:

```html
<div data-dynamic-coral="sponsor" data-not-activated-label="這個網站還沒開通收款"></div>
<div data-dynamic-coral="sponsor" data-not-activated-label="このサイトはまだ決済を有効にしていません"></div>
```

Only the exact `403` plus `checkout_module_not_activated` response selects this sentence. Every
other unsuccessful response continues to use `data-error-label` (or its existing default).

🔴 **`data-api-base` is required, and there is no default.** It used to fall back to
`https://feelreef.com`, and that address answers this route on no deployment that exists: the front
door there is a Pages app naming no `/api/v2/shop/*` route of its own, a path it does not name falls
through to the legacy Python backend, and that backend carries `catalog`, `catalog/item` and `cart`
under this prefix and no `sponsor`. The serving plane that does answer it sits on its own hostname,
a different one per environment — a fact about where the *site* was deployed, which a coral cannot
know and must not guess. So the attribute is the only source of the origin, and a trailing slash on
it is treated as typing.

A mount that does not name one therefore does not render a button. It says the block is not set up
and marks its container `data-dc-sponsor-unmounted="data-api-base"` — the same honest degrade a
mount with no `data-guild-id` gets, and each names which attribute it refused over, because the two
send whoever built the page to different places. The alternative was a button that collects an
amount, posts it to a 404, and reads as a backend outage to the visitor while reading as a working
block to everyone else.

🔴 **`data-currency` is required too, and there is no default.** The currency belongs to the seller,
which a coral cannot know, and a guessed one does not even fail: the backend would mint a link for the
right number in the wrong money. So a mount without it refuses the same way, marked
`data-dc-sponsor-unmounted="data-currency"`:

```html
<div data-dynamic-coral="sponsor" data-guild-id="site_…" data-api-base="https://…"
     data-currency="USD" data-presets="5,10,25"></div>
```

**`amount` travels as a decimal string in major units.** The widget checks the ISO 4217
minor-unit precision for the configured code. Unknown codes and codes without a numeric
minor unit use the missing-currency refusal. Only the backend converts the wire amount
for payment.

## Amounts and presets

The field, URL, default, presets and page bounds share the same number rules. Use at most
32 characters per amount. The default range is 1 through 1000000. A page may set its
own range up to an absolute charge limit of 99999999.99 major units. An invalid bound
blocks submission. Amounts must be positive and fit the currency without rounding.

- USD accepts `5.50` and `5,50`. JPY requires whole amounts. For KWD write `1.500` for
  one and a half, or `1500` for fifteen hundred. The ambiguous `1,500` is refused for
  currencies with three or more fraction digits.
- Group thousands with commas (`1,234.50`, `1,00,000`) or a single consistent space
  (`1 234,50`). Regular spaces, narrow no-break spaces and no-break spaces are supported.
  Signs, tabs, line breaks and extra spaces inside a number are refused.
- Around the whole amount, regular spaces, tabs, CR, LF, no-break spaces, narrow
  no-break spaces and ideographic spaces (U+3000) are ignored. They count toward
  the 32-character limit. Encode a URL space as `%20`.
- With `data-presets="5,10,25"`, each comma starts another suggestion. If the attribute
  contains a pipe, only pipes separate entries. For example, `data-presets="5,50|1,000"`
  suggests 5.5 and 1000 in USD. Invalid entries and duplicates are skipped.

🔴 **Which rail the money lands on is not decided here.** The backend routes it to whatever the site
owner connected. Adding a rail must never mean editing this coral.

## Language

The block's own copy (the field label, the button and the four messages) ships in English,
Japanese, Traditional Chinese, Simplified Chinese and Korean. The language is `data-locale` when the
container names one, otherwise the page's `<html lang>`, otherwise English. A language without copy
reads English.

A `zh` tag reads Simplified Chinese when it says `Hans` or names the CN or SG region, and Traditional
Chinese otherwise, a plain `zh` included. The square-shop coral reads tags the same way, so two
blocks on one page agree.

Each `data-*-label` still wins over the copy of any language. `data-title` and `data-note` have no
default in any language.

## The deep link

`?amount=5` on the page URL starts the field at 5 — that is how "sponsor me $5" travels as a
link (feelreef 金流表面主線 **D23**). `data-amount-param` renames the parameter.

🔴 **The URL prefills the field, and that is the entire extent of its authority.** Anyone can write
that URL. The amount that is actually charged is read back out of the field at the moment of the
press and re-validated there, so a visitor who types over the prefill overrides the link completely,
and a link carrying nonsense simply does not prefill. All of that happens in a browser the sender of
the link may control, so it is honesty about which value is the real one, not a security property:
the server re-validates the amount it receives before minting anything.

`sponsor-mount.test.mjs` presses the button with a link saying 500 and a field edited to 120, and
asserts on what left over the wire. It also runs a deliberately wrong mount through the same fixture
and requires it to be caught — a harness that cannot fail would not be evidence.

## Shape

`sponsor-core.mjs` is the brain: amounts, config, markup, the mount, the request. `sponsor-client.mjs`
is the few lines that find `[data-dynamic-coral="sponsor"]` and hand each one over. `sponsor.js` is
BUILT from those two — do not edit it. `fake-dom.mjs` is a test fixture and never ships.

Publishing is the registry chain, not a copy: bump `package.json` → `node ../build.mjs sponsor` →
repoint `../registry/manifest.json` → `../registry/deploy.sh`. Reaching a live site also needs the
runner image rebuilt (`runner-deploy.yml` takes a `tile_lab_ref`); a reef deploy does not carry it.

<!-- coral metadata: start (generated by catalog-readme.mjs) -->
## sponsor metadata

Lets a visitor enter an amount and requests a checkout link from the connected backend.

Author: `official`.

### Embed

```html
<div data-dynamic-coral="sponsor" data-guild-id="YOUR_GUILD_ID" data-api-base="YOUR_BACKEND_ORIGIN" data-currency="USD"></div>
<script type="module" src="https://feelreef.com/corals/sponsor/v0/sponsor.js"></script>
```

### Attributes

| Attribute | Type | Required | Default | Purpose |
|---|---|---|---|---|
| `data-dynamic-coral` | enum | yes | — | Selects the sponsor coral. Values: `sponsor`. |
| `data-guild-id` | string | yes | — | Seller the checkout link is created for. |
| `data-api-base` | url | yes | — | Backend base serving the sponsor route; trimmed with trailing slashes removed, without scheme validation. |
| `data-currency` | string | yes | — | ISO 4217 currency code. |
| `data-currency-symbol` | string | no | — | Displayed symbol; defaults to the currency code. |
| `data-presets` | string | no | — | Suggested amounts separated by pipes if any pipe is present, otherwise by commas. |
| `data-default-amount` | string | no | — | Initial amount when the URL has no amount. |
| `data-min` | number | no | `1` | Smallest accepted amount in major units. Compared in integer minor units. |
| `data-max` | number | no | `1000000` | Largest accepted amount in major units. Compared in integer minor units. |
| `data-amount-param` | string | no | `amount` | URL query key used to prefill the amount. |
| `data-title` | string | no | — | Heading override. |
| `data-note` | string | no | — | Supporting text override. |
| `data-locale` | string | no | — | Language of the block's own copy: English, Japanese, Traditional Chinese, Simplified Chinese or Korean. Falls back to the page's HTML lang; any other language reads English. |
| `data-amount-label` | string | no | `Amount` | Amount field label override. Localized; the English text is shown here. |
| `data-submit-label` | string | no | `Sponsor` | Submit button label override. Localized; the English text is shown here. |
| `data-invalid-label` | string | no | `Enter an amount to sponsor.` | Invalid amount message override. Localized; the English text is shown here. |
| `data-error-label` | string | no | `Could not start that just now — try again.` | Request error message override. Localized; the English text is shown here. |
| `data-not-activated-label` | string | no | `This site hasn't turned on payments yet.` | Message for a site without collection activated. Localized; the English text is shown here. |
| `data-unconnected-label` | string | no | `Sponsoring is not set up on this site yet.` | Message for a site without a connected payment account. Localized; the English text is shown here. |

<!-- coral metadata: end -->
