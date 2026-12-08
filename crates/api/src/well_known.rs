//! `GET /.well-known/vigil-key`: the public key a custom-backend flow shows for confirmation.

use axum::Json;
use axum::extract::State;
use serde::Serialize;

use crate::AppState;
use crate::signing::encoded_public_key;

#[derive(Serialize)]
pub(crate) struct Key {
    public_key: String,
}

pub(crate) async fn key(State(state): State<AppState>) -> Json<Key> {
    Json(Key {
        public_key: encoded_public_key(&state.services.signer.verifying_key()),
    })
}
