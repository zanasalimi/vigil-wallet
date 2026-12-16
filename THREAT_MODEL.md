# Threat model

Version 1, 2026-12-09. This document describes what Vigil defends against, how, and what it
deliberately does not. It is updated with every change that adds an attack surface or changes
a mitigation. Design rationale for each mechanism is in the
[architecture decision records](docs/decisions/README.md).

## 1. Scope and disclaimer

**Vigil has not been audited and is not intended to hold real funds. Use testnets.**

Covered: the iOS and Android app (Expo, native signer module, Rust core through uniffi), the
Rust backend (API, watcher, simulator, risk engine), the encrypted cloud backup format, and the
build and release pipeline in this repository.

Rows marked Planned are design commitments. A row becomes Implemented when its code is merged
and reviewed, and Tested only when a test that reproduces the attack also exists.

| Status | Meaning |
| --- | --- |
| Planned | Specified in a design decision; no code yet, or code without an attack test |
| Implemented | Code merged and reviewed |
| Mitigated | Code merged and reviewed, with a test of the specific case but not a reproduction of the full attack |
| Tested | A test reproduces the attack and proves it is caught (unit, property, fuzz, fork fixture or device E2E) |

## 2. Assets

| Asset | Where it lives | Impact if lost |
| --- | --- | --- |
| BIP-39 entropy (real and decoy) and imported private keys | Encrypted slots on the device; encrypted backup in the user's cloud | Theft of all funds |
| PINs, PIN-derived keys, decrypted slots | Native PIN pad and Rust only, transiently | Opens the slot; reveals which persona exists |
| Hardware keys (`kek`, `presence`, `wrap`, `bio`) | Secure Enclave, Android Keystore (StrongBox where available) | Removes the on-device limit on PIN guessing; forges user presence |
| Backup passphrases | User's memory | Opens the cloud backup offline |
| Server response signing key (Ed25519) | Backend secret file | Forged "safe" verdicts; still cannot move funds |
| Pinned trust anchor and custom-backend setting | Rust core (bundled) and native protected storage | Redirects trust to an attacker's server |
| Existence of a duress persona | Must not be observable anywhere | Coercer learns there is a real wallet |
| Link between a person, an IP and their addresses | Must not be stored anywhere | Deanonymisation, targeting, persona linkage |
| Integrity of displayed transaction meaning | Rust decoder and native confirmation sheet | User signs something other than what they intended |
| Pairing record and vault pins (sealed native section of each persona store) | Native signer only | A wrong peer or pin lets a guardian sign for the wrong vault, or stops it cancelling |
| Guardian install key (slot A, account 0) | Guardian phone | Half of every 2-of-2 vault transaction and the only cancel key |
| Vault plan salt | Owner phone's sealed pairing section until the chain check passes | A salt the guardian did not see builds a vault it never joined |
| Timeliness of alerts | Watcher, flag feed, push | Late or missing reaction to a drained approval or a queued vault withdrawal |

## 3. Trust boundaries

| Component | Trusted for | Not trusted for, or assumed hostile when |
| --- | --- | --- |
| Device secure hardware (Secure Enclave, Keystore TEE / StrongBox) | Non-extractable keys, user-presence enforcement, binding every PIN guess to this device | Secp256k1 signing (unsupported); behaviour not yet verified on real iOS hardware |
| Native signer module (Kotlin, Swift) | PIN entry, attempt counter and delays, confirmation sheet, installing the trust anchor, storage wrapping | Nothing above the native boundary may call its secret-handling surface |
| Rust core | Decoding, policy, signing, slot and backup cryptography, signed-response verification | Every input crossing FFI is validated again; panics are caught and fail closed |
| JavaScript (React Native bundle and its dependencies) | Drawing non-signing screens, orchestrating requests | Holding keys, PINs, slot data or the trust anchor; deciding whether to sign; setting the backend. Treated as potentially compromised |
| Backend (API, watcher, simulator, risk) | Advisory verdicts, global flags, broadcast wakes | Anything that moves funds; storing user data. Treated as potentially malicious |
| RPC endpoints (built-in public, user-added) | Chain data, cross-checked | Any single endpoint's answer on the signing path |
| Push provider (Expo, FCM, APNs) | Best-effort delivery of a content-free wake | Content, timing guarantees, confidentiality of tokens and wake times |
| Cloud backup storage (iCloud Drive, Google Drive) | Availability of the backup file | Confidentiality and integrity of its contents; deletion of old revisions |
| Paired phone and frame channel (QR, pasted text) | The peer's key, proven by the short code and the transcript | Frames are public and replayable; trusted only after the transcript-bound signature checks |
| Guardian phone | Co-signing and cancelling | May be lost, coerced or socially engineered into a re-pairing |
| Network | Nothing | Assumed observable and modifiable; TLS is not relied on for the integrity of verdicts |

## 4. Adversaries

| Adversary | Capabilities | Goal | Primary defences |
| --- | --- | --- | --- |
| Remote dapp or phisher | Crafts transactions, typed data, messages, WalletConnect requests, deep links, QR codes, token metadata, lookalike addresses and domains | Trick the user into signing a drain, permit or delegation | Rust decoding of exact bytes, refusal policy, simulation and intent check, native confirmation sheet, domain and address checks |
| Malicious backend operator | Full control of the official or a self-hosted backend: forged or withheld verdicts and flags, logging of IPs and query bodies while serving | Cause a theft; deanonymise users; reveal a duress persona | Backend cannot sign or move funds; server verdicts can only make signing stricter; no stored user data; IP and timing correlation accepted as residual |
| Network attacker | Intercepts and modifies traffic, mis-issued certificates, hostile proxies | Forge a "safe" verdict, replay an old one, inject push content | Signed responses bound to request, chain, block and expiry against a pinned key; push carries no content |
| Thief, phone locked | Physical possession, unlimited time, storage extraction | Funds | Hardware-bound PIN derivation, escalating delays, secrets unreadable before first unlock, vault delay |
| Thief, phone unlocked or PIN observed | Uses the app as the user, or runs code on the unlocked device | Funds, seed | Per-signature user presence, seed display needs PIN plus presence, vault withdrawals delayed and cancellable with the guardian |
| Coercer | Forces PIN, biometric or backup passphrase; inspects UI, storage, timing, server data and backup file | Reach the real wallet; learn whether one exists | Duress PIN and decoy persona indistinguishable in UI, timing, storage footprint, backup file and server data |
| Forensic tool after first unlock | Reads storage and data protected "after first unlock", possibly at several points in time | Extract secrets; detect a second persona | Slots sealed under PIN-and-hardware keys; both slots and both persona stores rewritten on every write; fixed sizes; padded alert filter |
| Supply-chain attacker | Malicious or typosquatted package, compromised maintainer, CI injection, OTA update, tampered artefact, clone app | Exfiltrate keys, alter what is signed | Keys never in JS, signing gated below JS, locked and audited dependencies, build-script allow-list, release-age gate, pinned CI, OTA disabled |

## 5. Security invariants

A change that weakens one of these is rejected.

1. Private keys and seed phrases never leave the device. They are never logged, sent to the
   backend, written to plain storage, or held in JavaScript.
2. The backend cannot move funds. A fully compromised server can cause a wrong or missing
   alert, never a theft.
3. Server responses that influence signing are signed and verified against a pinned public
   key. An unverifiable response is treated as unavailable, never as safe.
4. Fail closed. Uncertainty (failed simulation, intent mismatch, unknown chain, raw
   `eth_sign`) makes signing harder, never easier, and the reason is shown in plain language.
5. Money is integers end to end. No floating point on a value path or in displayed amounts.
6. The nonce is read from the chain, never from app state.
7. No third-party analytics or tracking. Logs never contain IPs, addresses, keys, seeds, push
   tokens or request bodies.
8. Duress mode is indistinguishable from normal mode in UI, timing, storage footprint and
   server-side data.
9. What is shown is what is signed. The summary is produced by the Rust core from the exact
   bytes it signs, rendered in a native sheet, and released only after user presence.

Derived properties the design relies on:

- Every PIN guess requires this device's secure hardware; slot data copied off the device
  cannot be attacked offline.
- A server verdict can never lower a local red result, refusal or caution.
- The backend stores no user address, watch list, persona, device record or per-user alert,
  and requests carry no client identity.
