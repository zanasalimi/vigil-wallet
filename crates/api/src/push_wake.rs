//! The wake: a message to every registered device that says only "look at the feed".
//!
//! The backend keeps no record of whom a flag concerns, so it cannot target anyone. Every
//! device is woken, and the app decides on the phone, after it has fetched and verified the
//! signed feed, whether anything is relevant. The message therefore carries nothing that
//! varies: no flag, no contract, no count. Whoever can put text on a lock screen can mislead
//! a user, so no wake carries text at all: the app writes the notification itself, and only
//! after it has verified the feed.

use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use secrecy::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use tokio::time::Instant;
use vigil_watcher::error::{SourceError, WakeError};
use vigil_watcher::provider::{RetryPolicy, with_retry};
use vigil_watcher::wake::WakeSink;

use crate::store::{PushPlatform, PushToken, Store, StoreError};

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

/// Requests a page may be split into while looking for the token the push service refuses. Each
/// bad token costs about seven splits in a page of a hundred; what is left over is found by the
/// next attempt, after the first ones are deleted.
const MAX_SPLITS_PER_PAGE: usize = 64;
/// Tokens deleted in one wake for failing alone. A push service that starts refusing everything
/// must not empty the table.
const MAX_EVICTIONS_PER_WAKE: usize = 100;
/// Failures on its own, across wakes, before a token that is never refused outright is deleted.
const STRIKES_TO_EVICT: u8 = 3;
/// Wakes in a row a page may fail while the push service works for the others before it is given
/// up on. Tokens of another project in one page make the service refuse the whole request, and
/// splitting cannot single such a token out. Without a limit the devices after that page would
/// never be woken.
const MAX_PAGE_ATTEMPTS: u8 = 3;
/// Tokens whose strikes are remembered at once.
const MAX_STRIKES_TRACKED: usize = 1024;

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
        let platform = device.platform;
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
    /// The push service holds no usable credentials for the token's app. The token is dead to
    /// this project and is deleted.
    InvalidCredentials,
    /// Refused for another reason. The device keeps its token, because the reason is not its.
    Refused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum GatewayError {
    #[error("the push service could not be reached in time")]
    Unavailable,
    /// The whole request was refused, which one token it cannot route is enough to cause.
    #[error("the push service refused the request")]
    Rejected,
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
/// alert. The retry starts where the failed attempt stopped rather than at the first device, so
/// a list too long for one deadline still gets reached.
pub struct PushWake<G, T> {
    gateway: G,
    targets: T,
    pacing: Duration,
    resume: Mutex<Option<(PushToken, Instant)>>,
    strikes: Mutex<HashMap<String, u8>>,
    /// Pages that could not be handed over, by their last token, and how many wakes in a row.
    stuck: Mutex<HashMap<String, u8>>,
}

/// What one pass over the devices learned about them.
#[derive(Default)]
struct Pass {
    /// Whether the push service accepted anything, which shows that a refusal is about the token
    /// and not about the service.
    served: bool,
    /// Tokens that failed alone, with whether the service refused the request outright.
    suspects: Vec<(PushToken, bool)>,
    /// Tokens deleted so far in this wake, whatever the reason.
    removed: usize,
    /// Whether the service said the project's credentials are not accepted.
    credentials_refused: bool,
}

fn lock<V>(mutex: &Mutex<V>) -> MutexGuard<'_, V> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl<G, T> PushWake<G, T> {
    pub fn new(gateway: G, targets: T) -> Self {
        Self {
            gateway,
            targets,
            pacing: PACING,
            resume: Mutex::new(None),
            strikes: Mutex::new(HashMap::new()),
            stuck: Mutex::new(HashMap::new()),
        }
    }

    #[must_use]
    pub fn with_pacing(mut self, pacing: Duration) -> Self {
        self.pacing = pacing;
        self
    }

    /// Where an unfinished attempt stopped, while its wake is still worth finishing. After the
    /// time to live a new wake starts over, because the devices passed since then were woken
    /// for an older reason.
    fn resume_point(&self) -> Option<PushToken> {
        let mut resume = lock(&self.resume);
        match resume.take() {
            Some((token, at)) if at.elapsed() < Duration::from_secs(u64::from(TTL_SECS)) => {
                *resume = Some((token.clone(), at));
                Some(token)
            }
            _ => None,
        }
    }

    fn set_resume(&self, token: Option<PushToken>) {
        *lock(&self.resume) = token.map(|token| (token, Instant::now()));
    }
}

