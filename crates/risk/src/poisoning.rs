//! Address-poisoning similarity.
//!
//! Attackers create an address that shares the first and last characters with one the user
//! has used and slip it into their history. Wallets show shortened addresses, so the user
//! cannot tell them apart. This compares a candidate with known addresses character by
//! character.
//!
//! Matching works on the 40 hex digits ignoring EIP-55 letter case: the case pattern is a
//! hash of the address, so it would add differences between addresses that agree on every
//! digit. Positions are indexes into the 40 digits of the checksummed display form, without
//! the `0x`.

use alloy_primitives::Address;

/// Shared leading and trailing digits at which an address is considered a deliberate copy.
const MIN_AFFIX: usize = 3;
const MIN_AFFIX_TOTAL: usize = 8;
/// An address this close by edit distance is a lookalike even without matching ends, which
/// covers copies with an inserted or dropped digit shifted into place.
const MAX_LOOKALIKE_DISTANCE: usize = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lookalike {
    pub known: Address,
    pub prefix_len: usize,
    pub suffix_len: usize,
    pub distance: usize,
    /// Digit positions (0..40) at which the candidate differs from `known`, ascending.
    pub differing_positions: Vec<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Similarity {
    /// The candidate is one of the known addresses.
    Known,
    /// Resembles a known address without being it. The closest one is reported.
    Lookalike(Lookalike),
    Distinct,
}

fn nibbles(address: &Address) -> Vec<u8> {
    address
        .as_slice()
        .iter()
        .flat_map(|b| [b >> 4, b & 0x0f])
        .collect()
}

fn common_prefix(a: &[u8], b: &[u8]) -> usize {
    a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

fn common_suffix(a: &[u8], b: &[u8]) -> usize {
    a.iter()
        .rev()
        .zip(b.iter().rev())
        .take_while(|(x, y)| x == y)
        .count()
}

/// Edit distance with unit costs.
pub fn levenshtein(a: &[u8], b: &[u8]) -> usize {
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut current = Vec::with_capacity(previous.len());
        current.push(i + 1);
        for (j, cb) in b.iter().enumerate() {
            let substitute = previous.get(j).copied().unwrap_or(0) + usize::from(ca != cb);
            let delete = previous.get(j + 1).copied().unwrap_or(0) + 1;
            let insert = current.last().copied().unwrap_or(0) + 1;
            current.push(substitute.min(delete).min(insert));
        }
        previous = current;
    }
    previous.last().copied().unwrap_or(0)
}

/// Compares `candidate` with `known`. Ties between equally close addresses go to the lowest
/// address so the result does not depend on list order.
#[must_use]
pub fn check(candidate: &Address, known: &[Address]) -> Similarity {
    if known.contains(candidate) {
        return Similarity::Known;
    }
    let cand = nibbles(candidate);
    let mut best: Option<(usize, usize, Address, Lookalike)> = None;
    for other in known {
        let digits = nibbles(other);
        let prefix_len = common_prefix(&cand, &digits);
        let suffix_len = common_suffix(&cand, &digits);
        let distance = levenshtein(&cand, &digits);
        let by_ends = prefix_len >= MIN_AFFIX
            && suffix_len >= MIN_AFFIX
            && prefix_len + suffix_len >= MIN_AFFIX_TOTAL;
        if !by_ends && distance > MAX_LOOKALIKE_DISTANCE {
            continue;
        }
        let differing_positions = cand
            .iter()
            .zip(&digits)
            .enumerate()
            .filter(|(_, (x, y))| x != y)
            .map(|(i, _)| i)
            .collect();
        let closeness = prefix_len + suffix_len;
        let better = best.as_ref().is_none_or(|(c, d, a, _)| {
            (
                closeness,
                std::cmp::Reverse(distance),
                std::cmp::Reverse(*other),
            ) > (*c, std::cmp::Reverse(*d), std::cmp::Reverse(*a))
        });
        if better {
            best = Some((
                closeness,
                distance,
                *other,
                Lookalike {
                    known: *other,
                    prefix_len,
                    suffix_len,
                    distance,
                    differing_positions,
                },
            ));
        }
    }
    best.map_or(Similarity::Distinct, |(_, _, _, l)| {
        Similarity::Lookalike(l)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn addr(hex: &str) -> Address {
        hex.parse().unwrap()
    }

    const KNOWN: &str = "0x52908400098527886E0F7030069857D2E4169EE7";

    #[test]
    fn levenshtein_table() {
        let cases: &[(&[u8], &[u8], usize)] = &[
            (&[], &[], 0),
            (&[1, 2, 3], &[1, 2, 3], 0),
            (&[1, 2, 3], &[], 3),
            (&[1, 2, 3], &[1, 9, 3], 1),
            (&[1, 2, 3], &[2, 3], 1),
            (&[1, 2, 3], &[3, 2, 1], 2),
            (&[1, 2, 3, 4], &[9, 1, 2, 3], 2),
        ];
        for (a, b, want) in cases {
            assert_eq!(levenshtein(a, b), *want, "{a:?} vs {b:?}");
        }
    }

    /// `base` with the digit at each of `positions` changed to the next one.
    fn changed(base: &str, positions: &[usize]) -> Address {
        let digits = base.trim_start_matches("0x");
        let text: String = digits
            .chars()
            .enumerate()
            .map(|(i, c)| {
                if positions.contains(&i) {
                    let next = (c.to_digit(16).unwrap() + 1) % 16;
                    char::from_digit(next, 16).unwrap()
                } else {
                    c
                }
            })
            .collect();
        addr(&format!("0x{text}"))
    }

    #[test]
    fn four_differing_digits_are_a_lookalike_and_five_are_not() {
        let four = changed(KNOWN, &[0, 13, 26, 39]);
        assert!(matches!(
            check(&four, &[addr(KNOWN)]),
            Similarity::Lookalike(l) if l.distance == MAX_LOOKALIKE_DISTANCE
        ));
        let five = changed(KNOWN, &[0, 8, 16, 24, 32]);
        assert_eq!(check(&five, &[addr(KNOWN)]), Similarity::Distinct);
    }

    #[test]
    fn the_known_address_sharing_most_ends_wins_in_either_order() {
        let candidate = addr(KNOWN);
        // Shares the last eight digits, none of the first.
        let long_tail = changed(KNOWN, &[0, 5, 10, 31]);
        // Shares three digits at each end.
        let short_ends = changed(KNOWN, &[3, 12, 20, 36]);
        for known in [[long_tail, short_ends], [short_ends, long_tail]] {
            let Similarity::Lookalike(l) = check(&candidate, &known) else {
                panic!("expected lookalike");
            };
            assert_eq!(l.known, long_tail);
        }
    }

    #[test]
    fn exact_match_is_known_not_lookalike() {
        assert_eq!(check(&addr(KNOWN), &[addr(KNOWN)]), Similarity::Known);
    }

    #[test]
    fn same_ends_different_middle_is_lookalike_with_positions() {
        // First 8 and last 6 digits kept, the 26 in between filled with F.
        let candidate = addr("0x52908400FFFFFFFFFFFFFFFFFFFFFFFFFF169EE7");
        let Similarity::Lookalike(l) = check(&candidate, &[addr(KNOWN)]) else {
            panic!("expected lookalike");
        };
        assert_eq!(l.known, addr(KNOWN));
        assert_eq!((l.prefix_len, l.suffix_len), (8, 6));
        assert_eq!(l.differing_positions.first(), Some(&8));
        assert_eq!(l.differing_positions.last(), Some(&33));
        assert!(l.differing_positions.iter().all(|p| (8..34).contains(p)));
        assert!(
            !l.differing_positions.contains(&19),
            "digit 19 is already F"
        );
        assert!(l.distance <= l.differing_positions.len());
    }

    #[test]
    fn single_digit_change_is_lookalike() {
        let candidate = addr("0x52908400098527886E0F7030069857D2E4169EE8");
        let Similarity::Lookalike(l) = check(&candidate, &[addr(KNOWN)]) else {
            panic!("expected lookalike");
        };
        assert_eq!(l.differing_positions, vec![39]);
        assert_eq!(l.distance, 1);
    }

    #[test]
    fn short_shared_ends_are_not_enough() {
        // 3 + 2 matching digits, unrelated middle: unlucky overlap, not a copy.
        let candidate = addr("0x5290000000000000000000000000000000000EE7");
        assert_eq!(check(&candidate, &[addr(KNOWN)]), Similarity::Distinct);
        assert_eq!(check(&candidate, &[]), Similarity::Distinct);
    }

    #[test]
    fn closest_known_address_is_reported_regardless_of_order() {
        let near = addr("0x52908400098527886E0F7030069857D2E4169EE7");
        let far = addr("0x5290840000000000000000000000000000169EE7");
        let candidate = addr("0x52908400098527886E0F7030069857D2E4169EE8");
        let a = check(&candidate, &[far, near]);
        let b = check(&candidate, &[near, far]);
        assert_eq!(a, b);
        let Similarity::Lookalike(l) = a else {
            panic!("expected lookalike")
        };
        assert_eq!(l.known, near);
    }

    #[test]
    fn case_of_the_input_does_not_matter() {
        let lower = addr(&KNOWN.to_lowercase());
        assert_eq!(check(&lower, &[addr(KNOWN)]), Similarity::Known);
    }

    proptest! {
        #[test]
        fn levenshtein_is_a_metric_on_digits(
            a in proptest::collection::vec(0u8..16, 0..24),
            b in proptest::collection::vec(0u8..16, 0..24),
            c in proptest::collection::vec(0u8..16, 0..24),
        ) {
            prop_assert_eq!(levenshtein(&a, &a), 0);
            prop_assert_eq!(levenshtein(&a, &b), levenshtein(&b, &a));
            prop_assert!(levenshtein(&a, &c) <= levenshtein(&a, &b) + levenshtein(&b, &c));
            prop_assert!(levenshtein(&a, &b) >= a.len().abs_diff(b.len()));
            prop_assert!(levenshtein(&a, &b) <= a.len().max(b.len()));
        }

        #[test]
        fn any_address_in_the_list_is_known(
            list in proptest::collection::vec(any::<[u8; 20]>(), 1..8),
            pick in any::<prop::sample::Index>(),
        ) {
            let known: Vec<Address> = list.into_iter().map(Address::from).collect();
            let candidate = known[pick.index(known.len())];
            prop_assert_eq!(check(&candidate, &known), Similarity::Known);
        }

        #[test]
        fn result_is_independent_of_list_order(
            candidate in any::<[u8; 20]>(),
            list in proptest::collection::vec(any::<[u8; 20]>(), 0..8),
        ) {
            let candidate = Address::from(candidate);
            let known: Vec<Address> = list.into_iter().map(Address::from).collect();
            let mut reversed = known.clone();
            reversed.reverse();
            prop_assert_eq!(check(&candidate, &known), check(&candidate, &reversed));
        }

        #[test]
        fn one_flipped_digit_is_always_a_lookalike_at_that_position(
            base in any::<[u8; 20]>(),
            pos in 0usize..40,
            xor in 1u8..16,
        ) {
            let known = Address::from(base);
            let mut bytes = base;
            let shift = if pos % 2 == 0 { 4 } else { 0 };
            bytes[pos / 2] ^= xor << shift;
            let candidate = Address::from(bytes);
            match check(&candidate, &[known]) {
                Similarity::Lookalike(l) => {
                    prop_assert_eq!(l.differing_positions, vec![pos]);
                    prop_assert_eq!(l.distance, 1);
                }
                other => prop_assert!(false, "{other:?}"),
            }
        }

        #[test]
        fn reported_positions_really_differ(
            candidate in any::<[u8; 20]>(),
            base in any::<[u8; 20]>(),
            keep in 0usize..16,
        ) {
            // Force a shared prefix and suffix so lookalikes occur often.
            let mut cand = candidate;
            for i in 0..keep.min(10) { cand[i] = base[i]; cand[19 - i] = base[19 - i]; }
            let (cand, known) = (Address::from(cand), Address::from(base));
            if let Similarity::Lookalike(l) = check(&cand, &[known]) {
                let (a, b) = (nibbles(&cand), nibbles(&known));
                prop_assert!(l.differing_positions.windows(2).all(|w| w[0] < w[1]));
                for p in &l.differing_positions { prop_assert_ne!(a[*p], b[*p]); }
                prop_assert_eq!(l.prefix_len, common_prefix(&a, &b));
                prop_assert_eq!(l.suffix_len, common_suffix(&a, &b));
            }
        }
    }
}
