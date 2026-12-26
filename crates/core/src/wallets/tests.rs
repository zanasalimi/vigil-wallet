#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, keccak256};
use proptest::prelude::*;

use super::*;
use crate::pairing::{PairKey, PairParams, PairRole, PairedRecord, PairingBook};
use crate::policy::Signer;

fn addr(byte: u8) -> Address {
    Address::repeat_byte(byte)
}

fn name(text: &str) -> WalletName {
    WalletName::parse(text).unwrap()
}

fn entry(id: u32, kind: WalletKind, text: &str, address: Address) -> WalletEntry {
    WalletEntry {
        id: WalletId(id),
        kind,
        name: name(text),
        address,
    }
}

fn list_of(entries: Vec<WalletEntry>, next_index: u32, next_id: u32) -> WalletList {
    let mut slots: [Option<WalletEntry>; MAX_WALLETS] = Default::default();
    for (slot, entry) in slots.iter_mut().zip(entries) {
        *slot = Some(entry);
    }
    WalletList {
        reserve_seen: false,
        next_index,
        discovery_pending: false,
        backup_stale: false,
        next_id,
        entries: slots,
    }
}

/// Main (derived 0, id 0), Savings (imported slot 3, id 2), vitalik.eth (watch, id 5).
fn sample() -> WalletList {
    let mut list = list_of(
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "Main", addr(0x11)),
            entry(2, WalletKind::Imported { slot: 3 }, "Savings", addr(0x22)),
            entry(5, WalletKind::Watch, "vitalik.eth", addr(0x33)),
        ],
        1,
        6,
    );
    list.discovery_pending = true;
    list
}

/// The layout of the contract, written out by hand rather than with the encoder under test.
fn sample_bytes() -> Vec<u8> {
    let mut out = vec![0u8; LIST_LEN];
    out[..4].copy_from_slice(b"VGWL");
    out[4] = 1; // version
    out[5] = 0; // reserve_seen
    out[6] = 1; // next_index
    out[7] = 0b01; // discovery_pending
    out[8..12].copy_from_slice(&6u32.to_be_bytes());
    out[12] = 3; // count
    let rows: [(u8, u8, u32, u8, &str); 3] = [
        (1, 0, 0, 0x11, "Main"),
        (2, 3, 2, 0x22, "Savings"),
        (3, 0, 5, 0x33, "vitalik.eth"),
    ];
    for (i, (kind, field, id, byte, text)) in rows.into_iter().enumerate() {
        let at = 16 + 128 * i;
        out[at] = kind;
        out[at + 1] = field;
        out[at + 2..at + 6].copy_from_slice(&id.to_be_bytes());
        out[at + 6..at + 26].copy_from_slice(&[byte; 20]);
        out[at + 26] = u8::try_from(text.len()).unwrap();
        out[at + 27..at + 27 + text.len()].copy_from_slice(text.as_bytes());
    }
    out
}

fn owner_book(index: u32) -> PairingBook {
    let record = PairedRecord {
        role: PairRole::Main,
        own: addr(0x11),
        peer: addr(0x99),
        peer_pubkey: [2; 33],
        peer_label: "Guardian".to_owned(),
        owner_name: String::new(),
        params: PairParams {
            chain_id: 84_532,
            cooldown_secs: 86_400,
            expiration_secs: 0,
        },
        created_at: 1,
        transcript: [7; 32],
    };
    PairingBook::empty()
        .paired(record, PairKey::Account { index })
        .unwrap()
}

// ---- names ----------------------------------------------------------------------------

#[test]
fn names_are_normalised() {
    let cases = [
        ("  Savings  ", "Savings"),
        ("Rainy   day", "Rainy day"),
        ("a\u{00a0}\u{3000}b", "a b"),
        ("a\u{202e}b", "ab"),
        ("a\u{2066}b\u{2069}", "ab"),
        ("a\u{200d}b", "ab"),
        ("a\u{200b}b", "ab"),
        ("a\u{061c}b", "ab"),
        ("a\nb", "ab"),
        ("a\u{7}b", "ab"),
        ("e\u{301}", "\u{e9}"),
        ("\u{301}abc", "abc"),
        (" \u{301}abc", "abc"),
        ("\u{301} abc", "abc"),
        ("e\u{200b}\u{301}", "\u{e9}"),
    ];
    for (input, expected) in cases {
        assert_eq!(
            WalletName::parse(input).unwrap().as_str(),
            expected,
            "{input:?}"
        );
    }
}

