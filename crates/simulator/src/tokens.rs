use std::collections::BTreeMap;

use alloy_primitives::{Address, Bytes, Log, U256};
use alloy_sol_types::{SolCall, SolEvent};

use crate::outcome::{Approval, BalanceVerdict, TokenFlow, TokenStandard};
use crate::simulate::SimulationError;

// ERC-20 and ERC-721 share event signatures and differ only in which fields are indexed,
// so each standard gets its own module and logs are told apart by topic count.
mod erc20 {
    alloy_sol_types::sol! {
        event Transfer(address indexed from, address indexed to, uint256 value);
        event Approval(address indexed owner, address indexed spender, uint256 value);
        function balanceOf(address owner) external view returns (uint256);
    }
}

mod erc721 {
    alloy_sol_types::sol! {
        event Transfer(address indexed from, address indexed to, uint256 indexed token_id);
        event Approval(address indexed owner, address indexed approved, uint256 indexed token_id);
        event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    }
}

mod erc1155 {
    alloy_sol_types::sol! {
        event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value);
        event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values);
        function balanceOf(address owner, uint256 id) external view returns (uint256);
    }
}

// Permit2 keeps its own allowances per token and spender, and only the canonical deployment's
// events say anything about them: the same event from any other contract is ignored.
mod permit2 {
    alloy_sol_types::sol! {
        event Approval(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration);
    }
}

const PERMIT2: Address = alloy_primitives::address!("000000000022D473030F116dDEE9F6B43aC78BA3");

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct TokenEffects {
    pub(crate) flows: Vec<TokenFlow>,
    pub(crate) approvals: Vec<Approval>,
}

type FlowKey = (Address, TokenStandard, Option<U256>, Address);

#[derive(Default)]
struct Ledger(BTreeMap<FlowKey, (U256, U256)>);

impl Ledger {
    fn record(
        &mut self,
        token: Address,
        standard: TokenStandard,
        id: Option<U256>,
        from: Address,
        to: Address,
        amount: U256,
    ) -> Result<(), SimulationError> {
        let sender = self.0.entry((token, standard, id, from)).or_default();
        sender.1 = sender
            .1
            .checked_add(amount)
            .ok_or(SimulationError::AmountOverflow)?;
        let receiver = self.0.entry((token, standard, id, to)).or_default();
        receiver.0 = receiver
            .0
            .checked_add(amount)
            .ok_or(SimulationError::AmountOverflow)?;
        Ok(())
    }

    fn into_flows(self) -> Vec<TokenFlow> {
        self.0
            .into_iter()
            .map(
                |((token, standard, id, holder), (received, sent))| TokenFlow {
                    token,
                    standard,
                    id,
                    holder,
                    received,
                    sent,
                },
            )
            .collect()
    }
}

