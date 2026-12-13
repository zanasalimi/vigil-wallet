//! A rejected list is logged with fixed text only: neither the path it was read from nor
//! anything inside the file may reach the logs.
#![allow(
    clippy::unwrap_used,
    reason = "helpers in an integration test; a failure should abort the test"
)]

use std::io::Write;
use std::sync::{Arc, Mutex};

use vigil_watcher::Watcher;
use vigil_watcher::config::{BurstSettings, ChainConfig, WatcherConfig};
use vigil_watcher::error::WakeError;
use vigil_watcher::fixture::FixtureSource;
use vigil_watcher::store::MemoryStore;
use vigil_watcher::wake::WakeSink;

const MALFORMED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/hacked_malformed.json"
);
const MISSING: &str = "/nonexistent/mk-path-3f9a/hacked.json";
const MARKERS: [&str; 2] = ["mk-path-3f9a", "mk-body-7b1c"];

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Captured {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Captured {
    type Writer = Self;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

struct NoWake;

impl WakeSink for NoWake {
    async fn wake(&self) -> Result<(), WakeError> {
        Ok(())
    }
}

fn watcher_with_list(path: &str) -> Watcher<FixtureSource, MemoryStore, NoWake> {
    let config = WatcherConfig {
        chains: vec![ChainConfig {
            chain_id: 1,
            confirmations: 12,
            block_time_secs: 12,
            max_log_range: 100,
            max_blocks_per_tick: 10_000,
            start_block: Some(900),
            rpc_url: None,
            fallback_rpc_url: None,
        }],
        burst: BurstSettings {
            min_distinct_holders: 5,
            window_secs: 600,
            max_recipients: 3,
            min_holder_age_secs: 86_400,
            max_tracked_pairs: 1000,
        },
        wake_interval_secs: 10,
        poll_interval_secs: 4,
        hacked_list_path: Some(path.into()),
    };
    Watcher::new(
        &config,
        FixtureSource::new(Vec::new()),
        MemoryStore::new(),
        NoWake,
    )
    .unwrap()
}

#[tokio::test]
async fn a_rejected_list_is_logged_without_its_path_or_content() {
    for path in [MISSING, MALFORMED] {
        let captured = Captured::default();
        let subscriber = tracing_subscriber::fmt()
            .with_writer(captured.clone())
            .with_ansi(false)
            .finish();
        let _guard = tracing::subscriber::set_default(subscriber);
        let mut watcher = watcher_with_list(path);

        let flagged = watcher.sync_hacked_list(1_000).await.unwrap();

        let logs = captured.text();
        assert_eq!(flagged, 0);
        assert!(logs.contains("hacked-contracts list rejected"), "{logs}");
        for marker in MARKERS {
            assert!(!logs.contains(marker), "{marker} reached the log: {logs}");
        }
    }
}
