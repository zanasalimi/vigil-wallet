//! The wake is the only way a closed app learns that a vault withdrawal was queued, so one
//! registered token must never cost other devices their wake.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test on any setup error"
)]

use std::collections::HashSet;
use std::sync::{Arc, Mutex, PoisonError};

use vigil_api::push_wake::{Delivery, GatewayError, Message, PushGateway, PushTargets, PushWake};
use vigil_api::store::{PushPlatform, PushProvider, PushToken, StoreError};
use vigil_watcher::wake::WakeSink;

fn device(token: String) -> PushToken {
    PushToken {
        provider: PushProvider::Expo,
        token,
        platform: Some(PushPlatform::Android),
    }
}

/// Registered tokens in the order the store pages them.
struct Targets(Vec<PushToken>);

impl PushTargets for Targets {
    async fn page(
        &self,
        after: Option<&PushToken>,
        limit: usize,
    ) -> Result<Vec<PushToken>, StoreError> {
        Ok(self
            .0
            .iter()
            .filter(|t| after.is_none_or(|a| t.token > a.token))
            .take(limit)
            .cloned()
            .collect())
    }

    async fn remove(&self, _: &PushToken) -> Result<(), StoreError> {
        Ok(())
    }
}

/// Stands in for Expo, which refuses a whole request when one of its tokens belongs to another
/// project (`PUSH_TOO_MANY_EXPERIENCE_IDS`) or is not a push token at all. Anyone can register
/// such a token: the route takes any printable string and the token of an app of their own.
#[derive(Clone, Default)]
struct Expo {
    woken: Arc<Mutex<HashSet<String>>>,
}

fn to(message: &Message) -> String {
    serde_json::to_value(message).unwrap()["to"]
        .as_str()
        .unwrap()
        .to_owned()
}

impl PushGateway for Expo {
    async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
        let tokens: Vec<String> = batch.iter().map(to).collect();
        if tokens
            .iter()
            .any(|t| t.starts_with("ExponentPushToken[other-project"))
        {
            return Err(GatewayError::Unavailable);
        }
        self.woken
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .extend(tokens);
        Ok(vec![Delivery::Accepted; batch.len()])
    }
}

#[tokio::test(start_paused = true)]
async fn a_token_from_another_project_does_not_silence_the_devices_paged_with_it() {
    let mut tokens: Vec<PushToken> = (0..150)
        .map(|i| device(format!("ExponentPushToken[real-{i:04}]")))
        .collect();
    tokens.push(device("ExponentPushToken[other-project-1]".to_owned()));
    tokens.sort_by(|a, b| a.token.cmp(&b.token));
    let real: Vec<String> = tokens
        .iter()
        .map(|t| t.token.clone())
        .filter(|t| t.contains("real-"))
        .collect();
    let expo = Expo::default();
    let wake = PushWake::new(expo.clone(), Targets(tokens));

    // The watcher retries a failed wake; three attempts are more than it needs.
    for _ in 0..3 {
        let _ = wake.wake().await;
    }

    let woken = expo.woken.lock().unwrap().clone();
    let silenced = real.iter().filter(|t| !woken.contains(*t)).count();
    assert_eq!(silenced, 0, "{silenced} real devices never received a wake");
}

#[tokio::test(start_paused = true)]
async fn devices_past_the_wake_deadline_are_reached_by_the_retry() {
    // At 100 a batch and 200 ms between batches, 20 seconds reach about 10,000 devices. A
    // retry that starts from the first page again never reaches the rest.
    let tokens: Vec<PushToken> = (0..20_000)
        .map(|i| device(format!("ExponentPushToken[real-{i:06}]")))
        .collect();
    let all: Vec<String> = tokens.iter().map(|t| t.token.clone()).collect();
    let expo = Expo::default();
    let wake = PushWake::new(expo.clone(), Targets(tokens));

    for _ in 0..5 {
        if wake.wake().await.is_ok() {
            break;
        }
    }

    let woken = expo.woken.lock().unwrap().clone();
    let silenced = all.iter().filter(|t| !woken.contains(*t)).count();
    assert_eq!(silenced, 0, "{silenced} devices never received a wake");
}
