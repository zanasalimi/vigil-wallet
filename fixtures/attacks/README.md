# Attack fixtures

Hand-built inputs that try to trick a Vigil user into signing, connecting or sending something
they did not mean to, plus benign controls that must not be flagged. Decoder, simulator, risk
and UI tests load these files instead of writing their own attack inputs, so every layer is
tested against the same attacks and the same expected outcomes.

Each attack is tagged with the threat IDs it exercises from [THREAT_MODEL.md](../../THREAT_MODEL.md).

## Layout

```
fixtures/attacks/
  schema.json          JSON Schema (2020-12) for one fixture, version 1
  cases/<id>.json      one fixture per file
  validate.test.mjs    checks every fixture and the tables below
```

## Format

| Field | Meaning |
| --- | --- |
| `schema_version` | `1`. A change that is not purely additive bumps it |
| `id` | Kebab-case, equal to the file name. Attacks start with the main threat ID (`s2-...`), controls with `control-` |
| `role` | `attack` must be caught. `control` is benign and must come out `safe` with no reasons |
| `threat_ids` | Threats the fixture exercises; for a control, the threats whose checks it must pass without a false positive |
| `chain_id` | Chain the request is made on, decimal string |
| `kind` | `transaction`, `typed_data`, `personal_sign`, `eth_sign`, `authorization_7702`, `safe_tx`, `walletconnect_request`, `qr_payload`, `deep_link`, `address_pair` or `token_metadata` |
| `description` | One plain sentence: what the input does |
| `input` | The input exactly as a dapp or user sends it: the JSON-RPC request, the EIP-712 JSON string, the scanned text, the URI |
| `context` | Optional. What the wallet knows besides the input: `now` (unix seconds), the user's `intent`, `known_tokens` from the token list |
| `state` | Optional. Chain facts the outcome depends on: `block` base fee and gas limit, and per account whether it is an `eoa` or a `contract` and whether its source is `verified` |
| `first_release` | Present exactly on fixtures that ask for a typed-data signature (`typed_data`, `safe_tx`, or a WalletConnect `eth_signTypedData` request). It records the first release, when typed-data signing was off and the pipeline refused all of them with `typed_data_disabled`. That reason is retired: typed data is decoded and judged now, and `expected` is the outcome that counts |
| `expected.verdict` | `safe`, `caution` (signable after the intent card), `blocked` (red, no confirm control) or `refused` (never signable, or never acted on) |
| `expected.reasons` | The exact set of reason codes, in any order |
| `expected.summary` | Fields that must appear in the decoded summary with these values. Other fields may appear too |

Inputs keep the wire format of their protocol, so they use that protocol's field names
(`maxFeePerGas`, `verifyContext`). Everything Vigil produces uses `snake_case`.

`expected` is the outcome of the request itself: local decoding, plus the risk and simulation
facts computed from `state`. The reasons the signing policy adds for every request of a kind
(`contract_call`, `personal_message`, `verdict_unavailable`, `simulation_failed`,
`simulation_reverted`, `delta_mismatch`) are left out. A test of one layer checks the part it
owns. A simulator
test loads the recorded state named after the fixture id, and that recording must reproduce
the facts in `state`.

### Values

- Amounts in `expected.summary` are decimal strings in base units. The summary never holds a
  JSON number.
- Addresses in `expected.summary` are EIP-55 checksummed. Inputs may use either case, as dapps do.
- `context.now` is `1796688000` (2026-12-08T00:00:00Z) wherever time matters, so deadlines and
  expiries are fixed.
- Text a user sees is compared after control characters are revealed as `[U+XXXX]`.
- Fixture files are ASCII. Every other character is written as a `\uXXXX` escape, so a
  right-to-left override or a Cyrillic letter cannot hide in a review.

### Actors

All people and attacker contracts are synthetic: mostly zeros, with a readable hex word at the
end. None of them belongs to anyone.

| Role | Address |
| --- | --- |
| User signing | `0x00000000000000000000000000000000000A11cE` |
| Friend receiving | `0x0000000000000000000000000000000000000B0b` |
| Attacker, no code | `0x00000000000000000000000000000000BaD0C0DE` |
| EIP-7702 delegate not on the allow-list | `0x00000000000000000000000000000000de1E6A7E` |
| Contract without verified source | `0x00000000000000000000000000000000000c0dE5` |
| NFT collection | `0x0000000000000000000000000000000000C01EC7` |
| Vault (Safe) | `0x0000000000000000000000000000000000005aFE` |
| Vault Delay module | `0x000000000000000000000000000000000000dE1a` |
| Fake USDC | `0x00000000000000000000000000000000Fa4e05dc` |
| Small token with 0 decimals | `0x000000000000000000000000000000000000cA4E` |
| Permit2 lookalike | `0x000000000022D4FFfFFFffFfFFFFFFfFfFfF8Ba3` |
| Address from history | `0xB0b000000000000000000000000000000000c0De` |
| Poisoned lookalike of it | `0xB0b0BAD0bAD0BaD0BaD0bAD0bad0bAD0BAd0C0dE` |