#[test]
fn empty_names_are_refused() {
    for input in ["", "   ", "\u{200b}", "\u{301}", "\u{202e}\u{200d}", "\n\t"] {
        assert_eq!(
            WalletName::parse(input),
            Err(NameProblem::Empty),
            "{input:?}"
        );
    }
}

#[test]
fn names_are_at_most_24_characters_and_96_bytes() {
    assert!(WalletName::parse(&"g".repeat(24)).is_ok());
    assert_eq!(
        WalletName::parse(&"g".repeat(25)),
        Err(NameProblem::TooLong)
    );
    // Four-byte characters: 24 of them is exactly 96 bytes.
    assert!(WalletName::parse(&"\u{1f600}".repeat(24)).is_ok());
    assert_eq!(
        WalletName::parse(&"\u{1f600}".repeat(25)),
        Err(NameProblem::TooLong)
    );
    // Accents do not count as characters, but they count as bytes. After composition "a"
    // and the first mark are 2 bytes, every further mark 2 more.
    let accented = |marks: usize| format!("a{}", "\u{301}".repeat(marks));
    assert!(WalletName::parse(&accented(48)).is_ok());
    assert_eq!(WalletName::parse(&accented(48)).unwrap().as_str().len(), 96);
    assert_eq!(WalletName::parse(&accented(49)), Err(NameProblem::TooLong));
    assert!(WalletName::parse(&format!("{}{}", "e\u{301}".repeat(24), "")).is_ok());
}

#[test]
fn names_that_look_like_addresses_are_refused() {
    for input in [
        "0x71C7",
        "0X71c7",
        "\u{ff10}\u{ff58}71c7",
        "0x71C7...976F",
        "71C7...976F",
        "71c\u{2026}976f",
        "abc..def",
        "Pay abcdef1234",
        "wallet 0123456789",
    ] {
        assert_eq!(
            WalletName::parse(input),
            Err(NameProblem::AddressLike),
            "{input:?}"
        );
    }
    for input in [
        "0x12",
        "0xab main",
        "deadbeef",
        "Café 2024",
        "ab..cd",
        "abc.def",
        "Wallet 2",
        "vitalik.eth",
        "abc, def",
        "ab..def",
        "abc..de",
        "add to bed",
    ] {
        assert!(WalletName::parse(input).is_ok(), "{input:?}");
    }
}

#[test]
fn every_bidi_control_is_stripped() {
    let controls = ['\u{061c}', '\u{200e}', '\u{200f}']
        .into_iter()
        .chain('\u{202a}'..='\u{202e}')
        .chain('\u{2066}'..='\u{2069}');
    for control in controls {
        assert_eq!(
            WalletName::parse(&format!("a{control}b")).unwrap().as_str(),
            "ab",
            "{control:?}"
        );
    }
}

#[test]
fn own_addresses_match_any_entry_and_nothing_else() {
    let own = OwnAddresses::new(vec![addr(1), addr(2), addr(3)]);
    for byte in [1, 2, 3] {
        assert!(own.contains(&addr(byte)));
    }
    assert!(!own.contains(&addr(4)));
    assert!(!OwnAddresses::new(vec![]).contains(&addr(1)));
    // An address held twice, as a key imported before the rule against it would be.
    assert!(OwnAddresses::new(vec![addr(1), addr(1)]).contains(&addr(1)));
}

#[test]
fn a_default_name_is_found_while_every_entry_holds_a_number() {
    let numbered = |names: &[&str]| {
        list_of(
            (0u8..)
                .zip(names)
                .map(|(i, text)| {
                    entry(
                        u32::from(i),
                        WalletKind::Derived {
                            index: u32::from(i),
                        },
                        text,
                        addr(i + 1),
                    )
                })
                .collect(),
            8,
            8,
        )
    };
    let derived = WalletKind::Derived { index: 8 };
    let eight: Vec<String> = (2..10).map(|n| format!("Wallet {n}")).collect();
    let eight: Vec<&str> = eight.iter().map(String::as_str).collect();
    assert_eq!(
        WalletName::default_for(&derived, &numbered(&eight)).as_str(),
        "Wallet 10"
    );
    let seven = [&["Main"], &eight[..7]].concat();
    assert_eq!(
        WalletName::default_for(&derived, &numbered(&seven)).as_str(),
        "Wallet 9"
    );
}

