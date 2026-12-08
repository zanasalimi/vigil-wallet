//! The wake: a message to every registered device that says only "look at the feed".
//!
//! The backend keeps no record of whom a flag concerns, so it cannot target anyone. Every
//! device is woken, and the app decides on the phone, after it has fetched and verified the
//! signed feed, whether anything is relevant. The message therefore carries nothing that
//! varies: no flag, no contract, no count. Whoever can put text on a lock screen can mislead
//! a user, so no wake carries text at all: the app writes the notification itself, and only
//! after it has verified the feed.

use std::fmt;
use std::future::Future;
use std::time::Duration;

use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use vigil_watcher::error::{SourceError, WakeError};
use vigil_watcher::provider::{RetryPolicy, with_retry};
use vigil_watcher::wake::WakeSink;

use crate::store::{PushPlatform, PushProvider, PushToken, Store, StoreError};

/// Seconds a wake stays worth delivering. A wake that arrives after the next one is noise.
const TTL_SECS: u32 = 120;
const DEFAULT_BASE: &str = "https://exp.host";
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

/// Expo accepts at most this many messages in one request.
pub const BATCH: usize = 100;
/// Pause between batches. Expo allows 600 messages a second per project; a hundred every 200 ms
/// stays under it with room for the retries.
pub const PACING: Duration = Duration::from_millis(200);
/// A wake that has not been handed over in this time is abandoned and tried again, so one stuck
/// provider cannot hold the watcher's loop.
pub const DEADLINE: Duration = Duration::from_secs(20);

/// What a message carries besides the fixed text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
struct Data {
    v: u8,
}

/// One push message. Built from a device alone: there is no way to put a flag in it.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Message {
    to: String,
    data: Data,
    priority: &'static str,
    ttl: u32,
    /// Makes iOS deliver the message as a background push: nothing is shown and the app is
    /// woken to look at the feed. Android ignores it.
    #[serde(rename = "_contentAvailable", skip_serializing_if = "Option::is_none")]
    content_available: Option<bool>,
}

// The token addresses a device, so it stays out of any log line that formats a message.
impl fmt::Debug for Message {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Message").finish_non_exhaustive()
    }
}

impl Message {
    /// Every device gets a message with no text. Android reads it as data and turns it into a
    /// local notification only when the feed has something for it. iOS gets a background push
    /// at normal priority, which is what Apple accepts for one, and delivers it when it sees
    /// fit; showing a placeholder instead would need a notification extension to replace its
    /// text, and until one ships a sender-supplied text could reach the lock screen. A device
    /// that did not say which it is gets the Android shape plus the background flag, which the
    /// other platform ignores.
    #[must_use]
    pub fn wake(device: &PushToken) -> Self {
        let platform = match (device.provider, device.platform) {
            (_, Some(platform)) => Some(platform),
            (PushProvider::Fcm, None) => Some(PushPlatform::Android),
            (PushProvider::Apns, None) => Some(PushPlatform::Ios),
            (PushProvider::Expo, None) => None,
        };
        let ios = platform == Some(PushPlatform::Ios);
        Self {
            to: device.token.clone(),
            data: Data { v: 1 },
            priority: if ios { "normal" } else { "high" },
            ttl: TTL_SECS,
            content_available: (platform != Some(PushPlatform::Android)).then_some(true),
        }
    }
}

/// What the push service said about one message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Delivery {
    Accepted,
    /// The device is gone; its token is dead and is deleted.
    DeviceNotRegistered,
    /// Refused for another reason. The device keeps its token, because the reason is not its.
    Refused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum GatewayError {
    #[error("the push service could not be reached in time")]
    Unavailable,
    #[error("the push service answered with something that is not a result")]
    Malformed,
}

/// The push service. Behind a trait so tests never reach the real one.
pub trait PushGateway: Send + Sync {
    /// One outcome per message, in order. An answer with another length is `Malformed`.
    fn send(
        &self,
        batch: &[Message],
    ) -> impl Future<Output = Result<Vec<Delivery>, GatewayError>> + Send;
}

/// The devices to wake, in a fixed order that can be paged through.
pub trait PushTargets: Send + Sync {
    fn page(
        &self,
        after: Option<&PushToken>,
        limit: usize,
    ) -> impl Future<Output = Result<Vec<PushToken>, StoreError>> + Send;

    fn remove(&self, token: &PushToken) -> impl Future<Output = Result<(), StoreError>> + Send;
}

impl PushTargets for Store {
    async fn page(
        &self,
        after: Option<&PushToken>,
        limit: usize,
    ) -> Result<Vec<PushToken>, StoreError> {
        self.push_tokens_after(after, limit).await
    }

    async fn remove(&self, token: &PushToken) -> Result<(), StoreError> {
        self.remove_push_token(token).await
    }
}

