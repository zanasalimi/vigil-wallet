//! Password attempt counter and the clock that decides when biometrics stop being enough.
//!
//! Both personas share one state, kept by the native module in the hardware-protected store
//! as [`ATTEMPT_STATE_LEN`] bytes. Waits are measured on the time since boot, which the user
//! cannot set; a reboot starts the current wait again rather than ending it. Wall-clock time
//! only ever makes the password required sooner.

use super::password::FREE_ATTEMPTS;

/// Encoded size of [`AttemptState`].
pub const ATTEMPT_STATE_LEN: usize = 47;

const VERSION: u8 = 1;

/// Waits after the free attempts, in seconds; the last one repeats.
const WAITS: [u64; 5] = [30, 60, 300, 900, 3_600];

/// How long a password unlock lets biometrics stand in for it.
pub const PASSWORD_INTERVAL_SECS: u64 = 72 * 3_600;

/// Failed biometric matches in a row after which the password is required.
pub const BIOMETRIC_FAILURES: u8 = 5;

/// The phone's clocks at one moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Clock {
    /// Unix seconds.
    pub wall_secs: u64,
    /// Changes on every boot.
    pub boot_id: u64,
    /// Seconds since boot, counting sleep.
    pub uptime_secs: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    boot_id: u64,
    uptime_secs: u64,
}

impl Stamp {
    fn of(clock: Clock) -> Self {
        Self {
            boot_id: clock.boot_id,
            uptime_secs: clock.uptime_secs,
        }
    }

    /// Seconds from this stamp to `clock`, or `None` across a reboot.
    fn elapsed(self, clock: Clock) -> Option<u64> {
        if self.boot_id == clock.boot_id {
            clock.uptime_secs.checked_sub(self.uptime_secs)
        } else {
            None
        }
    }
}

/// Attempts counted since the last password unlock, and when the password last opened a slot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AttemptState {
    failures: u32,
    last_attempt: Stamp,
    password_wall_secs: u64,
    password_at: Stamp,
    password_seen: bool,
    biometric_failures: u8,
}

/// The wait in seconds before attempt number `failures + 1`.
fn wait_after(failures: u32) -> u64 {
    let Some(past_free) = failures.checked_sub(FREE_ATTEMPTS) else {
        return 0;
    };
    WAITS
        .get(usize::try_from(past_free).unwrap_or(usize::MAX))
        .or(WAITS.last())
        .copied()
        .unwrap_or(3_600)
}

impl Default for AttemptState {
    fn default() -> Self {
        Self::new()
    }
}

impl AttemptState {
    /// A fresh install: no attempts, and the password is required.
    pub fn new() -> Self {
        Self {
            failures: 0,
            last_attempt: Stamp {
                boot_id: 0,
                uptime_secs: 0,
            },
            password_wall_secs: 0,
            password_at: Stamp {
                boot_id: 0,
                uptime_secs: 0,
            },
            password_seen: false,
            biometric_failures: 0,
        }
    }

    /// State that cannot be read: the longest wait, started again at the next attempt, and
    /// the password required.
    fn damaged() -> Self {
        Self {
            failures: u32::MAX,
            last_attempt: Stamp {
                boot_id: 0,
                // No clock is past this, so the first check starts the wait over.
                uptime_secs: u64::MAX,
            },
            ..Self::new()
        }
    }

    /// Password attempts counted since the password last opened a slot; `u32::MAX` for state
    /// that could not be read.
    #[must_use]
    pub const fn failures(&self) -> u32 {
        self.failures
    }

    /// Reads the stored bytes. Anything malformed fails closed to the longest wait.
    pub fn decode(bytes: &[u8]) -> Self {
        Self::read(bytes).unwrap_or_else(Self::damaged)
    }

    fn read(bytes: &[u8]) -> Option<Self> {
        let bytes: &[u8; ATTEMPT_STATE_LEN] = bytes.try_into().ok()?;
        let (version, rest) = bytes.split_first()?;
        if *version != VERSION {
            return None;
        }
        let (failures, rest) = rest.split_first_chunk::<4>()?;
        let (last_boot, rest) = rest.split_first_chunk::<8>()?;
        let (last_uptime, rest) = rest.split_first_chunk::<8>()?;
        let (wall, rest) = rest.split_first_chunk::<8>()?;
        let (password_boot, rest) = rest.split_first_chunk::<8>()?;
        let (password_uptime, rest) = rest.split_first_chunk::<8>()?;
        let [seen, biometric] = *rest else {
            return None;
        };
        Some(Self {
            failures: u32::from_be_bytes(*failures),
            last_attempt: Stamp {
                boot_id: u64::from_be_bytes(*last_boot),
                uptime_secs: u64::from_be_bytes(*last_uptime),
            },
            password_wall_secs: u64::from_be_bytes(*wall),
            password_at: Stamp {
                boot_id: u64::from_be_bytes(*password_boot),
                uptime_secs: u64::from_be_bytes(*password_uptime),
            },
            password_seen: match seen {
                0 => false,
                1 => true,
                _ => return None,
            },
            biometric_failures: biometric,
        })
    }