- Push notifications are content-free wakes; anything shown comes from a verified, locally
  matched flag.
- Keystroke-derived visuals, such as the lock screen's eyes following the password as it is typed,
  are rendered natively and are not observable from JavaScript: the view has no event or prop
  that carries a length, a position or a direction, and a test pins that.

## 6. Threats and mitigations

IDs are stable and referenced from tests and attack fixtures. Gaps in numbering are
intentional: an ID that was never used or has been retired is not reused.

### S. Signing and transactions

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| S1 | Drainer: `approve(max)`, `setApprovalForAll`, full transfers, hidden in nested multicall or written in a non-canonical encoding | Full calldata decode including nested multicall; calldata that only an old contract accepts (a boolean that is not 0 or 1, dirty address padding, a value wider than its type) is read the way that contract reads it and blocked as `non_canonical_calldata` (`non_boolean_flag_is_read_as_true_and_marked_non_canonical`, `an_unlimited_approval_with_dirty_address_padding_is_red_without_the_server`); simulated outflows shown; every spender and operator, ERC-777 operators included, needs a counted risk verdict, and an unlimited, long-lived or collection-wide grant to one without a clean verdict is red | Tested |
| S2 | Permit and Permit2 phishing (EIP-2612, PermitSingle, PermitBatch, PermitTransferFrom; a transfer with a witness is refused, see S24) | Every permit type decoded; spender, amount and expiry in plain language; a signature cannot be simulated first, so a permit or a Permit2 signature transfer is red whatever its amount when its spender has no counted verdict or is unknown, young or unverified | Tested |
| S3 | EIP-712 domain spoofing (wrong `chainId`, lookalike `verifyingContract`, missing fields) | Typed data without `chainId` or `verifyingContract`, or with a chain other than the request's, refused in the Rust core; unsupported primary types refused; a verifying contract imitating Permit2 or Seaport is red; one without a counted verdict is a caution that the check is incomplete | Tested |
| S4 | Off-chain order phishing (Seaport, Blur, limit orders listing assets for near zero) | Seaport orders decoded into what is given, what is received and what others are paid; an order that pays the signer nothing, or only in something other than native coin or a listed ERC-20 (an NFT, an ERC-1155 or an unlisted token, all of which an attacker can mint), is red (`order_no_payment`); a bid of coin or tokens for a specific NFT is a purchase and stays a caution through `offchain_order`; amounts that move over time are shown as a range, worst case first (S20); other order schemas are refused as unsupported | Tested |
| S5 | Blind signing: `eth_sign`, `personal_sign` of a 32-byte hash or unreadable bytes | No `eth_sign` API exists; `personal_sign` of non-UTF-8, 32-byte or hex-shaped payloads refused with an explanation | Tested |
| S6 | EIP-7702 authorization phishing | Authorizations to delegates not on the allow-list refused; always red | Tested |
| S6a | A call to an account that EIP-7702 delegated to unverified or brand-new code, judged as a wallet because the account itself holds no contract | The lookup follows the delegation and judges the account on the delegate's source verification, age and upgradeability, one hop only as the chain does; the app's own `spender_is_eoa` check treats a delegated account as code | Tested (`calling_an_account_delegated_to_unverified_code_is_not_judged_as_a_wallet`) |
| S7 | Intent mismatch: hidden recipient, `minOut = 0`, wrong token out | The Rust core compares the stated intent with the decoded request and the simulated balance deltas, every swap recipient in a multicall included; a mismatch blocks signing; the sheet shows whether the intent was compared at all | Tested |
| S8 | Simulation evasion via block environment, `gasleft`, `tx.origin` or simulator detection | Realistic block environment; contracts reading environment opcodes on value paths flagged; unknown and unverified is caution at minimum | Tested |
| S8a | Tip evasion: a contract compares `tx.gasprice` with `block.basefee`, or reads the blob base fee, and keeps the value only when the sender pays a real tip, which a simulation at the bare base fee never shows | The run is priced with the transaction's own fee fields at the next block's base fee and the header's blob price; every read of `GASPRICE`, `BASEFEE`, `BLOBBASEFEE` and `BLOCKHASH` is reported like the other environment opcodes | Tested (`a_contract_that_keeps_the_value_only_when_a_tip_is_paid_is_not_shown_safe`) |
| S8b | Behaviour keyed on a block number, time or randomness that falls on the same branch in both simulated blocks while most real blocks take the other | Every read that reaches a jump condition, through arithmetic, memory, storage or a callee's answer, counts as on the value path whichever branch ran; the later re-run stays as a second signal. The tracking over-approximates by design and does not follow a value through another contract's storage across transactions | Tested (`a_contract_that_moves_tokens_on_six_blocks_in_seven_is_flagged`) |
| S8c | Warm addresses and slots in the signed access list change the gas a contract can spend and branch on, which a simulation without the list never had | The decoder returns the access list from the signed bytes and the simulation runs with it | Tested (`the_access_list_in_the_signed_bytes_is_part_of_the_simulation`) |
| S8d | A call whose target, value, gas or data is chosen by a block value without any jump, or a block value passed to a callee that branches on it, so the run takes the quiet branch and the real block pays out | A block value that reaches the operands or memory of a call or create is a decision like a jump, and a callee's call data carries the taint of the memory it was handed | Tested |
| S8e | Behaviour keyed on the block's randomness, producer or recent block hashes, which every re-run used to repeat from the head | Each re-run derives its own randomness, producer and block hashes from the head's values and the run's index, with the lowest bit alternating between runs | Tested |
| S9 | State or proxy implementation change between simulation and inclusion | Verdicts bound to a block and valid for at most 300 s; implementation slot re-checked at submit; upgradeable targets warned | Tested |
| S10 | Unlimited approval, approval to an EOA or a fresh unverified contract | Unlimited approvals can be narrowed to an exact amount before signing; red for an EOA spender, which the app also reads from the code its own two RPC sources return, adding `spender_is_eoa` only when both agree; contract age and source verification in the risk score | Tested |
| S10a | An allowance to an EIP-7702 delegated wallet, which reads as a verified old contract through its delegate while its key holder can re-delegate in any block | A delegated account is judged as a wallet wherever it holds an allowance or is paid, so it raises `spender_is_eoa`; as a call target it keeps its delegate's facts and is always upgradeable. | Tested (`an_unlimited_approval_to_a_delegated_wallet_is_an_approval_to_a_wallet`) |
| S11 | Fee-on-transfer, rebasing, ERC-777 hooks, hidden native value | Deltas taken from simulated balances, not calldata; native value always shown | Implemented |
| S12 | Gas griefing through absurd gas limit or price | Fee caps relative to the network; maximum fee shown; absurd limits blocked | Tested |
| S13 | Nonce tricks: replacement or cancel abuse, gaps caused by other wallets | Nonce read from chain; replacement only for own pending transactions, showing what is replaced | Planned |
| S14 | Cross-chain replay, wrong-chain signing | Encoded chain ID must equal the request's chain, which is shown and included in the signed digest; legacy transactions without EIP-155 refused | Tested |
| S15 | Signature malleability, abused EIP-1271 contract signatures | RFC 6979 nonces and low-s via audited libraries; EIP-1271 shown as a contract signature | Planned |
| S19 | Unchecked payee: an NFT, ERC-1155, Permit2, swap or fee-collection recipient, or one hidden in a batch, that the app never asked the server about | The core lists every recipient it decodes, batches flattened, and raises `risk_incomplete` for any that has no counted verdict (the signer, the router's caller marker as a swap output and a plain native send's target are exempt, and a send whose target has no counted verdict is incomplete too); a Permit2 permit is listed with its spender so the app asks about it; a red verdict about any of them blocks. A request that names more parties than the app asks about (12) is blocked as `too_many_parties` | Tested (`an_nft_transfer_lists_its_recipient_so_the_app_asks_about_it`, `a_red_verdict_about_the_recipient_of_an_erc1155_transfer_blocks_it`, `every_payment_lists_its_recipient_for_the_app`, `a_payment_nobody_checked_the_recipient_of_is_incomplete`, `a_native_send_with_no_verdict_about_its_target_is_not_allowed_outright`, `a_permit2_permit_lists_its_spender_so_the_app_asks_about_it`, `the_router_caller_marker_is_exempt_only_as_a_swap_recipient`, `a_batch_naming_more_parties_than_the_app_asks_about_is_blocked`) |
| S20 | Moving amounts: a Seaport order whose price falls to one wei, or whose offer grows, between signing and filling | Start and end amounts are both read; the sheet shows "between A and B" with the worst case for the offerer first: the most of what it gives, the least of what it receives; an order that can pay nothing, whose worst-case payment is under a thousandth of a whole unit of its token (10^15 wei for coin, 10^(decimals-3) for a listed token) or that can fall by 99% or more, or a received NFT quantity that can reach zero, is not a purchase and is `order_no_payment` | Tested (`a_listing_whose_price_falls_to_one_wei_shows_what_it_pays_at_the_end`, `a_listing_whose_offer_grows_shows_the_most_it_gives`, `seaport_amounts_that_move_are_shown_as_a_range_with_the_worst_case_first`, `seaport_amounts_the_offerer_gives_are_shown_largest_first`, `seaport_bid_for_a_quantity_that_decays_to_zero_is_not_a_purchase`, `seaport_payment_is_dust_below_a_thousandth_of_a_unit_and_not_at_it`, `seaport_price_that_can_fall_by_99_percent_pays_nothing`, `seaport_listing_of_an_nft_for_one_wei_is_blocked`) |
| S21 | Item-type confusion: a Seaport "ERC-20" item that names an NFT collection, which Seaport moves with `transferFrom` and an ERC-721 accepts, so a listing reads as a bid of tokens | Only native coin and tokens on the core's compiled list count as money; an offered item of any other token is red (`order_no_payment`) | Tested (`a_bid_paid_in_an_nft_collection_posing_as_a_token_is_red`) |
| S22 | Short calldata: a call with its trailing zero bytes cut off, which a contract built before Solidity 0.5 reads as zero-padded, shown as unknown calldata | A call with only fixed-size arguments is zero-padded the way such a contract reads it and marked non-canonical (red); offsets and lengths of dynamic arguments stay strict | Tested (`an_unlimited_approval_with_its_trailing_zero_bytes_cut_off_is_red_without_the_server`) |
| S23 | Bid phishing: coin or tokens offered for an NFT of a collection the attacker made look genuine | A signature cannot be simulated, so the received collection needs a counted verdict with no findings, like the spender of a permit: a finding about it blocks, and so does a missing verdict. A listing, which gives the NFT away, is judged by what it is paid | Tested (`a_bid_for_a_collection_nobody_checked_is_blocked`, `a_bid_for_a_collection_with_findings_is_blocked`, `a_bid_for_a_checked_collection_is_only_an_offchain_order`) |
| S24 | Witness-order theft: a Permit2 `PermitWitnessTransferFrom` from a trusted spender (a swap reactor) whose witness pays its output to the attacker or pays nothing, so the sheet shows a vouched spender and a short deadline for what is a transfer to the filler | The core decodes no witness schema, so every `PermitWitnessTransferFrom` and `PermitBatchWitnessTransferFrom` is refused as `unsupported_typed_data`; a trusted spender does not change that | Tested (`uniswapx_order_paying_its_output_to_someone_else_is_blocked`, `uniswapx_order_whose_output_is_zero_is_blocked`, `permit2_transfer_with_witness_is_unsupported`) |
| S25 | Dust-priced orders: a Seaport order that gives an NFT or a million USDC for one wei, or for a price that can decay to dust before it is filled, which no amount-is-zero check catches | The worst-case payment must reach a thousandth of one whole unit of its token (10^15 wei for coin, 10^(decimals-3) for a listed token, at least 1) and must not be able to fall by 99% or more; otherwise `order_no_payment`, red | Tested (`seaport_listing_of_an_nft_for_one_wei_is_blocked`, `seaport_listing_whose_price_decays_to_one_wei_is_blocked`, `seaport_order_giving_a_million_usdc_for_one_wei_is_blocked`, `seaport_payment_is_dust_below_a_thousandth_of_a_unit_and_not_at_it`, `seaport_price_that_can_fall_by_99_percent_pays_nothing`) |
| S26 | Sentinel expiries and thresholds: a DAI permit with `expiry` 0, which DAI reads as never, shown as valid until 1970; an approval of 2^254, shown as an exact amount | An expiry of 0 on a DAI permit is shown as "never expires", raises `far_expiry` and counts as `u64::MAX` for the grant; one threshold, 2^128, makes an amount unlimited at every field width | Tested (`dai_permit_with_expiry_zero_is_a_signature_that_never_expires`, `eip2612_permit_for_two_to_the_254_is_unlimited`, `unlimited_starts_at_two_to_the_128_for_every_field_width`) |
| S27 | Bids into shared-mint collections: coin or tokens offered for an item of an ERC-1155 or a shared storefront contract, where the attacker mints an item of their own under a genuine-looking contract | Accepted residual. The core has no data source to tell a collection from a shared-mint contract, so such a bid gets the same check as any collection (a counted verdict with no findings). Telling them apart needs a server list or a compiled list later | Accepted residual |
| S28 | Listed token as an NFT: a Seaport item of type 2 to 5 naming USDC or another listed token, which Seaport moves with the same `transferFrom` call, so a bid of 1000 USDC "for NFT #1 of USDC" gives the money away for one base unit, and the clean verdict any listed token earns passed it off as a checked collection | An item counts as an NFT only when its contract is neither coin nor on the compiled list; otherwise the order pays nothing (`order_no_payment`, red) and the token is never a bid collection | Tested (`a_bid_for_an_nft_of_a_listed_token_pays_for_dust`) |
| S29 | Broad grant under the unlimited line: `approve(spender, 2^127)` or max minus one to a spender nobody vouched for, which drains the balance but reads as an exact amount | Wording stays at 2^128, but the red rule for a grant to an unvouched spender starts at a trillion whole units of a listed token or 2^96 of any other, whichever is lower, for approvals, increases, permits and Permit2 | Tested (`an_approval_just_under_the_unlimited_line_to_an_unknown_spender_is_red`) |
| S30 | Coin forwarded by a batch: a Multicall3 `aggregate3Value` or Safe `multiSend` entry that pays ether to an address the sheet never asked about | The target of every nested entry with a value is a recipient: it needs a counted verdict, counts toward the subject limit and is listed so the app asks about it | Tested (`coin_forwarded_by_a_batch_to_an_unchecked_address_is_incomplete`) |
| S31 | Fungible Seaport trade: an order that gives a million USDC and receives coin for the dust floor, which clears the floor while paying three dollars | An order whose offer is only coin or listed tokens and that receives no NFT is not a purchase: `order_no_payment`, red | Tested (`an_order_selling_stablecoins_for_the_dust_floor_is_red`) |
| S32 | Threshold drift: the server's rules and the core calling the same grant unlimited at different amounts (2^255 against 2^128), so a simulated approval of 2^200 is red in neither place | Both call one function in the core for the broad-grant line; the app passes it the decimals from the server's facts when it offers to narrow a grant, so the offer and the red verdict use the same line | Tested (`the_server_calls_a_grant_broad_exactly_when_the_core_does`, `an_allowance_from_two_to_the_128_is_unlimited`) |
| S33 | Listed token as an NFT on the offer side: a Seaport listing whose offer item is type 2 to 5 naming USDC, another listed token or the zero address, so the sheet reads "gives away NFT #1000000000000" for 0.01 ETH while the fill moves a million USDC through the conduit; type 4 and 5 let the filler pick the amount | An offer item of type 2 to 5 whose contract is coin or on the compiled list makes the order red (`order_no_payment`), as on the consideration side. An unlisted ERC-20 posing as an NFT is a residual (R35) | Tested (`seaport_listing_of_a_listed_token_as_an_nft_is_blocked`, `seaport_listing_of_any_nft_of_a_listed_token_is_blocked`) |
| S34 | Just-under-threshold grant of an unlisted token: `approve(spender, 2^96 - 1)` of a six-decimal token, 79 quadrillion whole units that reads as an exact amount | The server draws the line at a trillion whole units, or 2^96 if lower, when its token facts give the decimals; the core keeps 2^96 where the decimals are unknown, so for an unlisted token the server can be stricter than the core's own reading of the signed bytes, never laxer. Decimals can only lower the line, and the compiled list wins over them | Tested (`two_to_the_96_minus_one_of_an_unlisted_six_decimal_token_is_broad`) |
| S35 | Intent asset-kind confusion: the user approves one NFT or a token allowance and the transaction grants a different standard on the same contract, such as `setApprovalForAll` over the whole collection | An approve intent matches only a change of the standard it names: an ERC-20 or Permit2 change for a token, a single-token approval with the same id for an ERC-721, an operator grant for an ERC-1155; anything else is `intent_mismatch` | Tested (`approving_one_nft_does_not_match_a_grant_over_the_whole_collection`, `approving_a_token_does_not_match_an_nft_operator_grant`) |
| X14 | L2 fee tricks: hidden L1 data fee, deposit or aliased transactions | Total fee including L1 cost shown | Planned |
| X16 | Panic or crash across the FFI boundary used to skip a check | Every exported function catches panics and returns an error; the operation does not happen | Planned |

