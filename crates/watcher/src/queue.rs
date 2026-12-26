//! Candidates waiting to be read, strongest first.

use std::collections::VecDeque;
use std::sync::Arc;

use vigil_risk::tokens::TokenLists;

use crate::burst::Candidate;
use crate::types::ChainId;

/// Candidates kept for later ticks.
const MAX_PENDING_CANDIDATES: usize = 1_024;
/// Windows kept per token. A drain that keeps growing is looked at again each time it
/// doubles, so a handful covers a real one.
const MAX_PENDING_PER_TOKEN: usize = 8;

/// A token on the reviewed list outranks any other, then more distinct holders wins. The
/// first part cannot be faked: a listed token only emits `Transfer` for value that moved.
/// The second can, at the price of one log per holder.
type Rank = (bool, usize);

/// Candidates are cheap for anyone to create, so they are ranked: the strongest are read
/// first, and when the queue or a token's share is full the weakest makes room, which is the
/// newcomer itself unless it outranks a queued one. Equal ranks keep their arrival order, so
/// a flood of equals cannot displace what is already waiting.
#[derive(Debug)]
pub(crate) struct CandidateQueue {
    chain_id: ChainId,
    tokens: Arc<TokenLists>,
    entries: VecDeque<(Rank, Candidate)>,
}

impl CandidateQueue {
    pub(crate) fn new(chain_id: ChainId, tokens: Arc<TokenLists>) -> Self {
        Self {
            chain_id,
            tokens,
            entries: VecDeque::new(),
        }
    }

