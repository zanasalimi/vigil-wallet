#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The book's bytes, the conversion of the record that came before it, and the slot plan that
//! must look the same whatever a persona holds.

mod book_support;
mod pairing_support;

use std::collections::HashSet;
use std::path::Path;

use alloy_primitives::{Address, address};
use book_support::*;
use proptest::prelude::*;
use serde_json::Value;
use vigil_core::pairing::{
    BookError, MAX_GUARDED_VAULTS, PairKey, PairingBook, PinState, VAULT_SLOTS, VaultPin,
};

const RECORD_OWNER: Address = address!("3c9229289a6125f7fdf1885a77bb12c37a8d3b4a");

/// The pins the signing context gets, without the role each carries.
fn pins(book: &PairingBook) -> Vec<VaultPin> {
    book.vault_refs().into_iter().map(VaultPin::from).collect()
}

#[test]
fn an_empty_book_has_one_encoding() {
    let bytes = PairingBook::empty().encode();
    assert_eq!(bytes, [0x84, 0x01, 0x80, 0x80, 0x80]);
    assert_eq!(PairingBook::decode(&bytes), Ok(PairingBook::empty()));
}

#[test]
fn another_version_or_spelling_of_a_book_is_refused() {
    for bytes in [
        vec![0x84, 0x02, 0x80, 0x80, 0x80],
        vec![0x84, 0x00, 0x80, 0x80, 0x80],
        // The same version written in two bytes.
        vec![0x84, 0x18, 0x01, 0x80, 0x80, 0x80],
        vec![0x84, 0x01, 0x80, 0x80, 0x80, 0x00],
        vec![0x83, 0x01, 0x80, 0x80],
        vec![0xa0],
        vec![],
    ] {
        assert_eq!(
            PairingBook::decode(&bytes),
            Err(BookError::Unreadable),
            "{bytes:02x?}"
        );
    }
    assert_eq!(
        PairingBook::decode(&vec![0; 70_000]),
        Err(BookError::Unreadable)
    );
}

/// A book with a second entry spliced in: a copy of the first under another id, changed by
/// `edit`, which gets the entry as `[pairing, plan salt, retired]`.
fn with_twin_entry_edited(
    book: &PairingBook,
    edit: impl FnOnce(&mut Vec<ciborium::Value>),
) -> Vec<u8> {
    use ciborium::Value;
    let mut value: Value = ciborium::from_reader(book.encode().as_slice()).unwrap();
    let Value::Array(parts) = &mut value else {
        panic!("a book is an array")
    };
    let Value::Array(entries) = &mut parts[1] else {
        panic!("entries are an array")
    };
    let mut twin = entries[0].clone();
    let Value::Array(entry) = &mut twin else {
        panic!("an entry is an array")
    };
    let Value::Array(pairing) = &mut entry[0] else {
        panic!("a pairing is an array")
    };
    pairing[0] = Value::Bytes(vec![0x42; 32]);
    edit(entry);
    entries.push(twin);
    let mut bytes = Vec::new();
    ciborium::into_writer(&value, &mut bytes).unwrap();
    bytes
}

fn pairing_fields(entry: &mut [ciborium::Value]) -> &mut Vec<ciborium::Value> {
    let ciborium::Value::Array(pairing) = &mut entry[0] else {
        panic!("a pairing is an array")
    };
    pairing
}

/// The twin under a new peer, so only the rule a test aims at can fail.
fn with_twin_entry(book: &PairingBook) -> Vec<u8> {
    with_twin_entry_edited(book, |entry| {
        pairing_fields(entry)[4] = ciborium::Value::Bytes(vec![0x43; 20]);
    })
}

/// A guardian key `[2, index, address]` and the pairing's own address set together.
fn guardian_identity(entry: &mut [ciborium::Value], index: u64, own: u8) {
    use ciborium::Value;
    let pairing = pairing_fields(entry);
    pairing[2] = Value::Array(vec![
        Value::Integer(2.into()),
        Value::Integer(index.into()),
        Value::Bytes(vec![own; 20]),
    ]);
    pairing[3] = Value::Bytes(vec![own; 20]);
}