/// Reads token movements and approvals from logs. Logs that carry a known signature but do
/// not decode are skipped: they move nothing a wallet or indexer would display.
pub(crate) fn token_effects(logs: &[Log]) -> Result<TokenEffects, SimulationError> {
    let mut ledger = Ledger::default();
    let mut approvals = Vec::new();
    for log in logs {
        let token = log.address;
        let topics = log.topics();
        let data = &log.data.data;
        let Some(signature) = topics.first() else {
            continue;
        };
        let words = || topics.iter().copied();

        match (*signature, topics.len()) {
            (sig, 3) if sig == erc20::Transfer::SIGNATURE_HASH => {
                if let Ok(event) = erc20::Transfer::decode_raw_log(words(), data) {
                    let standard = TokenStandard::Erc20;
                    ledger.record(token, standard, None, event.from, event.to, event.value)?;
                }
            }
            (sig, 4) if sig == erc721::Transfer::SIGNATURE_HASH => {
                if let Ok(event) = erc721::Transfer::decode_raw_log(words(), data) {
                    let (standard, id) = (TokenStandard::Erc721, Some(event.token_id));
                    ledger.record(token, standard, id, event.from, event.to, U256::from(1))?;
                }
            }
            (sig, 4) if sig == erc1155::TransferSingle::SIGNATURE_HASH => {
                if let Ok(event) = erc1155::TransferSingle::decode_raw_log(words(), data) {
                    let (standard, id) = (TokenStandard::Erc1155, Some(event.id));
                    ledger.record(token, standard, id, event.from, event.to, event.value)?;
                }
            }
            (sig, 4) if sig == erc1155::TransferBatch::SIGNATURE_HASH => {
                if let Ok(event) = erc1155::TransferBatch::decode_raw_log(words(), data)
                    && event.ids.len() == event.values.len()
                {
                    for (id, value) in event.ids.iter().zip(&event.values) {
                        let (standard, id) = (TokenStandard::Erc1155, Some(*id));
                        ledger.record(token, standard, id, event.from, event.to, *value)?;
                    }
                }
            }
            (sig, 3) if sig == erc20::Approval::SIGNATURE_HASH => {
                if let Ok(event) = erc20::Approval::decode_raw_log(words(), data) {
                    approvals.push(Approval::Erc20 {
                        token,
                        owner: event.owner,
                        spender: event.spender,
                        amount: event.value,
                    });
                }
            }
            (sig, 4) if sig == erc721::Approval::SIGNATURE_HASH => {
                if let Ok(event) = erc721::Approval::decode_raw_log(words(), data) {
                    approvals.push(Approval::Erc721 {
                        token,
                        owner: event.owner,
                        approved: event.approved,
                        token_id: event.token_id,
                    });
                }
            }
            (sig, 4) if sig == permit2::Approval::SIGNATURE_HASH && token == PERMIT2 => {
                if let Ok(event) = permit2::Approval::decode_raw_log(words(), data) {
                    approvals.push(Approval::Permit2 {
                        token: event.token,
                        owner: event.owner,
                        spender: event.spender,
                        amount: U256::from(event.amount),
                    });
                }
            }
            (sig, 3) if sig == erc721::ApprovalForAll::SIGNATURE_HASH => {
                if let Ok(event) = erc721::ApprovalForAll::decode_raw_log(words(), data) {
                    approvals.push(Approval::ForAll {
                        token,
                        owner: event.owner,
                        operator: event.operator,
                        approved: event.approved,
                    });
                }
            }
            _ => {}
        }
    }
    Ok(TokenEffects {
        flows: ledger.into_flows(),
        approvals,
    })
}

/// What the logs say happened to one of the sender's balances.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct BalanceQuery {
    pub(crate) token: Address,
    pub(crate) standard: TokenStandard,
    pub(crate) id: Option<U256>,
    pub(crate) received: U256,
    pub(crate) sent: U256,
}

impl BalanceQuery {
    pub(crate) fn calldata(&self, owner: Address) -> Bytes {
        match (self.standard, self.id) {
            (TokenStandard::Erc1155, Some(id)) => {
                erc1155::balanceOfCall { owner, id }.abi_encode().into()
            }
            _ => erc20::balanceOfCall { owner }.abi_encode().into(),
        }
    }
}

/// Groups the sender's flows by the balance `balanceOf` reports: per token for ERC-20, per
/// collection for ERC-721 (a count) and per token ID for ERC-1155.
pub(crate) fn sender_queries(
    flows: &[TokenFlow],
    sender: Address,
) -> Result<Vec<BalanceQuery>, SimulationError> {
    let mut totals: BTreeMap<(Address, TokenStandard, Option<U256>), (U256, U256)> =
        BTreeMap::new();
    for flow in flows.iter().filter(|flow| flow.holder == sender) {
        let id = match flow.standard {
            TokenStandard::Erc1155 => flow.id,
            TokenStandard::Erc20 | TokenStandard::Erc721 => None,
        };
        let total = totals.entry((flow.token, flow.standard, id)).or_default();
        total.0 = total
            .0
            .checked_add(flow.received)
            .ok_or(SimulationError::AmountOverflow)?;
        total.1 = total
            .1
            .checked_add(flow.sent)
            .ok_or(SimulationError::AmountOverflow)?;
    }
    Ok(totals
        .into_iter()
        .map(|((token, standard, id), (received, sent))| BalanceQuery {
            token,
            standard,
            id,
            received,
            sent,
        })
        .collect())
}

