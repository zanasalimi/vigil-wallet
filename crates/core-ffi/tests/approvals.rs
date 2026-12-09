#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

use vigil_core_ffi::{
    ReasonCode, RevokeTarget, SignError, is_broad_grant, limit_approval, permit2_invalidate_call,
    revoke_call,
};

const TOKEN: &str = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const SPENDER: &str = "0x00000000000000000000000000000000000b0b00";
const PERMIT2: &str = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

#[test]
fn an_erc20_revoke_is_built_from_strings() {
    let call = revoke_call(RevokeTarget::Erc20 {
        token: TOKEN.into(),
        spender: SPENDER.into(),
    })
    .unwrap();
    assert_eq!(call.to, TOKEN);
    assert_eq!(&call.data[..4], &[0x09, 0x5e, 0xa7, 0xb3]);
    assert_eq!(call.data.len(), 68);
}

#[test]
fn the_other_three_forms_are_built() {
    let token = revoke_call(RevokeTarget::Erc721Token {
        token: TOKEN.into(),
        token_id: "42".into(),
    })
    .unwrap();
    assert_eq!(token.data.len(), 68);
    let all = revoke_call(RevokeTarget::OperatorAll {
        token: TOKEN.into(),
        operator: SPENDER.into(),
    })
    .unwrap();
    assert_eq!(&all.data[..4], &[0xa2, 0x2c, 0xb4, 0x65]);
    let permit2 = revoke_call(RevokeTarget::Permit2 {
        permit2: PERMIT2.into(),
        token: TOKEN.into(),
        spender: SPENDER.into(),
    })
    .unwrap();
    assert_eq!(permit2.to, PERMIT2);
    assert_eq!(permit2.data.len(), 132);
}

#[test]
fn bad_input_is_refused_as_malformed() {
    for target in [
        RevokeTarget::Erc20 {
            token: "0x1234".into(),
            spender: SPENDER.into(),
        },
        RevokeTarget::Erc721Token {
            token: TOKEN.into(),
            token_id: "-1".into(),
        },
        RevokeTarget::Permit2 {
            permit2: SPENDER.into(),
            token: TOKEN.into(),
            spender: SPENDER.into(),
        },
    ] {
        assert_eq!(
            revoke_call(target).unwrap_err(),
            SignError::Refused {
                reasons: vec![ReasonCode::MalformedInput]
            }
        );
    }
}

#[test]
fn limit_approval_refuses_what_is_not_an_unlimited_approve() {
    for (tx, amount) in [
        (vec![], "5"),
        (vec![0x02, 0xc0], "5"),
        (vec![0x02, 0xc0], "x"),
    ] {
        assert_eq!(
            limit_approval(tx, amount.into(), None).unwrap_err(),
            SignError::Refused {
                reasons: vec![ReasonCode::MalformedInput]
            }
        );
    }
}

#[test]
fn is_broad_grant_uses_the_decimals_it_is_given() {
    let token = "0x00000000000000000000000000000000DeaDBeef";
    let trillion_units = "1000000000000000000";
    assert_eq!(
        is_broad_grant(1, token.into(), trillion_units.into(), None),
        Ok(false)
    );
    assert_eq!(
        is_broad_grant(1, token.into(), trillion_units.into(), Some(6)),
        Ok(true)
    );
    assert!(is_broad_grant(1, "nope".into(), "1".into(), None).is_err());
}

#[test]
fn a_permit2_nonce_invalidation_is_built_from_strings() {
    let call =
        permit2_invalidate_call(PERMIT2.into(), TOKEN.into(), SPENDER.into(), "7".into()).unwrap();
    assert_eq!(call.to, PERMIT2);
    assert_eq!(&call.data[..4], &[0x65, 0xd9, 0x72, 0x3c]);
    assert_eq!(call.data.len(), 4 + 3 * 32);
    // The landing nonce is random, between 16 384 and 65 534 past 7.
    assert_eq!(&call.data[4 + 64..4 + 64 + 28], &[0u8; 28]);
    let landed = u32::from_be_bytes(call.data[4 + 64 + 28..].try_into().unwrap());
    assert!((7 + 16_384..=7 + 65_534).contains(&landed), "{landed}");
}

#[test]
fn a_nonce_invalidation_for_another_contract_or_a_bad_nonce_is_refused() {
    for (permit2, nonce) in [(TOKEN, "7"), (PERMIT2, "-1"), (PERMIT2, "x")] {
        let refused =
            permit2_invalidate_call(permit2.into(), TOKEN.into(), SPENDER.into(), nonce.into());
        assert!(
            matches!(refused, Err(SignError::Refused { .. })),
            "{permit2} {nonce}"
        );
    }
}
