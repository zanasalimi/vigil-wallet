#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "shared test helpers: each test binary uses a subset and asserts by panicking"
)]

use alloy_primitives::{Address, U256, address, hex, keccak256};
use alloy_rlp::Header;
use vigil_core::decode::{DecodeContext, Summary};

pub const VITALIK: Address = address!("d8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
pub const ROUTER: Address = address!("7a250d5630B4cF539739dF2C5dAcb4c659F2488D");
pub const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
pub const WETH: Address = address!("C02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
pub const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
pub const MULTICALL3: Address = address!("cA11bde05977b3631167028862bE2a173976CA11");

/// One day before the 2030-01-01 expiries the decode fixtures carry, so those stay near.
pub const NOW: u64 = 1_893_369_600;

pub fn ctx(chain_id: u64) -> DecodeContext<'static> {
    DecodeContext {
        chain_id,
        now: NOW,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &[],
    }
}

fn data_path(name: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/data/decode")
        .join(name)
}

pub fn hex_fixture(name: &str) -> Vec<u8> {
    let text = std::fs::read_to_string(data_path(name)).unwrap();
    hex::decode(text.trim()).unwrap()
}

pub fn json_fixture(name: &str) -> String {
    std::fs::read_to_string(data_path(name)).unwrap()
}

pub fn selector(signature: &str) -> [u8; 4] {
    keccak256(signature)[..4].try_into().unwrap()
}

pub fn word_addr(a: Address) -> Vec<u8> {
    let mut w = vec![0u8; 12];
    w.extend_from_slice(a.as_slice());
    w
}

pub trait AsU256 {
    fn into_u256(self) -> U256;
}

impl AsU256 for U256 {
    fn into_u256(self) -> U256 {
        self
    }
}

impl AsU256 for u64 {
    fn into_u256(self) -> U256 {
        U256::from(self)
    }
}

impl AsU256 for usize {
    fn into_u256(self) -> U256 {
        U256::from(self)
    }
}

pub fn word_u(v: impl AsU256) -> Vec<u8> {
    v.into_u256().to_be_bytes::<32>().to_vec()
}

pub fn call(sel: [u8; 4], words: &[Vec<u8>]) -> Vec<u8> {
    let mut out = sel.to_vec();
    for w in words {
        out.extend_from_slice(w);
    }
    out
}

/// ABI encoding of `bytes`: length word then data padded to 32 bytes.
pub fn abi_bytes(data: &[u8]) -> Vec<u8> {
    let mut out = word_u(U256::from(data.len()));
    out.extend_from_slice(data);
    out.resize(32 + data.len().div_ceil(32) * 32, 0);
    out
}

/// ABI encoding of `bytes[]` as the tail of an argument (count, offsets, items).
pub fn abi_bytes_array(items: &[Vec<u8>]) -> Vec<u8> {
    let mut out = word_u(U256::from(items.len()));
    let encoded: Vec<Vec<u8>> = items.iter().map(|i| abi_bytes(i)).collect();
    let mut offset = items.len() * 32;
    for e in &encoded {
        out.extend(word_u(U256::from(offset)));
        offset += e.len();
    }
    for e in encoded {
        out.extend(e);
    }
    out
}

/// `multicall(bytes[])`
pub fn uniswap_multicall(items: &[Vec<u8>]) -> Vec<u8> {
    let mut out = call(selector("multicall(bytes[])"), &[word_u(32u64)]);
    out.extend(abi_bytes_array(items));
    out
}

pub fn transfer_data(to: Address, amount: u64) -> Vec<u8> {
    call(
        selector("transfer(address,uint256)"),
        &[word_addr(to), word_u(amount)],
    )
}

pub fn rlp_bytes(b: &[u8]) -> Vec<u8> {
    alloy_rlp::encode(b)
}

pub fn rlp_u(v: impl AsU256) -> Vec<u8> {
    let be = v.into_u256().to_be_bytes::<32>();
    let start = be.iter().position(|b| *b != 0).unwrap_or(32);
    rlp_bytes(&be[start..])
}

pub fn rlp_list(items: &[Vec<u8>]) -> Vec<u8> {
    let payload: Vec<u8> = items.concat();
    let mut out = Vec::new();
    Header {
        list: true,
        payload_length: payload.len(),
    }
    .encode(&mut out);
    out.extend(payload);
    out
}

pub fn texts(s: &Summary) -> String {
    s.items
        .iter()
        .map(|i| i.text.as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

/// An unsigned EIP-1559 transaction.
pub fn eip1559_tx(
    chain_id: u64,
    to: Option<Address>,
    value: impl AsU256,
    data: &[u8],
    gas_limit: u64,
    max_fee: impl AsU256,
) -> Vec<u8> {
    let body = rlp_list(&[
        rlp_u(chain_id),
        rlp_u(7u64),
        rlp_u(1_000_000_000u64),
        rlp_u(max_fee),
        rlp_u(gas_limit),
        rlp_bytes(to.as_ref().map_or(&[][..], |a| a.as_slice())),
        rlp_u(value),
        rlp_bytes(data),
        rlp_list(&[]),
    ]);
    [&[0x02u8][..], &body].concat()
}