impl<G: PushGateway, T: PushTargets> PushWake<G, T> {
    async fn wake_all(&self) -> Result<(), WakeError> {
        let mut after = self.resume_point();
        let mut pass = Pass::default();
        // Failed for good, as against held back only by a token that may yet be deleted.
        let mut lost = false;
        let mut held = false;
        loop {
            let page = self
                .targets
                .page(after.as_ref(), BATCH)
                .await
                .map_err(|_| WakeError::Delivery)?;
            let Some(last) = page.last().cloned() else {
                break;
            };
            let full = page.len() == BATCH;
            let suspects = pass.suspects.len();
            let reached = self.deliver(page, &mut pass).await;
            let reached = reached || (pass.served && self.give_up_on(&last));
            lost |= !reached;
            held |= pass.suspects.len() > suspects;
            if !lost && !held {
                self.set_resume(Some(last.clone()));
            }
            if !full {
                break;
            }
            after = Some(last);
            tokio::time::sleep(self.pacing).await;
        }
        if pass.credentials_refused {
            // Only the operator can fix this, so it has to be seen.
            tracing::warn!(
                event = "push_credentials_refused",
                "the push service refused the project's credentials"
            );
        }
        lost |= self.evict(pass).await;
        if !lost {
            lock(&self.stuck).clear();
            self.set_resume(None);
            return Ok(());
        }
        Err(WakeError::Delivery)
    }

    /// Whether a page that keeps failing, while the service works for the others, is left behind
    /// so the devices after it are reached. Its devices are woken by the next wake that finds the
    /// page in order again, and by the app when it is opened.
    fn give_up_on(&self, last: &PushToken) -> bool {
        let mut stuck = lock(&self.stuck);
        if stuck.len() >= MAX_STRIKES_TRACKED {
            stuck.clear();
        }
        let attempts = stuck.entry(last.token.clone()).or_insert(0);
        *attempts = attempts.saturating_add(1);
        if *attempts < MAX_PAGE_ATTEMPTS {
            return false;
        }
        stuck.remove(&last.token);
        tracing::warn!(
            event = "push_page_skipped",
            "a page of devices was left unwoken"
        );
        true
    }

    /// Hands one page to the push service. When the service refuses or cannot answer for the
    /// whole request, the page is halved until the token it objects to is alone, so one bad
    /// token cannot silence the ninety-nine beside it. Returns whether every device was reached
    /// or is a suspect that `evict` rules on.
    async fn deliver(&self, page: Vec<PushToken>, pass: &mut Pass) -> bool {
        let mut reached = true;
        let mut splits = 0;
        let mut pending = vec![page];
        while let Some(group) = pending.pop() {
            let messages: Vec<Message> = group.iter().map(Message::wake).collect();
            match self.gateway.send(&messages).await {
                Ok(outcomes) if outcomes.len() == group.len() => {
                    pass.served = true;
                    for (token, outcome) in group.iter().zip(outcomes) {
                        match outcome {
                            Delivery::DeviceNotRegistered
                                if pass.removed < MAX_EVICTIONS_PER_WAKE =>
                            {
                                pass.removed += 1;
                                // A token that cannot be deleted now is deleted by the next wake.
                                let _ = self.targets.remove(token).await;
                            }
                            // A fault of the project's access, not of the device: deleting on it
                            // would empty the table for every user of the platform.
                            Delivery::InvalidCredentials => pass.credentials_refused = true,
                            _ => {}
                        }
                    }
                }
                Ok(_) | Err(GatewayError::Malformed) => reached = false,
                Err(error) if group.len() == 1 => {
                    if let Some(token) = group.into_iter().next() {
                        pass.suspects.push((token, error == GatewayError::Rejected));
                    }
                }
                Err(_) if splits < MAX_SPLITS_PER_PAGE => {
                    splits += 1;
                    let mut first = group;
                    let second = first.split_off(first.len() / 2);
                    pending.push(second);
                    pending.push(first);
                }
                Err(_) => reached = false,
            }
        }
        reached
    }

