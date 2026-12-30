# Security testing

What was attacked, what happened, and which test proves it.

**This is the project's own work.** The audits and penetration tests described here were done
inside the project. No outside firm or independent researcher has reviewed Vigil, there is no
certificate, and it runs on test networks only. An external review is a condition for holding
real funds, not something this page replaces.

The [threat model](../THREAT_MODEL.md) lists every threat, its mitigation and the risks accepted
on purpose. This page is about evidence.

## At a glance

| | |
| --- | --- |
| Internal audits | 2: the vault, guardian and alert work, then the whole codebase. Each fix was checked again |
| Findings rated critical | 0 |
| Findings rated high | 4 in the first audit, 0 in the second, 1 in the review of its fixes. All fixed |
| Open critical or high findings | 0 |
| Ways for a compromised server to move funds | None found |
| Ways to sign bytes other than the ones shown | None found |
| Attack fixtures | 46 attacks and 33 harmless controls that must stay clean |
| Fuzzing | 11 targets, 30 minutes each before release, 0 crashes |
| Line coverage | core 97.7%, simulator 94.5%, risk 99.2% |

Tests on 30 December 2026: 6,547 for the app, 2,261 in Rust (85 of them property tests), 618 in
Kotlin, 476 in Swift, 40 for the contracts and 100 for the scripts.

## How it was tested

1. **A list of attacks came first.** Known wallet thefts, phishing methods, the weak points of
   Safe modules, WalletConnect, Permit2 and Seaport, and attacks on Vigil's own design such as
   its alert channel. Each was written as steps and an expected result.
2. **Tests were written from the attack, not from the code.** An attack counts as handled when a
   test performs it and the wallet refuses, blocks or warns as planned.
3. **Harmless twins.** A wallet that blocks everything is useless, so attack fixtures have benign
   counterparts: an exact approval to a known router, a normal sign-in message, a plain transfer.
   They must stay clean.
4. **Audits.** The auditor's task was to break the system end to end and to turn
   every finding into a failing test. A release gate stayed closed while any critical or high
   finding was open, and every fix was attacked again.
5. **Testing the tests.** Mutation testing changes the code on purpose and checks that a test
   fails. All of the risk engine and simulator, and the decoders, policy, response verification
   and pairing records of the core, were mutated. Every change that survived was either killed
   with a new test or shown to have no effect.
6. **Fuzzing.** Every parser that reads outside input gets random and malformed data: calldata,
   typed data, messages, authorizations, payment links, pairing codes, deep links, displayed text,
   guardian frames and the flag feed.

## Attacks and results

Results use four words. **Refused**: the core will not process it. **Blocked**: the sheet opens
with the reason and has no confirm control. **Warned**: signing is possible after a plain warning.
**Harmless**: the attack runs and gains nothing.

### Tricking someone into signing