/// Wakes every registered device, a batch at a time.
///
/// It reports failure when any batch could not be handed over, and the watcher then sends the
/// wake again: a device woken twice reads the same feed twice, and one never woken misses an
/// alert.
pub struct PushWake<G, T> {
    gateway: G,
    targets: T,
    pacing: Duration,
}

impl<G, T> PushWake<G, T> {
    pub fn new(gateway: G, targets: T) -> Self {
        Self {
            gateway,
            targets,
            pacing: PACING,
        }
    }

    #[must_use]
    pub fn with_pacing(mut self, pacing: Duration) -> Self {
        self.pacing = pacing;
        self
    }
}

impl<G: PushGateway, T: PushTargets> PushWake<G, T> {
    async fn wake_all(&self) -> Result<(), WakeError> {
        let mut after: Option<PushToken> = None;
        let mut delivered = true;
        loop {
            let page = self
                .targets
                .page(after.as_ref(), BATCH)
                .await
                .map_err(|_| WakeError::Delivery)?;
            let Some(last) = page.last().cloned() else {
                break;
            };
            let messages: Vec<Message> = page.iter().map(Message::wake).collect();
            match self.gateway.send(&messages).await {
                Ok(outcomes) if outcomes.len() == page.len() => {
                    for (token, outcome) in page.iter().zip(outcomes) {
                        if outcome == Delivery::DeviceNotRegistered {
                            // A token that cannot be deleted now is deleted by the next wake.
                            let _ = self.targets.remove(token).await;
                        }
                    }
                }
                Ok(_) | Err(_) => delivered = false,
            }
            if page.len() < BATCH {
                break;
            }
            after = Some(last);
            tokio::time::sleep(self.pacing).await;
        }
        if delivered {
            Ok(())
        } else {
            Err(WakeError::Delivery)
        }
    }
}

impl<G: PushGateway, T: PushTargets> WakeSink for PushWake<G, T> {
    async fn wake(&self) -> Result<(), WakeError> {
        tokio::time::timeout(DEADLINE, self.wake_all())
            .await
            .unwrap_or(Err(WakeError::Delivery))
    }
}

/// The Expo push service.
pub struct ExpoGateway {
    http: Client,
    base: String,
    access_token: Option<SecretString>,
    policy: RetryPolicy,
}

// The access token is a secret.
impl fmt::Debug for ExpoGateway {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ExpoGateway").finish_non_exhaustive()
    }
}

#[derive(Debug, thiserror::Error)]
#[error("the push client could not be built")]
pub struct ClientError;

#[derive(Deserialize)]
struct Answer {
    data: Vec<Ticket>,
}

#[derive(Deserialize)]
struct Ticket {
    status: String,
    details: Option<TicketDetails>,
}

#[derive(Deserialize)]
struct TicketDetails {
    error: Option<String>,
}

impl ExpoGateway {
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn new(access_token: Option<SecretString>) -> Result<Self, ClientError> {
        Self::with_base(
            DEFAULT_BASE.to_owned(),
            access_token,
            RetryPolicy {
                attempts: 3,
                base_delay: Duration::from_millis(500),
                call_timeout: Duration::from_secs(5),
            },
        )
    }

    /// Points the client elsewhere, which tests use to reach a local stand-in.
    ///
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn with_base(
        base: String,
        access_token: Option<SecretString>,
        policy: RetryPolicy,
    ) -> Result<Self, ClientError> {
        let http = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(policy.call_timeout)
            .build()
            .map_err(|_| ClientError)?;
        Ok(Self {
            http,
            base,
            access_token,
            policy,
        })
    }

    async fn post(&self, body: &[u8]) -> Result<Vec<u8>, SourceError> {
        with_retry(self.policy, || async {
            let mut request = self
                .http
                .post(format!("{}/--/api/v2/push/send", self.base))
                .header("content-type", "application/json")
                .header("accept", "application/json")
                .body(body.to_vec());
            if let Some(token) = &self.access_token {
                request = request.bearer_auth(token.expose_secret());
            }
            let mut response = request.send().await.map_err(|_| SourceError::Transport)?;
            match response.status() {
                status if status.is_success() => {}
                StatusCode::TOO_MANY_REQUESTS => return Err(SourceError::Transport),
                status if status.is_server_error() => return Err(SourceError::Transport),
                _ => return Err(SourceError::Rejected),
            }
            let mut answer = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| SourceError::Transport)? {
                if answer.len() + chunk.len() > MAX_RESPONSE_BYTES {
                    return Err(SourceError::Malformed);
                }
                answer.extend_from_slice(&chunk);
            }
            Ok(answer)
        })
        .await
    }
}