The signing gate applies to every row above. JavaScript can request a signature but cannot
obtain one by itself. The native module calls `prepare` in the Rust core, renders the Rust
summary in a native sheet with warnings pinned above the scroll area, and requires a
hardware-backed user-presence signature over the digest; `sign` then repeats decoding and
policy, verifies that confirmation, and only then signs. A red verdict or intent mismatch
shows no confirm control. A missing, invalid or expired simulation gives a "could not check"
caution, and a spender without a counted risk verdict counts as unknown. The outcome is always
the most severe of the local finding and the verdicts.

A revoke is the one contract call that can be signed with a tap. Its bytes come only from the
Rust core; the app offers it only for a grant the chain confirms as a token allowance; and the
tap is offered only for a revoke the wallet built, on a listed token or, for NFT approvals, a
contract with a clean counted verdict, within a gas limit of 100,000 (80,000 for Permit2), whose
simulation shows exactly that one permission removed. A revoke whose simulation shows anything
else is blocked; one that fails the token or gas condition needs the hold.

### V. Vault (Safe with Zodiac Delay)

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| V1 | Safe transaction with `DELEGATECALL` (vault takeover) | Refused unless the target is the official MultiSendCallOnly | Tested |
| V2 | Admin calls: `enableModule`, `setGuard`, `setFallbackHandler`, `changeThreshold`, owner changes | Always red, guardian approval required, plain-language explanation; a Safe transaction on a Safe this install has not pinned is refused (`safe_not_paired`) and approving a hash on any unpinned Safe is red | Tested |
| V3 | Delay bypass: `setTxCooldown`, `setTxExpiration`, `skipExpired`, extra module | Any Delay configuration change becomes a flag; single-signer configuration changes blocked in the app | Tested |
| V4 | Queue flooding to hide a malicious withdrawal | Full queue read from chain and shown; flag per queued item; bulk cancel | Implemented |
| V5 | Counterfactual address hijack on a chain where the vault is not deployed | Vault address offered only on its deployed chain; a send to a pinned vault's Safe or Delay address on another chain is red (`vault_wrong_chain`); the deposit code is an EIP-681 link with the chain id; a plain value deposit to one's own Safe is not red | Tested |
| V6 | Guardian pairing man-in-the-middle | 6-digit short authentication string confirmed on both devices; pairing bound to both public keys through a commit-reveal and a transcript; a pairing with a different peer is refused while a checked vault exists | Tested |
| V15 | Planted vault at recovery: an attacker deploys a Safe that lists the victim's restored account as an owner next to the attacker's own guardian key, with every pinned code hash and a long cooldown, and the recovery review calls it protected | A recovered vault counts as protected only after the guardian was paired again on this phone or the owner confirmed the guardian address shown on screen; until then it is shown as unconfirmed and no queue action is offered | Tested |
| V16 | Handover of the Delay: `transferOwnership`, `setTarget`, `setAvatar` or `renounceOwnership` signed by both phones, or queued as an item | Every call from the Safe to its Delay except `setTxNonce`, direct or inside a batch, is red and blocked without a ticket; a queued item is judged as if the Safe sent it now | Mitigated |
| V17 | `approveHash` or any direct call from the owner account to its vault's Safe, giving the owner's half of a Safe transaction without it being decoded | Blocked for any transaction from this install to its Safe; calls to its Delay other than queueing, executing and skipping expired items are blocked too | Mitigated |
| V18 | A replacement ticket minted from a configuration the app supplies, with owner and guardian swapped or for another Safe | The ticket counts only for a vault this install holds and when the guardian being replaced is not the account that signs | Mitigated |
| V19 | Batch entry to the zero address, which the batch contract reads as the Safe itself | Treated as a call to the Safe, so an unknown call there is an admin call | Mitigated |
| V20 | Guardian replacement front-run: someone deploys the new canceller first, or the batch is replaced, so the replacement reverts | The owner's phone chooses a random 32-byte canceller salt for every attempt, so a retry uses a new address. The old guardian cannot rebuild the batch alone, so its core reads the salt out of the proposed batch, rebuilds every other byte from its own fresh reads of the vault, and signs only a batch equal to that in full; the vault record changes only after the chain confirms the batch | Mitigated |
| V25 | An earlier attempt of a replacement runs after a retry: each signed attempt stays executable until the Safe nonce moves, because a reverted Safe transaction does not use the nonce up, so the chain can end up showing the canceller of attempt one while both phones expect attempt two | Each phone keeps every attempt it signed for the current Safe nonce (at most eight, a ninth is refused with a clear message) and applies whichever one the chain shows, checked by the core against that attempt's pin; the old attempts are dropped when the nonce moves on or the replacement is applied | Mitigated |
| V26 | A canceller pre-deployed at the address a replacement will use, to make the batch revert | The owner's phone reads the code at the new canceller's address before it sends the request, and the guardian reads it when the request arrives and again before it signs; either stops with a retry message if there is any. The canceller is created by CREATE2 from init code that fixes the Safe, the Delay module and the new guardian, so whoever deploys it first only makes the batch revert; it cannot install a module of their own | Mitigated |
| V27 | The owner's final send of a guardian replacement is used to install a guardian the user never saw, to carry another payload, or to count an owner approval that is not the owner's signature on these bytes | The send is allowed only from the wallet's own flow and only when the batch is byte-identical to the one the core rebuilds for this vault from the salt and new guardian it names, with no gas refund or gas fields and exactly two 65-byte ECDSA signatures (`v` 27 or 28; an approved-hash `v = 1` or contract `v = 0` entry is refused); the sheet names the new guardian and canceller and the confirmation binds them. The new guardian is authenticated by the old guardian's signature on its own screen, and a canceller deployed ahead of time at the new address only makes the batch revert | Tested |
| V21 | A compromised JavaScript bundle asserts a pin transition (promote, replacement applied, recovered) that did not happen | Native pin transitions need raw chain reads that the core checks against the stored pin and pairing; a claim alone changes nothing, and a different vault cannot pass | Mitigated |
| V22 | A second pairing rebinds the peer of a guardian, or the owner pairs with another phone, so release frames from the real owner are refused or a wrong peer co-signs | A pairing with a different peer is refused while any checked vault exists; the guardian changes only through the replacement flow, and a replaced guardian keeps its pin inactive, naming the new guardian | Tested |
| V23 | Guardian restored from words or file pins a planted vault | The pin is rebuilt only from core-verified chain reads and becomes active after an existing pairing vouches for the guardian or the user confirms the guardian address in a native window that blocks screenshots; the restored pairing has no keys, so cancelling works and early release needs re-pairing | Tested |
| V24 | More than four vaults per persona, which would make the number of vault reads reveal the vault count | At most four vaults per persona, enforced in the core and in the native pin limit, equal to the four read slots and tied by a test | Tested |
| X6 | SafeTx typed data or Safe-app requests over WalletConnect targeting the vault | Routed through the V1 and V2 checks | Tested |
| X7 | Malicious Safe or Delay deployment (wrong singleton, factory, initializer, fallback handler, module parameters) | Pinned addresses; deployed configuration verified before use (code hashes, slots, owners, modules, Delay settings), on the phones and again on the server for pad vaults; the pinned Safe code is rebuilt from vendored source with solc 0.7.6 and matches byte for byte apart from the metadata hash | Tested |
| X8 | Delay with `txExpiration = 0` (queued transaction executable forever) | Non-zero expiration required; stale queued items flagged | Tested |
| X9 | Thief holds both devices, or guardian compromised | Guardian has its own PIN and duress PIN; guidance against keeping the devices together; the guardian refuses a release for a vault whose owner is not the paired main phone, and a co-signed Safe transaction stays valid until the Safe nonce moves | Mitigated |