    pub fn encode(&self) -> [u8; ATTEMPT_STATE_LEN] {
        let mut parts = Vec::with_capacity(ATTEMPT_STATE_LEN);
        parts.push(VERSION);
        parts.extend_from_slice(&self.failures.to_be_bytes());
        parts.extend_from_slice(&self.last_attempt.boot_id.to_be_bytes());
        parts.extend_from_slice(&self.last_attempt.uptime_secs.to_be_bytes());
        parts.extend_from_slice(&self.password_wall_secs.to_be_bytes());
        parts.extend_from_slice(&self.password_at.boot_id.to_be_bytes());
        parts.extend_from_slice(&self.password_at.uptime_secs.to_be_bytes());
        parts.push(u8::from(self.password_seen));
        parts.push(self.biometric_failures);
        let mut out = [0u8; ATTEMPT_STATE_LEN];
        for (slot, byte) in out.iter_mut().zip(parts) {
            *slot = byte;
        }
        out
    }

    /// Call before every password check, and store the state before running the key
    /// derivation, so that killing the app mid-check still counts the attempt. `Err` carries
    /// the seconds left to wait; the state may still have changed and must be stored.
    pub fn begin_attempt(&mut self, clock: Clock) -> Result<(), u64> {
        let wait = wait_after(self.failures);
        let Some(elapsed) = self.last_attempt.elapsed(clock) else {
            // After a reboot, or from damaged state, the wait runs again in full.
            self.last_attempt = Stamp::of(clock);
            return if wait == 0 {
                self.count(clock)
            } else {
                Err(wait)
            };
        };
        match wait.checked_sub(elapsed) {
            Some(left) if left > 0 => Err(left),
            _ => self.count(clock),
        }
    }

    fn count(&mut self, clock: Clock) -> Result<(), u64> {
        self.failures = self.failures.saturating_add(1);
        self.last_attempt = Stamp::of(clock);
        Ok(())
    }

    /// The password opened a slot: the counter clears and the biometric window restarts.
    pub fn password_unlocked(&mut self, clock: Clock) {
        self.failures = 0;
        self.password_wall_secs = clock.wall_secs;
        self.password_at = Stamp::of(clock);
        self.password_seen = true;
        self.biometric_failures = 0;
    }

    /// A biometric match failed (`false`) or succeeded (`true`).
    pub fn biometric_result(&mut self, matched: bool) {
        self.biometric_failures = if matched {
            0
        } else {
            self.biometric_failures.saturating_add(1)
        };
    }

    /// Whether the lock screen must ask for the password rather than offer biometrics: before
    /// the first password unlock, after a reboot, once 72 hours passed on either clock (or the
    /// wall clock went back), and after five failed biometric matches in a row.
    pub fn password_required(&self, clock: Clock) -> bool {
        let wall_ok = clock
            .wall_secs
            .checked_sub(self.password_wall_secs)
            .is_some_and(|elapsed| elapsed < PASSWORD_INTERVAL_SECS);
        let boot_ok = self
            .password_at
            .elapsed(clock)
            .is_some_and(|elapsed| elapsed < PASSWORD_INTERVAL_SECS);
        !(self.password_seen && wall_ok && boot_ok && self.biometric_failures < BIOMETRIC_FAILURES)
    }

