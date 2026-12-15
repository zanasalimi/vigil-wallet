//! The unlock password: any Unicode text, normalised to NFC and encoded as UTF-8.
//!
//! Opening a slot accepts anything a user could have set before, including a 6-digit PIN, so
//! the rules for setting a password apply only when one is chosen.

use std::collections::HashSet;
use std::sync::OnceLock;

use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use super::KeyError;

pub const PASSWORD_MIN_CHARS: usize = 10;
pub const PASSWORD_MAX_CHARS: usize = 64;
pub const PASSWORD_MAX_BYTES: usize = 256;
/// Wrong passwords before the first wait. Typos are common in long text, so the first ten
/// cost nothing.
pub const FREE_ATTEMPTS: u32 = 10;

/// The most frequent 10,000 entries of the zxcvbn password list, lower-cased NFC, one per line.
const COMMON_PASSWORDS: &str = include_str!("../../../../fixtures/common-passwords.txt");

fn common_passwords() -> &'static HashSet<&'static str> {
    static SET: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| COMMON_PASSWORDS.lines().collect())
}

/// `input` in NFC as UTF-8. The buffer is sized up front, because NFC grows UTF-8 by at most
/// three times, so it is never reallocated and no unzeroed copy is left behind.
pub fn normalise(input: &str) -> Zeroizing<Vec<u8>> {
    let mut out = Zeroizing::new(Vec::with_capacity(input.len().saturating_mul(3)));
    let mut scratch = [0u8; 4];
    for character in input.nfc() {
        out.extend_from_slice(character.encode_utf8(&mut scratch).as_bytes());
    }
    scratch.fill(0);
    out
}

/// Opening: 1 to 256 bytes of valid UTF-8, so a 6-digit PIN still opens its slot.
pub fn validate_for_open(password: &[u8]) -> Result<(), KeyError> {
    as_text(password).map(|_| ())
}

fn as_text(password: &[u8]) -> Result<&str, KeyError> {
    if password.is_empty() || password.len() > PASSWORD_MAX_BYTES {
        return Err(KeyError::InvalidPassword);
    }
    std::str::from_utf8(password).map_err(|_| KeyError::InvalidPassword)
}

/// The bytes the key derivation takes: checked as for opening, then NFC. Callers normalise
/// already; doing it again here means a caller that forgets cannot lock a user out.
pub(crate) fn normalised(password: &[u8]) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    Ok(normalise(as_text(password)?))
}

/// Lower case into a buffer sized for the worst case, for the same reason as [`normalise`].
fn lower_case(text: &str) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::with_capacity(text.len().saturating_mul(3)));
    out.extend(text.chars().flat_map(char::to_lowercase));
    out
}

/// Each rule for a new password on its own, for the lines the native entry view draws, and a
/// zxcvbn score from 0 to 4 for its strength meter. Nothing here leaves native code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PasswordRules {
    /// 10 to 64 characters after NFC.
    pub length: bool,
    pub not_common: bool,
    pub not_repeated: bool,
    pub score: u8,
}

impl PasswordRules {
    pub fn all_met(&self) -> bool {
        self.length && self.not_common && self.not_repeated
    }
}

/// `InvalidPassword` for input that could not even open a slot.
pub fn password_rules(password: &[u8]) -> Result<PasswordRules, KeyError> {
    let normalised = normalised(password)?;
    let text = std::str::from_utf8(&normalised).map_err(|_| KeyError::Internal)?;
    let count = text.chars().count();
    let mut characters = text.chars();
    let first = characters.next();
    Ok(PasswordRules {
        length: (PASSWORD_MIN_CHARS..=PASSWORD_MAX_CHARS).contains(&count)
            && normalised.len() <= PASSWORD_MAX_BYTES,
        not_common: !common_passwords().contains(lower_case(text).as_str()),
        not_repeated: !characters.all(|character| Some(character) == first),
        score: u8::from(zxcvbn::zxcvbn(text, &[]).score()),
    })
}