### D. Dapps and WalletConnect

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| D1 | Phishing, punycode or homoglyph domains | Phishing lists, IDN shown as punycode, WalletConnect Verify status, lookalike check against known dapps | Planned |
| D2 | Spoofed dapp metadata ("Vigil Security", fake icon) | Domain is the identity; metadata labelled unverified; reserved names rejected | Planned |
| D3 | `wallet_addEthereumChain` with a malicious RPC, switch to an unknown chain | Unknown chains refused; RPCs only from the built-in list or entered by the user | Planned |
| D4 | `wallet_watchAsset` spoofing a known token | Address checked against token lists; mismatched symbol flagged | Planned |
| D5 | Request flooding, stale or replayed session requests | Per-session rate limit, one prompt at a time, expired sessions rejected | Planned |
| D6 | Malicious `wc:` or deep-link payloads | Strict URI parsing, allow-listed schemes, no auto-approve; a link from another app can only start a WalletConnect pairing | Tested |
| D7 | Locking while the relay is unreachable, slow or hostile keeps the wallet open until the network gives up | Lock never waits for WalletConnect: the persona is detached, open requests are declined and the vault locks first; the client shuts down afterwards, with the declines given a fixed two seconds to leave. The next unlock waits for the old client to be destroyed | Tested |
| D8 | A shut-down WalletConnect client reopens the relay connection (network-change listener, reconnect timers, a late reply) | On shutdown every relayer entry point that opens the socket is replaced, the heartbeat is stopped, the relayer's own listeners and the network-change subscription are removed, a connect attempt in flight is awaited for up to two seconds and its socket closed, and the in-memory keys and subscriptions are cleared; the port ignores replies, disconnects and pairings once destroyed. Two clients from one device would tell a relay observer a second persona exists. A pairing URI handed to one persona's client is never handed to another's; a link interrupted after pairing began is discarded, not carried across the lock. Residual risk: an attempt that outlives the two seconds is closed on a best-effort basis, and the client's own timers are not individually cancelled, only made unable to open the socket | Tested |

