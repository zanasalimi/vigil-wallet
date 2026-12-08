use super::KeyError;

/// A PIN is 6 ASCII digits, or a passcode of 8 to 64 printable ASCII characters.
pub fn validate_pin(pin: &[u8]) -> Result<(), KeyError> {
    let digits = pin.len() == 6 && pin.iter().all(u8::is_ascii_digit);
    let passcode = (8..=64).contains(&pin.len()) && pin.iter().all(|b| (0x20..=0x7e).contains(b));
    if digits || passcode {
        Ok(())
    } else {
        Err(KeyError::InvalidPin)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_six_digits_and_printable_passcodes() {
        assert_eq!(validate_pin(b"123456"), Ok(()));
        assert_eq!(validate_pin(b"correct horse"), Ok(()));
        assert_eq!(validate_pin(&[b'a'; 64]), Ok(()));
        assert_eq!(validate_pin(&[b'a'; 8]), Ok(()));
    }

    #[test]
    fn rejects_everything_else() {
        for bad in [
            &b""[..],
            b"12345",
            b"1234567",
            b"12345a",
            b"abcdefg",
            &[b'a'; 65],
            b"tab\there!",
            "pässword1".as_bytes(),
            b"newline\n12",
        ] {
            assert_eq!(validate_pin(bad), Err(KeyError::InvalidPin), "{bad:?}");
        }
    }
}