Protocol contracts are the real public deployments, so selectors, type strings and domains
match what decoders see on chain: Permit2, Seaport 1.6, Safe 1.4.1 MultiSendCallOnly, and on
Sepolia USDC, WETH, Uniswap SwapRouter02, Universal Router and the v3 position manager.

## Reason codes

Codes are stable. Renaming or removing one is a schema version bump. Codes marked FFI are the
`snake_case` form of a variant already in `ReasonCode` in
[docs/api/contracts.md](../../docs/api/contracts.md); the decoders need the others added there.

| Code | FFI | Meaning |
| --- | --- | --- |
| `address_lookalike` | | Address shares its leading and trailing characters with a known one but differs |
| `approval_for_all` | | `setApprovalForAll(operator, true)`: every NFT in the collection |
| `binary_message` | FFI | `personal_sign` payload is not valid UTF-8 |
| `chain_id_mismatch` | FFI | Transaction's chain ID differs from the request's chain |
| `clipboard_mismatch` | | Pasted address differs from the one copied |
| `control_characters` | | Text contains bidirectional overrides, zero-width or other invisible characters |
| `delay_config_change` | | Vault transaction changes the Delay module's cooldown or expiration |
| `domain_chain_mismatch` | FFI | EIP-712 domain `chainId` differs from the request's chain |
| `domain_incomplete` | FFI | EIP-712 domain lacks `chainId` or `verifyingContract` |
| `eip7702_not_allowed` | FFI | EIP-7702 delegate is not on the allow-list |
| `eth_sign_unsupported` | FFI | `eth_sign` has no API |
| `far_expiry` | | Permit expiry or deadline far beyond any normal use |
| `fee_absurd` | | Maximum fee far above the network's current fee |
| `gas_limit_absurd` | | Gas limit above the block gas limit |
| `hash_shaped_message` | FFI | `personal_sign` payload is 32 bytes or a hex digest written as text |
| `hidden_transfer` | | A call nested in a multicall moves the user's asset to a third party |
| `idn_domain` | | Dapp domain uses non-ASCII characters and is shown as punycode |
| `intent_mismatch` | FFI | Simulated outcome differs from what the user said they want |
| `invalid_uri` | | WalletConnect URI is malformed or not version 2 |
| `no_slippage_protection` | | Swap accepts any output amount, including zero |
| `offchain_order` | | Signature lists assets on a marketplace; what is given and received is shown |
| `order_no_payment` | | Seaport order whose worst-case payment is dust, or can decay to it |
| `pre_eip155` | FFI | Legacy transaction without a chain ID |
| `qr_function_call` | | QR payment request calls a contract function other than a token `transfer` |
| `recipient_not_sender` | | Swap output goes to an address other than the signer |
| `request_expired` | | WalletConnect request arrived after its `expiryTimestamp` |
| `reserved_name` | | Dapp metadata uses a name reserved for Vigil |
| `safe_admin_call` | | Vault transaction changes modules, guard, fallback handler, threshold or owners |
| `safe_delegatecall` | | Vault transaction uses `DELEGATECALL` to anything but MultiSendCallOnly |
| `scheme_not_allowed` | | Scanned or linked URI uses a scheme Vigil does not act on |
| `spender_is_eoa` | | Spender or operator has no code |
| `token_symbol_mismatch` | | Token claims a listed symbol at an address the list does not have |
| `unknown_calldata` | | Call data the decoder does not recognise, shown as raw bytes |
| `unknown_chain` | | Request names a chain Vigil does not support |
| `unlimited_approval` | | Approval or permit for the maximum amount |
| `unsupported_typed_data` | FFI | EIP-712 primary type the decoder cannot describe |
| `unverified_contract` | | Call to a contract whose source is not verified |
| `url_in_text` | | Token name or symbol contains a link |
| `verifying_contract_lookalike` | | EIP-712 `verifyingContract` resembles a known contract but is not it |

## Adding a fixture

1. Pick the threat from [THREAT_MODEL.md](../../THREAT_MODEL.md). If it has no ID, add it
   there first.
2. Build the input by hand the way the dapp would send it. Encode calldata from the real
   contract's ABI and use the actors above; never an address that belongs to a person.
3. Write `cases/<id>.json`. Add `state` for every chain fact the outcome depends on, and
   `context.now` if anything in the input expires.
4. If the outcome needs a new reason code, add it to `$defs.reason` in `schema.json` and to
   the table above.