### A. Addresses and assets

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| A1 | Address poisoning (lookalike prefix and suffix, zero-value and fake `transferFrom` entries) | Similarity check against history and address book; poisoned entries hidden; full-address confirmation Tested (fixture `a1-poisoned-lookalike` in the app tests, `same_ends_different_middle_is_lookalike_with_positions`) |
| A2 | Clipboard hijack | Pasted address compared to the last copied one, from the Paste button and the system menu alike; checked on paste and again before signing | Tested |
| A3 | ENS spoofing: homoglyph names, changed resolution | Resolved address always shown; warning if resolution changed since last use | Planned |
| A4 | Fake tokens: same symbol or logo, Unicode names, URLs in token names | Token-list match; spam hidden by default; names sanitised and length-capped; links never rendered | Planned |
| A5 | Malicious QR (EIP-681 with value or function call, oversized payload) | Strict EIP-681 parser; calls routed through the full signing flow | Planned |
| A6 | Dropped verdict roles: a server verdict about the right address in the wrong role, or two verdicts for one address and role, used to make a payee or spender look checked | A verdict counts only for the request's chain, its address and its role; a verdict for another address or role adds nothing, and two counted verdicts for one address and role void each other, which leaves the subject unchecked | Tested (`a_verdict_about_another_address_or_role_does_not_count`, `two_verdicts_for_one_address_and_role_void_each_other`) |
| A7 | Subject padding: a batch of harmless payments followed by a flagged one, so that the flagged address falls past the number of addresses the app asks the server about | The core counts the distinct parties it lists (spenders, recipients, the target, the collection of a bid) against the limit it exports and the app reads; a request over it is blocked as `too_many_parties` | Tested (`a_batch_naming_more_parties_than_the_app_asks_about_is_blocked`, `the_same_address_named_twice_counts_once`, `the_app_reads_how_many_addresses_it_may_ask_about_from_the_core`) |
| A8 | Sweeper recipient: an account delegated by EIP-7702 to code that forwards whatever it receives, so a payment to a person-looking address is moved on | The recipient's code is read from two sources; only an exact 23-byte designator counts as delegated and raises a caution on the review sheet, any other code starting like one is treated as a contract | Tested |
| A9 | Payment-code asset swap: a code for a token the wallet does not hold, whose amount would otherwise land on the native coin | The amount applies only to the asset it was parsed for; without a matching holding the amount is dropped, the send stays on the recipient step and says so | Tested |
| A10 | Token code that loses its token: a payment code naming a token on an unknown or unlisted network or token is read without it, so the send opens on the native coin with the recipient filled in and the typed amount is paid in the wrong asset | A code that names a token always carries it into the send; one with no network, or whose token is not on the app's list, is refused with a plain message instead of being opened without the token | Tested |
| X13 | NFT and remote media attacks (SVG scripts, tracking pixels, phishing metadata) | Remote media proxied or skipped; raster only | Planned |

### U. Interface deception

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| U1 | Unicode tricks (RTL override, zero-width characters, homoglyphs) in dapp text, token names, messages | Normalise and reveal control characters; cap lengths | Planned |
| U2 | Overlong content pushing warnings off screen | Warnings pinned above scrollable content in the native sheet; confirm control unavailable until scrolled | Planned |
| U3 | Alert and consent fatigue | Red is rare and always blocking; no repeated dialogs | Planned |
| U4 | Fake urgency or support impersonation in dapp messages | Messages rendered as untrusted text with a dapp-origin label | Planned |

### M. Device, platform and duress

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| M1 | Stolen phone, PIN brute force | Slot key derived from Argon2id(PIN) (calibrated to at least 500 ms, 64 MiB floor) combined with a per-slot hardware key usable only while the device is unlocked, so every guess needs this device; one attempt counter for both slots, persisted before each attempt; five free attempts, then 30 s rising to 1 h per attempt on a boot-monotonic clock; no auto-wipe; optional alphanumeric passcode Residual risk: the counter lives in app-sandbox storage on Android and in the keychain on iOS, so an attacker who can roll back the sandbox or restore a device image can reset it. The hardware key and Argon2id still bound every guess to this device, but the delay schedule is not tamper-proof against that attacker. A missing or unreadable record counts as the longest delay, never as zero attempts. | Planned |
| M2 | Coercion | Duress PIN opens a decoy persona whose seed is one-way derived from the real one. Two slots and two fixed-size persona stores always exist, with or without a duress PIN; unlock runs both derivations concurrently in equal time; no code path branches on persona; no plaintext record of the last opened slot; footprint and unlock timing tested identical Residual risk: biometrics are not a secret, so a coerced fingerprint or face opens whichever persona is enrolled for them. The duress PIN is the only protection under coercion; keep biometrics off for the persona that must be deniable. Vault traffic runs through four slots per persona; empty slots go to Vigil's inert pad vaults, so every persona sends the same vault requests in the same number, order and shape. Guardian slots pair and sign alike. Implemented |
| M3 | Screenshots, screen recording, app-switcher snapshot | `FLAG_SECURE` on Android; capture blocking and snapshot blur on iOS for seed and signing screens Implemented |
| M4 | Overlay and tapjacking (Android) | `filterTouchesWhenObscured` on critical controls; overlay windows hidden from Android 12; an overlay detected during signing blocks it | Implemented |
| M5 | Accessibility-service malware, third-party keyboards reading seed entry | Secure text entry, no personalised learning, in-app word picker for seed import | Planned |
| M6 | Backup extraction (adb backup, iTunes, device transfer) | `allowBackup=false`; keychain items restricted to this device; nothing secret in MMKV or AsyncStorage Implemented |
| M7 | Secrets in logs, crash reports, JS heap, navigation params | Keys, PINs and slots handled only in native code and Rust; secret-handling FFI items excluded from the TypeScript bindings, enforced by a required CI check; zeroize on drop; no crash reporter or remote logging Residual risk: uniffi copies arguments and return values through buffers that are not zeroized, so seed and key bytes can linger in native memory after a call until the allocator reuses it. Neither reaches JavaScript or storage. | Planned |
| M8 | Rooted or jailbroken device, hooking, repackaged APK | Permanent warning; installed APK signature check; no claim of safety on such devices | Planned |
| M9 | Deep link and intent hijacking (Android) | A link from another app can carry only a WalletConnect pairing code; every other link opens the home screen with nothing filled in; explicit intents. The custom scheme is not verified: another app can register it too, so the pairing code is the only thing a link can carry and the connect sheet still decides | Tested |
| M10 | Lock-screen leakage | Notifications show only a fixed string, never amounts or addresses | Tested |
| M11 | Biometric enrolment change | Biometric key invalidated on enrolment change; the PIN still unlocks | Planned |
| X1 | Backend URL or pinned key swapped through social engineering or a link | Custom backend set only in a native flow behind the PIN, with fingerprint confirmation; never settable from JS, a deep link, QR or WalletConnect; tamper-evident storage reverts to the bundled backend; persistent "Custom backend" banner The same release gate keeps the development key out of builds, where it would let anyone with the public seed forge verdicts or be confirmed as a custom backend key. | Planned |
| X12 | Duress leak via WalletConnect sessions, address book, push history, backup file or OS traces | Every such store lives in a per-persona, fixed 1 MiB sealed store; every write rewrites both stores and both slots, so snapshots always show both changing. The backup file is fixed-size with two sections, the unused one random; the section index is chosen at random and recorded only inside the slots; opening always runs both KDFs to completion; earlier cloud revisions are deleted after each write Implemented |

