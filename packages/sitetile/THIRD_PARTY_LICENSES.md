# Third-party licences

sitetile itself is MIT (see the repository's `LICENSE`). It also embeds artwork from the projects
below — **embeds**, not depends on: the SVG path data is copied verbatim into `src/lib/*.mjs` and
inlined into built pages, so these notices travel with anything sitetile renders, not merely with
this source tree.

---

## Lucide — ISC

Line icons, inlined by `src/lib/lucide.mjs` (path data copied verbatim from `lucide-static` v1.23.0).
<https://lucide.dev>

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### Feather — MIT

Lucide began as a fork of Feather, and Lucide's own licence carries a second notice for the icons
derived from it. Seven of the icons inlined here are on that list, so the notice applies and is
reproduced in full:

`chevron-left`, `chevron-right`, `external-link`, `maximize`, `moon`, `shopping-bag`, `x`

```
The MIT License (MIT)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Simple Icons — CC0-1.0

Brand and social marks, inlined by `src/lib/brands.mjs` (path data copied verbatim from
`simple-icons` v13). Lucide dropped brand icons in 2023 over trademark concerns, which is why the
marks come from here instead. <https://simpleicons.org>

The icons are dedicated to the public domain under
[CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/), so no attribution is required — it is
given anyway.

**Trademarks are not covered by that dedication.** Each brand's name and mark remain the property of
its owner. sitetile renders them for nominative identification only: linking a site to its owner's
own profiles on those services. Using them to imply endorsement by, or affiliation with, those
companies is not something this licence can grant.

---

## PDF.js — Apache-2.0

Not embedded: `astro/pdfjs-pass.mjs` copies files of the npm package `pdfjs-dist` into the build
output of a site whose book is a PDF, and into no other site's. <https://github.com/mozilla/pdf.js>

The licence files the package ships are copied with them, each beside what it covers: PDF.js itself
(`LICENSE`), the character maps (`cmaps/`), the colour profile (`iccs/`), the Foxit and Liberation
fonts (`standard_fonts/`) and the image decoders (`wasm/`).

### core-js — MIT

The two scripts come from the package's `legacy/` build, which also contains parts of core-js v3.51.0.
`pdfjs-dist` does not ship its licence, so the pass copies it from the npm package `core-js` of that
version, as `LICENSE-core-js.txt` beside the scripts. <https://github.com/zloirock/core-js>

```
Copyright (c) 2013–2025 Denis Pushkarev (zloirock.ru)
Copyright (c) 2025–2026 CoreJS Company (core-js.io)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
