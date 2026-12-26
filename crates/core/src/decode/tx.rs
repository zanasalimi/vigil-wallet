use alloy_primitives::{Address, B256, U256};

use super::calldata::{decode_calldata, describe_call, list_calls, spenders_of};
use super::rlp::{self, Node};
use super::summary::{ReasonCode, Refusal, Severity, Summary, SummaryKind};
use super::{DecodeContext, MAX_INPUT_BYTES, authorization};

const TYPE_ACCESS_LIST: u8 = 0x01;
const TYPE_DYNAMIC_FEE: u8 = 0x02;
const TYPE_SET_CODE: u8 = 0x04;

/// Decodes an unsigned transaction: the EIP-155 legacy encoding or an EIP-2718 envelope of
/// type 1, 2 or 4. The summary is built from these exact bytes.
pub fn decode_transaction(ctx: &DecodeContext<'_>, raw: &[u8]) -> Result<Summary, Refusal> {
    let tx = parse(raw)?;
    if tx.chain_id != ctx.chain_id {
        return Err(Refusal::new(ReasonCode::ChainIdMismatch));
    }
    let mut summary = Summary::new(SummaryKind::Transaction);
    summary.info(format!("Network: {}", network_name(tx.chain_id)));
    describe_body(ctx, &tx, &mut summary)?;
    Ok(summary)
}

/// A supported chain by name; any other by its number.
fn network_name(chain_id: u64) -> String {
    crate::policy::chain::lookup(chain_id)
        .map_or_else(|| format!("chain {chain_id}"), |c| c.name.to_owned())
}

/// The fields of an unsigned transaction that the signing policy judges, owned so they can
/// outlive the request bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransactionFields {
    pub chain_id: u64,
    pub nonce: u64,
    pub gas_limit: u64,
    /// `gasPrice` for legacy transactions, `maxFeePerGas` otherwise.
    pub max_fee_per_gas: U256,
    /// `None` for legacy and access-list transactions, which have a single gas price.
    pub max_priority_fee_per_gas: Option<U256>,
    /// `None` for contract creation.
    pub to: Option<Address>,
    pub value: U256,
    pub data: Vec<u8>,
    /// Addresses and storage keys the transaction pre-warms; empty for a legacy transaction.
    pub access_list: Vec<(Address, Vec<B256>)>,
    /// Type 4: it delegates the sender's code, which a plain execution would not reflect.
    pub has_authorizations: bool,
}

/// Reads the fields of an unsigned transaction from the same bytes [`decode_transaction`]
/// describes.
pub fn transaction_fields(raw: &[u8]) -> Result<TransactionFields, Refusal> {
    let tx = parse(raw)?;
    Ok(TransactionFields {
        chain_id: tx.chain_id,
        nonce: tx.nonce,
        gas_limit: tx.gas_limit,
        max_fee_per_gas: tx.max_fee_per_gas,
        max_priority_fee_per_gas: tx.max_priority_fee_per_gas,
        to: tx.to,
        value: tx.value,
        data: tx.data.to_vec(),
        access_list: tx.access_list,
        has_authorizations: raw.first() == Some(&TYPE_SET_CODE),
    })
}

fn parse(raw: &[u8]) -> Result<Tx<'_>, Refusal> {
    if raw.len() > MAX_INPUT_BYTES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    let first = *raw.first().ok_or_else(Refusal::malformed)?;
    match first {
        0xc0..=0xff => legacy(raw),
        TYPE_ACCESS_LIST | TYPE_DYNAMIC_FEE | TYPE_SET_CODE => {
            typed(first, raw.get(1..).unwrap_or_default())
        }
        _ => Err(Refusal::new(ReasonCode::UnsupportedTransactionType)),
    }
}

struct Tx<'a> {
    chain_id: u64,
    nonce: u64,
    gas_limit: u64,
    /// Highest price per gas the sender pays: `gasPrice` or `maxFeePerGas`.
    max_fee_per_gas: U256,
    max_priority_fee_per_gas: Option<U256>,
    to: Option<Address>,
    value: U256,
    data: &'a [u8],
    access_list: Vec<(Address, Vec<B256>)>,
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
                max_priority_fee_per_gas: None,
                gas_limit: at(2)?.u64()?,
                to: at(3)?.optional_address()?,
                value: at(4)?.uint()?,
                data: at(5)?.bytes()?,
                access_list: Vec::new(),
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
    let access_list = read_access_list(at(access_list)?)?;
    let authorizations = if kind == TYPE_SET_CODE {
        at(9)?.list()?
    } else {
        Vec::new()
    };
    let to = at(to)?.optional_address()?;
    if kind == TYPE_SET_CODE && to.is_none() {
        return Err(Refusal::malformed());
    }
    let max_priority_fee_per_gas = if kind == TYPE_ACCESS_LIST {
        None
    } else {
        Some(at(2)?.uint()?)
    };
    Ok(Tx {
        chain_id: at(0)?.u64()?,
        nonce: at(1)?.u64()?,
        max_fee_per_gas: at(fee)?.uint()?,
        max_priority_fee_per_gas,
        gas_limit: at(gas)?.u64()?,
        to,
        value: at(value)?.uint()?,
        data: at(data)?.bytes()?,
        access_list,
        authorizations,
    })
}