### B. Backups and keys

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| B1 | Offline brute force of the cloud backup | Argon2id with floors of 128 MiB and 4 iterations, calibrated to at least 2 s per guess; passphrase of at least 12 characters with zxcvbn score 3 or more, never equal to a PIN | Planned |
| B2 | Backup tampering or KDF downgrade | AEAD over header, salt and nonce; parameters outside floors and ceilings rejected as corrupted; wrong passphrase and tampering give the same error | Planned |
| B3 | Weak randomness, faulty derivation | OS CSPRNG only; BIP-39/32/44 test vectors; cryptography only from a reviewed list of audited libraries | Planned |
| B4 | AEAD nonce reuse, non-constant-time comparison | XChaCha20-Poly1305 with random 192-bit nonces; constant-time comparison of secrets | Planned |
| B5 | Seed re-display under duress | Each slot shows only its own seed, behind that slot's PIN plus user presence; slot B never holds a key or path to the real seed | Planned |

### N. Backend and network

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| N1 | Man in the middle or forged "safe" verdict | Ed25519 signed responses verified strictly against a pinned key; trust anchor installed by native code and unreachable from JS Release builds are made without the `dev-key` feature, so the committed development key is not pinned; a release gate in `just check` fails if the key, its id or a development feature appears in the release configuration or artefacts. | Planned |
| N2 | Replay of a signed response for another request, chain or block | Signature covers the client-computed request hash, chain ID, block, issue and expiry times (lifetime at most 300 s); verdicts must name the digest being signed | Planned |
| N3 | Compromised server | Server holds no user keys and no user data; local decoding and refusals work without it; sends work over direct RPC with a "limited protection" banner | Planned |
| N4 | Malicious or eclipsed RPC | At least two independent built-in endpoints per chain; cross-check of values that affect signing; disagreement beyond tolerance gives caution | Planned |
| N4a | A node that has fallen behind, or serves an old snapshot, answers with a stale head that the server signs as current | The server refuses with `unavailable` when the head block is older than six block times (at least 60 s) on the server's own clock; the app asks nothing when it does not know the head, so a block-0 floor never accepts an old verdict | Tested (`a_head_an_hour_old_is_not_simulated_and_signed_as_current`) |
| N5 | Request replay, or reuse against another backend | Canonical request binds origin, method, path, query, timestamp (within 120 s), random nonce and body hash; each nonce accepted once within 300 s; no client identity exists to steal or enumerate | Planned |
| N6 | Denial of service: oversized calldata, expensive simulations, floods | Per-route body limits and timeouts, simulation gas and time caps, per-IP buckets keyed by a daily-rotated HMAC of the IP, global caps, adjustable proof of work | Planned |
| N6a | Spending the shared budget without paying: unsolved or over-limit requests counted against a route's global cap until real users are refused | Per-IP bucket first, then proof of work, and only then the global bucket, so a request counts against everyone only after it has paid | Tested (`one_client_cannot_spend_everyone_elses_simulation_budget_without_proof_of_work`) |
| N6b | One operator with an IPv6 /48 or an IPv4 /24 spreads requests over thousands of /64 networks, each inside its own limit, until a route's global figure is spent; or many slow simulations at once exhaust the server | A prefix bucket (/48, /24) a few times one network's limit sits between the network and global buckets; simulations in flight are capped and a request at the cap is answered unavailable at once. Residual: `POST /v1/approvals` can still cause about 1,500 upstream reads per paid request, bounded by its own call budget and rate limit | Tested (`one_ipv6_allocation_cannot_lock_every_user_out_of_simulation`) |
| N7 | SQL, log or header injection | Compile-time checked queries, allow-listed structured log fields, error messages that never interpolate input, strict parsing | Planned |
| N8 | Watcher poisoning to trigger false red alerts | Burst signal counts distinct real holders with value; thresholds tested. The flag names the calling contract, not a token, and the app matches it only against approved spenders, never as a token-level "hacked" | Tested |
| N9 | Malicious change to the hacked-contracts list | Schema validation, mandatory owner review, signed commits on list changes | Planned |
| N10 | Push spoofing or push carrying instructions | Push is a content-free wake; the app fetches and verifies signed flags and shows only a fixed string on a local match | Planned |
| N11 | Price feed manipulation | Prices are display-only and never used in risk decisions; stale prices flagged | Planned |
| N12 | Linking addresses to IPs or devices | No IP, address, token, query string or body in API, proxy or database logs; Redis without persistence; approval queries carry addresses in the body and are not stored | Planned |
| N13 | Attacker drains through a shared contract such as Permit2 so every user who approved it gets a false "hacked" alert | Burst groups whose top-level target is a known shared intermediary are dropped, so the intermediary is never a subject | Tested |
| X2 | User-entered RPC lying about `eth_chainId` or state | Chain ID checked against the built-in value on add and on every connect; a user RPC is never the only source of signing data | Planned |
| X3 | Compromised server serving a malicious revoke | Revokes built only in the Rust core as one of four exact calls; one-tap only under the conditions above; a revoke whose simulation shows anything else is blocked | Tested |
| X4 | Alert suppression by server compromise or denial of service | "Watcher last seen" per chain shown; stale banner | Implemented |
| X5 | Push-token registration abuse | Anonymous registration under IP buckets and proof of work; tokens expire after 60 days; only the official backend's access token can send to official-app tokens | Implemented |
| X28 | Cache flood downgrade: the attacker queues hundreds of cheap withdrawals on a vault of their own so the flag cache, which keeps a bounded window, drops the flag for a withdrawal queued on the victim's vault before the victim's phone looks | Vault flags have their own room in the cache, shared evenly per address, so one address cannot crowd out another. A persona the cache cannot cover reads its vaults' Delay queues from two agreeing RPC sources and raises Red alerts from what is queued; the same code runs in either persona | Tested |
| X29 | Notification fatigue: queued withdrawals on a stranger's own vault make every install notify, until users turn notifications off and miss a real one | A vault flag raises the fixed notification only on installs whose union filter holds that Safe. A persona's vault Safes sit in the filter among its other entries, so its fill and size do not change and a reader cannot tell a vault from a spender. The wake allowance per chain still bounds what a flood can cause | Tested |
| X10 | Revoke racing a drainer | High-priority fee for revokes | Planned |
| X22 | A signed Permit2 permit stays usable after its allowance is revoked, so a drainer who kept the signature sets the allowance again | Revoking a Permit2 grant also sends `invalidateNonces` with a random jump inside what Permit2 accepts, using the nonce read from two sources; the approval sheet says so, and the result says plainly when the second signature was declined and the permits may still work. Signing a Permit2 permit, single or batch, is red (`permit2_nonce_unverified`) unless its nonce equals the allowance nonce read on chain for the owner, token and spender from two agreeing sources; a missing or disagreeing read is red too. The ordered invalidation lands on a random nonce 16,384 to 65,534 above the current one; a permit for exactly that nonce stays valid but is blocked at signing by the nonce check | Tested |
| X11 | Server-side linkage of decoy and real addresses | Backend stores nothing per user, device or persona; decoy sessions produce the same kinds of anonymous requests for their own addresses; no request mixes both personas' addresses; vault watch and queue requests carry no install, device or token identity | Implemented |
| X15 | Device clock manipulation defeating response expiry | A response expires at the later of the system clock and the newest block timestamp from the app's own RPCs, so a clock set back cannot revive it; `far_expiry` counts from the earlier of the two, so a clock set forward cannot shorten a long grant. Each choice is the one that is worse for the request. The server's unauthenticated `Date` header is never used for verification | Implemented for transactions, typed data and personal messages; the app passes the newest block it read, and the clock alone is used only when that read fails |
| X17 | SSRF or cache poisoning in the backend | Egress allow-list; cache keys bound to chain and address | Planned |

