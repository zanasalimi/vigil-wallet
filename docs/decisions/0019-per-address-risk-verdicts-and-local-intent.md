# 0019. Per-address risk verdicts and the local intent check

- Status: Accepted
- Date: 2026-12-09
- Amends: [0003](0003-signing-boundary.md)

## Context

The signing boundary ([0003](0003-signing-boundary.md)) counts one kind of server verdict: a
simulation bound to the request's digest and signer, with the risk engine's findings carried
inside it. Typed data and personal messages are never simulated, so a permit's spender, the
contract that receives a typed-data signature and the recipient of a token send had no server
judgement the core could count. Typed-data signing stayed disabled for that reason.

The answer to "What were you trying to do?" had the same gap. The server compared it with the
simulation and added `intent_mismatch`; a compromised server could leave that out, typed data
had nothing to compare against, and the sheet inferred a match from the absence of a mismatch
code, so a failed simulation read as a pass.

## Decision

**Risk verdicts are about one address.** The app fetches the signed answer of
`GET /v1/risk/{chain}/{address}` for each address the request touches and passes it to the core
beside the simulation. A risk verdict counts only if its envelope verifies for the request's
chain, its body is strictly a risk body for that chain, and no other counted verdict names the
same address and role. It is not bound to the digest or the signer: it describes an address at
a block, for at most 300 s.

**The core decides which addresses need a verdict**, from the bytes it decoded, never from the
app's list of requests:

- every address the request gives a permission to needs a counted `spender` verdict. Without
  one it is `spender_unknown`, so an unlimited, long-lived or collection-wide grant to it is
  Red, and so is an exact permit;
- the verifying contract of typed data needs a counted `target` verdict, or the sheet carries
  `risk_incomplete`;
- a counted `recipient` verdict about a decoded transfer recipient adds its reasons; a missing
  one adds nothing.

A verdict's reasons only join the sheet at their registry level, and an unknown wire name
blocks. On this basis typed-data signing is enabled.

**Intent is compared in the core.** The user's answer travels in `SignContext.intent`. The core
compares it with the decoded request and the counted simulation, and reports `matched`,
`mismatch`, `unsure` or `not_compared` in the summary. Both the answer and the result are part
of what the user confirms: the confirm digest encodes the intent and its result. A mismatch is Red. The server's own `intent_mismatch` still counts as
a second source.

## Consequences

- A compromised server that answers "no reasons" for a hostile contract spender turns a Red
  unlimited approval into a Caution. The sheet still shows "Unlimited" and needs a hold. The
  server cannot unlock a refusal from the core, an EOA spender (the app reads code from its own
  RPCs), an intent mismatch or a lookalike verifying contract.
- Withholding a verdict never helps an attacker: a missing spender verdict is the worse case.
  Offline, or with the backend down, permits and broad grants cannot be signed.
- A request needs one lookup per distinct address. Each verdict expires within 300 s, after
  which the user confirms a fresh sheet.
- Screens render the intent result the core reports and infer nothing themselves.

## Alternatives considered

- **A risk verdict per digest:** the server would need the full typed data or transaction to
  judge, which reveals more than one address and adds an endpoint that parses hostile input.
  Binding to the digest adds nothing once the core chooses which addresses matter.
- **Intent checked on the server only:** a compromised server omits the mismatch, and typed
  data has no simulation to compare against.
- **A missing verdict as a plain Caution:** whoever controls JavaScript or the network could
  withhold the verdict and turn a drain into a hold.
