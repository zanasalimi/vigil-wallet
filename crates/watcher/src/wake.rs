use std::future::Future;
use std::time::{Duration, Instant};

use crate::error::WakeError;

/// Sends the content-free wake to every registered device. The payload carries nothing about
/// the flag, so implementations take no arguments.
pub trait WakeSink: Send + Sync {
    fn wake(&self) -> impl Future<Output = Result<(), WakeError>> + Send;
}

/// Collapses bursts of new flags into at most one wake per interval.
///
/// A flag that arrives inside the interval is not lost: it leaves the wake pending, due when
/// the interval since the last wake has passed.
#[derive(Debug)]
pub struct WakeCoalescer {
    interval: Duration,
    last_sent: Option<Instant>,
    pending: bool,
}

impl WakeCoalescer {
    pub fn new(interval: Duration) -> Self {
        Self {
            interval,
            last_sent: None,
            pending: false,
        }
    }

    pub fn flags_published(&mut self) {
        self.pending = true;
    }

    /// True once per due wake. The caller must then send it.
    pub fn take_due(&mut self, now: Instant) -> bool {
        if !self.pending {
            return false;
        }
        let ready = self
            .last_sent
            .is_none_or(|last| now.saturating_duration_since(last) >= self.interval);
        if ready {
            self.pending = false;
            self.last_sent = Some(now);
        }
        ready
    }

    /// When the pending wake becomes due, if one is pending and waiting.
    pub fn next_deadline(&self) -> Option<Instant> {
        if !self.pending {
            return None;
        }
        self.last_sent.map(|last| last + self.interval)
    }

    /// Hand a failed wake back so the next poll retries it.
    pub fn restore(&mut self) {
        self.pending = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(base: Instant, secs: u64) -> Instant {
        base + Duration::from_secs(secs)
    }

    #[test]
    fn nothing_pending_means_nothing_due() {
        let base = Instant::now();
        let mut c = WakeCoalescer::new(Duration::from_secs(10));
        assert!(!c.take_due(base));
        assert_eq!(c.next_deadline(), None);
    }

    #[test]
    fn first_flag_wakes_immediately() {
        let base = Instant::now();
        let mut c = WakeCoalescer::new(Duration::from_secs(10));
        c.flags_published();
        assert!(c.take_due(base));
        assert!(!c.take_due(base));
    }

    #[test]
    fn a_burst_inside_the_interval_produces_one_wake_at_its_end() {
        let base = Instant::now();
        let mut c = WakeCoalescer::new(Duration::from_secs(10));
        c.flags_published();
        assert!(c.take_due(base));
        for second in 1..10 {
            c.flags_published();
            assert!(!c.take_due(at(base, second)));
        }
        assert_eq!(c.next_deadline(), Some(at(base, 10)));
        assert!(c.take_due(at(base, 10)));
        assert!(!c.take_due(at(base, 11)));
    }

    #[test]
    fn a_failed_wake_is_retried_without_waiting_for_a_new_flag() {
        let base = Instant::now();
        let mut c = WakeCoalescer::new(Duration::from_secs(10));
        c.flags_published();
        assert!(c.take_due(base));
        c.restore();
        assert!(!c.take_due(at(base, 5)));
        assert!(c.take_due(at(base, 10)));
    }
}
