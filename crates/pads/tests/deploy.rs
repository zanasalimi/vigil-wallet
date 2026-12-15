#![forbid(unsafe_code)]
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use std::collections::HashSet;
use std::sync::Mutex;

use alloy_primitives::{Address, B256, Bytes, U256, address, hex, keccak256};
use vigil_api::chain::{BoxFuture, Chain, ChainError, ChainLog, LogFilter, PinnedState};
use vigil_core::signing::{address_of, sign_digest};
use vigil_core::vault::{BASE_SEPOLIA, PAD_OWNER, SAFE_SINGLETON, pad_vaults, safe_tx_hash};
use vigil_pads::{PadNode, PadsError, deploy, parse_key};
use zeroize::Zeroizing;

const PROXY_CODE: &str = "608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";
const DELAY_MASTER: Address = address!("d54895B1121A2eE3f37b502F507631FA1331BED6");
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");

const TEST_KEY: [u8; 32] = [7; 32];

fn deployer() -> Address {
    address_of(&TEST_KEY).unwrap()
}

#[derive(Default)]
struct State {
    safes: HashSet<Address>,
    delays: HashSet<Address>,
    handed_over: HashSet<Address>,
    sent: Vec<(Address, Vec<u8>)>,
}

#[derive(Default)]
struct Sim {
    state: Mutex<State>,
    chain_id: u64,
    ignore_handover: bool,
}

impl Sim {
    fn on(chain_id: u64) -> Self {
        Self {
            chain_id,
            ..Self::default()
        }
    }
}

fn word(value: U256) -> Bytes {
    Bytes::from(value.to_be_bytes::<32>().to_vec())
}

fn array(addresses: &[Address]) -> Bytes {
    let mut out = word(U256::from(32)).to_vec();
    out.extend_from_slice(&word(U256::from(addresses.len())));
    for a in addresses {
        out.extend_from_slice(a.into_word().as_slice());
    }
    Bytes::from(out)
}

fn selector(signature: &str) -> [u8; 4] {
    keccak256(signature)[..4].try_into().unwrap()
}

impl Chain for Sim {
    fn head(&self, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async { Ok(10) })
    }
    fn logs(&self, _: u64, _: LogFilter) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }
    fn call(
        &self,
        _: u64,
        to: Address,
        data: Bytes,
        _: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            let state = self.state.lock().unwrap();
            let pads = pad_vaults(BASE_SEPOLIA);
            let selector4: [u8; 4] = data[..4].try_into().unwrap();
            if let Some(pad) = pads
                .iter()
                .find(|p| p.safe == to && state.safes.contains(&to))
            {
                let handed = state.handed_over.contains(&pad.safe);
                if selector4 == selector("getOwners()") {
                    return Ok(array(&[if handed { PAD_OWNER } else { deployer() }]));
                }
                if selector4 == selector("getThreshold()") {
                    return Ok(word(U256::from(1)));
                }
                if selector4 == selector("getModulesPaginated(address,uint256)") {
                    let modules: Vec<Address> = if handed { vec![pad.delay] } else { vec![] };
                    let mut out = word(U256::from(64)).to_vec();
                    out.extend_from_slice(SENTINEL.into_word().as_slice());
                    out.extend_from_slice(&word(U256::from(modules.len())));
                    for m in modules {
                        out.extend_from_slice(m.into_word().as_slice());
                    }
                    return Ok(Bytes::from(out));
                }
            }
            if let Some(pad) = pads
                .iter()
                .find(|p| p.delay == to && state.delays.contains(&to))
                && (selector4 == selector("avatar()") || selector4 == selector("target()"))
            {
                return Ok(Bytes::from(pad.safe.into_word().to_vec()));
            }
            Err(ChainError::Rejected)
        })
    }
    fn code(&self, _: u64, address: Address, _: u64) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            let state = self.state.lock().unwrap();
            Ok(if state.safes.contains(&address) {
                Bytes::from(hex::decode(PROXY_CODE).unwrap())
            } else if state.delays.contains(&address) {
                let mut code = hex!("363d3d373d3d3d363d73").to_vec();
                code.extend_from_slice(DELAY_MASTER.as_slice());
                code.extend_from_slice(&hex!("5af43d82803e903d91602b57fd5bf3"));
                Bytes::from(code)
            } else {
                Bytes::new()
            })
        })
    }
    fn storage(
        &self,
        _: u64,
        _: Address,
        _: B256,
        _: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>> {
        Box::pin(async { Ok(SAFE_SINGLETON.into_word()) })
    }
    fn block_time(&self, _: u64, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }
    fn transaction_sender(
        &self,
        _: u64,
        _: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }
    fn pin(&self, _: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }
}

impl PadNode for Sim {
    async fn chain_id(&self) -> Result<u64, PadsError> {
        Ok(self.chain_id)
    }

