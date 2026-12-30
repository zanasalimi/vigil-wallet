# How it works

What happens inside Vigil, flow by flow: which part does the work, what it checks, and what the
person sees when a check fails. For the component diagram and the trust boundaries, read
[architecture.md](architecture.md) first. For how these flows were attacked, read
[security-testing.md](security-testing.md).

Four parts appear in every flow:

| Part | Role |
| --- | --- |
| **App** | TypeScript. Draws most screens, reads the chain, talks to WalletConnect and the backend. Treated as possibly compromised. |
| **Signer** | Kotlin and Swift. Password entry, hardware keys, sealed storage, the signing sheet. |
| **Core** | Rust, linked into the signer. Decodes, applies policy, verifies server answers, derives keys, signs. |
| **Backend** | Rust. Simulates, scores risk, watches contracts. It can warn; it cannot sign. |

Contents: [creating a wallet](#creating-a-wallet), [unlocking](#unlocking),
[signing a site's request](#signing-a-sites-request), [sending](#sending),
[approvals and revoking](#approvals-and-revoking), [the vault](#the-vault),
[pairing a guardian](#pairing-a-guardian), [alerts](#alerts),
[the second password](#the-second-password), [backup](#backup).

## Creating a wallet

1. The signer checks that the phone has a screen lock. Without one, onboarding stops and says why.
2. The core makes a 12-word phrase from the operating system's random generator. The app gets an
   opaque handle, never the words. Importing works the same way in reverse: 12 or 24 words are
   picked in a native window the app cannot read.
3. The person chooses a password in a native field. It must have 10 to 64 characters, must not be
   on a list of the 10,000 most common passwords and must not repeat one character.
4. The signer calibrates Argon2id on this phone (at least 64 MiB and three passes, aiming for half
   a second) and creates a non-exportable hardware key: Android Keystore, in StrongBox where the
   phone has it, or the Secure Enclave. Software-only keys are refused.
5. The core seals the wallet. The sealing key needs both halves:

   ```text
   slot key = HKDF-SHA256( Argon2id(password, salt) || hardware(Argon2id output) )
   ```

   The phrase is encrypted under it with XChaCha20-Poly1305. A copy of the phone's storage is
   useless elsewhere, because half of the key never leaves the chip.
6. Two slots are always written, whether or not a second password exists. An unused slot is sealed
   under a random key nobody keeps, so the two cases have the same size and shape on disk.

Biometrics are optional and only replace typing the password for unlocking and confirming. The
biometric key stops working when a new finger or face is enrolled on the phone.

One install holds up to eight wallets, imported private keys and watch-only addresses.

## Unlocking

- Both slots are tried on every attempt, at the same time, each with its own Argon2id pass and
  hardware step. The code does not branch on which one opened.
- The attempt counter is saved before the password is checked, so killing the app does not win a
  free guess. Ten attempts are free. After that the wait is 30 seconds, 1 minute, 5 minutes,
  15 minutes and then an hour each time. It runs on a clock that ignores date changes, and a
  reboot restarts the current wait.
- The app never erases itself after failed attempts.
- The password is needed again after a restart, after 72 hours without it, after five failed
  biometric attempts and after a change in enrolled biometrics.
- Locking happens at once when the screen turns off, and otherwise after the chosen delay.

## Signing a site's request

A site connected over WalletConnect asks for a transaction.

1. **The app filters the request.** The session must be live, the chain approved, and the site not
   on the phishing lists at that moment, not only when it connected. A session may ask ten times a
   minute and one prompt shows at a time. Only `eth_sendTransaction`, `personal_sign` and
   `eth_signTypedData_v4` can lead to a signature. `eth_sign` does not exist.
2. **The app reads the chain from two independent nodes.** The nonce must be the same in both, or
   signing waits. Fees take the lower of the two readings, so one dishonest node cannot raise
   them. Gas, fees and nonce suggested by the site are ignored.
3. **A broad approval can be narrowed.** If the request grants an unlimited amount, the app offers
   an exact one, and the core rebuilds the call.
4. **The backend simulates.** The request goes to `POST /v1/simulate` with no identity, only a
   nonce and a small proof of work. The simulator runs it in `revm` on the next block and then on
   up to seven later blocks (1, 2, 4, 7, 12, 49 and 300 after it) inside a shared time budget. A
   contract that behaves differently later, or whose result depends on the block, the fee or
   randomness, is reported. The answer is signed with Ed25519 and names the exact digest, chain
   and block it is about.
5. **The app collects risk verdicts.** The core lists every party in the bytes: spenders,
   recipients, the target. The backend answers for each with contract age, source verification,
   code and list membership, signed the same way. The app also reads the code at each spender from
   both nodes, so a spender that is a plain wallet is caught even if the server stays silent.
6. **The core decides.** It decodes the exact bytes it would sign, verifies every server answer
   against the public key built into the app, and combines its own findings with the verdicts. The
   most severe one wins. An answer that is missing, expired, about another transaction or badly
   signed counts as no answer.

   | Outcome | What the sheet offers |
   | --- | --- |
   | Allowed | Hold for 1.2 seconds |
   | Caution | The same hold, after the reasons; a long sheet must be read to the end first |
   | Guarded | Password and a 3 second hold. Only for replacing a vault's guardian |
   | Blocked | No confirm control at all |

7. **The sheet asks what you meant.** The signing sheet is native, not part of the app's
   JavaScript. It asks "What were you trying to do?" and the core writes the choices: one that is
   true for these bytes, and two that are not, such as "Validate or sync your wallet", the kind of
   excuse a scam gives. Picking a wrong one stops the signature. When the core cannot describe a request well enough to compare, it says
   so and asks for an acknowledgement instead.
8. **The confirmation is bound to the sheet.** After the hold, a hardware key (or the password)
   confirms a digest that covers the bytes and every field shown. The core rebuilds the sheet,
   requires the same digest, and only then signs. If a fee, a verdict or a word changed in
   between, it refuses.
9. **The app checks once more and broadcasts.** Proxy contracts are read again. If one now points
   to different code, nothing is sent. Otherwise the transaction goes to two nodes, and the hash
   is computed on the phone.

Typed data and messages take the same path without a simulation, because a signature on its own
does nothing on chain that could be run. That is why permits are judged more strictly: a permit
for a spender that is unknown, young or unverified is blocked whatever its amount.

## Sending

The recipient is checked as it is entered:

- **Look-alikes.** Attackers create addresses that share the first and last characters with one you
  use. If the first four and last four match a contact, a recent recipient or your own wallet, and
  the middle does not, the app shows both addresses in groups, marks each group that differs, and
  asks for an acknowledgement.
- **Clipboard swaps.** The app remembers the address it copied for ten minutes and warns if a
  different one is pasted.
- **Names.** The resolved address is always visible, with a warning if a name points somewhere new
  since the last send.
- **Code.** A recipient that is a contract, or a wallet delegated to a contract, is said to be one.
- **Mistakes.** The zero address, burn addresses and known token contracts are refused.

Payment QR codes are parsed strictly. A code that names a token the wallet does not know is
refused, so its amount can never land on the native coin.

The send then goes through the same simulation, core policy and native sheet as a site's request.
A pending send can be sped up or cancelled; only the app's own pending transactions can be
replaced.

## Approvals and revoking

1. The app asks the backend for the approval history of an address. Deep history comes from a
   block explorer, recent blocks from an RPC node. The server keeps nothing about the address.
2. The app reads each grant from the chain again. A history entry only suggests that an approval
   exists; the chain says whether it is still live.
3. Each spender gets a level: red for a flagged contract or a plain wallet, caution for unknown,
   unverified or old ones.
4. The core builds the revoke, never the server. It is one of a few fixed calls, and it goes
   through the same sheet as everything else.
5. For Permit2, a second transaction moves the nonce forward by a random amount, because a permit
   signed earlier could otherwise restore the allowance that was just removed.

## The vault

A vault holds savings that a stolen phone or phrase cannot empty quickly. It works on Base Sepolia
only.

It is made of three contracts: a [Safe](https://github.com/safe-global/safe-smart-account) owned by
your phone and a guardian's phone, both needed; a Zodiac Delay module that lets your phone alone
queue a withdrawal; and a small canceller contract that lets only the guardian stop one.

| Action | Who can do it | When |
| --- | --- | --- |
| Queue a withdrawal | Owner | Any time. It can run after 24 or 48 hours, as chosen at setup |
| Stop a queued withdrawal | Guardian | Any time before it runs. Earlier items stop with it |
| Send at once | Owner and guardian together | Any time, with both signatures |
| Run a queued withdrawal | Owner | After the wait and within 7 days, then it expires |
| Replace the guardian | Owner and the current guardian together | Any time |

A guardian can refuse, but can never take. Its key signs four things: a stop, a release or a
guardian change the owner has already signed, and a sweep of its own fee balance. Sites cannot ask
it for anything.

Creating a vault is a single transaction that the core builds from a plan both phones hold. The
signer records the expected vault before signing. Afterwards the app reads the deployed contracts
from two nodes, and the core compares code, owners, modules, delay and expiry with the plan. Until
every field matches, the vault is not shown as protected and does not accept deposits.

If the guardian and its recovery words are both lost, the owner can still withdraw through the
queue. Nobody can stop those withdrawals then, and a guardian can no longer be replaced.

## Pairing a guardian

Any phone with Vigil can be a guardian; it stays a normal wallet as well. The guardian key comes
from its own 12 words, so it cannot sign for that person's wallet, or the other way round.

The phones talk by showing each other QR codes, with pasted text as a fallback. No server is
involved.

1. The owner's phone shows a commitment: a hash of its key, name and vault settings.
2. The guardian's phone answers with its own key, signed over that commitment.
3. The owner's phone reveals what it committed to.
4. Both phones show a six-digit code derived from the whole exchange, and the two people compare
   them. Someone who replaced a code on the way would have had to commit before seeing the other
   side's key, so they get one blind guess in a million.
5. The owner's phone sends the signed vault plan, and the guardian's phone checks and stores it.

The whole exchange must finish within five minutes.

## Alerts

1. The watcher scans each chain for contract upgrades, ownership changes, bursts of transfers that
   look like a drain, vault withdrawals and vault configuration changes.
2. What it finds goes into one signed public feed, the same for everybody. The server does not
   know which addresses care about which flag.
3. A push message only says "wake up". It carries no text, address or amount.
4. The phone fetches the feed, verifies it, and matches it against its own approvals and vaults. If
   something matches, it shows one fixed sentence on the lock screen and the detail after unlock.

Push delivery is best effort, so the app also reads the feed every 30 seconds while it is open.
Push is not set up for iOS yet, so there the app relies on that reading.

## The second password

For being forced to unlock. A second password, set in Settings under Advanced security, opens a
different wallet with its own addresses, contacts and history. The first wallet is not mentioned
anywhere.

- Both wallets have the same screens, the same storage size and the same unlock time.
- Every write rewrites both stores, so comparing two copies of the storage shows nothing.
- The second wallet is derived from the first in one direction only, so restoring the real phrase
  brings both back, and the second one reveals nothing about the first.
- Vault traffic is padded with inert vaults, so having one does not change the requests.

It does not protect against a forced fingerprint, which opens whichever wallet it was enrolled for.
The app says so when the second password is set.

## Backup

The words are shown only in a native window that blocks screenshots, and only while held. The other
option is an encrypted file, saved wherever the person chooses:

- The file has its own password: at least 12 characters, rated strong, and never the unlock
  password.
- It leaves the phone, so its key derivation is heavier: at least 128 MiB and four passes, about
  two seconds per guess on a phone. The core refuses to write a file with less.
- It always has two sections of the same size, so it does not show whether a second wallet exists.
- A wrong password, a changed byte and weakened parameters all give the same error.