#[test]
fn default_names() {
    let one = list_of(
        vec![entry(0, WalletKind::Derived { index: 0 }, "Main", addr(1))],
        1,
        1,
    );
    let derived = WalletKind::Derived { index: 1 };
    assert_eq!(WalletName::default_for(&derived, &one).as_str(), "Wallet 2");
    assert_eq!(
        WalletName::default_for(&WalletKind::Watch, &one).as_str(),
        "Watched 1"
    );
    assert_eq!(
        WalletName::default_for(&WalletKind::Imported { slot: 0 }, &one).as_str(),
        "Imported 1"
    );
    let taken = list_of(
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "Main", addr(1)),
            entry(1, WalletKind::Derived { index: 1 }, "wallet 2", addr(2)),
            entry(2, WalletKind::Derived { index: 2 }, "Wallet 4", addr(3)),
            entry(3, WalletKind::Watch, "WATCHED 1", addr(4)),
        ],
        3,
        4,
    );
    assert_eq!(
        WalletName::default_for(&derived, &taken).as_str(),
        "Wallet 3"
    );
    assert_eq!(
        WalletName::default_for(&WalletKind::Watch, &taken).as_str(),
        "Watched 2"
    );
    let empty = list_of(vec![], 0, 0);
    assert_eq!(WalletName::default_for(&derived, &empty).as_str(), "Main");
}

proptest! {
    #[test]
    fn parsing_a_parsed_name_changes_nothing(input in "\\PC{0,40}") {
        if let Ok(parsed) = WalletName::parse(&input) {
            prop_assert_eq!(WalletName::parse(parsed.as_str()), Ok(parsed.clone()));
            prop_assert!(parsed.as_str().len() <= NAME_MAX_BYTES);
        }
    }

    #[test]
    fn parsing_never_panics_on_any_text(input in any::<String>()) {
        let _ = WalletName::parse(&input);
    }
}

// ---- codec ----------------------------------------------------------------------------

#[test]
fn the_list_is_1040_bytes() {
    assert_eq!(LIST_LEN, 1040);
}

#[test]
fn the_encoding_matches_the_documented_layout() {
    assert_eq!(sample().encode(), sample_bytes());
    assert_eq!(WalletList::decode(&sample_bytes()), Ok(sample()));
}

#[test]
fn a_full_list_and_a_one_entry_list_are_the_same_size() {
    let one = list_of(
        vec![entry(0, WalletKind::Derived { index: 0 }, "Main", addr(1))],
        1,
        1,
    );
    let full = list_of(
        (0..8u8)
            .map(|i| {
                entry(
                    u32::from(i),
                    WalletKind::Derived {
                        index: u32::from(i),
                    },
                    &format!("W {i}"),
                    addr(i + 1),
                )
            })
            .collect(),
        8,
        8,
    );
    assert_eq!(one.encode().len(), LIST_LEN);
    assert_eq!(full.encode().len(), LIST_LEN);
    assert_eq!(WalletList::decode(&full.encode()), Ok(full));
}

#[test]
fn every_other_length_is_unreadable() {
    let good = sample_bytes();
    for len in (0..LIST_LEN).chain(LIST_LEN + 1..LIST_LEN + 130) {
        let mut bytes = good.clone();
        bytes.resize(len, 0);
        assert_eq!(
            WalletList::decode(&bytes),
            Err(WalletError::Unreadable),
            "{len}"
        );
    }
}

fn refused(change: impl Fn(&mut Vec<u8>)) {
    let mut bytes = sample_bytes();
    change(&mut bytes);
    assert_eq!(WalletList::decode(&bytes), Err(WalletError::Unreadable));
}

const E0: usize = 16;
const E1: usize = 16 + 128;
const E2: usize = 16 + 256;
const E3: usize = 16 + 384;

#[test]
fn every_header_rule_is_enforced() {
    refused(|b| b[0] = b'X');
    refused(|b| b[4] = 0);
    refused(|b| b[4] = 2);
    refused(|b| b[5] = 2);
    refused(|b| b[6] = 65);
    refused(|b| b[7] = 0b100);
    refused(|b| b[7] = 0x80);
    // next_id must be above every id.
    refused(|b| b[8..12].copy_from_slice(&5u32.to_be_bytes()));
    refused(|b| b[12] = 0);
    refused(|b| b[12] = 2);
    refused(|b| b[12] = 4);
    refused(|b| b[12] = 9);
    for at in 13..16 {
        refused(|b| b[at] = 1);
    }
}

