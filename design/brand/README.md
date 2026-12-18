# The ຫຼິ່ນໃສດີ tag (Dec 2026)

Kar's marker-handstyle tag of the Lao name, used as the logo since the
rename to Linshdee. Cream letters with a coral offset shadow at night, ink
letters with a coral shadow by day.

| File | What it is |
| --- | --- |
| `tag.png` | Kar's original artwork, the source of everything else |
| `build.py` | Traces `tag.png` (needs its intermediate `cream.png` mask and `lab.npy` component labels, not checked in — they come from a colour threshold of `tag.png`): cream mask → vector outlines (potrace) and each letter's centre line (skeleton) → `tag.json` |
| `brand.py` | Builds the SVGs below from `tag.json`, plus the header tags in `assets/` |
| `tagfull-night.svg`, `tagfull-day.svg` | The whole tag, still: letters, underline swoosh, dotted route, pin |
| `splash-tag.svg` | The animated tag inlined in `index.html`'s splash (letters revealed by a mask drawn along each centre line) |

Where it's used:

- **Splash** (`index.html`): `splash-tag.svg` over `assets/splash-night.jpg` /
  `assets/splash-day.jpg`, which follow the theme (light, dark, or auto by
  the clock). It writes itself once a day; other launches show it already
  drawn, and reduced motion never animates it. A tap skips it.
- **Headers** (`brandTagHtml()` in `js/app.js`, the top bar in `index.html`):
  `assets/tag-night.svg` / `assets/tag-day.svg`, letters only.
- **Icon** (`assets/logo.svg`, `logoMark()` in `js/app.js`,
  `design/icon-source/icon.html`): the coral pin with the tag's ຫ inside.
- **Share image** (`assets/og-default.png` from `design/icon-source/og.html`).

Re-render the PNGs (web icons, `app/assets/*` for `npm run icons`, the share
image) by opening the HTML sources at the sizes noted in
`design/icon-source/README.md` and screenshotting them.
