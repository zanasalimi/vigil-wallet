# Components

Every component implements all the variants and states listed here, on both platforms.
States not listed for a component do not apply to it. Shared states:

| State | Treatment |
| --- | --- |
| Default | As specified |
| Pressed | Press physics (see [motion](motion.md#press-physics)); surfaces step one level lighter |
| Disabled | `opacity.disabled` (0.35), no press response, announced as disabled |
| Loading | Content replaced by a spinner or skeleton in place; size does not change |
| Error | `status.danger` text and a message below; shakes once on submit |

## Actions

### Button

| Variant | Background | Text | Use |
| --- | --- | --- | --- |
| `primary` | `action.primary` | `action.on-primary` | The one main action of a screen |
| `secondary` | `action.secondary` | `action.on-secondary` | Alternatives |
| `ghost` | transparent | `text.secondary` | Low-emphasis actions, "Cancel" |
| `destructive` | `action.destructive` | `action.on-destructive` | Irreversible removal, revoke all |
| `destructive-soft` | `status.danger-bg` | `status.danger` | Reversible danger, revoke one |
| `confirm` | `action.confirm` | `action.on-confirm` | Approve a verified safe action |

| Size | Height | Radius | Type |
| --- | --- | --- | --- |
| `lg` | 56 | 28 | `headline` |
| `md` | 48 | 24 | `body` semibold |
| `sm` | 36 | 18 | `subhead` semibold |

Full width by default, `auto` width optional. Optional leading icon. One primary button per
screen. States: default, pressed, disabled, loading.

### Hold-to-confirm button

A primary or destructive button that must be held for 1.2 s, with a progress ring and a
label that morphs from "Hold to sign" to "Signing". Used when the transaction could not be
checked or carries a warning. Releasing early drains the ring. The accessible action is a
two-step confirmation instead of a hold.

### Action tile

The square quick actions on the home screen (Send, Receive, Swap, Vault). Icon in a
rounded square, label below. The first tile may be `primary` (white). Each tile's icon has
its own micro-animation on press.

### Icon button

Icon-only control in a 44 / 48 touch target, circular `surface-1` background or bare.
Always has an accessible label.

## Inputs

### Text field

`surface-1`, radius 14, height 52, label above, helper or error below. States: default,
focused (hairline brightens), filled, error, disabled. Paste and scan accessories on the
right where relevant.

### Address field

Text field specialised for recipients: accepts address, ENS or QR. Resolves ENS live and
always shows the resolved address. Shows a warning row when the address is new, a contract,
or similar to one in the history (see [patterns](patterns.md#address-safety)).

### Amount input

`display` size number with the token symbol, fiat equivalent below, a max button, and a
fiat/token swap. Formats with separators as the user types. Error when above balance or
when gas cannot be covered, stating exactly how much is missing.

### PIN pad and PIN dots

Six dots and a numeric keypad (round keys on iOS, platform layout respected on Android).
States: idle, entering, wrong (shake and red dots), locked out (countdown, keys disabled).
Biometric key in the bottom left when available. Delete on the right.

### Seed phrase grid and word picker

Twelve numbered words in a two-column grid, hidden until revealed, screenshot-blocked.
Verification picks three random positions from a shuffled set. Import uses an in-app word
picker with BIP-39 autocomplete instead of the system keyboard.

### Switch, checkbox, radio card

- **Switch:** 52 × 32, green when on, thumb on `snappy`.
- **Checkbox:** 26 px, radius 9, white with a drawn check when on.
- **Radio card:** full-width selectable card (gas speed, vault delay) with title, subtitle
  and a value on the right; the selected card lifts to `surface-2`.

### Segmented control and tabs

Pill track on `surface-1`; the selected indicator slides on `smooth` and stretches between
positions. Used for chart ranges, asset/activity tabs and network filters.

### Slider

Elastic slider for amounts and percentages: stretches past its ends with resistance and
snaps back on `bouncy`. Ticks at 25 / 50 / 75 / 100% with a selection haptic on iOS.

## Content

### List row

60 px minimum, leading avatar or icon, title and subtitle, trailing value and sub-value.
Variants: token, transaction, approval, contact, setting (with chevron or switch),
navigation. Swipe actions on approval rows (revoke) with an armed state that turns red.

### Token avatar

40 px circle with the token logo and a 16 px network badge. Fallback monogram for tokens
without a verified logo. Spam or unverified tokens never show a logo.

### Card

`surface-1`, radius 22, 16 px padding. Groups related rows; no nested cards deeper than one level.

### Balance and price display

`display-lg` or `display` with odometer digits, a delta below (triangle icon, amount,
percentage, period) in `status.safe` or `status.danger`.

### Chart

Smooth monotone line, coloured by the period's direction, with a dashed baseline at the
opening value. Scrubbing shows a cursor, dims the future part of the line and updates the
price and delta above it. Ranges: 1H, 1D, 1W, 1M, 1Y.

### Chip and badge

- **Chip:** selectable pill for filters and networks, with optional logo.
- **Badge:** small status label (`safe`, `warning`, `danger`, `neutral`) with tinted background.

### Risk badge

Pill with the guardian at the matching mood and a label: "Looks safe", "Check this",
"Blocked". The single most important status element; never used for anything else.

### Skeleton

Surfaces at their final size with a slow shimmer. Shown after 150 ms of loading so fast
responses do not flash.

### Empty state

Guardian in idle or sleep mood, one-line title, one line of help, at most one action.

### QR code

High-contrast QR on white with rounded modules and quiet zone, address below with copy.

## Security surfaces

### Balance change card

The core of the signing screen. One row per asset that changes: what leaves in white with
a minus, what arrives in green with a plus, approvals granted listed separately with the
spender and amount. Uses exact amounts from simulation.

### Intent card

Asks what the user wants to do (Send, Swap, Approve, Sign in, Other) and shows whether the
simulated outcome matches. Matched: green check. Mismatch: red, signing locked, with the
specific difference stated.

### Approval row

Token, spender (name or address), amount ("Unlimited" in red when unlimited), age, risk
badge, revoke action.

### Banner

Full-width message inside content. Variants: `info`, `warning`, `danger`, `backup`
(persistent until backup is done), `limited-protection` (backend unreachable). Icon,
title, one line, optional action. Danger banners cannot be dismissed.

### Alert card

Security alert in the Alerts centre: severity, what happened, which approval is affected,
time, and a one-tap action (Revoke). Acknowledged alerts fade to secondary.

### Pending transaction

Row with progress, status text and two actions: Speed up and Cancel, opening a sheet with
gas options and the exact cost of each.

### Vault queue item

Queued withdrawal with amount, destination, a countdown to execution and Cancel, which
requires the guardian.

## Overlays

### Bottom sheet

Radius 28 at the top, drag handle, title, content, actions pinned to the bottom above the
safe area. Detents: content height, medium, large. Multi-step sheets slide content
horizontally between steps.

### Dialog

Centred, radius 28, title, body, up to two actions stacked vertically. Used only for
decisions that block the flow.

### Toast and snackbar

- **iOS:** compact capsule that expands from the Dynamic Island area.
- **Android:** snackbar from the bottom with an optional action (Undo).
Auto-dismiss after 4 s; announced by screen readers.

### Push alert

System notification with the Vigil icon, a severity word and a generic description.
Amounts and addresses are never shown on the lock screen.

## Navigation

### Tab bar

Home, Approvals, Vault, Settings. Icons with labels, selected state in `text.primary`,
selection thumb sliding on `smooth`, badge for unread alerts on Home. iOS: bottom bar with blur. Android: navigation bar following
Material conventions.

### Navigation bar

Back, centred title on iOS / leading title on Android, up to two trailing actions.
Large-title variant on root screens.