#[test]
fn every_entry_rule_is_enforced() {
    refused(|b| b[E0] = 0);
    refused(|b| b[E0] = 4);
    // Derived index at or above next_index, or above the limit.
    refused(|b| b[E0 + 1] = 1);
    refused(|b| {
        b[6] = 64;
        b[E0 + 1] = 64;
    });
    refused(|b| b[E1 + 1] = 8);
    refused(|b| b[E2 + 1] = 1);
    // Ids not strictly increasing.
    refused(|b| b[E1 + 2..E1 + 6].copy_from_slice(&0u32.to_be_bytes()));
    refused(|b| b[E1 + 2..E1 + 6].copy_from_slice(&5u32.to_be_bytes()));
    refused(|b| b[E1 + 6..E1 + 26].copy_from_slice(&[0; 20]));
    refused(|b| b[E0 + 26] = 0);
    refused(|b| b[E0 + 26] = 97);
    refused(|b| b[E0 + 26] = 3);
    refused(|b| b[E0 + 26] = 5);
    refused(|b| b[E0 + 27] = 0xff);
    // A name that is not what parsing makes of it.
    refused(|b| {
        b[E0 + 26] = 5;
        b[E0 + 27..E0 + 32].copy_from_slice(b" Main");
    });
    refused(|b| {
        b[E0 + 26] = 6;
        b[E0 + 27..E0 + 33].copy_from_slice(b"0x1234");
    });
    for at in [E0 + 123, E0 + 127, E0 + 100] {
        refused(|b| b[at] = 1);
    }
    // Empty entries are all zero, and nothing follows one.
    refused(|b| b[E3 + 5] = 1);
    refused(|b| b[E3] = 3);
}

#[test]
fn duplicates_and_a_list_without_a_derived_wallet_are_unreadable() {
    let same_name = list_of(
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "Main", addr(1)),
            entry(1, WalletKind::Watch, "Main", addr(2)),
        ],
        1,
        2,
    );
    let mut bytes = same_name.encode();
    // Re-case the second name, which the encoder would not have refused either.
    bytes[E1 + 27..E1 + 31].copy_from_slice(b"MAIN");
    assert_eq!(WalletList::decode(&bytes), Err(WalletError::Unreadable));
    assert_eq!(
        WalletList::decode(&same_name.encode()),
        Err(WalletError::Unreadable)
    );

    let cases = [
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "A", addr(1)),
            entry(1, WalletKind::Derived { index: 0 }, "B", addr(2)),
        ],
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "A", addr(1)),
            entry(1, WalletKind::Imported { slot: 2 }, "B", addr(2)),
            entry(2, WalletKind::Imported { slot: 2 }, "C", addr(3)),
        ],
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "A", addr(1)),
            entry(1, WalletKind::Watch, "B", addr(1)),
        ],
        vec![
            entry(0, WalletKind::Imported { slot: 0 }, "A", addr(1)),
            entry(1, WalletKind::Watch, "B", addr(2)),
        ],
    ];
    for entries in cases {
        let list = list_of(entries, 1, 3);
        assert_eq!(
            WalletList::decode(&list.encode()),
            Err(WalletError::Unreadable)
        );
    }
}

fn arb_list() -> impl Strategy<Value = WalletList> {
    (
        1usize..=MAX_WALLETS,
        proptest::collection::vec((0u8..3, 0u32..4, "[g-z]{0,8}"), MAX_WALLETS),
        any::<[bool; 3]>(),
        0u32..3,
    )
        .prop_map(|(count, rows, flags, id_gap)| {
            let mut entries = Vec::new();
            let mut next_index = 0u32;
            let mut next_slot = 0u8;
            let mut id = 0u32;
            for (i, (kind, index_gap, prefix)) in rows.into_iter().take(count).enumerate() {
                let i = u8::try_from(i).unwrap();
                let kind = match kind {
                    _ if i == 0 => 0,
                    other => other,
                };
                let kind = match kind {
                    0 => {
                        let index = next_index + index_gap;
                        next_index = index + 1;
                        WalletKind::Derived { index }
                    }
                    1 => {
                        next_slot += 1;
                        WalletKind::Imported {
                            slot: next_slot - 1,
                        }
                    }
                    _ => WalletKind::Watch,
                };
                id += id_gap;
                entries.push(entry(id, kind, &format!("{prefix} {i}"), addr(i + 1)));
                id += 1;
            }
            let mut list = list_of(entries, next_index, id + id_gap);
            list.reserve_seen = flags[0];
            list.discovery_pending = flags[1];
            list.backup_stale = flags[2];
            list
        })
}

