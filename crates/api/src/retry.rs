//! Bounded retries with exponential backoff for connections made at startup.

use std::time::Duration;

const ATTEMPTS: u32 = 5;
const FIRST_DELAY: Duration = Duration::from_millis(500);

pub(crate) async fn with_retries<T, E, Fut>(mut attempt: impl FnMut() -> Fut) -> Result<T, E>
where
    Fut: Future<Output = Result<T, E>>,
{
    let mut delay = FIRST_DELAY;
    let mut remaining = ATTEMPTS;
    loop {
        match attempt().await {
            Ok(value) => return Ok(value),
            Err(error) => {
                remaining = remaining.saturating_sub(1);
                if remaining == 0 {
                    return Err(error);
                }
                tokio::time::sleep(delay).await;
                delay = delay.saturating_mul(2);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    #[tokio::test(start_paused = true)]
    async fn stops_retrying_once_an_attempt_succeeds() {
        let calls = Cell::new(0);
        let result: Result<u32, ()> = with_retries(|| {
            calls.set(calls.get() + 1);
            let call = calls.get();
            async move { if call < 3 { Err(()) } else { Ok(call) } }
        })
        .await;
        assert_eq!(result, Ok(3));
        assert_eq!(calls.get(), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn gives_up_after_a_bounded_number_of_attempts() {
        let calls = Cell::new(0);
        let started = tokio::time::Instant::now();
        let result: Result<(), u32> = with_retries(|| {
            calls.set(calls.get() + 1);
            let call = calls.get();
            async move { Err(call) }
        })
        .await;
        assert_eq!(result, Err(ATTEMPTS));
        assert_eq!(calls.get(), ATTEMPTS);
        // 0.5 + 1 + 2 + 4 seconds of backoff between five attempts.
        assert_eq!(started.elapsed(), Duration::from_millis(7_500));
    }
}
