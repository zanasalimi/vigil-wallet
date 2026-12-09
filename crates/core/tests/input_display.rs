use proptest::prelude::*;
use vigil_core::input::display::{DisplayFlags, MAX_DISPLAY_CHARS, MAX_INPUT_BYTES, sanitize};

const BIDI_CONTROLS: [char; 9] = [
    '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2066}', '\u{2067}', '\u{2068}',
    '\u{2069}',
];

#[test]
fn plain_text_is_unchanged_and_clean() {
    let out = sanitize("Uniswap V3", 64);
    assert_eq!(out.text, "Uniswap V3");
    assert_eq!(out.flags, DisplayFlags::default());
    assert!(!out.flags.is_suspicious());
}

#[test]
fn text_is_nfkc_normalised() {
    let out = sanitize("\u{FF35}\u{FF33}\u{FF24}\u{FF23}", 64);
    assert_eq!(out.text, "USDC");
    assert!(out.flags.normalized);
    assert!(!out.flags.is_suspicious());

    assert_eq!(sanitize("\u{FB01}nance", 64).text, "finance");
    assert_eq!(sanitize("e\u{301}", 64).text, "\u{E9}");
}

#[test]
fn every_bidi_control_is_revealed() {
    for control in BIDI_CONTROLS {
        let out = sanitize(&format!("abc{control}def"), 64);
        let code = format!("[U+{:04X}]", u32::from(control));
        assert_eq!(out.text, format!("abc{code}def"));
        assert!(out.flags.bidi_controls);
        assert!(out.flags.is_suspicious());
    }
}

#[test]
fn bidi_marks_are_revealed_too() {
    for mark in ['\u{200E}', '\u{200F}', '\u{061C}'] {
        let out = sanitize(&format!("a{mark}b"), 64);
        assert!(out.flags.bidi_controls, "{:04X}", u32::from(mark));
        assert!(!out.text.contains(mark));
    }
}

#[test]
fn invisible_characters_are_stripped() {
    for invisible in [
        '\u{200B}',
        '\u{200C}',
        '\u{200D}',
        '\u{2060}',
        '\u{FEFF}',
        '\u{00AD}',
        '\u{034F}',
        '\u{180E}',
        '\u{3164}',
        '\u{115F}',
        '\u{FFA0}',
        '\u{E0041}',
    ] {
        let out = sanitize(&format!("pay{invisible}pal"), 64);
        assert_eq!(out.text, "paypal", "{:04X}", u32::from(invisible));
        assert!(out.flags.invisible_chars);
        assert!(out.flags.is_suspicious());
    }
}

#[test]
fn control_characters_are_stripped() {
    for control in [
        '\0', '\n', '\r', '\t', '\u{7F}', '\u{85}', '\u{2028}', '\u{2029}',
    ] {
        let out = sanitize(&format!("a{control}b"), 64);
        assert_eq!(out.text, "ab", "{:04X}", u32::from(control));
        assert!(out.flags.control_chars);
    }
}

#[test]
fn confusable_script_mixes_are_flagged() {
    for mixed in [
        "p\u{430}ypal",
        "\u{39F}pensea",
        "\u{555}\u{555}ps",
        "\u{13A0}ai",
        "\u{440}\u{3BF}",
    ] {
        let out = sanitize(mixed, 64);
        assert!(out.flags.mixed_scripts, "{mixed}");
        assert!(out.flags.is_suspicious());
    }
}

#[test]
fn single_script_and_unrelated_mixes_are_not_flagged() {
    for text in [
        "\u{43F}\u{440}\u{438}\u{432}\u{435}\u{442}",
        "\u{3B1}\u{3B2}\u{3B3}",
        "USDT \u{6CF0}\u{8FBE}\u{5E01}",
        "Token 2 \u{1F680}",
        "caf\u{E9}",
    ] {
        assert!(!sanitize(text, 64).flags.mixed_scripts, "{text}");
    }
}

