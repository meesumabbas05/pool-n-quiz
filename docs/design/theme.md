# Visual theme: Bahar-e-Danish (owner-approved, 2026-12-18)

The owner approved [mockup.png](mockup.png) (source: [mockup.html](mockup.html)). It is built from
the Bahar-e-Danish logo: deep teal-green with gold. Match the mockup's look. This file is binding
for colours, the logo and the rules below; layout details may follow the mockup.

## Colour tokens (CSS custom properties)

| Token | Value | Use |
|---|---|---|
| `--teal-900` | `#0b2a2a` | darkest header / gradient end, body text on gold |
| `--teal-800` | `#123d3a` | headings on light backgrounds |
| `--teal-700` | `#1a5a50` | primary (selected option, links, admin nav) |
| `--teal-500` | `#2e8a72` | gradient highlight, focus ring |
| `--teal-50` | `#eaf4f0` | selected option background, letter badges |
| `--gold-600` | `#b8873a` | gold button shadow, "Question 7 of 20" label |
| `--gold-500` | `#d0a24e` | gold gradient, dividers, pattern dots |
| `--gold-300` | `#ecc97c` | timer, header accents, card bottom edge |
| `--gold-100` | `#f8ecd2` | soft gold backgrounds (notices) |
| `--ivory` | `#fbf7ee` | page background (with a faint gold dot pattern) |
| `--ink` | `#14302d` | body text |
| `--danger` | `#b3261e` | errors, destructive admin actions (void, delete) |

Contrast: body text and buttons must meet WCAG AA (4.5:1 for text). The gold button carries
`--teal-900` text, never white.

## Logo

`apps/web/public/brand/logo-{96,192,512}.webp` (transparent background; 6, 18 and 72 KB). Use 96 in
compact headers (shown at about 38 px), 192 where it is shown up to about 96 px, 512 only on the
home page hero (shown at about 150 px). Always give width and height attributes and `alt`
("Bahar-e-Danish"). The logo is an image file in `public/`, never inlined into JS or CSS.

## Pieces

- **Hero header** (home page, candidate language-choice and identity screens): radial teal gradient,
  logo centred, title in white, subtitle in `--gold-300`, rounded ivory sheet overlapping its bottom.
- **Quiz bar** (question screens): teal gradient bar with the small logo, quiz title, and the timer
  in a gold-bordered pill; a gold progress bar under it.
- **Cards**: white, radius 18 px, a 2 px gold bottom edge and a soft shadow.
- **Options**: large rounded tap targets (at least 48 px high), a round letter badge; selected =
  teal border, `--teal-50` background, teal badge with gold letter.
- **Primary button**: gold gradient (`--gold-300` to `--gold-500`) with `--teal-900` text and a
  `--gold-600` bottom shadow. Secondary button: white with a teal border.
- **Urdu**: Noto Nastaliq Urdu (already self-hosted), right to left, generous line height; mirror
  layouts (badges, arrows, progress direction) under `dir="rtl"`.
- **Admin**: same tokens. A teal top bar with the small logo and "Bahar-e-Danish Quiz Admin", ivory
  page, white cards for forms and tables, gold primary buttons, teal secondary, red destructive.
  Tables: teal header row text, zebra rows in ivory, comfortable padding; usable at 1024 px and on a
  tablet.
- **States**: visible focus ring (`--teal-500`, 3 px) on every interactive element; disabled =
  reduced opacity; loading = a small gold spinner or text, never a blank page.

## Limits

- The candidate first-load budget (`pnpm --filter @quiz/web check:budget`, 120 KB gzip) must still
  pass. Images in `public/` are not counted, but keep them to the files above.
- No new runtime dependencies and no CSS framework. Plain CSS with custom properties.
- Admin CSS never loads on `/q/*`; candidate CSS stays in the candidate chunk.
- Respect `prefers-reduced-motion` for any transition.
