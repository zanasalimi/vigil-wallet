use alloy_primitives::{Address, U256};

use super::calldata::{decode_calldata, describe_call};
use super::rlp::{self, Node};
use super::summary::{ReasonCode, Refusal, Severity, Summary, SummaryKind};
use super::{DecodeContext, MAX_INPUT_BYTES, authorization};

const TYPE_ACCESS_LIST: u8 = 0x01;
const TYPE_DYNAMIC_FEE: u8 = 0x02;
const TYPE_SET_CODE: u8 = 0x04;

/// Decodes an unsigned transaction: the EIP-155 legacy encoding or an EIP-2718 envelope of
/// type 1, 2 or 4. The summary is built from these exact bytes.
pub fn decode_transaction(ctx: &DecodeContext<'_>, raw: &[u8]) -> Result<Summary, Refusal> {
    if raw.len() > MAX_INPUT_BYTES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    let first = *raw.first().ok_or_else(Refusal::malformed)?;
    let tx = match first {
        0xc0..=0xff => legacy(raw)?,
        TYPE_ACCESS_LIST | TYPE_DYNAMIC_FEE | TYPE_SET_CODE => {
            typed(first, raw.get(1..).unwrap_or_default())?
        }
        _ => return Err(Refusal::new(ReasonCode::UnsupportedTransactionType)),
    };
    if tx.chain_id != ctx.chain_id {
        return Err(Refusal::new(ReasonCode::ChainIdMismatch));
    }
    let mut summary = Summary::new(SummaryKind::Transaction);
    summary.info(format!("Network: chain {}", tx.chain_id));
    describe_body(ctx, &tx, &mut summary)?;
    Ok(summary)
}

struct Tx<'a> {
    chain_id: u64,
    nonce: u64,
    gas_limit: u64,
    /// Highest price per gas the sender pays: `gasPrice` or `maxFeePerGas`.
    max_fee_per_gas: U256,
    to: Option<Address>,
    value: U256,
    data: &'a [u8],
    authorizations: Vec<Node<'a>>,
}

fn legacy(raw: &[u8]) -> Result<Tx<'_>, Refusal> {
    let f = rlp::list(raw)?;
    match f.len() {
        // Without chain id, v, r and s the signature would be valid on every chain.
        6 => Err(Refusal::new(ReasonCode::PreEip155)),
        9 => {
            let at = |i: usize| f.get(i).copied().ok_or_else(Refusal::malformed);
            // EIP-155 signing payload ends with chain_id, 0, 0.
            if !at(7)?.bytes()?.is_empty() || !at(8)?.bytes()?.is_empty() {
                return Err(Refusal::malformed());
            }
            Ok(Tx {
                chain_id: at(6)?.u64()?,
                nonce: at(0)?.u64()?,
                max_fee_per_gas: at(1)?.uint()?,
                gas_limit: at(2)?.u64()?,
                to: at(3)?.optional_address()?,
                value: at(4)?.uint()?,
                data: at(5)?.bytes()?,
                authorizations: Vec::new(),
            })
        }
        _ => Err(Refusal::malformed()),
    }
}

fn typed(kind: u8, body: &[u8]) -> Result<Tx<'_>, Refusal> {
    let f = rlp::list(body)?;
    let at = |i: usize| f.get(i).copied().ok_or_else(Refusal::malformed);
    let (expected, fee, gas, to, value, data, access_list) = match kind {
        TYPE_ACCESS_LIST => (8, 2, 3, 4, 5, 6, 7),
        _ => (if kind == TYPE_SET_CODE { 10 } else { 9 }, 3, 4, 5, 6, 7, 8),
    };
    if f.len() != expected {
        return Err(Refusal::malformed());
    }
    validate_access_list(at(access_list)?)?;
    let authorizations = if kind == TYPE_SET_CODE {
        at(9)?.list()?
    } else {
        Vec::new()
    };
    let to = at(to)?.optional_address()?;
    if kind == TYPE_SET_CODE && to.is_none() {
        return Err(Refusal::malformed());
    }
    if kind != TYPE_ACCESS_LIST {
        // maxPriorityFeePerGas must parse even though only the cap is shown.
        at(2)?.uint()?;
    }
    Ok(Tx {
        chain_id: at(0)?.u64()?,
        nonce: at(1)?.u64()?,
        max_fee_per_gas: at(fee)?.uint()?,
        gas_limit: at(gas)?.u64()?,
        to,
        value: at(value)?.uint()?,
        data: at(data)?.bytes()?,
        authorizations,
    })
}

fn validate_access_list(node: Node<'_>) -> Result<(), Refusal> {
    for entry in node.list()? {
        let parts = entry.list()?;
        let [address, keys] = parts[..] else {
            return Err(Refusal::malformed());
        };
        address.address()?;
        for key in keys.list()? {
            if key.bytes()?.len() != 32 {
                return Err(Refusal::malformed());
            }
        }
    }
    Ok(())
}

fn describe_body(ctx: &DecodeContext<'_>, tx: &Tx<'_>, out: &mut Summary) -> Result<(), Refusal> {
    for auth in &tx.authorizations {
        authorization::describe_node(ctx, *auth, out)?;
    }
    match tx.to {
        None => out.flag(
            Severity::Caution,
            ReasonCode::ContractCreation,
            format!(
                "Deploys a new contract from {} bytes of code",
                tx.data.len()
            ),
        ),
        Some(to) => {
            if !tx.value.is_zero() {
                out.info(format!(
                    "Sends {} wei of the network's native currency to {to}",
                    tx.value
                ));
            }
            let call = decode_calldata(tx.data);
            if tx.value.is_zero() && tx.data.is_empty() {
                out.info(format!("Sends nothing to {to}"));
            } else if !tx.data.is_empty() {
                describe_call(&call, Some(to), out);
            }
        }
    }
    let max_fee = tx
        .max_fee_per_gas
        .checked_mul(U256::from(tx.gas_limit))
        .ok_or_else(Refusal::malformed)?;
    out.info(format!(
        "Network fee: at most {max_fee} wei (gas limit {} at up to {} wei per gas); transaction number {}",
        tx.gas_limit, tx.max_fee_per_gas, tx.nonce
    ));
    Ok(())
}