fn read_access_list(node: Node<'_>) -> Result<Vec<(Address, Vec<B256>)>, Refusal> {
    let mut entries = Vec::new();
    for entry in node.list()? {
        let parts = entry.list()?;
        let [address, keys] = parts[..] else {
            return Err(Refusal::malformed());
        };
        let mut slots = Vec::new();
        for key in keys.list()? {
            let bytes = key.bytes()?;
            if bytes.len() != 32 {
                return Err(Refusal::malformed());
            }
            slots.push(B256::from_slice(bytes));
        }
        entries.push((address.address()?, slots));
    }
    Ok(entries)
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
        Some(to) => describe_call_to(ctx, to, tx.value, tx.data, out),
    }
    let max_fee = tx
        .max_fee_per_gas
        .checked_mul(U256::from(tx.gas_limit))
        .ok_or_else(Refusal::malformed)?;
    out.info(format!(
        "Network fee: at most {} (gas limit {} at up to {} per gas); transaction number {}",
        super::native_amount(ctx.chain_id, max_fee),
        tx.gas_limit,
        super::gwei(tx.max_fee_per_gas),
        tx.nonce
    ));
    Ok(())
}

/// What a call to `to` with `value` and `data` does, described the way a transaction's
/// body is. Used for calls a Safe makes, which have no fee or nonce of their own.
#[must_use]
pub fn decode_call(ctx: &DecodeContext<'_>, to: Address, value: U256, data: &[u8]) -> Summary {
    let mut out = Summary::new(SummaryKind::Transaction);
    describe_call_to(ctx, to, value, data, &mut out);
    out
}

fn describe_call_to(
    ctx: &DecodeContext<'_>,
    to: Address,
    value: U256,
    data: &[u8],
    out: &mut Summary,
) {
    if !value.is_zero() {
        out.info(format!(
            "Sends {} to {to}",
            super::native_amount(ctx.chain_id, value)
        ));
    }
    let call = decode_calldata(data);
    if value.is_zero() && data.is_empty() {
        out.info(format!("Sends nothing to {to}"));
    } else if !data.is_empty() {
        describe_call(ctx, &call, Some(to), out);
        list_calls(&call, Some(to), 0, &mut out.calls);
        spenders_of(&call, &mut out.spenders);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // EIP-1559, chain 1, nonce 2, 21000 gas, 1 ETH to 0x...0b0b, empty data.
    const DYNAMIC_FEE: &str = "02f00102843b9aca00850bdfd63e00825208940000000000000000000000000000000000000b0b880de0b6b3a764000080c0";

    fn unhex(text: &str) -> Vec<u8> {
        let text: String = text.split_whitespace().collect();
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn reads_the_fields_a_server_executes() {
        let tx = transaction_fields(&unhex(DYNAMIC_FEE)).unwrap();
        assert_eq!(tx.chain_id, 1);
        assert_eq!(tx.nonce, 2);
        assert_eq!(tx.gas_limit, 21_000);
        assert_eq!(tx.value, U256::from(1_000_000_000_000_000_000_u64));
        assert_eq!(
            tx.to,
            Some(alloy_primitives::address!(
                "0000000000000000000000000000000000000b0b"
            ))
        );
        assert!(tx.data.is_empty());
        assert!(!tx.has_authorizations);
    }

    fn rlp_list(items: &[Vec<u8>]) -> Vec<u8> {
        let payload = items.concat();
        let mut out = Vec::new();
        if payload.len() < 56 {
            out.push(0xc0 + u8::try_from(payload.len()).unwrap());
        } else {
            // Long form with a one-byte length, which is all these fixtures need.
            out.extend([0xf8, u8::try_from(payload.len()).unwrap()]);
        }
        out.extend(payload);
        out
    }

    fn rlp_bytes(bytes: &[u8]) -> Vec<u8> {
        let mut out = vec![0x80 + u8::try_from(bytes.len()).unwrap()];
        out.extend(bytes);
        out
    }

    #[test]
    fn reads_the_access_list() {
        let target = alloy_primitives::address!("0000000000000000000000000000000000000b0b");
        let key = B256::repeat_byte(0x11);
        let entry = rlp_list(&[
            rlp_bytes(target.as_slice()),
            rlp_list(&[rlp_bytes(key.as_slice())]),
        ]);
        let body = rlp_list(&[
            vec![0x01],
            vec![0x02],
            vec![0x01],
            vec![0x05],
            vec![0x82, 0x52, 0x08],
            rlp_bytes(target.as_slice()),
            vec![0x01],
            vec![0x80],
            rlp_list(&[entry]),
        ]);
        let mut raw = vec![0x02];
        raw.extend(body);
        let tx = transaction_fields(&raw).unwrap();
        assert_eq!(tx.access_list, vec![(target, vec![key])]);
        assert!(
            transaction_fields(&unhex(DYNAMIC_FEE))
                .unwrap()
                .access_list
                .is_empty()
        );
    }

    #[test]
    fn refuses_what_decode_transaction_refuses() {
        assert!(transaction_fields(&[]).is_err());
        assert!(transaction_fields(&[0x03, 0xc0]).is_err());
        assert!(transaction_fields(&vec![0x02; MAX_INPUT_BYTES + 1]).is_err());
    }
}
