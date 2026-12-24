use alloy_primitives::{Address, B256, Bytes, U256};
use alloy_sol_types::{Panic, Revert, SolError};

/// Result of simulating one transaction against state at `block_number`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Simulation {
    /// Block whose state and environment were used; a verdict is only valid for this block.
    pub block_number: u64,
    pub status: Status,
    pub gas_used: u64,
    /// Native fee charged to the sender at the price its own fee fields give, already included in
    /// `native_changes`.
    pub fee: U256,
    /// Every account whose native balance changed, sorted by address.
    pub native_changes: Vec<NativeChange>,
    /// Token movements derived from Transfer logs, aggregated per holder. Empty unless the
    /// transaction succeeded.
    pub token_flows: Vec<TokenFlow>,
    /// The sender's balance before and after for each token it sent or received.
    pub sender_balances: Vec<SenderBalanceCheck>,
    /// Approval and ApprovalForAll logs, in emission order.
    pub approvals: Vec<Approval>,
    /// Environment opcodes executed, by the contract whose code executed them.
    pub env_reads: Vec<EnvRead>,
    /// EIP-1967 implementation slot of every contract the transaction loaded, where non-zero.
    pub proxies: Vec<ProxyImplementation>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Status {
    Success,
    Reverted(RevertReason),
    Halted(Halt),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RevertReason {
    Empty,
    /// `Error(string)`. The text comes from the contract and is untrusted.
    Error(String),
    /// `Panic(uint256)`.
    Panic(U256),
    /// Any other revert data, verbatim.
    Custom(Bytes),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Halt {
    OutOfGas,
    /// The simulator's memory cap was reached.
    MemoryLimit,
    /// The simulator's instruction budget was exhausted.
    StepBudget,
    /// Any other exceptional halt: invalid opcode, stack error, bad jump and so on.
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NativeChange {
    pub account: Address,
    pub before: U256,
    pub after: U256,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum TokenStandard {
    Erc20,
    Erc721,
    Erc1155,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TokenFlow {
    pub token: Address,
    pub standard: TokenStandard,
    /// Token ID for ERC-721 and ERC-1155.
    pub id: Option<U256>,
    pub holder: Address,
    pub received: U256,
    pub sent: U256,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SenderBalanceCheck {
    pub token: Address,
    pub standard: TokenStandard,
    /// Token ID for ERC-1155. ERC-721 is checked by count, so it has none.
    pub id: Option<U256>,
    pub before: Option<U256>,
    pub after: Option<U256>,
    pub verdict: BalanceVerdict,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BalanceVerdict {
    /// The balance moved exactly as the logs say.
    Consistent,
    /// The balance moved differently from the logs: fee on transfer, rebasing or a lying token.
    Mismatch,
    /// `balanceOf` could not be read, or the check budget ran out.
    Unverifiable,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Approval {
    Erc20 {
        token: Address,
        owner: Address,
        spender: Address,
        amount: U256,
    },
    Erc721 {
        token: Address,
        owner: Address,
        approved: Address,
        token_id: U256,
    },
    ForAll {
        token: Address,
        owner: Address,
        operator: Address,
        approved: bool,
    },
    /// An allowance held by Permit2 for `token`, not by the token contract itself.
    Permit2 {
        token: Address,
        owner: Address,
        spender: Address,
        amount: U256,
    },
}

/// Opcodes whose result differs between simulation and inclusion, which a contract can use
/// to behave well in a simulator and drain at inclusion.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum EnvOpcode {
    Timestamp,
    Number,
    Coinbase,
    Prevrandao,
    GasLimit,
    Origin,
    /// The price per gas the transaction pays, which the chain sets from the real tip.
    GasPrice,
    BaseFee,
    BlobBaseFee,
    /// A block hash other than the one in the simulation's recorded window can differ.
    BlockHash,
    /// `GAS` used as `gasleft()`. The gas a call forwards is read the same way and is not
    /// reported.
    GasLeft,
}

impl EnvOpcode {
    pub(crate) fn from_opcode(opcode: u8) -> Option<Self> {
        use revm::bytecode::opcode;
        match opcode {
            opcode::TIMESTAMP => Some(Self::Timestamp),
            opcode::NUMBER => Some(Self::Number),
            opcode::COINBASE => Some(Self::Coinbase),
            opcode::DIFFICULTY => Some(Self::Prevrandao),
            opcode::GASLIMIT => Some(Self::GasLimit),
            opcode::ORIGIN => Some(Self::Origin),
            opcode::GASPRICE => Some(Self::GasPrice),
            opcode::BASEFEE => Some(Self::BaseFee),
            opcode::BLOBBASEFEE => Some(Self::BlobBaseFee),
            opcode::BLOCKHASH => Some(Self::BlockHash),
            opcode::GAS => Some(Self::GasLeft),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct EnvRead {
    pub opcode: EnvOpcode,
    /// Address of the code that executed the opcode, which differs from the storage context
    /// under DELEGATECALL.
    pub contract: Address,
    /// The code ran in a call that, or whose callees, moved native value or emitted a token
    /// event. Order does not matter: a contract can read the clock first and pay afterwards,
    /// or branch on it and pay on the other branch.
    pub value_path: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProxyImplementation {
    pub proxy: Address,
    /// Raw slot word, compared as-is when re-checked before submission.
    pub implementation: B256,
}

pub(crate) fn decode_revert(output: &[u8]) -> RevertReason {
    if output.is_empty() {
        return RevertReason::Empty;
    }
    if let Ok(revert) = Revert::abi_decode(output) {
        return RevertReason::Error(revert.reason);
    }
    if let Ok(panic) = Panic::abi_decode(output) {
        return RevertReason::Panic(panic.code);
    }
    RevertReason::Custom(Bytes::copy_from_slice(output))
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloy_primitives::hex;

    #[test]
    fn decodes_error_string() {
        let data = Revert::from("no").abi_encode();
        assert_eq!(decode_revert(&data), RevertReason::Error("no".to_owned()));
    }

    #[test]
    fn decodes_panic_code() {
        let data = Panic {
            code: U256::from(0x11),
        }
        .abi_encode();
        assert_eq!(decode_revert(&data), RevertReason::Panic(U256::from(0x11)));
    }

    #[test]
    fn keeps_custom_errors_verbatim() {
        let data = hex!("deadbeef0000");
        assert_eq!(
            decode_revert(&data),
            RevertReason::Custom(Bytes::copy_from_slice(&data))
        );
    }

    #[test]
    fn truncated_error_string_is_custom() {
        let data = &Revert::from("no").abi_encode()[..40];
        assert_eq!(
            decode_revert(data),
            RevertReason::Custom(Bytes::copy_from_slice(data))
        );
    }

    #[test]
    fn empty_revert() {
        assert_eq!(decode_revert(&[]), RevertReason::Empty);
    }
}
