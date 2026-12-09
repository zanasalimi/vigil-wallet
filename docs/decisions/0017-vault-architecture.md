# 0017. Vault architecture and guardian-only cancel

- Status: Accepted
- Date: 2026-12-08
- Amended 2026-12-09: the creation salt is chosen by the owner phone, signed into the vault plan and bound to the pairing, and the guardian and owner signers both hold it. See "Creation salt" below.
- Amended 2026-12-10: a persona holds at most four vaults, and every persona has exactly four vault slots: a real vault, or one of four inert pad vaults for an empty slot. See "Vault slots and pad vaults" below. The backend's watch set never evicts a registered vault; see [0011](0011-push-notification-provider.md). The two-phone protocol is in [0021](0021-two-phone-pairing-and-frames.md).

## Context

A vault keeps most of a user's funds where one stolen phone can start a clock but not empty
the account. Two phones take part: the owner's phone, which holds the wallet, and a guardian
phone, which holds a key of its own and no wallet. A withdrawal waits for a cooldown, and the
user must be able to stop it from the phone the thief does not have. The deployment must be
reproducible from the app's inputs, checkable from chain reads alone, and must not depend on
the backend, which can at worst send a wrong or missing alert.

## Decision

**Contracts.** Each vault is three contracts on one chain:

- A Safe proxy (SafeL2 1.4.1) with owners {owner account, guardian account}, threshold 2, the
  1.4.1 compatibility fallback handler, no guard, and exactly two modules: the Delay and the
  canceller.
- A Zodiac Delay 1.0.1 proxy whose owner, avatar and target are the Safe, no guard, cooldown
  24 h or 48 h, expiration 7 days, and exactly one enabled module: the owner account. One
  signature from the owner phone queues a withdrawal; anyone may execute it after the cooldown.
- A canceller: a contract of our own, about twenty lines, with three immutables (Safe, Delay,
  guardian), no storage, no owner, no upgrade path and no payable or fallback function. Its only
  function is `cancel(uint256 newTxNonce)`: it reverts unless `msg.sender` is the guardian, then
  calls `Safe.execTransactionFromModule(delay, 0, setTxNonce(newTxNonce), Call)`. The Delay
  itself refuses a nonce that is not above `txNonce` or is above `queueNonce`. Cancelling item n
  also cancels earlier items (the queue is FIFO); cancelling to `queueNonce` cancels all.

Everything else, including instant release, guardian replacement and any configuration change,
is a Safe transaction signed by both phones. The core builds admin calls only from a core-minted
ticket that matches the decoded bytes; without one they are blocked. The phones exchange raw
Safe transaction fields as QR or text frames, never a hash, and each phone hashes and decodes
what it signs. There is no server mailbox between them.

**Pinned addresses.** Identical on Base Sepolia (84532) and Base (8453), taken from the official
Safe and Zodiac deployment records and checked for code on both chains:

| Contract | Version | Address |
| --- | --- | --- |
| SafeL2 singleton | 1.4.1 | `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` |
| SafeProxyFactory | 1.4.1 | `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67` |
| CompatibilityFallbackHandler | 1.4.1 | `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` |
| MultiSendCallOnly | 1.4.1 | `0x9641d764fc13c8B624c04430C7356C1C7C8102e2` |
| Delay master copy | 1.0.1 | `0xd54895B1121A2eE3f37b502F507631FA1331BED6` |
| ModuleProxyFactory | 1.2.0 | `0x000000000000aDdB49795b0f9bA5BC298cDda236` |
| Safe Singleton Factory (CREATE2) | | `0x914d7Fec6aaC8cd542e72Bca78B30650d45643d7` |
| Multicall3 | | `0xcA11bde05977b3631167028862bE2a173976CA11` |

The core holds this table and the expected code hashes. The canceller's source lives in the
repository with its compiler version and settings pinned; CI rebuilds it and fails if the
creation bytecode differs from the copy the core embeds.

**One transaction, no setup helper.** The Delay and canceller need the Safe's address, and a
Safe whose setup enabled them would need theirs, so neither can be created first in the usual
way. Instead the owner phone sends one Multicall3 transaction whose calls all have addresses
known in advance:

1. `SafeProxyFactory.createProxyWithNonce` with owners {owner}, threshold 1 and no setup call.
   The Safe's address depends only on these inputs and a random salt.
2. `ModuleProxyFactory.deployModule` for the Delay, initialised with the predicted Safe.
3. The Safe Singleton Factory deploys the canceller with the predicted Safe, Delay and guardian.
4. `Safe.execTransaction` at Safe nonce 0, signed in advance by the owner key, delegating to
   MultiSendCallOnly to enable both modules on the Safe, enable the owner account on the Delay,
   and add the guardian with threshold 2.
5. A fixed gas reserve sent to the guardian account (on Base, 500 000 000 000 000 wei).

The transaction is atomic, so the one-owner state never outlives it. The user confirms once;
the core produces both signatures from the same inputs and JavaScript never supplies the Safe
transaction. If someone front-runs a step by deploying the same contracts, they get exactly the
same vault or make ours revert. Nothing is deposited before the check passes, so a
half-configured Safe that someone else deployed is detected and never used.

**Creation salt.** The salt decides every address, and the guardian pins the vault it computes
from the salt it was shown, so the vault that gets deployed must be the one the guardian joined.
This is enforced in the signers, not in JavaScript:

