# Patterns

How components combine to solve the recurring problems of a security-first wallet.

## Risk levels

Every transaction, signature and connection is assessed and shown at one of three levels.
The level decides the friction, not just the colour.

| Level | Badge | Guardian | Signing |
| --- | --- | --- | --- |
| Safe | "Looks safe", green | OK | Primary button, one tap |
| Caution | "Check this", amber | Warn | Intent card must match, then hold to confirm |
| Danger | "Blocked", red | Alarm | Disabled. The reason is shown with what to do instead |

Rules:

- When Vigil cannot assess something, the level is Caution at minimum, never Safe.
- Danger is rare and always blocking. Warnings that can be ignored are Caution.
- The reason is always written out, specific to this transaction.

## Signing

The order of the signing screen is fixed so users learn where to look:

1. Who is asking: dapp domain and verification status, or "You" for wallet actions.
2. Risk badge.
3. Balance change card: what leaves, what arrives, what permissions are granted.
4. Intent card when the level is Caution.
5. Details, collapsed: network, fee, contract, raw data.
6. Actions pinned at the bottom.

Warnings sit above the scrollable content and stay visible. Signing screens block
screenshots and screen recording.

## Address safety

- Recipients are confirmed by the full address, not a shortened one.
- New address: neutral note, "You haven't sent to this address before."
- Similar to a known address: warning, with the differing characters highlighted side by side.
- Contract address: note with the contract's name and verification status.
- Pasted address that differs from the last copied one: warning about clipboard tampering.

## Errors

Every error states what happened, why if known, and what to do next.

| Situation | Pattern |
| --- | --- |
| Field validation | Inline error below the field, shown on blur or submit, not while typing |
| Action failed | Toast with retry, the screen keeps the user's input |
| Simulation unavailable | Caution banner "Couldn't check this transaction", hold to sign |
| Transaction would fail | Reason shown, sign disabled by default to save gas |
| Backend unreachable | Persistent "Limited protection" banner; sends still work |
| Offline | Cached balances with "Updated 5 min ago"; actions needing the network disabled |

## Loading

- Under 150 ms: nothing.
- Under 2 s: skeletons at final size, or the guardian scanning during simulation.
- Longer: progress text that says what is happening ("Checking with 3 sources").

## Empty states

Guardian at rest, one line saying what will appear here, and the action that fills it.
Example: "No approvals yet. When you let an app use your tokens, it shows up here."

## Backup

Until a backup exists, a persistent banner stays on the home screen and the first receive
shows a warning sheet. Backup is never forced before the user can explore.

## Duress mode

The decoy wallet uses exactly the same screens, timings and components as the real one.
No component may render differently based on which PIN was used.

## Copy

- Sentence case everywhere, including buttons.
- Buttons are verbs: "Send", "Revoke", "Hold to sign". Never "OK" or "Yes".
- Numbers and units together: "0.25 ETH", "$12.40", "24 hours".
- Time is relative when recent ("2 min ago"), absolute when older ("8 Dec, 14:02").
