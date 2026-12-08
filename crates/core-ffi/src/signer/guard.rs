use std::panic::{AssertUnwindSafe, catch_unwind};

/// Errors that have an `Internal` variant, so a panic can fail closed.
pub(super) trait Internal {
    fn internal() -> Self;
}

/// Runs `call`, turning a panic into the error type's `Internal` variant instead of unwinding
/// into the app.
pub(super) fn guarded<T, E: Internal>(call: impl FnOnce() -> Result<T, E>) -> Result<T, E> {
    catch_unwind(AssertUnwindSafe(call)).unwrap_or_else(|_| Err(E::internal()))
}
