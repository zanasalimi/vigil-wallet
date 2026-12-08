# 0016. Price data

- Status: Accepted
- Date: 2026-12-08

## Context

The app shows USD values on mainnets: a portfolio total, a price per token and a chart on
each token's detail. Asking anyone for the price of the tokens a user holds tells them what
the user holds, linked to an IP. Calling a price provider from the app would hand that to a
third party, which [0012](0012-rpc-providers-and-privacy.md) rules out, and the backend must
not learn more about users than it already does ([0015](0015-blind-backend.md)). Prices are
also an input an attacker would like to control, because a wrong value can make a transfer
look small.

## Decision

**Current prices: the whole list.** `GET /v1/prices` returns the price of every token on the
server's token lists for every supported mainnet, plus each native coin, in one signed,
chain-independent response with no parameters. Every client sends the same request, so it
reveals nothing about holdings. The server refreshes from its price source on a schedule and
serves from cache; `as_of` tells the app how old the source data is.

**History: one token, on demand.** `POST /v1/prices/history` names one token and a range. The
whole history of every listed token is too large to send to every client, so this request
does reveal interest in one token. It is limited to what the user asked for: the app sends it
only when the user opens a token's detail in Mainnet mode, never in the background or for a
whole portfolio, and the token travels in the body so it cannot reach access logs.

**Integers and display only.** Prices are USD × 10^18 per whole token in decimal strings and
are multiplied as integers. No signing, risk or fee decision reads a price; the signing sheet
may show a USD figure beside an amount, labelled as an estimate, but the amount that is
signed is always shown in the token itself.

**Testnets have no price.** Testnet tokens have no market, and showing a mainnet price for a
testnet coin would invent value, so prices are never requested or shown in Testnet mode.

## Consequences

- The price response grows with the token lists, around 4,000 entries at most, and is fetched
  every five minutes in Mainnet mode.
- A server operator can see which token's chart someone opened and from which IP, and can
  correlate it with other requests from that IP: the same residual risk as approval and
  simulation queries in [0015](0015-blind-backend.md), with the same answer of self-hosting.
- A compromised or stale price source shows wrong USD values, which can mislead but cannot
  change what is signed.

## Alternatives considered

- **Price provider called from the app:** sends holdings and IP to a third party.
- **History for every token in one response:** megabytes per refresh for a chart most users
  open rarely.
- **Padding history requests with random decoy tokens:** multiplies server load and only
  blurs a signal the operator can still recover over repeated visits.
- **No chart:** a price chart is part of the token detail screen, and the leak is limited to an
  explicit user action.