#[test]
fn a_book_whose_guardian_pairings_would_share_a_key_or_an_owner_is_refused() {
    use ciborium::Value;
    let p = pairing(1, 2);
    let waiting = PairingBook::empty()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap();
    // A second guardian pairing with its own key and owner is a valid book.
    let fine = with_twin_entry_edited(&waiting, |entry| {
        guardian_identity(entry, 1, 0x51);
        pairing_fields(entry)[4] = Value::Bytes(vec![0x43; 20]);
    });
    assert_eq!(PairingBook::decode(&fine).unwrap().view().pairings.len(), 2);
    type Edit = fn(&mut Vec<Value>);
    let cases: [(&str, Edit); 4] = [
        ("same key index", |entry| {
            guardian_identity(entry, 0, 0x51);
            pairing_fields(entry)[4] = Value::Bytes(vec![0x43; 20]);
        }),
        ("same guardian address", |entry| {
            let own = pairing_fields(entry)[3].clone();
            let Value::Bytes(own) = own else { panic!() };
            let pairing = pairing_fields(entry);
            pairing[2] = Value::Array(vec![
                Value::Integer(2.into()),
                Value::Integer(1.into()),
                Value::Bytes(own),
            ]);
            pairing[4] = Value::Bytes(vec![0x43; 20]);
        }),
        ("same owner", |entry| guardian_identity(entry, 1, 0x51)),
        ("a plan salt on a guardian", |entry| {
            guardian_identity(entry, 1, 0x51);
            pairing_fields(entry)[4] = Value::Bytes(vec![0x43; 20]);
            entry[1] = Value::Bytes(vec![9; 32]);
        }),
    ];
    for (name, edit) in cases {
        assert_eq!(
            PairingBook::decode(&with_twin_entry_edited(&waiting, edit)),
            Err(BookError::Unreadable),
            "{name}"
        );
    }
}

#[test]
fn a_book_holds_at_most_one_owner_pairing_still_waiting_for_its_vault() {
    let waiting = PairingBook::empty()
        .paired(pairing(1, 2).owner, owner_key())
        .unwrap();
    assert_eq!(
        PairingBook::decode(&with_twin_entry(&waiting)),
        Err(BookError::Unreadable)
    );
    // The same splice is fine for an owner pairing that already holds its vault.
    let (owning_book, _) = owning(&PairingBook::empty(), &pairing(1, 2).owner, 1);
    let spliced = PairingBook::decode(&with_twin_entry(&owning_book)).unwrap();
    assert_eq!(spliced.view().pairings.len(), 2);
}

fn full_book() -> PairingBook {
    let guarded = pairing(3, 4);
    let (book, _) = owning(&PairingBook::empty(), &pairing(1, 2).owner, 1);
    let (book, pin) = guarding(&book, &guarded.guardian, 5, 2);
    let book = book.renamed(&id(&guarded.guardian), "Ana").unwrap();
    let (book, _) = guarding(&book, &pairing(5, 8).guardian, 6, 3);
    book.forget(key_of(&pin)).unwrap()
}

#[test]
fn a_book_reads_back_as_itself() {
    let book = full_book();
    let bytes = book.encode();
    assert_eq!(PairingBook::decode(&bytes), Ok(book.clone()));
    assert_eq!(PairingBook::decode(&bytes).unwrap().encode(), bytes);
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    #[test]
    fn a_damaged_book_is_refused_or_reads_as_a_valid_one(at in any::<usize>(), value in any::<u8>()) {
        let mut bytes = full_book().encode();
        let index = at % bytes.len();
        bytes[index] = value;
        if let Ok(book) = PairingBook::decode(&bytes) {
            prop_assert_eq!(book.encode(), bytes);
        }
    }

    #[test]
    fn arbitrary_bytes_never_panic(bytes in proptest::collection::vec(any::<u8>(), 0..512)) {
        let _ = PairingBook::decode(&bytes);
    }
}

fn vectors() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/mobile/modules/signer/conformance/record-vectors.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// The vector with every `$ref` replaced by its definition.
fn resolve(value: &Value, defs: &Value) -> Value {
    match value {
        Value::Object(fields) => match fields.get("$ref").and_then(Value::as_str) {
            Some(name) => resolve(&defs[name], defs),
            None => Value::Object(
                fields
                    .iter()
                    .map(|(k, v)| (k.clone(), resolve(v, defs)))
                    .collect(),
            ),
        },
        Value::Array(items) => Value::Array(items.iter().map(|v| resolve(v, defs)).collect()),
        other => other.clone(),
    }
}

