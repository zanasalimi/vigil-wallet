//! Running a number of reads side by side without adding a crate for it.

use std::future::{Future, poll_fn};
use std::pin::Pin;
use std::task::Poll;

use crate::chain::BoxFuture;

/// Runs the futures side by side and returns their outputs in the order given.
pub(crate) async fn join_all<'a, T>(futures: Vec<BoxFuture<'a, T>>) -> Vec<T> {
    let mut slots: Vec<(BoxFuture<'a, T>, Option<T>)> =
        futures.into_iter().map(|future| (future, None)).collect();
    poll_fn(|cx| {
        let mut pending = false;
        for (future, output) in &mut slots {
            if output.is_none() {
                match Pin::new(future).poll(cx) {
                    Poll::Ready(value) => *output = Some(value),
                    Poll::Pending => pending = true,
                }
            }
        }
        if pending {
            Poll::Pending
        } else {
            Poll::Ready(())
        }
    })
    .await;
    slots.into_iter().filter_map(|(_, output)| output).collect()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[tokio::test(start_paused = true)]
    async fn outputs_keep_their_order_and_the_wait_is_the_longest_not_the_sum() {
        let started = tokio::time::Instant::now();
        let futures: Vec<BoxFuture<'_, u64>> = [300_u64, 100, 200]
            .into_iter()
            .map(|ms| {
                Box::pin(async move {
                    tokio::time::sleep(Duration::from_millis(ms)).await;
                    ms
                }) as BoxFuture<'_, u64>
            })
            .collect();
        assert_eq!(join_all(futures).await, vec![300, 100, 200]);
        assert_eq!(started.elapsed(), Duration::from_millis(300));
    }
}
