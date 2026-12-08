use vigil_core_ffi::{PairingUriError, check_pairing_uri};

const TOPIC: &str = "7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9";
const SYM_KEY: &str = "587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303";

fn uri(query: &str) -> String {
    format!("wc:{TOPIC}@2?{query}")
}

#[test]
fn a_valid_uri_returns_the_topic_and_never_the_key() {
    let checked = check_pairing_uri(uri(&format!("relay-protocol=irn&symKey={SYM_KEY}"))).unwrap();
    assert_eq!(checked.topic, TOPIC);
    assert!(!format!("{checked:?}").contains(SYM_KEY));
}

#[test]
fn version_one_is_invalid() {
    let v1 = format!("wc:{TOPIC}@1?bridge=https%3A%2F%2Fexample.org&key={SYM_KEY}");
    assert_eq!(check_pairing_uri(v1), Err(PairingUriError::Invalid));
}

#[test]
fn only_the_irn_relay_is_accepted() {
    let other = uri(&format!("relay-protocol=other&symKey={SYM_KEY}"));
    assert_eq!(check_pairing_uri(other), Err(PairingUriError::Invalid));
}

#[test]
fn a_past_expiry_is_reported_as_expired() {
    let old = uri(&format!(
        "relay-protocol=irn&symKey={SYM_KEY}&expiryTimestamp=1000"
    ));
    assert_eq!(check_pairing_uri(old), Err(PairingUriError::Expired));
}

#[test]
fn a_future_expiry_is_accepted() {
    let future = uri(&format!(
        "relay-protocol=irn&symKey={SYM_KEY}&expiryTimestamp=99999999999"
    ));
    assert!(check_pairing_uri(future).is_ok());
}

#[test]
fn input_over_the_app_limit_is_invalid() {
    let long = uri(&format!(
        "relay-protocol=irn&symKey={SYM_KEY}&relay-data={}",
        "a".repeat(400)
    ));
    assert!(long.len() > 512);
    assert_eq!(check_pairing_uri(long), Err(PairingUriError::Invalid));
}

#[test]
fn garbage_is_invalid() {
    assert_eq!(
        check_pairing_uri("not a link".to_owned()),
        Err(PairingUriError::Invalid)
    );
}