- The owner phone draws a 32-byte salt and hands it to the core, which signs the vault plan with
  the owner's pairing key over a digest of the pairing transcript, chain, owner, guardian,
  cooldown and salt. The owner, guardian, chain and cooldown come from the pairing record, so
  the caller supplies only the salt. The guardian verifies the plan against the key it stored at
  pairing and refuses a plan from another pairing, with a changed field, or an old plan replayed
  with a fresh salt, before anything is shown.
- The owner's native signer stores that salt in the sealed pairing section when it signs the
  plan, and signs a creation only if the request carries exactly that salt. With none stored it
  refuses. JavaScript can neither supply another salt nor clear the stored one.
- If the creation reverts, for instance because someone deployed the same Safe first, or the
  chain check fails, the app asks the native signer to drop the salt and the unchecked pin. A
  retry with the same salt would revert again, so the next attempt needs a fresh plan from the
  guardian pairing.
- The owner signer pins the vault's addresses before it signs the creation, and a pin it cannot
  keep stops the signature. Each pairing holds one provisional pin, which a new attempt replaces,
  so abandoned setups do not fill the pin list. The pin becomes permanent, and the salt is
  spent, only after the app's chain check passes.

**Verification before use.** Both phones read the chain and the core compares, before the vault
is shown as protected or accepts a deposit: Safe proxy code hash and singleton slot; owners
exactly {owner, guardian}; threshold 2; guard and fallback handler slots; modules exactly
{Delay, canceller}; Delay proxy code and master copy, owner, avatar and target equal to the Safe,
no guard, cooldown and expiration as chosen, enabled modules exactly {owner}; canceller runtime
code byte-equal to the pinned template with the three immutables inserted. Any difference means
the vault is never used. Later Safe, Delay or module events reach the watcher as configuration
changes and the app re-runs the check.

**Vault slots and pad vaults.** Amended 2026-12-10. A persona holds at most four vaults, a limit enforced
in the core and in the native pin store and tied by a test to the four vault read slots. Each
persona reads and registers all four slots on every path (renewal, queue reads, rescan, recovery and
the vault and guardian tabs), in random order and through one code path, so the count of vault
requests does not show how many real vaults it has. A slot without a real vault holds a pad vault: a
Safe 1.4.1 whose only owner is the dead address `0x...dEaD` with threshold 1, and a Delay as its only
module with nothing enabled. A throwaway deployer creates the pads and hands each over, then holds no
power. The server checks pads on chain like any vault, with no allow-list. Because the pad addresses
are published, an operator that reads request bodies can recognise them; that residual is recorded in
the threat model. Guardian slots pair and sign like the real guardian, so a decoy persona is not
distinguishable by what it can do.

**Guardian gas.** `cancel` must be sent by the guardian account, so the guardian keeps the small
gas reserve above, never offers Receive, and warns when the reserve falls below three cancels.
The owner phone can top it up.

## Consequences

Threat analysis:

| Compromised | Attacker can | User response |
| --- | --- | --- |
| Guardian key only | Cancel queued withdrawals, repeatedly | With the guardian phone or its backup, both sign an instant release or replace the guardian. Without either, withdrawals can be blocked indefinitely: griefing, no theft |
| Owner phone only | Queue withdrawals | The guardian cancels each within the cooldown. With the seed, the restored owner and the guardian move funds out at once. Without the seed, funds stay frozen but are not lost |
| Both keys | Release instantly with two signatures | None. The setup tells users to keep the phones apart and protects each key with its own PIN |
| Backend | Send a wrong or missing alert | The app and guardian read the queue from the chain whenever they are opened |

- The canceller is a Safe module and therefore has full module power over the vault. Its safety
  rests on its size: constant target, value, selector and operation, no storage. It gets unit,
  fuzz and invariant tests and an external review before Base mainnet is enabled.
- Delay 1.0.1 is pinned over 1.1.x because 1.1.x lets anyone relay a queue call carrying an
  owner signature, so a phished typed-data signature could start a withdrawal without a
  transaction from the phone.
- Replacing the guardian is one Safe batch: swap the owner, disable the old canceller and deploy
  and enable a new one for the new guardian.
- The guardian needs network access and gas to cancel; the main phone can no longer cancel
  alone and asks the user to cancel from the guardian.
- The repository gains a small Solidity package and its toolchain; tests warp time on a local fork.

## Alternatives considered

- **Cancel as a 2-of-2 Safe transaction:** a stolen owner phone with a lost seed would leave the
  user unable to cancel, which is the case a vault exists for.
- **Guardian as sole Safe owner, owner phone as Delay module:** one key could move funds instantly.
- **Guardian as Delay owner:** it could enable itself as a Delay module and set the cooldown to
  zero, so one key could steal.
- **Zodiac Roles scoped to `setTxNonce`:** audited and general, but its permissions live in
  storage that cannot be enumerated, so the app cannot prove from reads that nothing else is
  allowed; it also brings linked libraries and a far larger contract with the same module power.
- **A setup helper delegate-called from `Safe.setup`:** another custom contract with full
  control of the Safe during setup, where the pre-signed nonce-0 transaction needs none.
- **Signature-relayed cancel, so the guardian needs no gas:** signature checks would add the
  most error-prone code to the one contract that must stay trivial.