| Attack | Result | Proof |
| --- | --- | --- |
| Drainer: unlimited approval to an unknown address, hidden in padding an old contract ignores | Blocked, even with no server | `an_unlimited_approval_with_dirty_address_padding_is_red_without_the_server` |
| Collection-wide NFT access for an unknown operator | Blocked | `an_operator_grant_to_an_operator_nobody_vouched_for_is_red_without_the_server` |
| Approval to a plain wallet instead of a contract, while the server says nothing | Blocked | `a_spender_the_app_found_to_be_an_eoa_blocks_an_approval_even_offline` |
| Amount kept just under the "unlimited" line | Blocked | `an_approval_just_under_the_unlimited_line_to_an_unknown_spender_is_red` |
| Phishing permit signature for an unknown spender | Blocked | `an_unlimited_permit_to_an_unknown_spender_is_red` |
| Permit with an expiry of 0 that really means forever | Shown as never expiring | `dai_permit_with_expiry_zero_never_expires` |
| Permit2 permit held back to work after a later revoke | Blocked | `a_permit_for_any_other_nonce_is_blocked` |
| Permit2 transfer with extra signed data the wallet cannot read | Refused | `permit2_transfer_with_witness_is_unsupported` |
| Marketplace listing that pays nothing | Blocked | `seaport_listing_that_pays_the_offerer_zero_is_blocked` |
| Listing paid in a worthless token the attacker made | Blocked | `seaport_listing_paid_only_in_an_unlisted_token_pays_nothing` |
| Listing whose price falls to almost nothing over time | Worst price shown, blocked | `a_listing_whose_price_falls_to_one_wei_shows_what_it_pays_at_the_end` |
| `eth_sign` | Refused, the method does not exist | `eth_sign_is_always_refused` |
| A transaction hash disguised as a text message | Refused | `exactly_32_bytes_is_hash_shaped_even_if_printable` |
| Handing the account to attacker code with EIP-7702 | Refused | `unlisted_delegate_is_refused` |
| Typed data for another chain, or with the chain missing | Refused | `missing_chain_id_or_verifying_contract_is_refused` |
| A contract address made to look like Permit2 | Blocked | `a_verifying_contract_that_imitates_permit2_is_red` |
| A request that does something other than what the person picked | Blocked | `every_decoy_is_a_mismatch_and_blocks` |
| "Revoke" that also grants something | Blocked | `a_permit2_cancellation_that_also_grants_is_blocked` |
| Absurd fee that would burn the balance | Blocked | `the_fee_cap_boundary_is_ten_times_base_fee_plus_two_gwei` |
| Replay of an old-style signature on another chain | Refused | `legacy_without_chain_id_is_refused` |

### Fooling the simulation

| Attack | Result | Proof |
| --- | --- | --- |
| Contract that steals only when a real tip is paid | Warned | `a_contract_that_keeps_the_value_only_when_a_tip_is_paid_is_not_shown_safe` |
| Contract that moves tokens on six blocks in seven, hoping the test run hits the quiet one | Warned | `a_contract_that_moves_tokens_on_six_blocks_in_seven_is_flagged` |
| Contract keyed on block randomness | Warned | `a_contract_keyed_on_block_randomness_is_not_shown_stable` |
| Target of a call picked by a block value | Warned | `every_environment_value_that_picks_a_call_target_is_on_the_value_path` |
| Proxy that changes its code between check and broadcast | Nothing is sent | `sends nothing and tells the user when a proxy changed after signing` |
| Token that takes a hidden fee | Warned | `hidden_fee_on_transfer_is_flagged_as_a_mismatch` |
| Node with an hour-old state signed as current | Refused by the server | `a_head_an_hour_old_is_not_simulated_and_signed_as_current` |

### Sites, links and addresses

| Attack | Result | Proof |
| --- | --- | --- |
| Known phishing domain or a subdomain of one | Blocked | `blocks every listed domain and its subdomains` |
| Domain written with look-alike letters | Warned | `flags a dapp that sends the Cyrillic form of the domain instead of the punycode form` |
| Site listed as phishing after it connected | Refused | `is not shown once the site is listed as phishing while it waits` |
| Site that adds a network with its own node | Its node is ignored | `ignores RPC URLs, names and icons that wallet_addEthereumChain carries` |
| Flood of requests | Declined after ten a minute | `declines an eleventh request inside a minute and tells the user once` |
| Look-alike address in the history (address poisoning) | Hidden from history | `hides incoming transfers from a lookalike of a known address (c)` |
| Clipboard swapped after copying | Warned | `warns when the pasted address is not the one Vigil copied` |
| Link that opens the send screen already filled in | Opens home instead | `never opens the send screen with a recipient or amount a link chose` |
| Text that reverses or hides characters | Revealed | `every_bidi_control_is_revealed` |
| Fake token with a known name in other letters | Hidden | `catches lookalikes made of other scripts and zero-width characters` |

### A hostile server, network or node