    /// Seconds before the next password attempt is allowed, without counting one.
    pub fn wait_secs(&self, clock: Clock) -> u64 {
        let wait = wait_after(self.failures);
        self.last_attempt
            .elapsed(clock)
            .map_or(wait, |elapsed| wait.saturating_sub(elapsed))
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        reason = "tests assert by panicking"
    )]

    use super::*;

    const BOOT: u64 = 7;

    fn at(uptime_secs: u64) -> Clock {
        Clock {
            wall_secs: 1_800_000_000 + uptime_secs,
            boot_id: BOOT,
            uptime_secs,
        }
    }

    fn failed(times: u32) -> AttemptState {
        let mut state = AttemptState::new();
        let mut uptime = 10_000;
        for _ in 0..times {
            uptime += state.wait_secs(at(uptime));
            state.begin_attempt(at(uptime)).unwrap();
        }
        state
    }

    #[test]
    fn ten_attempts_are_free_then_the_waits_grow_and_stay_at_an_hour() {
        let mut state = AttemptState::new();
        for _ in 0..10 {
            assert_eq!(state.begin_attempt(at(100)), Ok(()));
        }
        let mut uptime = 100;
        for wait in [30, 60, 300, 900, 3_600, 3_600, 3_600] {
            assert_eq!(state.begin_attempt(at(uptime)), Err(wait));
            assert_eq!(state.begin_attempt(at(uptime + wait - 1)), Err(1));
            uptime += wait;
            assert_eq!(state.begin_attempt(at(uptime)), Ok(()));
        }
    }

    #[test]
    fn a_counted_attempt_survives_storage_and_only_a_password_unlock_clears_it() {
        let mut state = failed(10);
        let stored = state.encode();
        assert_eq!(AttemptState::decode(&stored), state);
        assert_eq!(AttemptState::decode(&stored).wait_secs(at(10_000)), 30);
        state.biometric_result(true);
        assert_eq!(state.wait_secs(at(10_000)), 30);
        state.password_unlocked(at(20_000));
        assert_eq!(state.wait_secs(at(20_000)), 0);
        assert_eq!(AttemptState::decode(&state.encode()), state);
        assert_eq!(failed(9).wait_secs(at(10_000)), 0);
    }

    #[test]
    fn a_reboot_starts_the_wait_again() {
        let mut state = failed(11);
        assert_eq!(state.wait_secs(at(10_000)), 60);
        let rebooted = Clock {
            wall_secs: 1_900_000_000,
            boot_id: BOOT + 1,
            uptime_secs: 5,
        };
        assert_eq!(state.wait_secs(rebooted), 60);
        assert_eq!(state.begin_attempt(rebooted), Err(60));
        let later = Clock {
            uptime_secs: 64,
            ..rebooted
        };
        assert_eq!(state.begin_attempt(later), Err(1));
        let done = Clock {
            uptime_secs: 65,
            ..rebooted
        };
        assert_eq!(state.begin_attempt(done), Ok(()));
    }

    #[test]
    fn unreadable_state_fails_closed_to_an_hour() {
        let mut good = AttemptState::new().encode();
        for bad in [
            vec![],
            vec![0; ATTEMPT_STATE_LEN - 1],
            vec![0; ATTEMPT_STATE_LEN],
            {
                good[ATTEMPT_STATE_LEN - 2] = 2;
                good.to_vec()
            },
        ] {
            let mut state = AttemptState::decode(&bad);
            assert_eq!(state.begin_attempt(at(500)), Err(3_600), "{bad:?}");
            assert_eq!(state.begin_attempt(at(4_100)), Ok(()));
            assert!(state.password_required(at(4_100)));
        }
        // A phone whose boot id happens to be zero still starts the wait over.
        let zero_boot = |uptime_secs| Clock {
            wall_secs: 1_800_000_000,
            boot_id: 0,
            uptime_secs,
        };
        let mut state = AttemptState::decode(&[]);
        assert_eq!(state.begin_attempt(zero_boot(u64::MAX - 1)), Err(3_600));
    }

    #[test]
    fn the_password_is_required_until_used_after_reboot_72_hours_or_five_biometric_failures() {
        assert_eq!(PASSWORD_INTERVAL_SECS, 259_200);
        let mut state = AttemptState::new();
        assert!(state.password_required(at(0)));
        state.password_unlocked(at(1_000));
        assert!(!state.password_required(at(1_000)));
        assert!(!state.password_required(at(1_000 + PASSWORD_INTERVAL_SECS - 1)));
        assert!(state.password_required(at(1_000 + PASSWORD_INTERVAL_SECS)));

        let wall_jump = Clock {
            wall_secs: at(1_000).wall_secs + PASSWORD_INTERVAL_SECS,
            ..at(1_001)
        };
        assert!(state.password_required(wall_jump));
        let boot_only = Clock {
            wall_secs: at(1_001).wall_secs,
            ..at(1_000 + PASSWORD_INTERVAL_SECS)
        };
        assert!(state.password_required(boot_only));
        let boot_just_under = Clock {
            wall_secs: at(1_001).wall_secs,
            ..at(999 + PASSWORD_INTERVAL_SECS)
        };
        assert!(!state.password_required(boot_just_under));
        let wall_back = Clock {
            wall_secs: at(1_000).wall_secs - 1,
            ..at(1_001)
        };
        assert!(state.password_required(wall_back));
        let rebooted = Clock {
            boot_id: BOOT + 1,
            ..at(1_001)
        };
        assert!(state.password_required(rebooted));

        for _ in 0..4 {
            state.biometric_result(false);
        }
        assert!(!state.password_required(at(1_001)));
        state.biometric_result(true);
        for _ in 0..4 {
            state.biometric_result(false);
        }
        assert!(!state.password_required(at(1_001)));
        state.biometric_result(false);
        assert!(state.password_required(at(1_001)));
        state.password_unlocked(at(1_002));
        assert!(!state.password_required(at(1_002)));
    }
}