    async fn send(&self, to: Address, data: Vec<u8>) -> Result<(), PadsError> {
        let mut state = self.state.lock().unwrap();
        for pad in pad_vaults(BASE_SEPOLIA) {
            if to == pad.steps[0].to && data == pad.steps[0].data {
                state.safes.insert(pad.safe);
            } else if to == pad.steps[1].to && data == pad.steps[1].data {
                state.delays.insert(pad.delay);
            } else if to == pad.safe
                && data.starts_with(&selector(
                    "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
                ))
            {
                // The Safe would reject anything but the deployer's signature over the hash.
                let signature = sign_digest(&TEST_KEY, &safe_tx_hash(&pad.handover).0).unwrap();
                assert!(state.safes.contains(&pad.safe));
                assert!(data.windows(65).any(|w| w == signature));
                if !self.ignore_handover {
                    state.handed_over.insert(pad.safe);
                }
            }
        }
        state.sent.push((to, data));
        Ok(())
    }
}

fn key() -> Zeroizing<[u8; 32]> {
    Zeroizing::new(TEST_KEY)
}

#[tokio::test]
async fn a_fresh_chain_gets_three_transactions_per_pad_and_ends_verified() {
    let sim = Sim::on(BASE_SEPOLIA);

    deploy(&sim, &sim, &key()).await.unwrap();

    let state = sim.state.lock().unwrap();
    assert_eq!(state.sent.len(), 3 * pad_vaults(BASE_SEPOLIA).len());
    assert_eq!(state.handed_over.len(), pad_vaults(BASE_SEPOLIA).len());
}

#[tokio::test]
async fn running_it_again_sends_nothing() {
    let sim = Sim::on(BASE_SEPOLIA);
    deploy(&sim, &sim, &key()).await.unwrap();
    let before = sim.state.lock().unwrap().sent.len();

    deploy(&sim, &sim, &key()).await.unwrap();

    assert_eq!(sim.state.lock().unwrap().sent.len(), before);
}

#[tokio::test]
async fn a_chain_holding_the_first_four_pads_gets_only_the_eight_new_ones() {
    let sim = Sim::on(BASE_SEPOLIA);
    {
        let mut state = sim.state.lock().unwrap();
        for pad in pad_vaults(BASE_SEPOLIA).iter().take(4) {
            state.safes.insert(pad.safe);
            state.delays.insert(pad.delay);
            state.handed_over.insert(pad.safe);
        }
    }

    deploy(&sim, &sim, &key()).await.unwrap();

    let state = sim.state.lock().unwrap();
    assert_eq!(state.sent.len(), 3 * 8);
    let old: HashSet<Address> = pad_vaults(BASE_SEPOLIA)
        .iter()
        .take(4)
        .flat_map(|pad| [pad.safe, pad.delay])
        .collect();
    assert!(state.sent.iter().all(|(to, _)| !old.contains(to)));
    assert_eq!(state.handed_over.len(), pad_vaults(BASE_SEPOLIA).len());
}

#[tokio::test]
async fn another_chain_is_refused_before_anything_is_sent() {
    let sim = Sim::on(8453);

    let outcome = deploy(&sim, &sim, &key()).await;

    assert_eq!(outcome, Err(PadsError::WrongChain));
    assert!(sim.state.lock().unwrap().sent.is_empty());
}

#[tokio::test]
async fn a_handover_the_chain_does_not_show_fails_the_run() {
    let mut sim = Sim::on(BASE_SEPOLIA);
    sim.ignore_handover = true;

    let outcome = deploy(&sim, &sim, &key()).await;

    assert!(matches!(outcome, Err(PadsError::NotFinal(_))));
}

#[test]
fn the_key_file_text_must_be_one_hex_key_for_the_pinned_deployer() {
    let text = format!(
        "0x{}
",
        hex::encode(TEST_KEY)
    );
    let owner = address_of(&TEST_KEY).unwrap();

    assert!(parse_key(&text, owner).is_ok());
    assert_eq!(
        parse_key(&text, Address::ZERO).unwrap_err(),
        PadsError::KeyMismatch
    );
    assert_eq!(
        parse_key("0x1234", owner).unwrap_err(),
        PadsError::KeyMalformed
    );
    assert_eq!(parse_key("", owner).unwrap_err(), PadsError::KeyMalformed);
    assert_eq!(
        parse_key("not hex", owner).unwrap_err(),
        PadsError::KeyMalformed
    );
}

#[test]
fn a_missing_key_file_is_reported_as_missing() {
    let path = std::env::temp_dir().join("vigil-pads-no-such-key");

    assert_eq!(
        vigil_pads::read_key(&path).unwrap_err(),
        PadsError::KeyMissing
    );
}