| Attack | Result | Proof |
| --- | --- | --- |
| Forged "safe" answer | Counts as no answer | `a_forged_or_unsigned_verdict_with_risk_reasons_is_unavailable` |
| Real answer replayed for another request | Refused | `a_response_cannot_be_replayed_against_another_request` |
| Phone clock set back to revive an old answer | Refused | `uses_the_later_of_system_and_chain_time` |
| Server that stays silent about a recipient | Warned that the check is incomplete | `a_payment_nobody_checked_the_recipient_of_is_incomplete` |
| Two contradicting answers for one address | Neither counts | `two_verdicts_for_one_address_and_role_void_each_other` |
| One node inflates the nonce | Signing waits | `has no answer when the sources differ, so one of them cannot move the nonce` |
| One node pushes the fee up | The lower reading is used | `does not let a one-block-newer head raise the base fee or the tip` |
| One client spends everyone's request budget | Refused by the server | `one_client_cannot_spend_everyone_elses_simulation_budget_without_proof_of_work` |
| Looking for addresses, tokens or IPs in the logs | None there | `no_marker_reaches_any_log` |

### A compromised app layer

| Attack | Result | Proof |
| --- | --- | --- |
| Swap the bytes after the person confirmed | Refused | `a_confirmation_for_another_sheet_is_refused` |
| Confirm a blocked request from outside the sheet | Refused | `a_red_request_is_blocked_whatever_is_confirmed` |
| Change any field on the sheet | The confirmation no longer fits | `every_field_of_the_sheet_changes_the_confirmation` |
| Look for secret-handling functions in the JavaScript bindings | None there | `no signer-surface name appears in the generated TypeScript or C++` |
| Sign with a wallet the person did not choose | Refused | `refuses a request bound to a wallet that does not hold the account, or is not listed` |
| Crash the native code to skip a check | Caught, nothing signed | `a_panic_in_native_code_fails_closed_instead_of_unwinding` |

### A stolen or seized phone

| Attack | Result | Proof |
| --- | --- | --- |
| Guess the password | Waits grow to an hour and stay there | `waits grow from 30 seconds to an hour and then stay there` |
| Move the clock forward to skip the wait | Harmless | `moving the wall clock shortens no wait` |
| Weaken the backup file's parameters, or change a byte | Same error as a wrong password | `a_wrong_passphrase_a_flipped_byte_and_weakened_parameters_all_look_alike` |
| Tell from storage which wallet is the second one | Both files change the same way | `writes_from_either_persona_produce_blobs_of_identical_length` |
| Tell it from the hardware work done while unlocking | Same work each time | `unlocking_either_persona_or_failing_costs_the_same_hardware_operations` |
| Tell it from network traffic | Same requests | `sends the same requests whichever persona is open` |
| Draw a window over the sign button | Signing is locked | `an overlay stops every way to sign until a clean touch clears it` |

### The vault

| Attack | Result | Proof |
| --- | --- | --- |
| Delegate call that takes over the Safe | Refused | `a_delegate_call_to_anything_but_multisend_is_refused` |
| Add an owner or module, or lower the threshold | Blocked | `admin_calls_are_blocked_without_a_ticket` |
| Hand the delay module to someone else inside a batch | Blocked | `a_batch_that_hands_the_delay_to_someone_else_is_blocked` |
| Swap a QR code while pairing | Pairing fails | `a_reveal_with_other_parameters_does_not_match_the_commit` |
| Replay an old vault plan to a guardian | Refused | `a_captured_plan_with_a_fresh_salt_is_refused` |
| Anyone but the guardian stops a withdrawal | The contract reverts | `invariant_onlyTheGuardianActs` |
| Vault deployed with one setting changed | Not accepted | `each_difference_names_its_field` |
| Release a withdrawal early, then replay it | The replay fails | `test_anEarlyReleaseNeedsBothSignaturesAndCannotBeReplayed` |
| Send funds to the vault's address on another chain | Blocked | `a_send_to_the_vault_address_on_another_chain_is_red` |

### The alert channel

| Attack | Result | Proof |
| --- | --- | --- |
| Junk events that wake every phone until the system mutes the app | An hourly budget holds | `ownership_and_upgrade_events_from_fresh_contracts_cannot_wake_every_device_all_hour` |
| Spam that pushes a real drain out of the queue | The real one stays | `spam_cannot_push_out_a_listed_token_however_many_holders_it_fakes` |
| Fill the list of watched vaults to push a real one out | Nothing is pushed out | `a_new_vault_never_pushes_a_registered_one_out_of_a_full_set` |
| Forged push message | Nothing is shown | `the_push_handler_refuses_what_it_cannot_verify_or_read` |

