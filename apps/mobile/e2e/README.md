# End-to-end flows

[Maestro](https://maestro.mobile.dev) flows, one file per flow. They drive the real app on
an emulator, so they check what the unit tests cannot: that the screens, the native signer and
the Rust core agree with each other and with the expected behaviour.

| Flow                                                 | What it checks                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `01-onboarding-create`                               | Create a wallet, password rules, backup choice, Home on Sepolia                                                    |
| `02-onboarding-import-12`, `03-onboarding-import-24` | Import a recovery phrase through the native picker                                                                 |
| `04-backup-and-restore`                              | Phrase check, backup warnings, restore from the phrase                                                             |
| `05-lock-unlock-lockout`                             | Auto-lock, nothing visible while locked, delays that survive a kill                                                |
| `06-duress-parity`                                   | The lock screen and settings reveal nothing about a second wallet                                                  |
| `07-receive`                                         | Receive, copy, share, test-network notice                                                                          |
| `08-send-sepolia`                                    | Recipient checks, lookalike warning, amount rules, native sheet, result                                            |
| `09-signing-caution-hold`                            | Caution needs a hold; cancel, reject and sign                                                                      |
| `10-blocked-refusal`                                 | Blocked sheets offer only Close                                                                                    |
| `11-walletconnect-connect`                           | Safe, Caution and Blocked connect screens, sessions                                                                |
| `12-walletconnect-request`                           | Chain switch, watch asset, expiry, queue, rate limit                                                               |
| `13-walletconnect-refusal`                           | `eth_sign`, typed data and other refused requests                                                                  |
| `14-settings-network-mode`                           | Settings and the mainnet switch                                                                                    |
| `15-vault-create`                                    | The Vault tab intro, the setup form and a Create vault button that wakes once the prerequisites pass               |
| `16-vault-queue-alert`                               | On a phone with a vault: start a withdrawal, see it wait with no way to stop it here, open the alert               |
| `17-guardian-restore`                                | Guarding again asks for the guardian words first, then the vault code; leaving saves nothing                       |
| `18-guardian-forget`                                 | Stop guarding: the detail, the dialog, Cancel, and the empty Guarding list after the stop                          |
| `19-recovery-discovery`                              | A restore lists the vaults the network finds, or goes straight to Home when there are none                         |
| `20-vault-duress-parity`                             | The Vault tab, its setup form, the Settings rows and the Advanced security sheet read the same in the decoy wallet |
| `21-permit2-revoke`                                  | Revoking a Permit2 allowance also invalidates the signed permits                                                   |

Flows that need something from outside say so in their first lines and fail early without it.

The flows from 15 on cover the Vault tab, guarding, recovery and alerts. Every install has the Vault
tab, so a guardian phone is an ordinary wallet that joins a vault. Their extra environment, passed
with `-e` and never committed:

| Variable               | Used by        | What it is                                                              |
| ---------------------- | -------------- | ----------------------------------------------------------------------- |
| `FUNDED_MNEMONIC`      | 15, two-device | Phrase whose first account holds Base Sepolia ETH                       |
| `GUARDIAN_MNEMONIC`    | 17             | The guardian words of an existing vault's guardian                      |
| `VAULT_OWNER_MNEMONIC` | 19 (optional)  | Phrase of the wallet that owns the vault from `two-device/vault-create` |
| `PERMIT2_MNEMONIC`     | 21             | Phrase whose first account has one Permit2 allowance and nothing else   |

## Running on Android

1. Start one emulator (API 34 or newer, no Google account needed) and install a debug build.
   The build must provide the test hooks listed below.
2. For a development build, start Metro, forward its port with `adb reverse tcp:8081 tcp:8081` and
   pass its address: `-e METRO_URL=http://localhost:8081`. Metro listens on the loopback
   interface only, so the emulator's `10.0.2.2` host alias does not reach it.
3. For the WalletConnect, signing and send flows, start the backend with `just dev` and the test
   dapp below, and pass `-e DAPP_URL=http://localhost:8790`. Maestro runs the dapp calls on the
   computer, so the dapp is reached on the loopback interface.
4. Run:

```
just e2e                                  # every flow
just e2e --include-tags=onboarding        # one group (tags: onboarding, backup, lock, duress,
                                          #   receive, send, signing, walletconnect, settings)
just e2e -e FUNDED_MNEMONIC="..." apps/mobile/e2e/08-send-sepolia.yaml
```

The funded phrase and the unlisted token for the send and request flows come from the
environment and are never committed. Flows that import use the public BIP-39 test phrases.

On a phone with a screen lock, signing asks for the fingerprint or the device credential
instead of Vigil's PIN pad, so a person has to be there to confirm; the flows wait for it.

### Local chains

Public test nodes are slow and drop requests, which makes runs flaky. A development build can
read forks on the computer instead. Start one node per chain (automine, without `--block-time`,
which stalls a fork under load):

```
anvil --fork-url "$SEPOLIA_RPC_URL" --port 8545
anvil --optimism --fork-url "$BASE_SEPOLIA_RPC_URL" --port 8546
```

Start Metro with `VIGIL_LOCAL_RPC="11155111=8545,18545;84532=8546,18546"`. Signing compares two
endpoints, so each chain gets two ports that forward to the same node:

```
adb reverse tcp:8545 tcp:8545 && adb reverse tcp:18545 tcp:8545
adb reverse tcp:8546 tcp:8546 && adb reverse tcp:18546 tcp:8546
```

A release build ignores the setting. On a real phone, keep the reverse forwards in place while
the setting is on: without them, any app on the phone could listen on those ports and answer
both, which would defeat the comparison.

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

| Area           | ids                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigation     | `nav-back`, `tab-home`, `tab-settings`, `home-tab-activity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Password field | Native, so found by its label: `Password` (lock), `New password`, `Repeat password`, `Current password`; buttons `Unlock`, `Next`, `Continue`, `Done`. Typed with the `enter-password` subflow.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Setup          | `create`, `have-wallet`, `onboarding-back`, `onboarding-close`, `step-welcome`, `step-source`, `source-phrase`, `source-file`, `source-continue`, `step-phrase`, `phrase-enter`, `step-file`, `file-choose`, `step-making`, `step-password`, `step-password-repeat`, `step-securing`, `step-biometrics`, `biometrics-on`, `biometrics-skip`, `step-backup`, `backup-option-phrase`, `backup-option-file`, `backup-continue`, `backup-later`, `step-words`, `words-open`, `step-file-backup`, `file-backup-save`, `step-done`, `open-wallet`, `step-failed`, `failed-action`, `leave-dialog` with `-confirm` and `-cancel` |
| Lock           | `lock-screen`, `lock-guardian`, `lock-message`, `lock-biometric`, `lock-slow`, `lock-notice`, `lock-device-details`, `lock-biometrics-changed`, `forgot-password`, `forgot-sheet`, `forgot-understood`, `erase-hold`, `forgot-back`, `forgot-error`, `forgot-retry`                                                                                                                                                                                                                                                                                                                                                       |
| Device states  | `no-screen-lock`, `open-settings`, `recheck-screen-lock`, `shell-unavailable`, `unavailable-retry`, `shell-unreadable`, `unreadable-retry`, `unreadable-restore`, `device-warning`, `device-understand`, `device-safety`, `migration-password`, `migration-second`, `migration-set-second`, `migration-skip`                                                                                                                                                                                                                                                                                                              |
| Word picker    | `word-slot-1` to `word-slot-24`, `word-key-<letter>` and `word-key-Delete`, `word-suggestion-<word>`; the length is chosen by its label, `12 words` or `24 words`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Backup         | `backup-option-phrase`, `backup-option-file`, `backup-continue`, `banner-backup`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Seed reveal    | debug builds only: `seed-reveal-latch` (reveals until tapped again) and `seed-word-1` to `seed-word-12`, present only while revealed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Word check     | `check-prompt`, `check-chip-<word>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Home           | `home-balance`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Receive        | `receive-qr`, `receive-address`, `receive-copy`, `receive-share`, `receive-network-picker`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Send           | `send-recipient-input`, `send-continue`, `send-lookalike-check`, `send-amount-input`, `send-max`, `send-fee-row`, `send-review`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Signing sheet  | `sign-sheet`, `sign-requester`, `sign-badge`, `sign-confirm`, `sign-hold`, `sign-reject`, `sign-close`, `sign-anyway`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| WalletConnect  | `wc-connect-sheet`, `wc-domain`, `wc-connect`, `wc-connect-anyway`, `wc-cancel`, `wc-close`, `wc-refusal-sheet`, `watch-asset-sheet`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Settings       | `settings-mainnet-switch`, `network-turn-on`, `network-toggle-<chainId>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Vault          | `tab-vault`, `vault-intro`, `vault-dashboard`, `vault-skeleton`, `guarding-empty`, `queue-<nonce>`, `vault-<id>` (a row), `withdraw-form`, `withdraw-review`, `withdraw-done`, `handover-words`, `candidate-<id>`, `role-<id>`; buttons, fields and segments are found by their text, and text fields by `text-field-box` and their order                                                                                                                                                                                                                                                                                 |
| Pairing        | `join-scan`, `join-enter`, `pair-invite`, `pair-expiry`, `pair-scan`, `pair-paste`, `pair-invitation`, `pair-compare`, `pair-code`, `pair-matches`, `pair-confirm`, `pair-done`, `pair-close`, `frame-qr-share`                                                                                                                                                                                                                                                                                                                                                                                                           |
| Release        | `release-hold`, `release-amount`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Guardian       | `dialog-confirm` (the hold or the confirm of a dialog), `detail-notice`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Alerts         | `alerts`, `alerts-badge`, `alert-card-<key>`, `alert-handle`, `alerts-tab-handled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Approvals      | `tab-approvals`, `approvals-list`, `approval-<key>`, `permit-note`, `approval-revoke`, `approvals-empty`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Second wallet  | `settings-advanced-security`, `advanced-second-password`, `advanced-second-wallet`, `second-wallet-address`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## The test dapp

Maestro cannot speak the relay protocol, so `scripts/dapp.js` calls a small WalletConnect client,
`scripts/test-dapp.mjs`, that runs next to the emulator:

```
EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID=... node apps/mobile/e2e/scripts/test-dapp.mjs 8790
```

and the flows get `-e DAPP_URL=http://localhost:8790`. WalletConnect's Verify only vouches for a
page in a browser, so every proposal from it is Caution; the connect sheet tests cover the Safe
and the Verify-blocked sheets. It answers:

| Call                                                                | Effect                                                                                                                                                                                                                          |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /pair` with `{name, url}`                                     | New pairing link in `uri`; the proposal carries that metadata                                                                                                                                                                   |
| `POST /request` with `{method, params, chainId?, expiryTimestamp?}` | Sends the request to the connected session; `fixture` names a file from `fixtures/attacks/cases` to send as is; the connected account is filled in where an address is needed unless `omitTo` or `omitChainId` change the shape |
| `GET /last-response`                                                | The wallet's latest answer as `{result}` or `{error: {code}}`, and `proposalRejected` after a rejected proposal                                                                                                                 |

Everything the flows assert about what the dapp received goes through `/last-response`.

## Two-device flows

A vault has two keys on two phones, so the flows in `two-device/` come in pairs, one file per
phone, that run at the same time. They are never part of `just e2e`, which only runs the
top-level files, and each one is named after the phone it drives.

| Flow                     | Phones                                    | What it checks                                                                 |
| ------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------ |
| `vault-create`           | `.main`, `.guardian`                      | Create the vault, pair the guardian, protected dashboard, guardian joins       |
| `vault-queue-and-cancel` | `.main`, `.guardian`                      | Start a withdrawal, the guardian stops it with a hold, the main phone shows it |
| `guardian-replace`       | `.main`, `.old-guardian`, `.new-guardian` | Replace the guardian, show the handover code until the new one joins           |

The flows keep state: run them in this order and do not clear either install in between.
`vault-create` makes the vault and the pairing the others use, `guardian-replace` goes last
because it changes who the guardian is.

Each phone has its own password, set when its wallet is created, and a flow that starts on an
existing install passes the same one: `vigil e2e password 1` on the main phone, `... 2` on the
guardian that created the vault and `... 3` on the new guardian. The vault flows need a debug
build, which shows the guardian words for the first join through `seed-reveal-latch`.

### Running two-device flows

1. Start one emulator per phone (three for `guardian-replace`), each with a debug build, and note
   their serials from `adb devices`. On a fresh emulator, turn off stylus handwriting first
   (`adb -s <serial> shell settings put secure stylus_handwriting_enabled 0`): the keyboard's
   one-time stylus tutorial otherwise swallows the first text a flow types.
2. Start the mailbox on the host. It is how the phones hand each other the text of a frame,
   because Maestro drives one device per run and has no channel between runs:

```
node apps/mobile/e2e/scripts/relay-server.mjs
```

3. In one terminal per phone, start that phone's file against its own serial. Start them within
   a minute of each other; each waits for the other at the points where it needs it:

```
maestro --device emulator-5554 test -e FUNDED_MNEMONIC="..." apps/mobile/e2e/two-device/vault-create.main.yaml
maestro --device emulator-5556 test apps/mobile/e2e/two-device/vault-create.guardian.yaml
```

Both files take `-e RELAY_URL=...` if the mailbox is not on `http://127.0.0.1:8787`.

A new vault holds nothing, and the queue flow moves 0.0001 ETH out of it, so send it
a little Base Sepolia ETH first (on a local node, `anvil_setBalance` does the same).

The alerts in `vault-queue-and-cancel` and `16-vault-queue-alert` come from `vigil-watcher`, which
`just dev` does not start; run it against the same database as described in
`docs/development.md`, with a `start_block` before the vault was made. Its chains need a node
whose `eth_getLogs` accepts the configured range without an address filter; a free Alchemy plan
accepts ten blocks, so give each chain an `rpc_url` that does, and set `VIGIL_RPC_URLS` the same
way for the approval scan in `21-permit2-revoke`.

How a code crosses: the main phone shows the invite, or the handover words, and the flow takes its text; the invite's text comes from the system share sheet's "Share as text", the
flow copies the text from its preview and posts it to a slot named after the flow and the step;
the receiving phone fetches it, has the mailbox put it on the host clipboard, presses Paste on
the text field next to the camera and taps "Use text", the same text path a user without a camera
takes (`subflows/frame-in.yaml`). The emulator shares the host clipboard (the default), and the
mailbox sets it with `clip`, `pbcopy` or `xclip`. Typing the text instead takes Maestro minutes for
the longest frames, past the five minutes a request stays valid. Android only. One thing here has not met a real device yet and is the first place to look if a pair
stalls: the share sheet's preview id, `android:id/content_preview_text`.

## Checking the flows without a device

```
node apps/mobile/e2e/scripts/check-flows.mjs
```

It parses every YAML file when `js-yaml` can be resolved (otherwise it only scans them), checks
that every flow and script a flow runs exists, and checks that every element id a flow taps or
asserts is defined by the app. Ids the native signer owns (`sign-`, `word-`, `seed-`, `check-`) are not in
the JavaScript, so the script looks for them in the native sources and warns when it finds none.
It exits non-zero on a missing file or id.