### C. Supply chain and release

| ID | Threat | Mitigation | Status |
| --- | --- | --- | --- |
| C1 | Malicious or typosquatted dependency, install scripts | Committed lockfiles and exact versions, 7-day minimum release age, dependency build scripts blocked unless reviewed, crates.io only, `cargo deny`, `cargo audit`, JS audit, review of every new dependency and its build-time code. A compromised JS dependency still cannot reach keys or bypass the signing gate | Planned |
| C2 | CI injection (`pull_request_target`, untrusted input in `run`) | Actions pinned by commit SHA, minimal permissions, no `pull_request_target`, no secrets on pull requests | Planned |
| C3 | Malicious over-the-air JS update | OTA updates disabled in release builds | Planned |
| C4 | Tampered release artefacts or test code in a release | Signed APK, published checksums, build provenance, verified native dependency hashes. Software stand-ins for hardware keys exist only in the E2E profile: a configuration test asserts their absence from release profiles and release builds refuse to start if they are linked. A release check fails if the development response-signing key is pinned | Planned |
| C5 | The fuzz crate resolves a different dependency set than the shipped code, so a fuzzed build could hide a bug or a compromised crate | `libfuzzer-sys` pinned to an exact version and the shared crates aligned with the root lockfile where cargo allows it. Still different: `crypto-common` 0.1.6 and `generic-array` 0.14.9 against 0.1.7 and 0.14.7 at the root, and `cargo deny` does not yet cover the fuzz lockfile. The fuzz crate is never part of a release | Implemented in part |
| X18 | Fake clone app in stores | Official links and signing certificate fingerprint in the README | Planned |

## 7. Accepted residual risks

Known, recorded, and not mitigated further in this version.