## What the audits found

**First audit, December 2026**, on the vault, guardian and alert work. The gate failed.

| Finding | Severity | What an attacker could do | Fix |
| --- | --- | --- | --- |
| Unlimited wake-ups | High | Make throwaway contracts emit events so every phone is woken every ten seconds, until the system throttles the app and a real vault alert arrives late | Separate hourly budgets for each kind of flag. Vault alerts keep their own |
| False "contract hacked" alert | High | Move about 20 dollars of their own USDC in a pattern that looks like a drain, and send a red alert to everyone holding USDC | The flag names the contract that pulled the funds, and only people who approved that contract are told |
| Vaults pushed off the watch list | High | Register many cheap vaults until real ones dropped off, so a thief's queued withdrawal raised no alert | Registered vaults are never removed to make room |
| The false alert again, through Permit2 | High | Repeat the second finding through a contract almost everyone has approved. Found while re-checking the fixes | Shared contracts such as Permit2 are never named as the culprit |

It also raised medium and low findings, among them alert detection that went blind when its tables
filled, a recovered vault that could be confirmed without the native check, a wrong-chain vault
warning that nothing raised, and a revoke that could wake a dormant permit. They were fixed, or
accepted and written into the threat model.

**Second audit, December 2026**, on the whole codebase after the interface was rebuilt. It found
nothing critical or high. Its medium and low findings led to these changes: signing waits when two
nodes disagree on the nonce, a persona's own nodes are dropped when it locks, iOS hides secrets when
it cannot block capture, server connections are capped, and the release build is scanned for the
development key. Review of those changes raised one more high finding, which was fixed and checked
again before the merge.

**Later.** While this document was being written, a check of its claims against the code found that
the app prepared backup files with the lighter key derivation meant for the phone. The core refused
them, so no weak file could be written, but saving a backup failed on phones where the lighter
settings were slow enough. It is fixed and has a test.

## What Vigil protects against

With the phone's system intact, the tests above support these statements:

- A site cannot get a signature for something other than what the sheet shows.
- A compromised Vigil server cannot move funds, undo a refusal or lower a warning the phone raised
  itself.
- One dishonest node cannot choose the nonce or raise the fee.
- A stolen, locked phone does not give up the wallet by copying its storage.
- With a vault, a stolen owner key cannot take the savings before the guardian has had 24 or 48
  hours to stop it.

## What it does not protect against

- **Approving a trap on purpose.** A caution can be read and accepted.
- **A brand-new scam that looks ordinary.** Unknown contracts are a warning, not a block, when no
  money or permission is at risk that the wallet can see.
- **A phone whose system is under the attacker's control.** Vigil warns about rooted and
  jailbroken phones; it cannot defend against them.
- **A forced fingerprint.** It opens the wallet it was enrolled for.
- **A lying or silent server.** It can vouch for a hostile contract, which turns a block for an
  unknown spender into a warning; the sheet still says "Unlimited" and still needs a hold. It can
  also hold back alerts. The app shows when the watcher falls behind.
- **Being linked by IP address.** Someone running the server or a node sees where requests come
  from. The honest server does not log it.
- **A thief with both the phone and the guardian's phone, both unlocked.**

## What has not been tested

- No external audit or bug bounty has taken place.
- On a physical iPhone: Face ID and Secure Enclave prompts, camera permission, lockout across a
  restart, and pairing between two phones. iOS was tested with unit tests and on simulators.
- iOS push. Vault alerts there arrive by polling, about 20 seconds later than on Android.
- Real screenshot blocking and a change of enrolled biometrics are checked by hand or by the
  operating system's rules, not by an automated test.
- A published release. There are no signed builds, checksums or build provenance yet.

## Running the tests

```sh
just check          # everything CI runs
just mutants        # mutation testing for the core, simulator and risk engine
cargo test -p vigil-risk --test attack_fixtures
```

The attack fixtures are plain JSON files in [`fixtures/attacks`](../fixtures/attacks/README.md).
To report a vulnerability, follow [SECURITY.md](../SECURITY.md).
