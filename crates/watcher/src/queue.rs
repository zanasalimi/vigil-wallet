//! Candidates waiting to be read, in the order they arrived.

use std::collections::VecDeque;

use crate::burst::Candidate;

/// Candidates kept for later ticks.
const MAX_PENDING_CANDIDATES: usize = 1_024;
/// Windows kept per token. A drain that keeps growing is looked at again each time it
/// doubles, so a handful covers a real one.
const MAX_PENDING_PER_TOKEN: usize = 8;

/// Candidates are cheap for anyone to create, so the queue never lets a later one displace an
/// earlier one. Each window is kept as its own entry (a newer window does not replace an
/// unread older one), and when the queue or a token's share is full the incoming candidate is
/// the one dropped. A flood of spam tokens or of fresh windows on one token can then only
/// fill the queue behind what is already waiting, and the front is read in arrival order.
#[derive(Debug, Default)]
pub(crate) struct CandidateQueue {
    entries: VecDeque<Candidate>,
}

impl CandidateQueue {
    /// Returns false when the candidate was already queued or was dropped for lack of room.
    pub(crate) fn push(&mut self, candidate: Candidate) -> bool {
        if self.entries.len() >= MAX_PENDING_CANDIDATES || self.entries.contains(&candidate) {
            return false;
        }
        let same_token = self
            .entries
            .iter()
            .filter(|queued| queued.token == candidate.token)
            .count();
        if same_token >= MAX_PENDING_PER_TOKEN {
            return false;
        }
        self.entries.push_back(candidate);
        true
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = &Candidate> {
        self.entries.iter()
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
    use alloy_primitives::Address;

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
        }
    }

    #[test]
    fn a_flood_of_spam_tokens_does_not_push_out_an_earlier_candidate() {
        let mut queue = CandidateQueue::default();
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
        let mut queue = CandidateQueue::default();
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
        let mut queue = CandidateQueue::default();
        for block in 0..100 {
            queue.push(candidate(1, block));
        }
        assert!(queue.push(candidate(2, 5)));
    }

    #[test]
    fn the_same_window_is_queued_once_and_order_is_arrival_order() {
        let mut queue = CandidateQueue::default();
        assert!(queue.push(candidate(2, 10)));
        assert!(queue.push(candidate(1, 11)));
        assert!(!queue.push(candidate(2, 10)));
        let order: Vec<Address> = queue.iter().map(|c| c.token).collect();
        assert_eq!(order, vec![token(2), token(1)]);
    }

    #[test]
    fn answered_candidates_leave_from_the_front_and_free_room() {
        let mut queue = CandidateQueue::default();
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