/// The pins the record let the core sign for, read independently of the conversion.
fn signing_pins(section: &Value) -> Vec<VaultPin> {
    let own_guardian = section["peer"]
        .as_object()
        .filter(|peer| peer["role"] == "guardian")
        .and_then(|peer| peer["own"].as_str()?.parse::<Address>().ok());
    let parse = |pin: &Value, field: &str| pin[field].as_str()?.parse::<Address>().ok();
    section["vaults"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|pin| {
                    Some(VaultPin {
                        chain_id: pin["chainId"].as_str()?.parse().ok()?,
                        safe: parse(pin, "safe")?,
                        delay: parse(pin, "delay")?,
                        canceller: parse(pin, "canceller")?,
                        guardian: parse(pin, "guardian")?,
                        owner: parse(pin, "owner")?,
                    })
                })
                .filter(|pin| own_guardian.is_none_or(|own| pin.guardian == own))
                .collect()
        })
        .unwrap_or_default()
}

fn valid_sections() -> Vec<(String, Value)> {
    let all = vectors();
    let defs = &all["defs"];
    let mut out: Vec<(String, Value)> = all["records"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["valid"] == true)
        .map(|r| {
            (
                r["name"].as_str().unwrap().to_owned(),
                resolve(&r["section"], defs),
            )
        })
        .collect();
    for t in all["transitions"].as_array().unwrap() {
        let name = t["name"].as_str().unwrap();
        out.push((format!("start of {name}"), resolve(&t["start"], defs)));
        if t["expect"].is_object() {
            out.push((format!("end of {name}"), resolve(&t["expect"], defs)));
        }
    }
    out
}

#[test]
fn every_valid_record_converts_to_a_book_that_signs_for_the_same_vaults() {
    let sections = valid_sections();
    assert!(sections.len() > 40);
    for (name, section) in sections {
        let json = serde_json::to_vec(&section).unwrap();
        let book = PairingBook::from_record_json(&json, &[RECORD_OWNER])
            .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(pins(&book), signing_pins(&section), "{name}");
        assert_eq!(
            PairingBook::decode(&book.encode()).as_ref(),
            Ok(&book),
            "{name}"
        );
        // A record with anything in it never becomes an empty book.
        let has_content = section.get("peer").is_some()
            || section["vaults"].as_array().is_some_and(|v| !v.is_empty());
        assert_eq!(book == PairingBook::empty(), !has_content, "{name}");
    }
}

#[test]
fn every_record_the_native_reader_refused_is_refused() {
    let all = vectors();
    let defs = &all["defs"];
    for record in all["records"].as_array().unwrap() {
        if record["valid"] == true {
            continue;
        }
        let json = serde_json::to_vec(&resolve(&record["section"], defs)).unwrap();
        assert_eq!(
            PairingBook::from_record_json(&json, &[RECORD_OWNER]),
            Err(BookError::Unreadable),
            "{}",
            record["name"]
        );
    }
}

#[test]
fn a_pin_kept_without_a_pairing_needs_the_account_that_owns_it() {
    let section = valid_sections()
        .into_iter()
        .find(|(name, _)| name == "a pin names its owner and its guardian")
        .unwrap()
        .1;
    let json = serde_json::to_vec(&section).unwrap();
    assert_eq!(
        PairingBook::from_record_json(&json, &[]),
        Err(BookError::Unreadable)
    );
    let book = PairingBook::from_record_json(&json, &[Address::ZERO, RECORD_OWNER]).unwrap();
    let pairing = &book.view().pairings[0];
    assert!(pairing.restored);
    assert_eq!(pairing.key, PairKey::Account { index: 1 });
}