impl PushGateway for ExpoGateway {
    async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
        let body = serde_json::to_vec(batch).map_err(|_| GatewayError::Malformed)?;
        let answer = self.post(&body).await.map_err(|error| match error {
            SourceError::Malformed => GatewayError::Malformed,
            _ => GatewayError::Unavailable,
        })?;
        let tickets: Answer =
            serde_json::from_slice(&answer).map_err(|_| GatewayError::Malformed)?;
        if tickets.data.len() != batch.len() {
            return Err(GatewayError::Malformed);
        }
        Ok(tickets
            .data
            .iter()
            .map(|ticket| match (ticket.status.as_str(), &ticket.details) {
                ("ok", _) => Delivery::Accepted,
                (_, Some(TicketDetails { error: Some(error) }))
                    if error == "DeviceNotRegistered" =>
                {
                    Delivery::DeviceNotRegistered
                }
                _ => Delivery::Refused,
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex, PoisonError};

    use tokio::time::Instant;

    use super::*;

    fn token(provider: PushProvider, value: &str, platform: Option<PushPlatform>) -> PushToken {
        PushToken {
            provider,
            token: value.to_owned(),
            platform,
        }
    }

    fn json(message: &Message) -> serde_json::Value {
        serde_json::to_value(message).unwrap()
    }

    #[test]
    fn an_android_wake_is_data_only() {
        let wake = Message::wake(&token(PushProvider::Expo, "t", Some(PushPlatform::Android)));
        assert_eq!(
            json(&wake),
            serde_json::json!({"to":"t","data":{"v":1},"priority":"high","ttl":120})
        );
    }

    #[test]
    fn an_ios_wake_is_a_background_push_with_no_text() {
        let wake = Message::wake(&token(PushProvider::Expo, "t", Some(PushPlatform::Ios)));
        assert_eq!(
            json(&wake),
            serde_json::json!({
                "to":"t","data":{"v":1},"priority":"normal","ttl":120,
                "_contentAvailable":true
            })
        );
    }

    #[test]
    fn no_wake_carries_text_a_lock_screen_could_show() {
        for platform in [None, Some(PushPlatform::Ios), Some(PushPlatform::Android)] {
            for provider in [PushProvider::Expo, PushProvider::Fcm, PushProvider::Apns] {
                let value = json(&Message::wake(&token(provider, "t", platform)));
                for field in ["title", "body", "mutableContent", "sound", "badge"] {
                    assert!(value.get(field).is_none(), "{provider:?} {platform:?}");
                }
            }
        }
    }

    #[test]
    fn a_device_of_unknown_platform_is_woken_as_either_platform_would_be() {
        let wake = json(&Message::wake(&token(PushProvider::Expo, "t", None)));
        assert_eq!(wake["priority"], "high");
        assert_eq!(wake["_contentAvailable"], true);
        let fcm = json(&Message::wake(&token(PushProvider::Fcm, "t", None)));
        assert!(fcm.get("_contentAvailable").is_none());
        let apns = json(&Message::wake(&token(PushProvider::Apns, "t", None)));
        assert_eq!(apns["_contentAvailable"], true);
        assert_eq!(apns["priority"], "normal");
    }

    #[test]
    fn a_message_has_no_room_for_a_flag_and_hides_its_token() {
        // The constructor takes a device and nothing else, so every message for a platform is
        // byte-for-byte the same apart from the address.
        let a = serde_json::to_string(&Message::wake(&token(PushProvider::Expo, "a", None)));
        let b = serde_json::to_string(&Message::wake(&token(PushProvider::Expo, "b", None)));
        assert_eq!(a.unwrap().replace("\"a\"", "\"b\""), b.unwrap());
        let shown = format!(
            "{:?}",
            Message::wake(&token(PushProvider::Expo, "secret-token", None))
        );
        assert!(!shown.contains("secret-token"));
    }

    #[derive(Default)]
    struct Targets {
        tokens: Mutex<Vec<PushToken>>,
        removed: Mutex<Vec<String>>,
    }

    impl Targets {
        fn with(count: usize) -> Arc<Self> {
            let targets = Arc::new(Self::default());
            targets
                .tokens
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .extend((0..count).map(|i| {
                    token(
                        PushProvider::Expo,
                        &format!("t{i:05}"),
                        Some(PushPlatform::Android),
                    )
                }));
            targets
        }
    }

    impl PushTargets for Arc<Targets> {
        async fn page(
            &self,
            after: Option<&PushToken>,
            limit: usize,
        ) -> Result<Vec<PushToken>, StoreError> {
            let tokens = self.tokens.lock().unwrap_or_else(PoisonError::into_inner);
            Ok(tokens
                .iter()
                .filter(|t| after.is_none_or(|a| t.token > a.token))
                .take(limit)
                .cloned()
                .collect())
        }

        async fn remove(&self, token: &PushToken) -> Result<(), StoreError> {
            self.removed
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(token.token.clone());
            Ok(())
        }
    }

    type Script = Arc<Mutex<Vec<Result<Option<Delivery>, GatewayError>>>>;

    #[derive(Clone, Default)]
    struct Recorder {
        sent: Arc<Mutex<Vec<(Instant, usize)>>>,
        script: Script,
    }

    impl PushGateway for Recorder {
        async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
            self.sent
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push((Instant::now(), batch.len()));
            let next = self
                .script
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .pop();
            match next {
                Some(Err(error)) => Err(error),
                Some(Ok(Some(outcome))) => Ok(vec![outcome; batch.len()]),
                Some(Ok(None)) | None => Ok(vec![Delivery::Accepted; batch.len()]),
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn every_device_is_woken_in_paced_batches_of_a_hundred() {
        let recorder = Recorder::default();
        let wake = PushWake::new(recorder.clone(), Targets::with(250));
        wake.wake().await.unwrap();
        let sent = recorder.sent.lock().unwrap().clone();
        assert_eq!(
            sent.iter().map(|(_, n)| *n).collect::<Vec<_>>(),
            [100, 100, 50]
        );
        assert_eq!(sent[1].0 - sent[0].0, PACING);
        assert_eq!(sent[2].0 - sent[1].0, PACING);
    }

    #[tokio::test(start_paused = true)]
    async fn a_full_last_page_is_followed_by_an_empty_one() {
        let recorder = Recorder::default();
        PushWake::new(recorder.clone(), Targets::with(100))
            .wake()
            .await
            .unwrap();
        assert_eq!(recorder.sent.lock().unwrap().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn no_devices_means_nothing_to_send() {
        let recorder = Recorder::default();
        PushWake::new(recorder.clone(), Targets::with(0))
            .wake()
            .await
            .unwrap();
        assert!(recorder.sent.lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_batch_fails_the_wake_but_the_rest_still_go_out() {
        let recorder = Recorder::default();
        // Popped from the end: the first batch fails.
        recorder
            .script
            .lock()
            .unwrap()
            .push(Err(GatewayError::Unavailable));
        let result = PushWake::new(recorder.clone(), Targets::with(150))
            .wake()
            .await;
        assert_eq!(result, Err(WakeError::Delivery));
        assert_eq!(recorder.sent.lock().unwrap().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn an_answer_of_the_wrong_length_is_a_failure() {
        struct Short;
        impl PushGateway for Short {
            async fn send(&self, _: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
                Ok(vec![Delivery::Accepted])
            }
        }
        let result = PushWake::new(Short, Targets::with(3)).wake().await;
        assert_eq!(result, Err(WakeError::Delivery));
    }

    #[tokio::test(start_paused = true)]
    async fn dead_tokens_are_deleted_and_other_refusals_keep_theirs() {
        let targets = Targets::with(2);
        let recorder = Recorder::default();
        recorder
            .script
            .lock()
            .unwrap()
            .push(Ok(Some(Delivery::DeviceNotRegistered)));
        PushWake::new(recorder, Arc::clone(&targets))
            .wake()
            .await
            .unwrap();
        assert_eq!(
            *targets.removed.lock().unwrap(),
            vec!["t00000".to_owned(), "t00001".to_owned()]
        );

        let kept = Targets::with(2);
        let recorder = Recorder::default();
        recorder
            .script
            .lock()
            .unwrap()
            .push(Ok(Some(Delivery::Refused)));
        PushWake::new(recorder, Arc::clone(&kept))
            .wake()
            .await
            .unwrap();
        assert!(kept.removed.lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn an_unreadable_device_list_fails_the_wake() {
        struct Broken;
        impl PushTargets for Broken {
            async fn page(
                &self,
                _: Option<&PushToken>,
                _: usize,
            ) -> Result<Vec<PushToken>, StoreError> {
                Err(StoreError::Unavailable)
            }
            async fn remove(&self, _: &PushToken) -> Result<(), StoreError> {
                Ok(())
            }
        }
        let result = PushWake::new(Recorder::default(), Broken).wake().await;
        assert_eq!(result, Err(WakeError::Delivery));
    }

    #[tokio::test(start_paused = true)]
    async fn a_gateway_that_never_answers_is_abandoned_at_the_deadline() {
        struct Stuck;
        impl PushGateway for Stuck {
            async fn send(&self, _: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
                std::future::pending().await
            }
        }
        let started = Instant::now();
        let result = PushWake::new(Stuck, Targets::with(1)).wake().await;
        assert_eq!(result, Err(WakeError::Delivery));
        assert_eq!(started.elapsed(), DEADLINE);
    }
}
