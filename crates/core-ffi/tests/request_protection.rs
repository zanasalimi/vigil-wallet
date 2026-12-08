#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::print_stdout,
    clippy::type_complexity,
    reason = "test code asserts by panicking, and the timing report prints"
)]

//! The request-protection helpers the app calls from JavaScript. They are on the TypeScript
//! surface, so these tests build without the signer feature.

use std::future::Future;
use std::sync::Arc;
use std::task::{Context, Poll, Wake, Waker};
use std::thread::Thread;
use std::time::Instant;

use vigil_core::request::{self, RequestParts};
use vigil_core_ffi::{CanonicalRequest, RequestError, RequestParts as Parts};
use vigil_core_ffi::{canonical_request, solve_pow};

/// Polls a future to completion on this thread; the search wakes it from its own.
fn block_on<T>(future: impl Future<Output = T>) -> T {
    struct Unpark(Thread);
    impl Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Waker::from(Arc::new(Unpark(std::thread::current())));
    let mut context = Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

const ORIGIN: &str = "https://api.vigil.example";

fn parts(body: &[u8]) -> Parts {
    Parts {
        origin: ORIGIN.to_owned(),
        method: "POST".to_owned(),
        path: "/v1/simulate".to_owned(),
        query: String::new(),
        timestamp: 1_796_688_000,
        body: body.to_vec(),
    }
}

fn core_hash(parts: &Parts, nonce: &str) -> [u8; 32] {
    request::request_hash(&RequestParts {
        origin: &parts.origin,
        method: &parts.method,
        path: &parts.path,
        query: &parts.query,
        timestamp: parts.timestamp,
        nonce,
        body: &parts.body,
    })
    .unwrap()
}

#[test]
fn the_hash_is_the_servers_and_the_nonce_is_valid_and_fresh() {
    let input = parts(br#"{"chain_id":"1"}"#);
    let first: CanonicalRequest = canonical_request(input.clone()).unwrap();
    let second = canonical_request(input.clone()).unwrap();

    assert!(request::is_valid_nonce(&first.nonce));
    assert_ne!(first.nonce, second.nonce);
    assert_eq!(first.request_hash, core_hash(&input, &first.nonce));
    let canonical = String::from_utf8(first.bytes).unwrap();
    assert!(canonical.starts_with(&format!(
        "VIGIL-REQUEST-V1\n{ORIGIN}\nPOST\n/v1/simulate\n\n"
    )));
    assert!(canonical.contains(&first.nonce));
}

#[test]
fn each_malformed_part_has_its_own_error() {
    let cases: [(fn(&mut Parts), RequestError); 4] = [
        (
            |p| p.origin = "HTTPS://API.VIGIL.EXAMPLE".to_owned(),
            RequestError::InvalidOrigin,
        ),
        (
            |p| p.method = "PATCH".to_owned(),
            RequestError::InvalidMethod,
        ),
        (
            |p| p.path = "v1/simulate".to_owned(),
            RequestError::InvalidPath,
        ),
        (|p| p.query = "a b".to_owned(), RequestError::InvalidQuery),
    ];
    for (break_it, expected) in cases {
        let mut input = parts(b"");
        break_it(&mut input);
        assert_eq!(canonical_request(input).unwrap_err(), expected);
    }
}

#[test]
fn a_solved_pow_verifies_and_too_high_a_difficulty_is_refused() {
    let hash = [7u8; 32];
    let pow = block_on(solve_pow(hash.to_vec(), 12)).unwrap();
    let pow: [u8; 8] = pow.try_into().unwrap();
    assert!(request::verify_pow(&hash, &pow, 12));

    assert_eq!(
        block_on(solve_pow(hash.to_vec(), 25)).unwrap_err(),
        RequestError::DifficultyTooHigh
    );
    for wrong_length in [0, 31, 33] {
        assert_eq!(
            block_on(solve_pow(vec![0; wrong_length], 1)).unwrap_err(),
            RequestError::Internal
        );
    }
}

/// Run with `cargo test -p vigil-core-ffi --release --test request_protection -- --ignored
/// --nocapture` to see how long the route default (difficulty 20) takes. Timing is printed,
/// never asserted: wall-clock limits would make the suite flaky.
#[test]
#[ignore = "timing report, not a check"]
fn pow_at_the_default_difficulty_timing() {
    let runs: u8 = 32;
    let mut times = Vec::new();
    for seed in 0..runs {
        let hash = [seed; 32];
        let start = Instant::now();
        let pow = block_on(solve_pow(hash.to_vec(), 20)).unwrap();
        times.push(start.elapsed());
        assert!(request::verify_pow(&hash, &pow.try_into().unwrap(), 20));
    }
    times.sort();
    let mean = times.iter().sum::<std::time::Duration>() / u32::from(runs);
    println!(
        "difficulty 20 over {runs} requests: mean {mean:?}, median {:?}, worst {:?}",
        times[times.len() / 2],
        times[times.len() - 1]
    );
}