    /// Returns false when the candidate was already queued or ranks too low to get in.
    pub(crate) fn push(&mut self, candidate: Candidate) -> bool {
        let listed = self.tokens.get(self.chain_id, candidate.token).is_some();
        let rank = (listed, candidate.holders);
        let same_window = self.entries.iter().position(|(_, queued)| {
            queued.token == candidate.token && queued.block_number == candidate.block_number
        });
        let share = self
            .entries
            .iter()
            .filter(|(_, queued)| queued.token == candidate.token)
            .count();
        // The entries are sorted, so the last match is the weakest and newest one.
        let victim = if same_window.is_some() {
            same_window
        } else if share >= MAX_PENDING_PER_TOKEN {
            self.entries
                .iter()
                .rposition(|(_, queued)| queued.token == candidate.token)
        } else if self.entries.len() >= MAX_PENDING_CANDIDATES {
            self.entries.len().checked_sub(1)
        } else {
            None
        };
        if let Some(victim) = victim {
            if self
                .entries
                .get(victim)
                .is_some_and(|(held, _)| *held >= rank)
            {
                return false;
            }
            self.entries.remove(victim);
        }
        let at = self.entries.partition_point(|(held, _)| *held >= rank);
        self.entries.insert(at, (rank, candidate));
        true
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = &Candidate> {
        self.entries.iter().map(|(_, candidate)| candidate)
    }

    /// Removes the first `count` candidates, which were answered.
    pub(crate) fn remove_front(&mut self, count: usize) {
        self.entries.drain(..count.min(self.entries.len()));
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.len()
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::{Address, address};

    use super::*;

    const FULL: u32 = 1_024;

    fn token(n: u32) -> Address {
        let mut bytes = [0u8; 20];
        bytes[16..].copy_from_slice(&n.to_be_bytes());
        Address::from(bytes)
    }

    fn candidate(n: u32, block_number: u64) -> Candidate {
        Candidate {
            token: token(n),
            block_number,
            holders: SPAM,
        }
    }

    const SPAM: usize = 7;
    const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

    fn queue() -> CandidateQueue {
        CandidateQueue::new(1, Arc::new(TokenLists::embedded().unwrap()))
    }

    fn listed(block_number: u64, holders: usize) -> Candidate {
        Candidate {
            token: USDC,
            block_number,
            holders,
        }
    }

    fn flooded() -> CandidateQueue {
        let mut queue = queue();
        for n in 1..=FULL {
            assert!(queue.push(candidate(n, 200)));
        }
        queue
    }

    fn holds(queue: &CandidateQueue, wanted: Candidate) -> bool {
        queue.iter().any(|c| *c == wanted)
    }

    #[test]
    fn a_listed_token_gets_into_a_queue_full_of_spam_and_is_read_first() {
        let mut queue = flooded();
        let real = listed(300, SPAM);
        assert!(queue.push(real));
        assert_eq!(queue.len(), MAX_PENDING_CANDIDATES);
        assert_eq!(queue.iter().next(), Some(&real));
        assert!(!holds(&queue, candidate(FULL, 200)), "newest spam leaves");
        assert!(holds(&queue, candidate(1, 200)));
    }

    #[test]
    fn a_wider_drain_gets_into_a_queue_full_of_minimal_spam() {
        let mut queue = flooded();
        let real = Candidate {
            holders: 40,
            ..candidate(5_000, 300)
        };
        assert!(queue.push(real));
        assert_eq!(queue.iter().next(), Some(&real));
    }

    #[test]
    fn spam_cannot_push_out_a_listed_token_however_many_holders_it_fakes() {
        let mut queue = queue();
        let real = listed(100, SPAM);
        assert!(queue.push(real));
        for n in 1..FULL * 3 {
            queue.push(Candidate {
                holders: 10_000,
                ..candidate(n, 200)
            });
        }
        assert_eq!(queue.len(), MAX_PENDING_CANDIDATES);
        assert!(holds(&queue, real));
        assert_eq!(queue.iter().next(), Some(&real));
    }

    #[test]
    fn a_stronger_window_takes_the_place_of_the_weakest_in_a_tokens_full_share() {
        let mut queue = queue();
        for block in 0..MAX_PENDING_PER_TOKEN as u64 {
            assert!(queue.push(listed(block, SPAM)));
        }
        assert!(!queue.push(listed(50, SPAM)));
        assert!(queue.push(listed(60, 80)));
        assert_eq!(queue.len(), MAX_PENDING_PER_TOKEN);
        assert_eq!(queue.iter().next(), Some(&listed(60, 80)));
        assert!(!holds(
            &queue,
            listed(MAX_PENDING_PER_TOKEN as u64 - 1, SPAM)
        ));
    }

    #[test]
    fn a_window_queued_again_with_more_holders_is_kept_once_at_its_new_rank() {
        let mut queue = queue();
        queue.push(candidate(1, 10));
        queue.push(candidate(2, 10));
        let grown = Candidate {
            holders: 20,
            ..candidate(2, 10)
        };
        assert!(queue.push(grown));
        assert_eq!(queue.len(), 2);
        assert_eq!(queue.iter().next(), Some(&grown));
    }

    #[test]
    fn a_flood_of_spam_tokens_does_not_push_out_an_earlier_candidate() {
        let mut queue = queue();
        let real = candidate(1, 100);
        assert!(queue.push(real));
        for n in 2..(FULL * 2) {
            queue.push(candidate(n, 200));
        }
        assert_eq!(queue.len(), MAX_PENDING_CANDIDATES);
        assert_eq!(MAX_PENDING_CANDIDATES, FULL as usize);
        assert_eq!(queue.iter().next(), Some(&real));
    }

    #[test]
    fn newer_windows_on_a_token_keep_the_unread_older_one() {
        let mut queue = queue();
        for block in 100..200 {
            queue.push(candidate(1, block));
        }
        let kept: Vec<u64> = queue.iter().map(|c| c.block_number).collect();
        assert_eq!(
            kept,
            (100..100 + MAX_PENDING_PER_TOKEN as u64).collect::<Vec<_>>()
        );
    }

    #[test]
    fn one_token_cannot_fill_the_queue_for_others() {
        let mut queue = queue();
        for block in 0..100 {
            queue.push(candidate(1, block));
        }
        assert!(queue.push(candidate(2, 5)));
    }

    #[test]
    fn the_same_window_is_queued_once_and_order_is_arrival_order() {
        let mut queue = queue();
        assert!(queue.push(candidate(2, 10)));
        assert!(queue.push(candidate(1, 11)));
        assert!(!queue.push(candidate(2, 10)));
        let order: Vec<Address> = queue.iter().map(|c| c.token).collect();
        assert_eq!(order, vec![token(2), token(1)]);
    }

    #[test]
    fn answered_candidates_leave_from_the_front_and_free_room() {
        let mut queue = queue();
        for n in 0..FULL {
            queue.push(candidate(n, 1));
        }
        assert!(!queue.push(candidate(5_000, 1)));
        queue.remove_front(16);
        assert!(queue.push(candidate(5_000, 1)));
        queue.remove_front(usize::MAX);
        assert_eq!(queue.len(), 0);
    }
}