proptest! {
    #[test]
    fn every_valid_list_round_trips(list in arb_list()) {
        let bytes = list.encode();
        prop_assert_eq!(bytes.len(), LIST_LEN);
        prop_assert_eq!(WalletList::decode(&bytes), Ok(list));
    }

    /// One encoding per list: whatever decodes encodes back to the same bytes, so a changed
    /// byte is either refused or is a different list.
    #[test]
    fn a_changed_byte_is_unreadable_or_another_canonical_list(
        list in arb_list(),
        at in 0usize..LIST_LEN,
        value in any::<u8>(),
    ) {
        let mut bytes = list.encode();
        prop_assume!(bytes[at] != value);
        bytes[at] = value;
        match WalletList::decode(&bytes) {
            Ok(other) => {
                prop_assert_ne!(&other, &list);
                prop_assert_eq!(other.encode(), bytes);
            }
            Err(error) => prop_assert_eq!(error, WalletError::Unreadable),
        }
    }

    #[test]
    fn arbitrary_bytes_never_decode_to_a_non_canonical_list(bytes in proptest::collection::vec(any::<u8>(), LIST_LEN)) {
        if let Ok(list) = WalletList::decode(&bytes) {
            prop_assert_eq!(list.encode(), bytes);
        }
    }
}

// ---- transitions ----------------------------------------------------------------------

#[test]
fn the_view_reports_the_header() {
    let mut list = sample();
    list.reserve_seen = true;
    list.entries[0] = Some(entry(
        0,
        WalletKind::Derived { index: 1 },
        "Main",
        addr(0x11),
    ));
    list.next_index = DERIVED_LIMIT;
    let view = list.view();
    assert_eq!(view.entries.len(), 3);
    assert_eq!(view.entries[1].name.as_str(), "Savings");
    assert_eq!(view.first_index, 1);
    assert_eq!(view.next_index, 64);
    assert!(!view.full);
    assert!(view.keys_exhausted);
    assert!(view.discovery_pending);
    assert!(!view.backup_stale);
    assert_eq!(sample().view().first_index, 0);
    assert!(!sample().view().keys_exhausted);
}

#[test]
fn a_full_list_says_so() {
    let full = list_of(
        (0..8u8)
            .map(|i| {
                entry(
                    u32::from(i),
                    WalletKind::Derived {
                        index: u32::from(i),
                    },
                    &format!("W {i}"),
                    addr(i + 1),
                )
            })
            .collect(),
        8,
        8,
    );
    assert!(full.view().full);
}

#[test]
fn entries_are_found_by_id_only() {
    let list = sample();
    assert_eq!(list.entry(WalletId(2)).unwrap().name.as_str(), "Savings");
    assert_eq!(list.entry(WalletId(1)), Err(WalletError::UnknownWallet));
    assert_eq!(list.entry(WalletId(6)), Err(WalletError::UnknownWallet));
}

#[test]
fn only_listed_signing_wallets_make_a_signer() {
    let list = sample();
    assert_eq!(list.signer(WalletId(0)), Ok(Signer::Derived { index: 0 }));
    assert_eq!(list.signer(WalletId(2)), Ok(Signer::Imported { slot: 3 }));
    assert_eq!(list.signer(WalletId(5)), Err(WalletError::NotSigning));
    assert_eq!(list.signer(WalletId(1)), Err(WalletError::UnknownWallet));
    let mut reserved = list.clone();
    reserved.reserve_seen = true;
    assert_eq!(
        reserved.signer(WalletId(0)),
        Err(WalletError::AccountReserved)
    );
    assert_eq!(
        reserved.signer(WalletId(2)),
        Ok(Signer::Imported { slot: 3 })
    );
    let mut later = list_of(
        vec![entry(3, WalletKind::Derived { index: 1 }, "Main", addr(1))],
        2,
        4,
    );
    later.reserve_seen = true;
    assert_eq!(later.signer(WalletId(3)), Ok(Signer::Derived { index: 1 }));
}

