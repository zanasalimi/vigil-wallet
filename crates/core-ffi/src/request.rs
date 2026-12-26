//! Request protection on the FFI boundary: the canonical request string with a fresh nonce,
//! and the proof of work. Both are on the TypeScript surface because the app builds its own
//! HTTP requests; neither touches a key.

use std::future::Future;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::pin::Pin;
use std::sync::{Arc, Mutex, mpsc};
use std::task::{Context, Poll, Waker};

use vigil_core::request::{self as core, MAX_DIFFICULTY, POW_LEN};

use crate::guard::guarded;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum RequestError {
    #[error("the origin is not a lowercase scheme://host[:port]")]
    InvalidOrigin,
    #[error("the method is not supported")]
    InvalidMethod,
    #[error("the path is not printable ASCII starting with a slash")]
    InvalidPath,
    #[error("the query is not printable ASCII")]
    InvalidQuery,
    #[error("the difficulty is above the maximum")]
    DifficultyTooHigh,
    #[error("internal error")]
    Internal,
}

impl From<core::RequestError> for RequestError {
    fn from(error: core::RequestError) -> Self {
        match error {
            core::RequestError::InvalidOrigin => Self::InvalidOrigin,
            core::RequestError::InvalidMethod => Self::InvalidMethod,
            core::RequestError::InvalidPath => Self::InvalidPath,
            core::RequestError::InvalidQuery => Self::InvalidQuery,
            core::RequestError::DifficultyTooHigh => Self::DifficultyTooHigh,
            // The nonce is generated here, so an invalid one is a bug rather than input.
            core::RequestError::InvalidNonce | core::RequestError::Randomness => Self::Internal,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RequestParts {
    /// Lowercase `scheme://host[:port]`.
    pub origin: String,
    /// `GET`, `POST`, `PUT` or `DELETE`.
    pub method: String,
    /// Raw path, printable ASCII.
    pub path: String,
    /// Raw query without `?`, may be empty.
    pub query: String,
    /// Unix seconds, corrected by the last server `Date` offset.
    pub timestamp: u64,
    /// The exact bytes to be sent, empty if none.
    pub body: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CanonicalRequest {
    pub bytes: Vec<u8>,
    /// 32 bytes, kept to verify the response.
    pub request_hash: Vec<u8>,
    /// The value for `Vigil-Nonce`.
    pub nonce: String,
}

/// Builds the canonical request with a fresh nonce from the system's random source.
#[uniffi::export]
pub fn canonical_request(parts: RequestParts) -> Result<CanonicalRequest, RequestError> {
    guarded(move || {
        let nonce = core::new_nonce()?;
        let built = core::RequestParts {
            origin: &parts.origin,
            method: &parts.method,
            path: &parts.path,
            query: &parts.query,
            timestamp: parts.timestamp,
            nonce: &nonce,
            body: &parts.body,
        };
        Ok(CanonicalRequest {
            bytes: core::canonical_request(&built)?,
            request_hash: core::request_hash(&built)?.to_vec(),
            nonce,
        })
    })
}

/// Proof of work: the 8-byte `Vigil-Pow` value for a request hash. A difficulty above 24 is
/// refused, so a hostile server cannot make the phone grind.
///
/// Async, because difficulty 24 takes seconds: the search runs on its own thread and the
/// caller's thread stays free. The core has no async runtime, so the future is a small
/// hand-off between that thread and the poller.
#[uniffi::export]
pub async fn solve_pow(request_hash: Vec<u8>, difficulty: u8) -> Result<Vec<u8>, RequestError> {
    if difficulty > MAX_DIFFICULTY {
        return Err(RequestError::DifficultyTooHigh);
    }
    let hash: [u8; 32] = request_hash
        .try_into()
        .map_err(|_| RequestError::Internal)?;
    let slot = Arc::new(Mutex::new(Slot::default()));
    let worker = Arc::clone(&slot);
    SEARCHES
        .submit(Box::new(move || {
            // Nobody is waiting any more: skip the search instead of burning a core on it.
            if Arc::strong_count(&worker) == 1 {
                return;
            }
            let found = guarded(|| core::solve_pow(&hash, difficulty).map_err(RequestError::from));
            let waker = match worker.lock() {
                Ok(mut slot) => {
                    slot.result = Some(found);
                    slot.waker.take()
                }
                Err(_) => None,
            };
            if let Some(waker) = waker {
                waker.wake();
            }
        }))
        .map_err(|_| RequestError::Internal)?;
    let pow: [u8; POW_LEN] = Search(slot).await?;
    Ok(pow.to_vec())
}

/// Searches share one thread, in arrival order. Each is a full-core loop, so running one per
/// request starves the app's own threads on a phone as soon as a few requests are in flight.
static SEARCHES: SearchQueue = SearchQueue::new();

type Job = Box<dyn FnOnce() + Send>;

struct SearchQueue {
    sender: Mutex<Option<mpsc::Sender<Job>>>,
}

impl SearchQueue {
    const fn new() -> Self {
        Self {
            sender: Mutex::new(None),
        }
    }

    /// Starts the worker thread on first use and queues `job` behind earlier ones.
    fn submit(&self, job: Job) -> Result<(), ()> {
        let mut sender = self.sender.lock().map_err(|_| ())?;
        let mut job = Some(job);
        // A dead worker (thread could not start earlier) is replaced once, not retried forever.
        for _ in 0..2 {
            if let Some(live) = sender.as_ref() {
                match live.send(job.take().ok_or(())?) {
                    Ok(()) => return Ok(()),
                    Err(mpsc::SendError(back)) => {
                        job = Some(back);
                        *sender = None;
                    }
                }
            }
            let (tx, rx) = mpsc::channel::<Job>();
            std::thread::Builder::new()
                .name("vigil-pow".to_owned())
                .spawn(move || {
                    while let Ok(next) = rx.recv() {
                        // A panic inside a job is already turned into an error by `guarded`;
                        // this keeps the worker alive if anything else unwinds.
                        let _ = catch_unwind(AssertUnwindSafe(next));
                    }
                })
                .map_err(|_| ())?;
            *sender = Some(tx);
        }
        Err(())
    }
}

#[derive(Default)]
struct Slot {
    result: Option<Result<[u8; POW_LEN], RequestError>>,
    waker: Option<Waker>,
}

struct Search(Arc<Mutex<Slot>>);

impl Future for Search {
    type Output = Result<[u8; POW_LEN], RequestError>;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let Ok(mut slot) = self.0.lock() else {
            return Poll::Ready(Err(RequestError::Internal));
        };
        match slot.result.take() {
            Some(found) => Poll::Ready(found),
            None => {
                slot.waker = Some(cx.waker().clone());
                Poll::Pending
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    use super::*;

    #[test]
    fn searches_run_one_at_a_time_in_arrival_order() {
        let queue = SearchQueue::new();
        let running = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let order = Arc::new(Mutex::new(Vec::new()));
        let (done_tx, done_rx) = mpsc::channel();
        for id in 0..6_usize {
            let (running, peak, order, done) = (
                Arc::clone(&running),
                Arc::clone(&peak),
                Arc::clone(&order),
                done_tx.clone(),
            );
            queue
                .submit(Box::new(move || {
                    let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(now, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(5));
                    if let Ok(mut order) = order.lock() {
                        order.push(id);
                    }
                    running.fetch_sub(1, Ordering::SeqCst);
                    let _ = done.send(());
                }))
                .unwrap();
        }
        for _ in 0..6 {
            done_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        }
        assert_eq!(peak.load(Ordering::SeqCst), 1);
        assert_eq!(*order.lock().unwrap(), vec![0, 1, 2, 3, 4, 5]);
    }

    #[test]
    fn a_panicking_job_does_not_stop_the_queue() {
        let queue = SearchQueue::new();
        queue.submit(Box::new(|| panic!("boom"))).unwrap();
        let (tx, rx) = mpsc::channel();
        queue
            .submit(Box::new(move || {
                let _ = tx.send(());
            }))
            .unwrap();
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
    }
}
