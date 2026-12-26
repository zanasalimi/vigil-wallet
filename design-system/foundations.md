# Foundations

All values below are defined in [`tokens.json`](tokens.json). Names in `code` are token paths.

## Colour

A near-monochrome palette on true black (OLED friendly, maximum contrast) with three
status colours that carry meaning and are never used for decoration.

### Surfaces

| Token | Value | Use |
| --- | --- | --- |
| `semantic.background.canvas` | `#000000` | App background |
| `semantic.background.sheet` | `#0E0E0E` | Sheets and dialogs |
| `semantic.background.surface-1` | `#121212` | Cards, rows, inputs |
| `semantic.background.surface-2` | `#1B1B1B` | Secondary buttons, selected items |
| `semantic.background.surface-3` | `#262626` | Pressed and nested surfaces |
| `semantic.background.surface-4` | `#323232` | Tracks, inactive switches |
| `semantic.border.hairline` | `#FFFFFF` at 7% | Dividers inside surfaces |
| `semantic.border.control` | `#6E6E75` | Outline of inputs and inactive switches, 4.2 : 1 on black |

Elevation is expressed by lighter surfaces, not shadows. Surfaces never sit more than
two steps above their parent.

### Text

| Token | Value | Contrast on black | Use |
| --- | --- | --- | --- |
| `semantic.text.primary` | `#FFFFFF` | 21 : 1 | Titles, values, primary content |
| `semantic.text.secondary` | `#A1A1A8` | 8.2 : 1 | Supporting text, labels |
| `semantic.text.tertiary` | `#6E6E75` | 4.2 : 1 | Icons and decoration. Text that informs uses secondary |
| `semantic.text.disabled` | `#4A4A50` | 2.4 : 1 | Disabled controls only, never information |

### Status

| Token | Value | Meaning |
| --- | --- | --- |
| `semantic.status.safe` | `#34D35A` | Verified, passed, incoming value |
| `semantic.status.warning` | `#FFB020` | Uncertain, needs the user's attention |
| `semantic.status.danger` | `#FF4D4D` | Blocked, harmful, irreversible |
| `semantic.status.info` | `#4C8DFF` | Links and neutral information |

Each status colour has a `-bg` tint at 14% opacity for badges and banners. Status is never
conveyed by colour alone: it always comes with an icon, a guardian mood and words.

## Typography

[Geist](https://vercel.com/font) (SIL Open Font License) for everything, including numbers
and addresses. There is no monospace in the interface. Three weights only: Regular 400,
Medium 500, Semibold 600.

| Token | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `display-lg` | 52 / 56 | 600 | Portfolio balance |
| `display` | 44 / 48 | 600 | Amount entry, token price |
| `title-1` | 28 / 34 | 600 | Screen titles |
| `title-2` | 22 / 28 | 600 | Section titles, sheet headers |
| `title-3` | 18 / 24 | 600 | Card titles |
| `headline` | 17 / 22 | 600 | Primary buttons, emphasised rows |
| `body` | 16 / 22 | 500 | Default text |
| `callout` | 15 / 20 | 500 | Row subtitles, banners |
| `lead` | 16 / 23 | 400 | The sentence under a page heading |
| `sub` | 15 / 22 | 400 | The sentence under the bar title of a form page |
| `subhead` | 14 / 20 | 500 | Secondary labels, small buttons |
| `footnote` | 13 / 18 | 500 | Metadata, timestamps |
| `caption` | 12 / 16 | 500 | Badges, chart axes |

Large sizes use tighter tracking (−0.035 em at display), small sizes slightly looser.
All text scales with the system font size up to 200%; layouts reflow instead of truncating
amounts, addresses or warnings.

## Numbers and addresses

Money is the content of a wallet, so it gets its own rules.

- Tabular figures everywhere a number can change (`font-variant-numeric: tabular-nums`).
- Thousands separators always: `12,480.52`, never `12480.52`.
- Fiat: two decimals. Tokens: up to 4 significant decimals in lists, full precision in
  the transaction review. Tiny values show as `< 0.0001`, never as `0`.
- Negative values use a true minus sign (`−`), not a hyphen.
- Amounts are formatted from integer base units (`bigint`). Floating point is never used
  to compute or round a displayed value.
- Addresses in lists: first 6 and last 4 characters (`0x71C7…976F`). In any confirmation
  the full checksummed address is shown, grouped in fours, with the differing characters
  highlighted when it resembles a known address.
- Changing values roll digit by digit (odometer) on the `gentle` spring, each digit 22 ms after its neighbour.

## Spacing and layout

A 4 px grid with half steps for tight component internals.

`space.1` 4 · `1.5` 6 · `2` 8 · `2.5` 10 · `3` 12 · `3.5` 14 · `4` 16 · `5` 20 · `6` 24 · `8` 32 · `10` 40 · `12` 48

- Screen gutter: 16 px (`space.screen-gutter`). Content respects safe areas on both platforms.
- Gap between sections: 24 px. Gap between cards in a list: 8 px.
- Rows have a minimum height of 60 px; touch targets are at least 44 pt on iOS and 48 dp on Android.

## Radius

| Token | Value | Use |
| --- | --- | --- |
| `radius.xs` | 10 | Checkboxes, small chips, app icons in rows |
| `radius.sm` | 14 | Inputs, snackbars |
| `radius.md` | 18 | Small cards, list groups |
| `radius.lg` | 22 | Cards, banners, radio cards |
| `radius.tile` | 24 | Quick-action tiles |
| `radius.hero` | 26 | Hero and status cards, vault cards, alert cards |
| `radius.xl` | 28 | Sheets, large buttons |
| `radius.plate` | 36 | The white plate behind a QR code |
| `radius.full` | 9999 | Pills, avatars, switches |

Nested corners follow `inner = outer − padding` so curves stay concentric.

## Iconography

[Hugeicons](https://hugeicons.com) stroke set, 1.5 px stroke, on a 24 px grid. Sizes 18,
22 and 26 px (`size.icon-*`). Icons inherit text colour and are decorative unless they are
the only content of a control, in which case the control carries an accessible label.

Token and network logos are shown in a 40 px circle with a 16 px network badge at the
bottom right. Tokens without a verified logo get a neutral monogram, never a guessed image.

## Accessibility

- Contrast: text meets WCAG AA (4.5 : 1, or 3 : 1 at 18 px and above); controls meet 3 : 1.
- Every interactive element has a role, a label and a visible pressed state.
- Focus order follows reading order; sheets and dialogs trap focus and return it on close.
- Dynamic type up to 200%, bold text and increased contrast settings are honoured.
- Warnings are announced by screen readers when they appear, not only shown.