#[test]
fn renaming_changes_only_the_name_and_marks_the_backup_stale() {
    let list = sample();
    let renamed = list.rename(WalletId(2), "  Rainy   day ").unwrap();
    assert_eq!(
        renamed.entry(WalletId(2)).unwrap().name.as_str(),
        "Rainy day"
    );
    assert!(renamed.view().backup_stale);
    let mut expected = list.clone();
    expected.entries[1].as_mut().unwrap().name = name("Rainy day");
    expected.backup_stale = true;
    assert_eq!(renamed, expected);
    // To its own name, in another case, is not taken.
    assert!(list.rename(WalletId(2), "SAVINGS").is_ok());
    assert_eq!(
        list.rename(WalletId(2), "main"),
        Err(WalletError::Name(NameProblem::Taken))
    );
    assert_eq!(
        list.rename(WalletId(2), " "),
        Err(WalletError::Name(NameProblem::Empty))
    );
    assert_eq!(
        list.rename(WalletId(9), "X"),
        Err(WalletError::UnknownWallet)
    );
    assert_eq!(list, sample());
}

#[test]
fn removing_keeps_order_ids_and_high_water_marks() {
    let list = sample();
    let book = PairingBook::empty();
    let removed = list.remove(WalletId(2), &book).unwrap();
    let view = removed.view();
    assert_eq!(
        view.entries.iter().map(|e| e.id).collect::<Vec<_>>(),
        [WalletId(0), WalletId(5)]
    );
    assert_eq!(removed.next_id, 6);
    assert_eq!(removed.next_index, 1);
    assert!(view.backup_stale);
    assert_eq!(WalletList::decode(&removed.encode()), Ok(removed.clone()));
    // Watch entries are always removable.
    assert!(list.remove(WalletId(5), &book).is_ok());
    assert_eq!(
        list.remove(WalletId(4), &book),
        Err(WalletError::UnknownWallet)
    );
}

#[test]
fn the_last_derived_wallet_and_vault_owners_stay() {
    let list = sample();
    let book = PairingBook::empty();
    assert_eq!(
        list.remove(WalletId(0), &book),
        Err(WalletError::LastDerived)
    );
    let two = list_of(
        vec![
            entry(0, WalletKind::Derived { index: 0 }, "Main", addr(1)),
            entry(1, WalletKind::Derived { index: 1 }, "Wallet 2", addr(2)),
        ],
        2,
        2,
    );
    assert_eq!(
        two.remove(WalletId(1), &owner_book(1)),
        Err(WalletError::OwnsVault)
    );
    assert!(two.remove(WalletId(0), &owner_book(1)).is_ok());
    assert_eq!(
        two.remove(WalletId(0), &owner_book(0)),
        Err(WalletError::OwnsVault)
    );
    assert!(two.remove(WalletId(1), &book).is_ok());
}

#[test]
fn marking_the_backup_clears_only_the_stale_flag() {
    let stale = sample().rename(WalletId(0), "Main").unwrap();
    assert!(stale.view().backup_stale);
    let mut expected = sample();
    expected.backup_stale = false;
    assert_eq!(stale.mark_backed_up(), expected);
}

#[test]
fn pad_addresses_are_fixed_and_distinct() {
    let pads: Vec<Address> = (0..8u8).map(pad_wallet_address).collect();
    for (position, pad) in (0u8..).zip(&pads) {
        let mut data = b"vigil-pad-wallet-v1".to_vec();
        data.push(position);
        assert_eq!(pad.as_slice(), &keccak256(data)[12..]);
        assert_ne!(*pad, Address::ZERO);
    }
    let mut unique = pads.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), 8);
}

#[test]
fn the_book_names_owner_indices() {
    assert_eq!(owner_book(3).owner_indices(), [3]);
    assert!(PairingBook::empty().owner_indices().is_empty());
}