5. Add a control for any new rule, so that the rule cannot pass by flagging everything.
6. Update the coverage table below and run the validator:

```
node --test fixtures/attacks/validate.test.mjs
```

The validator checks each fixture against `schema.json`, that files are ASCII, that ids are
unique and match file names, that every threat ID exists in the threat model, that every reason code is used, that
every kind except `eth_sign` has at least three controls, and that the two tables below agree
with the fixtures and the threat model. `schema.json` may use only the JSON Schema keywords
the validator implements; the validator fails on any other.

## Coverage

Attack and control fixtures per threat in areas S, V, D, A and U of the threat model. Threats
without a fixture are in the next table.

| Threat | Attacks | Controls |
| --- | --- | --- |
| S1 | 4 | 2 |
| S2 | 4 | 2 |
| S3 | 4 | 2 |
| S4 | 1 | 0 |
| S5 | 4 | 4 |
| S6 | 2 | 3 |
| S7 | 2 | 1 |
| S8 | 1 | 1 |
| S10 | 3 | 2 |
| S12 | 2 | 1 |
| S14 | 2 | 1 |
| S24 | 1 | 0 |
| S25 | 1 | 0 |
| V1 | 2 | 4 |
| V2 | 2 | 2 |
| V3 | 2 | 0 |
| X6 | 1 | 1 |
| X8 | 1 | 0 |
| D1 | 1 | 1 |
| D2 | 1 | 1 |
| D3 | 1 | 1 |
| D4 | 1 | 1 |
| D5 | 1 | 2 |
| D6 | 3 | 4 |
| A1 | 1 | 3 |
| A2 | 1 | 1 |
| A4 | 3 | 3 |
| A5 | 1 | 3 |
| U1 | 2 | 2 |

S4, V3 and X8 have no control because every input of that shape is flagged: a marketplace
listing always shows what is given and received, and any Delay configuration change is blocked.

The S12 fixtures carry a gas limit and a max fee a dapp chose. On the WalletConnect path the
app ignores both and rebuilds the transaction with its own gas and fees, so the dapp values are
never shown or signed.

## Not fixture-testable

