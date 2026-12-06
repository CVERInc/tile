# @tile/site-runtime

The site renderer's own page scripts, built as one flat, versioned folder of plain `.js` files with a
`manifest.json`. A host can then load them from a script origin other than the site's own:

```
<SCRIPT_BASE>/site-runtime/<version>/<file>.js
```

(`SCRIPT_BASE` and the URL grammar are in `packages/sitetile/astro/src/lib/script-base.mjs`.)

When `SCRIPT_BASE` is unset, the renderer emits what it always has — byte for byte. When
`SCRIPT_BASE` is set, the layout and language chooser emit `#rf-site-data` in `<head>` and load the
four data-driven entries (`head.js`, `age-gate.js`, `canonical-redirect.js`, `language-chooser.js`)
from `<SCRIPT_BASE>/site-runtime/<version>/`. No version has been published yet; publishing is a
deployment's own step.

```
node packages/site-runtime/build.mjs [--out DIR] [--commit SHA]
node packages/site-runtime/build.test.mjs
```

What the build guarantees, and refuses to write otherwise, is in the header of `build.mjs`. What
the folder contains, and what it does not contain yet and why, is in `entries.mjs`.