| ID | Risk | Why accepted, and what limits it |
| --- | --- | --- |
| R1 | An attacker who can run code on the unlocked device and bypass the app's delays can guess PINs on-device at roughly 0.5 s per guess: about 6 days per slot for a 6-digit PIN | Guessing cannot leave the device. Alphanumeric passcodes remove this in practice |
| R2 | A coerced biometric unlock opens whichever slot is enrolled | Users who set a duress PIN are told this and offered to enrol the decoy instead |
| R3 | Inside the decoy, PIN and backup settings can act as tests: refusing a new PIN or duress backup passphrase because it opens the other slot or section, or a decoy-only action being unavailable, reveals that another slot exists or that this is the decoy | The duress UI must present these refusals as ordinary errors. Removing them would let one slot overwrite the other |
| R4 | On iOS, if the notification extension fails or a sender omits `mutable-content`, the sender's text appears on the lock screen. Only the holder of the push access token, such as a compromised official backend, can send | Such text could be used for phishing; it cannot cause a signature |
| R5 | Without Apple's notification-filtering entitlement, iOS wakes are best-effort background pushes with no one-minute guarantee | Feed polling at app start and background fetch; "watcher last seen" |
| R6 | Between a Redis restart and the API's reconnect (at most 5 s), request nonces are not remembered | Replaying a request in that window only repeats a read |
| R7 | A malicious live operator sees each request's client IP and can log it with approval and simulation query bodies, correlate requests by IP and timing, and link a decoy session to earlier real-persona queries from the same IP | An honest server stores none of this. Users facing an adversary who operates the backend should self-host it or use the local-RPC approvals path, which bypasses the backend |
| R8 | RPC operators see the caller's IP and the queried addresses, and can correlate both personas by timing and shared IP | Requests never mix personas; users who care can point the app at their own node |
| R9 | Forensic code running after first unlock, combined with knowledge of the open persona's entries, can find a rare spender or token in the shared alert filter that this persona does not use, pointing to another persona | Common addresses are hidden by a bundled padding list; the filter's fill level is constant whatever the configuration |
| R10 | A filter false positive (about 1 %) shows a notification that leads to no alert | It also makes an alert-less notification inside the decoy unremarkable; a vault flag notifies only the installs that watch that Safe |
| R11 | Cloud providers may retain deleted backup revisions or server-side copies, so an observer with provider-level access could see which section changed and when, and correlate it with a coerced session | The app deletes every earlier revision it can; provider retention is outside its control |
| R12 | The backup's section assignment is hidden only from someone holding neither passphrase | By design: a passphrase holder knows which section is theirs |
| R13 | The server learns which Safes use Vigil (not who) and the IP of each vault registration | Registrations carry no device or token, expire after 30 days and are renewed at random times. Pad vault registrations are shared by every install |
| R14 | A server can withhold flags | "Watcher last seen" makes it visible but cannot prevent it |
| R15 | Alert delivery depends on Expo, FCM and APNs, which learn that a token received a wake at a given time | Every token receives the same wakes, so timing reveals nothing per user |
| R16 | The backend's RPC provider sees which contracts and addresses are simulated, indexed and watched, and when | It does not see user IPs |
| R17 | An app that is not updated keeps trusting a retired or leaked server key until the key's `not_after` | `not_after` is at most 18 months after the release that adds the key; a compromise triggers immediate rotation |
| R18 | A compromised JS bundle can draw misleading screens outside the confirmation sheet and withhold verdicts | It cannot obtain a signature without the native Rust summary and user presence, and cannot remove a red result. A withheld simulation produces a visible caution, a withheld spender verdict counts as an unknown spender, and withheld target verdicts raise `risk_incomplete` for typed data |
| R19 | A device clock more than 60 s behind makes fresh responses look not yet valid unless a recent block timestamp is available | Fails closed: the backend is treated as unavailable for that decision |
| R20 | iOS hardware paths (Secure Enclave PIN binding, presence keys, Face ID and Touch ID prompts, enrolment-change invalidation, capture blocking) are untested until a physical iPhone is available | Must be proven on hardware before any release. Android hardware paths are checked manually on a physical device each release |
| R21 | Simulators and emulators cannot exercise Secure Enclave, StrongBox, Face ID, real biometric sensors, hardware-bound PIN timing, real push delivery or real screen-capture blocking; E2E tests use software key stand-ins | Covered only by manual testing on physical devices |
| R22 | A compromised server that answers "no reasons" about a hostile contract spender turns a red unlimited approval into a caution | The sheet still shows "Unlimited" and needs a hold. The server cannot unlock a refusal from the core, an EOA spender (the app reads the code at each decoded spender, of an on-chain approve and of a permit or Permit2 signature alike, through both of its signing RPC sources and raises `spender_is_eoa` itself), an intent mismatch or a verifying contract imitating a known one |
| R23 | A Seaport order that pays a small non-zero amount is not judged as underpriced | Prices never enter risk decisions. Every item given and received is shown, signing needs a hold, and `order_no_payment` covers orders paid nothing or only in unlisted tokens |
| R24 | Any contract can emit an `Approval` event naming the user, so the Approvals screen can list grants that do not exist or tokens that are not real | Rows on unlisted tokens are marked unverified, are never a one-tap revoke, and a revoke of them is held to the same gas ceiling |
| R25 | Spender age is counted from the first block with code, so EIP-7702 delegations and redeployed contracts can blur it | Delegated accounts read as EOAs; an age is believed only if code is still present at evenly spaced blocks up to head; an established spender also needs a Sourcify match |
| R26 | Symbol and decimals of a token that is not on the compiled list come from the app | They are shown marked as unverified and never make a token listed or raise trust |
| R27 | On Android 11 and earlier, non-touchable overlays cannot be hidden | Touches through an overlay are filtered on every version; overlays are hidden from Android 12; detection blocks signing while an overlay is present |
| R28 | Simulation runs only at the block after head and fifty blocks later, so a contract that changes behaviour at another time is not seen | Environment reads on a value path raise `env_opcode_on_value_path`; proxy implementations are read again before broadcast; signing anything but a plain send needs a hold |
| R29 | A bid for a worthless NFT in a collection that looks clean, paid in native coin or a listed token, is a purchase and is not flagged | The collection needs a counted verdict with no findings and the sheet shows the NFT and its collection; prices never enter the risk decision, so the user judges what the asset is worth |
| R30 | Simulation sends the unsigned transaction (`eth_createAccessList`) to the RPC provider before the user decides | The provider is already trusted for state; the request is not broadcast, and no key material is involved |
| R31 | A site is listed as phishing, or flagged by Verify, after the user connected, while its session stays open | Every request asks the phishing list and the Verify result again; a hit refuses the request, shows why and ends the session. A list that is stale or unavailable cannot flag a site, so a site missing from an old list is still judged only at connect time |
| R32 | A compromised server answers "no reasons" for a permit or Permit2 signature whose spender is an EOA | Same defence as R22: the app reads the code at the decoded spender through both signing RPC sources and raises `spender_is_eoa` itself, so the red does not depend on the server |
| R33 | The recipient of a send is read from the transaction calldata, not from a `Transfer` log in the simulation | The core accepts a send only when the simulation shows the sender losing exactly the sent asset and amount and nothing else (`verified_send`), so value cannot leave by another route. Where it went is judged by the recipient's risk verdict, which counts only for that address and role (A6) |
| R34 | With no known head and no simulation, a transaction's fee and gas limit are not judged, because there is no base fee or block gas limit to compare them with | The sheet still shows the fee as signed; the app refuses to ask for a risk answer without a head, so such a request carries no server verdict either and is not treated as checked |
| R35 | An unlisted ERC-20 offered as an NFT in a Seaport listing moves its identifier as an amount, and the core cannot tell it from a collection | The app asks for a verdict only about collections an order is paid for, not about those it offers, so no fungible-token metadata check reaches the core. The red for a listed token covers the tokens the core knows; the rest rests on the sheet showing the contract address and the offer as an NFT of that contract |
| R36 | A prompt is already open when its site is flagged or its session ends, and the person approves it afterwards | Every dispatched request holds a signal that is aborted when the site is flagged or the session ends. The signing service checks it before it asks for a signature and again before it returns one or broadcasts. The native sheet cannot be closed from JavaScript, so a signature made after that point is dropped, never broadcast, and the dapp is told the site was flagged |
| R37 | The WalletConnect intent card is a React Native `Modal`, which Android shows in its own dialog window, so it is not yet screenshot-protected | The card holds only values the user typed, never key material or a signed payload. Native `setScreenSecure` on the dialog window and a secure container on iOS are planned in the hardening work |
| R40 | Vault watches are renewed only while a persona that owns the vault is unlocked. If the app is not opened for 30 days the server drops the watch and alerts for that vault stop until the next open | Renewing in the background would need vault addresses readable without the PIN, which would make duress mode distinguishable. The Vault screen and the guardian home warn when a watch is failing or older than 30 days |
| R41 | An attacker with many vaults can use up a chain's allowance of vault-flag wakes (30 an hour; 3 an hour per vault), delaying pushes for real vaults | A vault flag the allowance refuses is deferred and sent when the window frees, at most an hour late. Ownership and upgrade flags have their own allowance of 12 an hour per chain, so vault traffic cannot starve them. A wake that fails to send backs off from 10 seconds to 5 minutes. The flags stay in the feed, which the app reads on start and in the foreground, and the app reads every vault queue from the chain at unlock |
| R42 | A wake that cannot finish in one deadline resumes where it stopped for the next two minutes, so a second alert raised in that window reaches the devices the first one passed only through the app's own feed reads. Registering tokens Expo refuses costs the attacker nothing per token, and each wake spends up to 64 extra requests per page to find them | Tokens Expo refuses are deleted as soon as they are found alone, and any token that keeps failing alone is deleted after three wakes, only when the service accepts other pages in the same wake. Invalid provider credentials never delete a token and raise an operator warning, and dead-token deletions share one cap of 100 per wake. The flags stay in the feed, which the app reads on start and in the foreground |
| R43 | A vault that is registered is never evicted to make room. A chain's watch set holds 1,000 entries on a testnet and 10,000 on a mainnet; when full it refuses a new vault with `unavailable` and logs `watch_set_full` with the chain id only. An attacker who deploys that many valid vaults and keeps renewing them can fill a chain and lock new vaults out of alerts; registration is not priced by proof of work alone, and the capacity is bounded by the watcher's log-read cost | The app shows "alerts not active" for a vault the server would not take, and reads its queue from the chain at unlock. A lapsed entry is kept 30 days after expiry and re-registers without free room. Every ten minutes a sweep re-runs the full vault check on 100 random live entries and deletes one only after it fails twice on a fresh head; a node failure never removes an entry, and pad vaults in their final state are never removed. A vault the set already holds answers `204` without a chain read, so timing does not depend on a check |
| R44 | One party with many addresses can use up a route's global allowance of push-token registrations (600 a minute), so new installs cannot register until the flood stops | Registering a token costs two more proof-of-work bits than other routes. Registration is idempotent and the app retries; tokens already registered are unaffected. A per-client key would need an identity the anonymous route does not have, so the allowance is not split further |
| R45 | An operator who reads request bodies (a live malicious backend or an RPC provider) recognises Vigil's published pad vaults, so it can count how many real vaults each request burst carries and, with the IP and timing correlation of R7 and R8, tell a vault-holding persona's sessions from one without vaults | Request counts, order, status and shapes are identical in every persona and nothing is stored per install; the pad addresses are necessarily public because the design is open. Users facing such an operator self-host the backend and point the app at their own node, as for R7 and R8 |
| R46 | A real vault that is not yet deployed retries the creation-block search at each launch, while pad vaults search once | Only before the vault exists, which is a short window at setup |
| R47 | The guardian does not read its vaults on chain in the background, so a queued withdrawal is noticed only through a wake or when the guardian is unlocked | Background reads would need vault addresses readable without the PIN, which would make duress mode distinguishable. Invariant 2 already accepts a missed alert from a compromised server; the app reads every slot on chain at each unlock |
| R48 | A guardian approval already given cannot be recalled: a co-signed Safe transaction stays valid until the Safe nonce moves, and stopping on the main phone does not withdraw it | The request frame expires after five minutes, so the approval only reaches the chain through the phone that holds the other signature |
| R49 | The wallet does not offer cancelling a single-use permit, because it keeps no record of the permits the user signed | Ordered invalidation kills every permit signed for a nonce it passes, and the nonce check at signing blocks a permit for the landing nonce |
| R50 | A guardian replacement can be made to revert by a first-broadcast front-run of the new canceller | It costs gas only and the retry uses a new address (see V20) |
| R51 | The pairing record codec and its transitions are written twice, in Kotlin and Swift | Both run the same conformance vectors (`record-vectors.json`); moving the logic into the core is planned |

## 8. Out of scope

- Non-EVM chains, fiat on-ramps, and bugs in third-party contracts such as Safe and the Zodiac
  Delay module themselves.
- Devices the user has rooted or jailbroken, and compromise of the operating system or of the
  secure hardware's firmware. The app warns but makes no claim of safety.
- Hardware side-channel and fault attacks on the secure element.
- Attackers who obtain the seed phrase or backup passphrase from the user outside the app.
- Malware with persistent code execution on an unlocked device while the user signs, beyond
  what per-signature user presence and the native confirmation sheet provide (see R1 and R18).
- Availability and logging practices of third-party RPC providers, phishing lists and push
  providers.
- Network-level blocking of the backend or push. The app degrades to direct-RPC sends with
  visible "limited protection" and stale-watcher indicators.

## 9. Reporting a vulnerability

Report privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue.
