use std::panic::{AssertUnwindSafe, catch_unwind};

/// Errors that have an `Internal` variant, so a panic can fail closed.
pub(crate) trait Internal {
    fn internal() -> Self;
}

/// Runs `call`, turning a panic into the error type's `Internal` variant instead of unwinding
/// into the app.
pub(crate) fn guarded<T, E: Internal>(call: impl FnOnce() -> Result<T, E>) -> Result<T, E> {
    catch_unwind(AssertUnwindSafe(call)).unwrap_or_else(|_| Err(E::internal()))
}

macro_rules! fail_closed {
    ($($error:ty),+ $(,)?) => {
        $(impl Internal for $error {
            fn internal() -> Self {
                Self::Internal
            }
        })+
    };
}

fail_closed!(
    crate::VerifyError,
    crate::PairingUriError,
    crate::FrameError,
    crate::RequestError,
    crate::VaultError,
    crate::SignError,
    crate::AlertError,
);