    /// Deletes tokens the push service refused on their own, but only once it has shown that it
    /// works for others, so an outage or a bad access token deletes nothing. A token refused
    /// outright goes at once; one that merely timed out goes after repeated failures. Returns
    /// whether a device is still unreached.
    async fn evict(&self, pass: Pass) -> bool {
        if pass.suspects.is_empty() {
            lock(&self.strikes).clear();
            return false;
        }
        if !pass.served {
            return true;
        }
        let room = MAX_EVICTIONS_PER_WAKE.saturating_sub(pass.removed);
        let mut unreached = false;
        for (token, rejected) in pass.suspects.into_iter().take(room) {
            let strikes = {
                let mut strikes = lock(&self.strikes);
                if !strikes.contains_key(&token.token) && strikes.len() >= MAX_STRIKES_TRACKED {
                    strikes.clear();
                }
                let count = strikes.entry(token.token.clone()).or_insert(0);
                *count = count.saturating_add(1);
                *count
            };
            if rejected || strikes >= STRIKES_TO_EVICT {
                let _ = self.targets.remove(&token).await;
                lock(&self.strikes).remove(&token.token);
            } else {
                unreached = true;
            }
        }
        unreached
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
            SourceError::Rejected => GatewayError::Rejected,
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
                (_, Some(TicketDetails { error: Some(error) }))
                    if error == "InvalidCredentials" =>
                {
                    Delivery::InvalidCredentials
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
    use crate::store::PushProvider;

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
            let value = json(&Message::wake(&token(PushProvider::Expo, "t", platform)));
            for field in ["title", "body", "mutableContent", "sound", "badge"] {
                assert!(value.get(field).is_none(), "{platform:?}");
            }
        }
    }

