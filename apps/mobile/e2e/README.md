# End-to-end flows

[Maestro](https://maestro.mobile.dev) flows, one file per flow. They drive the real app on
an emulator, so they check what the unit tests cannot: that the screens, the native signer and
the Rust core agree with each other and with the expected behaviour.

| Flow                                                 | What it checks                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `01-onboarding-create`                               | Create a wallet, PIN rules, backup choice, Home on Sepolia              |
| `02-onboarding-import-12`, `03-onboarding-import-24` | Import a recovery phrase through the native picker                      |
| `04-backup-and-restore`                              | Phrase check, backup warnings, restore from the phrase                  |
| `05-lock-unlock-lockout`                             | Auto-lock, nothing visible while locked, delays that survive a kill     |
| `06-duress-parity`                                   | The lock screen and settings reveal nothing about a second wallet       |
| `07-receive`                                         | Receive, copy, share, test-network notice                               |
| `08-send-sepolia`                                    | Recipient checks, lookalike warning, amount rules, native sheet, result |
| `09-signing-caution-hold`                            | Caution needs a hold; cancel, reject and sign                           |
| `10-blocked-refusal`                                 | Blocked sheets offer only Close                                         |
| `11-walletconnect-connect`                           | Safe, Caution and Blocked connect screens, sessions                     |
| `12-walletconnect-request`                           | Chain switch, watch asset, expiry, queue, rate limit                    |
| `13-walletconnect-refusal`                           | `eth_sign`, typed data and other refused requests                       |
| `14-settings-network-mode`                           | Settings and the mainnet switch                                         |

Flows that need something from outside say so in their first lines and fail early without it.

## Running on Android

1. Start one emulator (API 34 or newer, no Google account needed) and install a debug build.
   The build must provide the test hooks listed below.
2. For a development build, start Metro and pass its address: `-e METRO_URL=http://10.0.2.2:8081`.
3. For the WalletConnect, signing and send flows, start the test dapp and the backend:
   `just dev`, then the dapp, and pass `-e DAPP_URL=http://10.0.2.2:<port>`.
4. Run:

```
just e2e                                  # every flow
just e2e --include-tags=onboarding        # one group (tags: onboarding, backup, lock, duress,
                                          #   receive, send, signing, walletconnect, settings)
just e2e -e FUNDED_MNEMONIC="..." apps/mobile/e2e/08-send-sepolia.yaml
```

The funded phrase and the unlisted token for the send and request flows come from the
environment and are never committed. Flows that import use the public BIP-39 test phrases.

## Running on iOS

The same flows run on a simulator on macOS CI with `maestro test` unchanged. Two things differ:
the cloud backup path needs an Apple developer account (iCloud), and `back` is replaced by the
`nav-back` button everywhere except the two Android-only back checks, which are guarded.

The iOS workflow runs flows 01, 05 and 07 on a simulator build. The simulator has no Secure
Enclave, so that build is compiled with the `E2E_SIMULATOR` flag, which lets the signer use
software keys on the simulator only. The flag has no effect in a build for a physical device.

## iOS on a real iPhone (AltStore)

Every run of the iOS workflow that reaches the `unsigned-ipa` job uploads `Vigil-unsigned-ipa`
with `Vigil-unsigned.ipa`, kept for 14 days. Download it from the run's Artifacts section on
GitHub and unzip it once, because GitHub wraps the artifact in a zip.

1. Install [AltServer](https://altstore.io) on Windows, with iTunes and iCloud from apple.com
   (not the Microsoft Store), and connect the iPhone with a cable.
2. From the AltServer tray icon choose Install AltStore, then sign in with your own Apple ID.
   A free account is enough.
3. On the phone, trust the developer profile under Settings, General, VPN & Device Management.
4. Open AltStore, go to My Apps, tap +, and pick `Vigil-unsigned.ipa`. AltStore signs it with
   your Apple ID and installs it.

Limits of a free Apple ID:

- The signature lasts 7 days. AltStore refreshes it in the background while AltServer runs on
  the same network; otherwise open AltStore and refresh by hand before it expires.
- No push notifications, because the app has no Apple push entitlement. Alerts only arrive
  while the app is open.
- At most 3 active apps per Apple ID, and AltStore itself counts as one of them.

## Test hooks the app must provide

Maestro finds elements by `testID` (`id:`) or by their visible text. Buttons and messages are
matched by their real copy; the ids below are for everything that has no unique text.

| Area           | ids                                                                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigation     | `nav-back`, `tab-home`, `tab-settings`, `home-tab-activity`                                                                                                           |
| Native PIN pad | `pin-key-0` to `pin-key-9` (disabled while locked out)                                                                                                                |
| Word picker    | `word-count-12`, `word-count-24`, `word-slot-1` to `word-slot-24`, `word-suggestion-<word>`; the focused slot takes typed prefix text without the system keyboard     |
| Backup         | `backup-option-cloud`, `backup-option-manual`, `backup-continue`, `home-banner-backup`                                                                                |
| Seed reveal    | `seed-reveal-hold`; debug builds only: `seed-reveal-latch` (reveals until tapped again) and `seed-word-1` to `seed-word-12`, present only while revealed              |
| Word check     | `check-prompt`, `check-chip-<word>`                                                                                                                                   |
| Home           | `home-balance`                                                                                                                                                        |
| Receive        | `receive-qr`, `receive-address`, `receive-copy`, `receive-share`, `receive-network-picker`                                                                            |
| Send           | `send-recipient-input`, `send-continue`, `send-lookalike-check`, `send-amount-input`, `send-max`, `send-fee-row`, `send-review`, `contact-name-input`, `contact-save` |
| Signing sheet  | `sign-sheet`, `sign-requester`, `sign-origin-label`, `sign-badge`, `sign-confirm`, `sign-hold`, `sign-reject`, `sign-close`, `sign-anyway`                            |
| WalletConnect  | `wc-connect-sheet`, `wc-domain`, `wc-connect`, `wc-connect-anyway`, `wc-cancel`, `wc-close`, `wc-refusal-sheet`, `watch-asset-sheet`                                  |
| Settings       | `settings-mainnet-switch`, `network-turn-on`, `network-toggle-<chainId>`                                                                                              |

## The test dapp

Maestro cannot speak the relay protocol, so `scripts/dapp.js` calls a small WalletConnect client
that CI starts next to the emulator. It answers:

| Call                                                                         | Effect                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /pair` with `{name, url, verify?}`                                     | New pairing link in `uri`; the proposal carries that metadata and Verify result (`VALID`, `UNKNOWN`, `INVALID`)                                                                                                                                 |
| `POST /request` with `{method, params, chainId?, expiryTimestamp?, repeat?}` | Sends the request to the connected session; `fixture` names a file from `fixtures/attacks/cases` to send as is; the connected account is filled in where an address is needed unless `omitTo`, `omitChainId` or `addressFirst` change the shape |
| `GET /last-response`                                                         | The wallet's latest answer as `{result}` or `{error: {code}}`, and `proposalRejected` after a rejected proposal                                                                                                                                 |

Everything the flows assert about what the dapp received goes through `/last-response`.
