#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use axum::http::StatusCode;
use common::Protected;

async fn code(
    app: &axum::Router,
    request: axum::http::Request<axum::body::Body>,
) -> (StatusCode, String) {
    let response = common::send(app, request).await;
    let status = response.status();
    let body = common::json_body(response).await;
    (status, body["error"]["code"].as_str().unwrap().to_owned())
}

#[tokio::test]
async fn a_valid_request_is_answered_with_a_signed_envelope() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let request = Protected::get("/v1/flags");

    let (status, body) = common::call(&app, &request).await;

    assert_eq!(status, StatusCode::OK);
    assert!(body["flags"].is_array());
}

#[tokio::test]
async fn a_replayed_request_is_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let request = Protected::get("/v1/flags");

    assert_eq!(
        common::send(&app, request.build()).await.status(),
        StatusCode::OK
    );
    let replay = code(&app, request.build()).await;

    assert_eq!(
        replay,
        (StatusCode::UNAUTHORIZED, "request_invalid".to_owned())
    );
}

#[tokio::test]
async fn timestamps_outside_the_window_are_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    for timestamp in [common::now() + 200, common::now() - 200] {
        let mut request = Protected::get("/v1/flags");
        request.timestamp = timestamp;
        let answer = code(&app, request.build()).await;
        assert_eq!(answer, (StatusCode::UNAUTHORIZED, "clock_skew".to_owned()));
    }
}

#[tokio::test]
async fn requests_older_than_the_nonce_epoch_are_refused_even_inside_the_window() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    // The epoch is the moment the nonce store was created, a few seconds ago at most.
    let mut request = Protected::get("/v1/flags");
    request.timestamp = common::now() - 60;

    let answer = code(&app, request.build()).await;

    assert_eq!(answer, (StatusCode::UNAUTHORIZED, "clock_skew".to_owned()));
}

#[tokio::test]
async fn insufficient_proof_of_work_is_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let mut weak = Protected::get("/v1/flags");
    // Solved for no difficulty at all; the chance it meets the server's is 1 in 64 per try.
    weak.difficulty = 0;
    let mut refused = 0;
    for _ in 0..8 {
        weak.nonce = common::fresh_nonce();
        let response = common::send(&app, weak.build()).await;
        // A nonce that happens to meet the difficulty is accepted and has no error body.
        if response.status() == StatusCode::UNAUTHORIZED {
            let body = common::json_body(response).await;
            assert_eq!(body["error"]["code"], "pow_insufficient");
            refused += 1;
        }
    }
    assert!(refused >= 6, "refused only {refused} of 8");
}

#[tokio::test]
async fn a_request_made_for_another_origin_is_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let mut request = Protected::get("/v1/flags");
    request.origin = "https://other.example".to_owned();
    request.difficulty = 12;

    let answer = code(&app, request.build()).await;

    assert_eq!(
        answer,
        (StatusCode::UNAUTHORIZED, "pow_insufficient".to_owned())
    );
}

#[tokio::test]
async fn a_body_changed_after_solving_is_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let signed = Protected::post(
        "/v1/push-tokens/remove",
        r#"{"provider":"expo","token":"ExponentPushToken[aaaa]"}"#,
    );
    let mut tampered = signed.build();
    *tampered.body_mut() =
        axum::body::Body::from(r#"{"provider":"expo","token":"ExponentPushToken[bbbb]"}"#);

    let answer = code(&app, tampered).await;

    assert_eq!(
        answer,
        (StatusCode::UNAUTHORIZED, "pow_insufficient".to_owned())
    );
}

#[tokio::test]
async fn missing_or_malformed_headers_are_refused() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;

    let bare = code(&app, common::get("/v1/flags")).await;
    assert_eq!(
        bare,
        (
            StatusCode::BAD_REQUEST,
            "request_headers_missing".to_owned()
        )
    );

    let mut request = Protected::get("/v1/flags").build();
    request
        .headers_mut()
        .insert("vigil-nonce", "short".parse().unwrap());
    let malformed = code(&app, request).await;
    assert_eq!(
        malformed,
        (
            StatusCode::BAD_REQUEST,
            "request_headers_missing".to_owned()
        )
    );
}

#[tokio::test]
async fn a_response_cannot_be_replayed_against_another_request() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let first = Protected::get("/v1/flags");
    let other = Protected::get("/v1/flags");
    let response = common::send(&app, first.build()).await;
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();

    let public = vigil_api::signing::Signer::from_seed(&common::SIGNER_SEED).verifying_key();
    let anchor = vigil_core::signed_response::TrustAnchor::custom(public.as_bytes()).unwrap();
    let verdict = vigil_core::signed_response::verify(
        &bytes,
        &other.hash(),
        &vigil_core::signed_response::Binding::ChainIndependent,
        &anchor,
        common::now(),
    );

    assert!(verdict.is_err());
}

#[tokio::test]
async fn the_key_endpoint_is_open_and_matches_the_signer() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;

    let response = common::send(&app, common::get("/.well-known/vigil-key")).await;

    assert_eq!(response.status(), StatusCode::OK);
    let body = common::json_body(response).await;
    let key = vigil_api::signing::Signer::from_seed(&common::SIGNER_SEED).verifying_key();
    assert_eq!(
        body["public_key"],
        vigil_api::signing::encoded_public_key(&key)
    );
}
