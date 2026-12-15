//! The password attempt counter, kept by the native module in the hardware-protected store and
//! shared by both slots. Each call takes the stored bytes and returns what to store next.

use vigil_core::keys as core;

/// The phone's clocks: Unix seconds, an id that changes on every boot, and seconds since boot
/// counting sleep.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct Clock {
    pub wall_secs: u64,
    pub boot_id: u64,
    pub uptime_secs: u64,
}

impl From<Clock> for core::Clock {
    fn from(clock: Clock) -> Self {
        Self {
            wall_secs: clock.wall_secs,
            boot_id: clock.boot_id,
            uptime_secs: clock.uptime_secs,
        }
    }
}

/// The state to store, and the seconds left to wait; `0` means the attempt is counted and the
/// password check may run once `state` is stored.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AttemptCheck {
    pub state: Vec<u8>,
    pub wait_secs: u64,
}

/// The state for a new install, stored with the first slots. Missing or unreadable state
/// means the longest wait.
#[uniffi::export]
pub fn attempt_state_new() -> Vec<u8> {
    core::AttemptState::new().encode().to_vec()
}

/// Call before every password check and store `state` before running it.
#[uniffi::export]
pub fn attempt_begin(state: Vec<u8>, clock: Clock) -> AttemptCheck {
    let mut decoded = core::AttemptState::decode(&state);
    let wait_secs = decoded.begin_attempt(clock.into()).err().unwrap_or(0);
    AttemptCheck {
        state: decoded.encode().to_vec(),
        wait_secs,
    }
}

/// Seconds before the next attempt is allowed, for the lock screen's countdown.
#[uniffi::export]
pub fn attempt_wait_secs(state: Vec<u8>, clock: Clock) -> u64 {
    core::AttemptState::decode(&state).wait_secs(clock.into())
}

/// The password opened a slot.
#[uniffi::export]
pub fn attempt_password_unlocked(state: Vec<u8>, clock: Clock) -> Vec<u8> {
    let mut decoded = core::AttemptState::decode(&state);
    decoded.password_unlocked(clock.into());
    decoded.encode().to_vec()
}

/// A biometric unlock matched or failed.
#[uniffi::export]
pub fn attempt_biometric_result(state: Vec<u8>, matched: bool) -> Vec<u8> {
    let mut decoded = core::AttemptState::decode(&state);
    decoded.biometric_result(matched);
    decoded.encode().to_vec()
}

/// Password attempts counted since the password last opened a slot, for the lock screen. State
/// that cannot be read counts as `u32::MAX`, the same as it waits the longest.
#[uniffi::export]
pub fn attempt_failures(state: Vec<u8>) -> u32 {
    core::AttemptState::decode(&state).failures()
}

/// Whether the lock screen must ask for the password instead of offering biometrics.
#[uniffi::export]
pub fn password_required(state: Vec<u8>, clock: Clock) -> bool {
    core::AttemptState::decode(&state).password_required(clock.into())
}
