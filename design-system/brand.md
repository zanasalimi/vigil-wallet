# Brand

## The mark

<img src="brand/vigil-app-icon.svg" width="96" alt="Vigil app icon">

Two upright pills: the open eyes of a guardian that keeps watch after you sign. The mark is
the guardian at rest, drawn with exactly the proportions of the animated eyes in the app,
so the icon on the home screen and the character inside the app are the same shape.

| Asset | File | Use |
| --- | --- | --- |
| Mark | [`vigil-mark.svg`](brand/vigil-mark.svg) | In-app, lockups, documents. Uses `currentColor`. |
| App icon | [`vigil-app-icon.svg`](brand/vigil-app-icon.svg) | iOS icon, store listings, favicon. 1024 × 1024. |
| Android adaptive foreground | [`android-adaptive-foreground.svg`](brand/android-adaptive-foreground.svg) | Adaptive icon over a `#000000` background layer. |
| Android monochrome | [`android-monochrome.svg`](brand/android-monochrome.svg) | Themed icons on Android 13+. |

### Construction

- Each eye is a pill with a width-to-height ratio of 22 : 39.3 and fully rounded ends.
- The gap between the eyes is 20.2 units, just under one eye width.
- On the app icon the mark spans 46% of the canvas width and sits on the optical centre.
- On the Android adaptive icon the mark spans 40% of the canvas, inside the 66 dp safe zone
  for every mask shape.

### Rules

- Clear space on every side is at least one eye width.
- Minimum size is 16 px wide on screen.
- White on black, or black on white. No other colours, gradients, outlines, shadows or glow.
- Never stretch, rotate, add pupils or animate the static mark. Expression belongs to the
  in-app guardian only.

### Lockup

The mark followed by the word **Vigil** in Geist Semibold, tracking −0.045 em. The mark's
height is 0.77 × the font size, vertically centred on the word, with a gap of one third of
the font size. Example: 30 px type, 23 px mark, 10 px gap.

## The guardian

Inside the app the mark comes alive as a pair of eyes that react to what is happening.
It is the product's voice without words, so it is used sparingly and always means something.

| Mood | Shape | Colour | When |
| --- | --- | --- | --- |
| Idle | Tall pills, slow blink every 3–6 s | White | Home, lock screen |
| Scanning | Slightly narrower, eyes follow progress | White | Simulation running |
| Happy | Wider, curved bottom (smile) | White | Action completed |
| OK | Wider, curved bottom | Safe green | Transaction or check passed |
| Warn | Tilted inwards | Warning amber | Needs attention |
| Alarm | Large, wide apart | Danger red | Blocked or under attack |
| Sleep | Closed lines | `#8A8A90` | Locked, background, offline |

The guardian never replaces text. Every state it shows is also written in words.

## Voice

Vigil speaks like a calm, competent friend who knows security.

- **Plain words.** "This lets the site spend all your USDC, forever" rather than
  "Unlimited ERC-20 allowance detected".
- **Specific.** Name the amount, the token, the address and the time. Never "something
  went wrong".
- **Tell the next step.** Every warning and error ends with what the user can do.
- **No blame, no drama.** No exclamation marks, no "Oops", no fear words when a fact will do.
- **Short.** Titles under 6 words, body under 2 lines where possible.

| Do | Don't |
| --- | --- |
| Couldn't check this transaction. Hold to sign anyway. | Simulation failed! Proceed at your own risk!! |
| This address looks like one you've used, but it isn't. | Address poisoning attack detected. |
| Back up your wallet to receive funds safely. | You MUST back up NOW. |

## Naming

- Product: **Vigil**. Never "Vigil Wallet App" or "VIGIL".
- Features: Vault, Guardian, Intent check, Alerts. Capitalised as proper nouns only in
  navigation and titles.
- Crypto terms keep their standard spelling: ETH, USDC, Permit2, EIP-712, WalletConnect.