#[test]
fn length_is_capped_in_characters() {
    let out = sanitize(&"a".repeat(20), 10);
    assert_eq!(out.text, "a".repeat(10));
    assert!(out.flags.truncated);

    let out = sanitize(&"a".repeat(10), 10);
    assert!(!out.flags.truncated);
}

#[test]
fn expansion_during_normalisation_stays_within_the_cap() {
    // U+FDFA normalises to 18 characters.
    let out = sanitize(&"\u{FDFA}".repeat(100), 20);
    assert_eq!(out.text.chars().count(), 20);
    assert!(out.flags.truncated);
}

#[test]
fn a_revealed_control_is_never_cut_in_half() {
    let out = sanitize("ab\u{202E}cd", 5);
    assert_eq!(out.text, "ab");
    assert!(out.flags.truncated);
    assert!(out.flags.bidi_controls);
}

#[test]
fn oversized_input_is_cut_before_processing() {
    let input = "a".repeat(MAX_INPUT_BYTES + 10);
    let out = sanitize(&input, usize::MAX);
    assert_eq!(
        out.text.chars().count(),
        MAX_DISPLAY_CHARS.min(MAX_INPUT_BYTES)
    );
    assert!(out.flags.truncated);

    // Cut on a character boundary, not in the middle of a multi-byte character.
    let input = format!("a{}", "\u{E9}".repeat(MAX_INPUT_BYTES));
    let out = sanitize(&input, usize::MAX);
    assert!(out.flags.truncated);
}

#[test]
fn empty_input() {
    let out = sanitize("", 10);
    assert_eq!(out.text, "");
    assert_eq!(out.flags, DisplayFlags::default());
    assert_eq!(sanitize("abc", 0).text, "");
}

proptest! {
    #[test]
    fn never_panics_and_respects_the_cap(input in "\\PC{0,400}|.{0,400}", max in 0usize..300) {
        let out = sanitize(&input, max);
        prop_assert!(out.text.chars().count() <= max.min(MAX_DISPLAY_CHARS));
    }

    #[test]
    fn output_has_no_hidden_characters(input in any::<String>()) {
        let out = sanitize(&input, MAX_DISPLAY_CHARS);
        let hidden = ['\u{200B}', '\u{200C}', '\u{200D}', '\u{FEFF}', '\u{200E}', '\u{200F}'];
        let found = out
            .text
            .chars()
            .find(|c| BIDI_CONTROLS.contains(c) || c.is_control() || hidden.contains(c));
        prop_assert_eq!(found, None);
    }

    #[test]
    fn sanitising_twice_changes_nothing(input in any::<String>(), max in 0usize..300) {
        let once = sanitize(&input, max);
        let twice = sanitize(&once.text, max);
        prop_assert_eq!(&twice.text, &once.text);
        prop_assert!(!twice.flags.bidi_controls);
        prop_assert!(!twice.flags.invisible_chars);
        prop_assert!(!twice.flags.control_chars);
        prop_assert!(!twice.flags.truncated);
        prop_assert!(!twice.flags.normalized);
        prop_assert_eq!(twice.flags.mixed_scripts, once.flags.mixed_scripts);
    }
}

// The signing decoders escape every default-ignorable code point; the sanitiser that cleans
// token symbols, dapp names and revert reasons has to hide no more than they do, or a symbol
// such as "USDC" plus a variation selector reads as the listed token with no flag raised.
#[test]
fn every_default_ignorable_character_is_removed_and_flagged() {
    for hidden in [
        '\u{180B}',
        '\u{180F}',
        '\u{2065}',
        '\u{206A}',
        '\u{206F}',
        '\u{FE00}',
        '\u{FE0F}',
        '\u{FFF0}',
        '\u{1BCA0}',
        '\u{1BCA3}',
        '\u{E0100}',
        '\u{E01EF}',
    ] {
        let out = sanitize(&format!("USD{hidden}C"), 64);
        assert!(
            out.flags.invisible_chars && out.flags.is_suspicious(),
            "U+{:04X} is not flagged",
            u32::from(hidden)
        );
        assert!(
            !out.text.contains(hidden),
            "U+{:04X} kept",
            u32::from(hidden)
        );
    }
}
