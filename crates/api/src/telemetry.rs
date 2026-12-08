//! Structured JSON logs carrying only allow-listed fields.
//!
//! Only this crate's events and the watcher's are emitted. Dependencies log URLs, statements and peer addresses
//! that the policy forbids, so their events are dropped instead of scrubbed.

use tracing::Subscriber;
use tracing::level_filters::LevelFilter;
use tracing_subscriber::filter::Targets;
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::{Layer, registry};

pub fn subscriber<W>(level: LevelFilter, writer: W) -> impl Subscriber + Send + Sync
where
    W: for<'writer> MakeWriter<'writer> + Send + Sync + 'static,
{
    let json = tracing_subscriber::fmt::layer()
        .json()
        .with_current_span(false)
        .with_span_list(false)
        .with_writer(writer)
        // The watcher runs in the same image and logs only fixed event names.
        .with_filter(
            Targets::new()
                .with_target(env!("CARGO_CRATE_NAME"), level)
                .with_target("vigil_watcher", level),
        );
    registry().with(json)
}

/// Logs a panic's location only; the payload can quote whatever input caused it.
pub fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let (file, line) = info.location().map_or(("unknown", 0), |location| {
            (location.file(), location.line())
        });
        tracing::error!(event = "panic", file, line, "a thread panicked");
    }));
}