    #[test]
    fn a_device_of_unknown_platform_is_woken_as_either_platform_would_be() {
        let wake = json(&Message::wake(&token(PushProvider::Expo, "t", None)));
        assert_eq!(wake["priority"], "high");
        assert_eq!(wake["_contentAvailable"], true);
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
    async fn a_failed_batch_is_split_until_every_other_device_is_reached() {
        let recorder = Recorder::default();
        // Popped from the end: the first request fails, the halves then go through.
        recorder
            .script
            .lock()
            .unwrap()
            .push(Err(GatewayError::Unavailable));
        PushWake::new(recorder.clone(), Targets::with(150))
            .wake()
            .await
            .unwrap();
        let sizes: Vec<usize> = recorder
            .sent
            .lock()
            .unwrap()
            .iter()
            .map(|(_, n)| *n)
            .collect();
        assert_eq!(sizes, [100, 50, 50, 50]);
    }

    /// Refuses any request that holds one of its bad tokens.
    #[derive(Clone)]
    struct Picky {
        bad: Vec<&'static str>,
        error: GatewayError,
        sent: Arc<Mutex<usize>>,
    }

    impl Picky {
        fn new(bad: &[&'static str], error: GatewayError) -> Self {
            Self {
                bad: bad.to_vec(),
                error,
                sent: Arc::default(),
            }
        }
    }

    impl PushGateway for Picky {
        async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
            *self.sent.lock().unwrap() += 1;
            if batch.iter().any(|m| self.bad.contains(&m.to.as_str())) {
                return Err(self.error);
            }
            Ok(vec![Delivery::Accepted; batch.len()])
        }
    }

    /// Refuses a request that mixes two groups of tokens, as the push service does for tokens of
    /// different projects, yet takes either group alone, so no single token is ever at fault.
    #[derive(Clone)]
    struct Mixed {
        sent: Arc<Mutex<Vec<String>>>,
    }

    impl PushGateway for Mixed {
        async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
            let foreign = |m: &Message| m.to.ends_with(['1', '3', '5', '7', '9']);
            let count = batch.iter().filter(|m| foreign(m)).count();
            if count != 0 && count != batch.len() {
                return Err(GatewayError::Rejected);
            }
            self.sent
                .lock()
                .unwrap()
                .extend(batch.iter().map(|m| m.to.clone()));
            Ok(vec![Delivery::Accepted; batch.len()])
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_page_that_cannot_be_split_into_something_acceptable_does_not_hold_back_the_rest() {
        let mixed = Mixed {
            sent: Arc::default(),
        };
        let targets = Targets::with(250);
        let wake =
            PushWake::new(mixed.clone(), Arc::clone(&targets)).with_pacing(Duration::from_secs(1));
        let mut outcomes = Vec::new();
        for _ in 0..4 {
            outcomes.push(wake.wake().await);
        }
        // The first pages are given up on after a few attempts, and the devices after them are
        // reached instead of being retried for ever.
        assert!(outcomes.contains(&Ok(())), "{outcomes:?}");
        assert!(mixed.sent.lock().unwrap().iter().any(|t| t == "t00249"));
        assert!(targets.removed.lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_token_the_service_refuses_outright_is_found_and_deleted() {
        let targets = Targets::with(150);
        let picky = Picky::new(&["t00042", "t00120"], GatewayError::Rejected);
        PushWake::new(picky, Arc::clone(&targets))
            .wake()
            .await
            .unwrap();
        let mut removed = targets.removed.lock().unwrap().clone();
        removed.sort();
        assert_eq!(removed, ["t00042", "t00120"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_token_that_keeps_failing_is_deleted_on_the_third_wake() {
        let targets = Targets::with(150);
        let picky = Picky::new(&["t00042"], GatewayError::Unavailable);
        let wake = PushWake::new(picky, Arc::clone(&targets));
        for _ in 0..2 {
            assert_eq!(wake.wake().await, Err(WakeError::Delivery));
            assert!(targets.removed.lock().unwrap().is_empty());
        }
        wake.wake().await.unwrap();
        assert_eq!(*targets.removed.lock().unwrap(), ["t00042"]);
    }

    #[tokio::test(start_paused = true)]
    async fn an_outage_deletes_nothing() {
        let targets = Targets::with(150);
        let down = Picky::new(&[], GatewayError::Rejected);
        struct Down(Picky);
        impl PushGateway for Down {
            async fn send(&self, _: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
                Err(self.0.error)
            }
        }
        let wake = PushWake::new(Down(down), Arc::clone(&targets));
        for _ in 0..5 {
            assert_eq!(wake.wake().await, Err(WakeError::Delivery));
        }
        assert!(targets.removed.lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn tokens_are_kept_when_the_credentials_fail() {
        let targets = Targets::with(2);
        let recorder = Recorder::default();
        recorder
            .script
            .lock()
            .unwrap()
            .push(Ok(Some(Delivery::InvalidCredentials)));
        PushWake::new(recorder, Arc::clone(&targets))
            .wake()
            .await
            .unwrap();
        // The fault is the project's access to the push service, not the devices'.
        assert!(targets.removed.lock().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_service_that_calls_every_device_dead_cannot_empty_the_table() {
        let targets = Targets::with(MAX_EVICTIONS_PER_WAKE + 50);
        let recorder = Recorder::default();
        for _ in 0..2 {
            recorder
                .script
                .lock()
                .unwrap()
                .push(Ok(Some(Delivery::DeviceNotRegistered)));
        }
        PushWake::new(recorder, Arc::clone(&targets))
            .with_pacing(Duration::from_secs(1))
            .wake()
            .await
            .unwrap();
        assert_eq!(
            targets.removed.lock().unwrap().len(),
            MAX_EVICTIONS_PER_WAKE
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_retry_continues_after_the_last_page_handed_over() {
        let recorder = Recorder::default();
        let wake =
            PushWake::new(recorder.clone(), Targets::with(350)).with_pacing(Duration::from_secs(8));
        assert_eq!(wake.wake().await, Err(WakeError::Delivery));
        assert_eq!(recorder.sent.lock().unwrap().len(), 3);
        wake.wake().await.unwrap();
        // The second attempt sends only the 50 devices the first never reached.
        assert_eq!(recorder.sent.lock().unwrap().len(), 4);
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