#[test]
fn a_vault_handed_to_a_new_guardian_converts_as_no_longer_guarded() {
    let (_, section) = valid_sections()
        .into_iter()
        .find(|(name, _)| name.starts_with("end of the guardian that was replaced"))
        .unwrap();
    let json = serde_json::to_vec(&section).unwrap();
    let book = PairingBook::from_record_json(&json, &[]).unwrap();
    assert!(book.vault_refs().is_empty());
    assert!(matches!(
        book.view().vaults[0].state,
        PinState::Inactive { .. }
    ));
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 512, ..ProptestConfig::default() })]

    /// Damage anywhere in a record either stops the conversion, so the record stays in force,
    /// or yields a book that signs for exactly what the damaged record would have.
    #[test]
    fn a_damaged_record_never_converts_to_a_book_that_drops_or_adds_a_vault(
        pick in any::<usize>(), at in any::<usize>(), value in 0x20u8..0x7f,
    ) {
        let sections = valid_sections();
        let (_, section) = &sections[pick % sections.len()];
        let mut json = serde_json::to_vec(section).unwrap();
        let index = at % json.len();
        json[index] = value;
        if let Ok(book) = PairingBook::from_record_json(&json, &[RECORD_OWNER]) {
            let damaged: Value = serde_json::from_slice(&json).unwrap();
            prop_assert_eq!(pins(&book), signing_pins(&damaged));
        }
    }
}

fn shape(book: &PairingBook) -> (usize, usize, Vec<u64>) {
    let plan = book.slot_plan(CHAIN);
    (
        plan.slots.len(),
        plan.reserves.len(),
        plan.slots.iter().map(|s| s.chain_id).collect(),
    )
}

#[test]
fn every_persona_reads_twelve_slots_and_eight_reserves_whatever_it_holds() {
    let empty = PairingBook::empty();
    let mut owner_only = PairingBook::empty();
    for n in 0..4u8 {
        owner_only = owning(&owner_only, &pairing(1, 10 + n).owner, n).0;
    }
    let mut guardian_only = PairingBook::empty();
    for n in 0..8u8 {
        guardian_only = guarding(&guardian_only, &pairing(30 + n, 130 + n).guardian, n, n).0;
    }
    let mut both = owner_only.clone();
    for n in 0..8u8 {
        both = guarding(&both, &pairing(30 + n, 130 + n).guardian, n, 20 + n).0;
    }
    let reference = shape(&empty);
    assert_eq!(reference.0, VAULT_SLOTS);
    assert_eq!(reference.1, MAX_GUARDED_VAULTS);
    for (name, book) in [
        ("owner only", &owner_only),
        ("guardian only", &guardian_only),
        ("both full", &both),
    ] {
        assert_eq!(shape(book), reference, "{name}");
        let plan = book.slot_plan(CHAIN);
        let safes: HashSet<Address> = plan.slots.iter().map(|s| s.safe).collect();
        assert_eq!(safes.len(), VAULT_SLOTS, "{name}");
        let reserves: HashSet<Address> = plan.reserves.iter().copied().collect();
        assert_eq!(reserves.len(), MAX_GUARDED_VAULTS, "{name}");
    }
    assert_eq!(
        empty
            .slot_plan(CHAIN)
            .slots
            .iter()
            .filter(|s| s.real)
            .count(),
        0
    );
    assert_eq!(
        both.slot_plan(CHAIN)
            .slots
            .iter()
            .filter(|s| s.real)
            .count(),
        VAULT_SLOTS
    );
    assert_eq!(
        both.slot_plan(CHAIN).reserves,
        both.guardian_addresses().to_vec()
    );
}

#[test]
fn a_decoy_and_a_real_persona_produce_the_same_plan_shape() {
    // The decoy persona holds nothing of its own; the real one owns and guards.
    let decoy = PairingBook::empty();
    let (real, _) = owning(&PairingBook::empty(), &pairing(1, 2).owner, 1);
    let (real, _) = guarding(&real, &pairing(3, 4).guardian, 0, 2);
    assert_eq!(shape(&decoy), shape(&real));
    // Pads stay in the slots of their own role, so the pads read do not show which role holds
    // the real vault.
    let plan = real.slot_plan(CHAIN);
    let pads = vigil_core::vault::pad_vaults(CHAIN);
    assert_eq!(plan.slots[1].safe, pads[1].safe);
    assert_eq!(plan.slots[5].safe, pads[5].safe);
}