/// Both `balanceOf` signatures return a single `uint256`.
pub(crate) fn decode_balance(output: &[u8]) -> Option<U256> {
    erc20::balanceOfCall::abi_decode_returns(output).ok()
}

pub(crate) fn verdict(
    before: Option<U256>,
    after: Option<U256>,
    received: U256,
    sent: U256,
) -> BalanceVerdict {
    let (Some(before), Some(after)) = (before, after) else {
        return BalanceVerdict::Unverifiable;
    };
    // Compared as before + received == after + sent so that no subtraction can underflow.
    match (before.checked_add(received), after.checked_add(sent)) {
        (Some(expected), Some(actual)) if expected == actual => BalanceVerdict::Consistent,
        _ => BalanceVerdict::Mismatch,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy_primitives::{LogData, address};

    const TOKEN: Address = address!("0000000000000000000000000000000000007070");
    const ALICE: Address = address!("00000000000000000000000000000000000a11ce");
    const BOB: Address = address!("0000000000000000000000000000000000000b0b");

    fn log(data: LogData) -> Log {
        Log {
            address: TOKEN,
            data,
        }
    }

    fn flow(
        standard: TokenStandard,
        id: Option<U256>,
        holder: Address,
        received: u64,
        sent: u64,
    ) -> TokenFlow {
        TokenFlow {
            token: TOKEN,
            standard,
            id,
            holder,
            received: U256::from(received),
            sent: U256::from(sent),
        }
    }

    #[test]
    fn erc721_transfers_count_one_per_token_id() {
        let logs = [log(erc721::Transfer {
            from: ALICE,
            to: BOB,
            token_id: U256::from(7),
        }
        .encode_log_data())];
        let effects = token_effects(&logs).unwrap();
        let id = Some(U256::from(7));
        assert_eq!(
            effects.flows,
            vec![
                flow(TokenStandard::Erc721, id, BOB, 1, 0),
                flow(TokenStandard::Erc721, id, ALICE, 0, 1)
            ]
        );
    }

    #[test]
    fn erc1155_single_and_batch_transfers_are_split_by_id() {
        let operator = BOB;
        let logs = [
            log(erc1155::TransferSingle {
                operator,
                from: ALICE,
                to: BOB,
                id: U256::from(1),
                value: U256::from(5),
            }
            .encode_log_data()),
            log(erc1155::TransferBatch {
                operator,
                from: ALICE,
                to: BOB,
                ids: vec![U256::from(1), U256::from(2)],
                values: vec![U256::from(3), U256::from(4)],
            }
            .encode_log_data()),
        ];
        let effects = token_effects(&logs).unwrap();
        let one = Some(U256::from(1));
        let two = Some(U256::from(2));
        assert_eq!(
            effects.flows,
            vec![
                flow(TokenStandard::Erc1155, one, BOB, 8, 0),
                flow(TokenStandard::Erc1155, one, ALICE, 0, 8),
                flow(TokenStandard::Erc1155, two, BOB, 4, 0),
                flow(TokenStandard::Erc1155, two, ALICE, 0, 4),
            ]
        );
    }

    #[test]
    fn batch_with_mismatched_arrays_is_ignored() {
        let logs = [log(erc1155::TransferBatch {
            operator: BOB,
            from: ALICE,
            to: BOB,
            ids: vec![U256::from(1), U256::from(2)],
            values: vec![U256::from(3)],
        }
        .encode_log_data())];
        assert_eq!(token_effects(&logs).unwrap(), TokenEffects::default());
    }

    #[test]
    fn transfer_with_unexpected_topic_count_is_ignored() {
        let full = erc20::Transfer {
            from: ALICE,
            to: BOB,
            value: U256::from(1),
        }
        .encode_log_data();
        let data = LogData::new_unchecked(full.topics()[..2].to_vec(), full.data.clone());
        assert_eq!(
            token_effects(&[log(data)]).unwrap(),
            TokenEffects::default()
        );
    }

    #[test]
    fn nft_approvals_are_reported() {
        let logs = [
            log(erc721::Approval {
                owner: ALICE,
                approved: BOB,
                token_id: U256::from(9),
            }
            .encode_log_data()),
            log(erc721::ApprovalForAll {
                owner: ALICE,
                operator: BOB,
                approved: true,
            }
            .encode_log_data()),
        ];
        assert_eq!(
            token_effects(&logs).unwrap().approvals,
            vec![
                Approval::Erc721 {
                    token: TOKEN,
                    owner: ALICE,
                    approved: BOB,
                    token_id: U256::from(9)
                },
                Approval::ForAll {
                    token: TOKEN,
                    owner: ALICE,
                    operator: BOB,
                    approved: true
                },
            ]
        );
    }

    #[test]
    fn permit2_approvals_are_reported_only_from_permit2() {
        let event = permit2::Approval {
            owner: ALICE,
            token: TOKEN,
            spender: BOB,
            amount: Default::default(),
            expiration: Default::default(),
        }
        .encode_log_data();
        let from_permit2 = Log {
            address: PERMIT2,
            data: event.clone(),
        };
        assert_eq!(
            token_effects(&[from_permit2, log(event)])
                .unwrap()
                .approvals,
            vec![Approval::Permit2 {
                token: TOKEN,
                owner: ALICE,
                spender: BOB,
                amount: U256::ZERO
            }]
        );
    }

    #[test]
    fn overflowing_totals_are_an_error() {
        let max = erc20::Transfer {
            from: ALICE,
            to: BOB,
            value: U256::MAX,
        }
        .encode_log_data();
        let logs = [log(max.clone()), log(max)];
        assert!(matches!(
            token_effects(&logs),
            Err(SimulationError::AmountOverflow)
        ));
    }

    #[test]
    fn sender_queries_count_erc721_per_collection_and_erc1155_per_id() {
        let flows = [
            flow(TokenStandard::Erc721, Some(U256::from(1)), ALICE, 0, 1),
            flow(TokenStandard::Erc721, Some(U256::from(2)), ALICE, 0, 1),
            flow(TokenStandard::Erc721, Some(U256::from(2)), BOB, 1, 0),
            flow(TokenStandard::Erc1155, Some(U256::from(3)), ALICE, 2, 0),
        ];
        assert_eq!(
            sender_queries(&flows, ALICE).unwrap(),
            vec![
                BalanceQuery {
                    token: TOKEN,
                    standard: TokenStandard::Erc721,
                    id: None,
                    received: U256::ZERO,
                    sent: U256::from(2),
                },
                BalanceQuery {
                    token: TOKEN,
                    standard: TokenStandard::Erc1155,
                    id: Some(U256::from(3)),
                    received: U256::from(2),
                    sent: U256::ZERO,
                },
            ]
        );
    }

    #[test]
    fn erc1155_balance_query_passes_the_id() {
        let query = BalanceQuery {
            token: TOKEN,
            standard: TokenStandard::Erc1155,
            id: Some(U256::from(3)),
            received: U256::ZERO,
            sent: U256::ZERO,
        };
        let expected: Bytes = erc1155::balanceOfCall {
            owner: ALICE,
            id: U256::from(3),
        }
        .abi_encode()
        .into();
        assert_eq!(query.calldata(ALICE), expected);
    }

    #[test]
    fn verdicts() {
        let n = U256::from;
        assert_eq!(
            verdict(Some(n(10)), Some(n(7)), n(0), n(3)),
            BalanceVerdict::Consistent
        );
        assert_eq!(
            verdict(Some(n(10)), Some(n(6)), n(0), n(3)),
            BalanceVerdict::Mismatch
        );
        assert_eq!(
            verdict(Some(n(10)), Some(n(14)), n(3), n(0)),
            BalanceVerdict::Mismatch
        );
        assert_eq!(
            verdict(None, Some(n(7)), n(0), n(3)),
            BalanceVerdict::Unverifiable
        );
        assert_eq!(
            verdict(Some(U256::MAX), Some(n(0)), n(1), n(0)),
            BalanceVerdict::Mismatch
        );
    }

    #[test]
    fn short_balance_output_is_unreadable() {
        assert_eq!(decode_balance(&[0u8; 31]), None);
        assert_eq!(
            decode_balance(&U256::from(5).to_be_bytes::<32>()),
            Some(U256::from(5))
        );
    }
}
