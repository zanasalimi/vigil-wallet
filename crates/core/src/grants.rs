//! Where an allowance stops being an amount and starts being everything. Both the core and the
//! server's risk rules draw these lines here, so they cannot drift apart.

use alloy_primitives::{Address, U256};

use crate::tokens;

/// Amounts from 2^128 up are shown as unlimited whatever the field's width: no token has a
/// supply that large, so a grant of that size is a grant of everything and the remainder is
/// never spendable. One threshold for every width keeps a `uint160` Permit2 amount and a
/// `uint256` allowance from being judged differently, and keeps a value just under `MAX` from
/// reading as an exact amount. This is about wording; whether a grant is dangerous is
/// [`is_broad_grant`].
#[must_use]
pub fn is_unlimited(amount: U256) -> bool {
    amount.bit_len() > 128
}

/// Whether an allowance hands over more than anyone means to spend. Wallets and apps ask for
/// "max minus one", or 2^127, to dodge a check on `MAX`, and the spender can drain just as much.
/// For a listed token the line is a trillion whole units; for any other it is 2^96, which no
/// honest exact amount reaches. Whichever is lower applies.
#[must_use]
pub fn is_broad_grant(chain_id: u64, token: Address, amount: U256) -> bool {
    is_broad_grant_with_decimals(chain_id, token, amount, None)
}

/// [`is_broad_grant`] for a caller that knows the decimals of a token the core does not list,
/// such as the server's token facts. A trillion whole units of such a token is the line when it
/// lies below 2^96, so a six-decimal token is judged at 10^18 and not at 79 quadrillion units.
/// The decimals only ever lower the line, and the compiled list wins over them.
#[must_use]
pub fn is_broad_grant_with_decimals(
    chain_id: u64,
    token: Address,
    amount: U256,
    decimals: Option<u8>,
) -> bool {
    let ceiling = U256::ONE << 96;
    let known = tokens::lookup(chain_id, token)
        .map(|listed| listed.decimals)
        .or(decimals);
    let threshold = known.map_or(ceiling, |decimals| {
        let trillion_units = U256::from(10)
            .checked_pow(U256::from(u32::from(decimals) + 12))
            .unwrap_or(ceiling);
        trillion_units.min(ceiling)
    });
    is_unlimited(amount) || amount >= threshold
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    const DAI: Address = address!("6B175474E89094C44Da98b954EedeAC495271d0F");
    const UNKNOWN: Address = address!("00000000000000000000000000000000DeaDBeef");

    #[test]
    fn unlimited_starts_at_two_to_the_128() {
        assert!(!is_unlimited((U256::ONE << 128) - U256::ONE));
        assert!(is_unlimited(U256::ONE << 128));
        assert!(is_unlimited(U256::MAX));
    }

    #[test]
    fn a_listed_token_is_broad_from_a_trillion_whole_units() {
        let trillion_usdc = U256::from(10).pow(U256::from(18));
        assert!(!is_broad_grant(1, USDC, trillion_usdc - U256::ONE));
        assert!(is_broad_grant(1, USDC, trillion_usdc));
    }

    #[test]
    fn two_to_the_96_caps_the_line_of_a_token_with_many_decimals() {
        // A trillion DAI is about 2^99.7, above the cap.
        let cap = U256::ONE << 96;
        assert!(!is_broad_grant(1, DAI, cap - U256::ONE));
        assert!(is_broad_grant(1, DAI, cap));
    }

    #[test]
    fn an_unlisted_token_is_broad_from_two_to_the_96() {
        let cap = U256::ONE << 96;
        assert!(!is_broad_grant(1, UNKNOWN, cap - U256::ONE));
        assert!(is_broad_grant(1, UNKNOWN, cap));
        assert!(is_broad_grant(1, UNKNOWN, U256::ONE << 127));
    }

    #[test]
    fn known_decimals_lower_the_line_of_an_unlisted_token() {
        let trillion_units = U256::from(10).pow(U256::from(18));
        assert!(!is_broad_grant_with_decimals(
            1,
            UNKNOWN,
            trillion_units - U256::ONE,
            Some(6)
        ));
        assert!(is_broad_grant_with_decimals(
            1,
            UNKNOWN,
            trillion_units,
            Some(6)
        ));
        assert!(!is_broad_grant(1, UNKNOWN, trillion_units));
    }

    #[test]
    fn decimals_never_raise_the_line_above_two_to_the_96() {
        let cap = U256::ONE << 96;
        for decimals in [18, 30, 255] {
            assert!(is_broad_grant_with_decimals(
                1,
                UNKNOWN,
                cap,
                Some(decimals)
            ));
        }
    }

    #[test]
    fn the_list_wins_over_claimed_decimals() {
        let trillion_usdc = U256::from(10).pow(U256::from(18));
        assert!(is_broad_grant_with_decimals(
            1,
            USDC,
            trillion_usdc,
            Some(18)
        ));
        assert!(!is_broad_grant_with_decimals(
            1,
            USDC,
            trillion_usdc - U256::ONE,
            Some(0)
        ));
    }

    #[test]
    fn a_token_is_listed_per_chain() {
        let trillion_usdc = U256::from(10).pow(U256::from(18));
        assert!(is_broad_grant(1, USDC, trillion_usdc));
        assert!(!is_broad_grant(8_453, USDC, trillion_usdc));
    }

    #[test]
    fn unlimited_is_always_broad() {
        for token in [USDC, UNKNOWN] {
            assert!(is_broad_grant(1, token, U256::ONE << 128));
            assert!(is_broad_grant(1, token, U256::MAX));
        }
    }
}