/// Setting: valid for opening, then 10 to 64 characters after NFC, not on the bundled common
/// list in any case, and not one character repeated.
pub fn validate_for_set(password: &[u8]) -> Result<(), KeyError> {
    if password_rules(password)?.all_met() {
        Ok(())
    } else {
        Err(KeyError::WeakPassword)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_accepts_legacy_pins_and_any_text_up_to_the_byte_limit() {
        for good in [
            "123456".as_bytes(),
            b"x",
            b"correct horse",
            "رمز عبور".as_bytes(),
            &[b'a'; PASSWORD_MAX_BYTES],
        ] {
            assert_eq!(validate_for_open(good), Ok(()), "{good:?}");
        }
    }

    #[test]
    fn opening_refuses_empty_oversized_and_invalid_utf8() {
        for bad in [
            &b""[..],
            &[b'a'; PASSWORD_MAX_BYTES + 1],
            &[0xff, 0xfe],
            b"ab\xc3",
        ] {
            assert_eq!(
                validate_for_open(bad),
                Err(KeyError::InvalidPassword),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn setting_needs_ten_to_sixty_four_characters_counted_after_nfc() {
        assert_eq!(validate_for_set(b"ab3d5f7h9"), Err(KeyError::WeakPassword));
        assert_eq!(validate_for_set(b"ab3d5f7h9j"), Ok(()));
        assert_eq!(
            validate_for_set("ö".repeat(5).as_bytes()),
            Err(KeyError::WeakPassword)
        );
        // Ten decomposed characters are twenty scalar values before NFC and ten after.
        let decomposed = "o\u{308}a\u{308}".repeat(5);
        assert_eq!(validate_for_set(decomposed.as_bytes()), Ok(()));
        let longest: String = "abcdefgh".repeat(8);
        assert_eq!(validate_for_set(longest.as_bytes()), Ok(()));
        let too_long = format!("{longest}x");
        assert_eq!(
            validate_for_set(too_long.as_bytes()),
            Err(KeyError::WeakPassword)
        );
    }

    #[test]
    fn setting_counts_characters_not_bytes() {
        let persian = "گذرواژهٔ من خوب";
        assert!(persian.len() > persian.chars().count());
        assert_eq!(validate_for_set(persian.as_bytes()), Ok(()));
        // Sixty-four four-byte characters are exactly the byte limit.
        let widest = "\u{1d538}\u{1d539}".repeat(32);
        assert_eq!(widest.len(), PASSWORD_MAX_BYTES);
        assert_eq!(validate_for_set(widest.as_bytes()), Ok(()));
    }

    #[test]
    fn setting_refuses_legacy_pins_and_invalid_input() {
        assert_eq!(validate_for_set(b"123456"), Err(KeyError::WeakPassword));
        assert_eq!(
            validate_for_set(&[0xff; 12]),
            Err(KeyError::InvalidPassword)
        );
        assert_eq!(validate_for_set(b""), Err(KeyError::InvalidPassword));
    }

    #[test]
    fn setting_refuses_common_passwords_in_any_case() {
        for common in ["1234567890", "qwertyuiop", "QwErTyUiOp", "1q2w3e4r5t"] {
            assert_eq!(
                validate_for_set(common.as_bytes()),
                Err(KeyError::WeakPassword),
                "{common}"
            );
        }
    }

    #[test]
    fn setting_refuses_one_repeated_character() {
        assert_eq!(
            validate_for_set(b"aaaaaaaaaaaa"),
            Err(KeyError::WeakPassword)
        );
        assert_eq!(
            validate_for_set("ببببببببببب".as_bytes()),
            Err(KeyError::WeakPassword)
        );
        assert_eq!(validate_for_set(b"aaaaaaaaaaab"), Ok(()));
    }

    #[test]
    fn the_bundled_list_has_ten_thousand_lower_case_entries() {
        let entries: Vec<&str> = COMMON_PASSWORDS.lines().collect();
        assert_eq!(entries.len(), 10_000);
        assert!(entries.iter().all(|entry| !entry.is_empty()
            && *entry == entry.to_lowercase()
            && entry.nfc().eq(entry.chars())));
    }

    #[test]
    fn each_rule_is_reported_on_its_own() {
        let rules = password_rules(b"aaaaaaaaaaaa").unwrap();
        assert!(rules.length && rules.not_common && !rules.not_repeated);
        let rules = password_rules(b"qwertyuiop").unwrap();
        assert!(rules.length && !rules.not_common && rules.not_repeated);
        let rules = password_rules(b"short").unwrap();
        assert!(!rules.length && rules.not_common && rules.not_repeated);
        assert!(!rules.all_met());
        let strong = password_rules(b"plum orbit cascade 48").unwrap();
        assert!(strong.all_met());
        assert!(strong.score >= 3);
        assert!(password_rules(b"1234567890").unwrap().score <= 1);
        assert_eq!(password_rules(b""), Err(KeyError::InvalidPassword));
    }

    #[test]
    fn normalising_composes_and_keeps_composed_text() {
        assert_eq!(normalise("cafe\u{301}").as_slice(), "caf\u{e9}".as_bytes());
        assert_eq!(normalise("caf\u{e9}").as_slice(), "caf\u{e9}".as_bytes());
        assert_eq!(normalise("123456").as_slice(), b"123456");
    }

    #[test]
    fn normalised_bytes_of_nfd_and_nfc_input_agree() {
        let nfc = normalised("Ma\u{f1}ana-2026!".as_bytes()).unwrap();
        let nfd = normalised("Man\u{303}ana-2026!".as_bytes()).unwrap();
        assert_eq!(nfc.as_slice(), nfd.as_slice());
        assert_eq!(normalised(b"\xff"), Err(KeyError::InvalidPassword));
    }
}