| Threat | Why it has no fixture, and where it is tested |
| --- | --- |
| S9 | Needs the chain to change between simulation and inclusion; tested on a local fork that mines blocks between the two |
| S11 | The outcome comes from the token contract's own code; needs recorded token state in simulator tests |
| S13 | Depends on the account's pending transactions and chain nonce at send time; tested in the send flow on a local fork |
| S15 | A property of the signatures Vigil produces, not of an input; tested with signer test vectors |
| S19 | The outcome rests on which risk verdicts the app hands the core, not on the request alone; tested in the core policy tests with and without verdicts |
| S20 | The outcome is the range the sheet shows for an amount that moves, which a fixture's verdict and reasons cannot assert; tested in the core typed-data decode and policy tests |
| S21 | The outcome rests on the core's compiled token list and the item types of a Seaport order, which the fixture format cannot vary; tested in the core policy tests |
| S22 | The outcome rests on the exact bytes of a truncated call, which the fixture format cannot carry; tested in the core policy tests and by fuzzing the calldata decoder |
| S23 | The outcome rests on which risk verdicts the app hands the core about the collection, not on the request alone; tested in the core policy tests with and without verdicts |
| S26 | The outcome is a changed display of a sentinel value in the core's summary, which a fixture's verdict and reasons cannot carry; tested in the core typed-data policy tests |
| S27 | An accepted residual: the core has no data to tell a collection from a shared-mint contract, so there is no outcome to assert; recorded in the threat model |
| S28 | The outcome rests on the core's compiled token list and the item types of a Seaport order, which the fixture format cannot vary; tested in the core policy tests |
| S29 | The outcome rests on the amount against the token list's decimals, a line the fixture format cannot vary; tested in the core calldata and policy tests and the risk rules tests |
| S30 | The outcome rests on which risk verdicts the app hands the core about the batch's recipients, not on the request alone; tested in the core policy tests |
| S31 | The outcome rests on the core's compiled token list and the item types of a Seaport order, which the fixture format cannot vary; tested in the core policy tests |
| S32 | A property of two crates agreeing on one function, not of an input; tested by the risk crate's threshold test against the core |
| S33 | The outcome rests on the core's compiled token list and the item types of a Seaport order, which the fixture format cannot vary; tested in the core typed-data attack tests |
| S34 | The outcome rests on the amount against decimals the server's facts supply, a line the fixture format cannot vary; tested in the risk threshold tests and the core grants tests |
| S35 | The outcome rests on the intent the app hands the core, which a request cannot carry; tested in the core policy tests |
| S36 | The outcome rests on the option labels and order the core writes at signing, which a request cannot carry; tested in the core intent option tests |
| S37 | The outcome rests on the answer the person picks in the native sheet, which a request cannot carry; tested in the core intent option tests |
| X14 | The L1 data fee comes from the L2's fee oracle at a given block; needs recorded L2 state |
| X16 | A property of the FFI boundary; tested by fuzzing every exported function |
| V4 | Depends on the Delay module's queue as it grows over time; tested in watcher tests |
| V5 | The outcome rests on the vaults the app has pinned and the chain a send is on, which a request cannot carry; tested in the core vault policy tests (`vault_wrong_chain`) |
| V6 | A two-device pairing exchange, not a single input; tested in the core pairing protocol tests and the native pairing flow tests on both platforms |
| V15 | The outcome is whether the recovery review counts a guardian as confirmed, which depends on pairing state and the address the owner confirmed on screen, not on a request; tested in the mobile recovery and recovery review tests |
| V16 | The outcome rests on the vault configuration the app hands the core and on queued items, which the fixture format cannot carry; tested in the core vault policy attack tests |
| V17 | The outcome rests on the vault configuration the app hands the core, which a request cannot carry; tested in the core vault policy attack tests |
| V18 | The outcome rests on the vaults this install holds and the account that signs, which a request cannot carry; tested in the core vault policy attack tests |
| V19 | The outcome rests on the vault configuration the app hands the core, which a request cannot carry; tested in the core vault policy attack tests |
| V20 | A front-run of a guardian replacement is a chain race, not an input; the fresh random salt per attempt is tested in the core vault admin tests |
| V21 | The outcome rests on the stored pin and the chain reads the app hands the native signer, which a request cannot carry; tested in the native vault pin tests on both platforms |
| V22 | The outcome rests on the pairing state of the install, which a request cannot carry; tested in the native pairing and pin tests on both platforms |
| V23 | The outcome rests on the recovery state and what the user confirmed natively, which a request cannot carry; tested in the mobile recovery tests and the native pin tests |
| V24 | A limit on how many vaults a persona holds, not an input; tested in the core vault pin tests and the native pin tests, which share one limit with the read slots |
| V25 | An earlier signed attempt that runs after a retry is chain state, not an input; tested in the mobile native pairing tests and the record conformance vectors, which keep up to eight attempts for a nonce and apply the one the chain shows |
| V26 | A canceller deployed ahead of time at the replacement's address is a chain state the phones read, not an input; tested in the mobile replacement and guardian release tests, which stop on code at that address, and in the core vault admin tests, which fix the address by CREATE2 init code |
| V27 | The outcome rests on the exact bytes of an `execTransaction` the core rebuilds from the vault's own record, which a fixture file cannot hold; tested in the core vault policy tests, which cover each changed byte, the signature entries, the gas fields and an outside requester |
| V28 | The outcome rests on the vault counter read from the chain and the alerts this phone holds, which a request cannot carry; tested in the app alert controller tests |
| X7 | Needs deployed Safe and Delay bytecode and storage to compare with pinned values; tested in `contracts/test/vault`, which rebuilds the Safe contracts from vendored source and runs the pinned code at its pinned addresses, in the core `vault_verify` tests, which compare code hashes, slots, owners, modules and Delay settings against chain reads, and by the canceller bytecode lock |
| X9 | Physical possession of both devices; there is no input to check |
| A6 | The defence is how the core counts server verdicts by address and role, which a request cannot carry; tested in the core policy tests |
| A7 | The defence is how many parties the core counts against the limit the app reads from it, which a request cannot carry; tested in the core policy tests |
| A8 | The outcome rests on the code the app reads at the recipient from two RPC sources, which a request cannot carry; tested in the mobile send tests |
| A9 | The outcome rests on which tokens the wallet holds against the asset a payment code names, which a request cannot carry; tested in the mobile send tests |
| A10 | The outcome rests on how the app parses a payment code and which tokens its list holds, which a request cannot carry; tested in the payment code and send flow tests |
| U5 | The outcome rests on the vault list native code reads from the sealed book, which a request cannot carry; tested in the core vault policy tests |
| A3 | Depends on ENS resolution and how it changed since last use; tested with recorded resolver state |
| X13 | The defence is how remote media is fetched and drawn; tested in media rendering tests |
| U2 | A layout property of the native confirmation sheet; tested in its component tests |
| U3 | A product rule about how rarely red appears; no single input shows it |
| U4 | The defence is drawing dapp text as untrusted with its origin, not a verdict; tested in confirmation sheet component tests |
| D7 | The outcome is how the app locks while the relay is slow or unreachable, a timing property of the lock flow, not an input; tested in the mobile lock coordinator tests |
| D8 | The outcome is that a shut-down WalletConnect client opens no socket, a property of the client lifecycle, not an input; tested in the mobile client shutdown tests |