proptest! {
    /// AW-1(e): whatever id the app names, only a listed derived or imported entry yields a
    /// signer, and never one for a watch entry.
    #[test]
    fn only_listed_signing_entries_make_a_signer(list in arb_list(), id in 0u32..40) {
        match list.signer(WalletId(id)) {
            Ok(signer) => {
                let entry = list.entry(WalletId(id)).unwrap();
                match (entry.kind, signer) {
                    (WalletKind::Derived { index }, Signer::Derived { index: signed }) => {
                        prop_assert_eq!(index, signed);
                        prop_assert!(!(index == 0 && list.reserve_seen));
                    }
                    (WalletKind::Imported { slot }, Signer::Imported { slot: signed }) => {
                        prop_assert_eq!(slot, signed);
                    }
                    other => prop_assert!(false, "{other:?}"),
                }
            }
            Err(error) => prop_assert!(matches!(
                error,
                WalletError::UnknownWallet | WalletError::NotSigning | WalletError::AccountReserved
            )),
        }
    }

    /// No transition lowers a high-water mark or changes what an entry is.
    #[test]
    fn transitions_are_monotonic(list in arb_list(), id in 0u32..40, text in "[g-z]{1,6}") {
        let book = PairingBook::empty();
        let before = list.view();
        let results = [
            list.rename(WalletId(id), &text),
            list.remove(WalletId(id), &book),
            list.push(WalletKind::Watch, name(&text), addr(0xee)).map(|(next, _)| next),
            Ok(list.without(WalletId(id))),
        ];
        for next in results.into_iter().flatten() {
            let after = next.view();
            prop_assert!(after.next_index >= before.next_index);
            prop_assert!(next.next_id >= list.next_id);
            for entry in &after.entries {
                if let Ok(old) = list.entry(entry.id) {
                    prop_assert_eq!(old.kind, entry.kind);
                    prop_assert_eq!(old.address, entry.address);
                }
            }
            let ids: Vec<u32> = after.entries.iter().map(|e| e.id.0).collect();
            prop_assert!(ids.windows(2).all(|pair| pair[0] < pair[1]));
        }
    }
}

#[test]
fn a_pushed_entry_gets_the_next_id_and_raises_the_derived_mark() {
    let (list, entry) = sample()
        .push(WalletKind::Derived { index: 9 }, name("Nine"), addr(0x44))
        .unwrap();
    assert_eq!(entry.id, WalletId(6));
    assert_eq!(list.view().next_index, 10);
    assert!(list.view().backup_stale);
    assert_eq!(WalletList::decode(&list.encode()), Ok(list.clone()));
    // An account past the limit would write a list that no longer reads back.
    assert_eq!(
        sample()
            .push(WalletKind::Derived { index: 64 }, name("Past"), addr(0x44))
            .err(),
        Some(WalletError::KeysExhausted)
    );
    assert!(
        sample()
            .push(WalletKind::Derived { index: 63 }, name("Last"), addr(0x44))
            .is_ok()
    );
    assert_eq!(
        sample()
            .push(WalletKind::Watch, name("MAIN"), addr(0x44))
            .err(),
        Some(WalletError::Name(NameProblem::Taken))
    );
    assert_eq!(
        sample()
            .push(WalletKind::Watch, name("Other"), addr(0x33))
            .err(),
        Some(WalletError::AddressTaken)
    );
    let mut last_id = sample();
    last_id.next_id = u32::MAX;
    assert_eq!(
        last_id
            .push(WalletKind::Watch, name("Other"), addr(0x44))
            .err(),
        Some(WalletError::Full)
    );
}

#[test]
fn only_the_stand_in_list_holds_the_reserved_id() {
    let stand_in = WalletList::fallback(0, addr(0x11), false);
    assert_eq!(WalletList::decode(&stand_in.encode()), Ok(stand_in.clone()));
    assert_eq!(
        stand_in
            .push(WalletKind::Watch, name("Other"), addr(0x44))
            .err(),
        Some(WalletError::Full)
    );
    let mut ids_left = stand_in.clone();
    ids_left.next_id = 1;
    assert_eq!(
        WalletList::decode(&ids_left.encode()),
        Err(WalletError::Unreadable)
    );
    let mut beside_another = sample();
    beside_another.next_id = u32::MAX;
    for entry in beside_another.entries.iter_mut().rev().flatten().take(1) {
        entry.id = FALLBACK_ID;
    }
    assert_eq!(
        WalletList::decode(&beside_another.encode()),
        Err(WalletError::Unreadable)
    );
}
