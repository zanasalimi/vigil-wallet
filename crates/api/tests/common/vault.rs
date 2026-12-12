//! A chain holding one real-looking vault: the pinned Safe proxy over the pinned singleton, the
//! pinned Delay clone, and a canceller built from the template for that Safe and Delay.

use alloy_primitives::{Address, B256, Bytes, address, hex};
use alloy_sol_types::{SolCall, sol};
use vigil_api::chain::FixtureChain;
use vigil_core::vault::expected_canceller_code;

sol! {
    function avatar() external view returns (address);
    function target() external view returns (address);
    function getModulesPaginated(address start, uint256 pageSize)
        external view returns (address[] array, address next);
    function getOwners() external view returns (address[]);
    function getThreshold() external view returns (uint256);
}

pub const CHAIN: u64 = 84_532;
pub const SAFE: Address = address!("4444444444444444444444444444444444444444");
pub const DELAY: Address = address!("5555555555555555555555555555555555555555");
pub const CANCELLER: Address = address!("6666666666666666666666666666666666666666");
pub const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
pub const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");
const SINGLETON: Address = address!("29fcB43b46531BcA003ddC8FCB67FFE91900C762");
const DELAY_MASTER: Address = address!("d54895B1121A2eE3f37b502F507631FA1331BED6");

pub const PROXY_CODE: &str = "608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";

pub fn delay_code() -> Vec<u8> {
    [
        hex!("363d3d373d3d3d363d73").as_slice(),
        DELAY_MASTER.as_slice(),
        &hex!("5af43d82803e903d91602b57fd5bf3"),
    ]
    .concat()
}

pub fn address_word_u64(value: u64) -> Bytes {
    Bytes::from(
        alloy_primitives::U256::from(value)
            .to_be_bytes::<32>()
            .to_vec(),
    )
}

pub fn address_word(value: Address) -> Bytes {
    Bytes::from(value.into_word().to_vec())
}

/// What a vault of these parts looks like on chain; each field is replaced by a test that
/// breaks one thing.
#[derive(Clone)]
pub struct Parts {
    pub safe: Address,
    pub delay: Address,
    pub safe_code: Vec<u8>,
    pub singleton: Address,
    pub delay_code: Vec<u8>,
    pub modules: Vec<Address>,
    pub owners: Vec<Address>,
    pub threshold: u64,
    pub canceller_code: Vec<u8>,
    pub avatar: Address,
    pub target: Address,
}

impl Default for Parts {
    fn default() -> Self {
        Self {
            safe: SAFE,
            delay: DELAY,
            safe_code: hex::decode(PROXY_CODE).unwrap(),
            singleton: SINGLETON,
            delay_code: delay_code(),
            modules: vec![CANCELLER, DELAY],
            owners: vec![OWNER, GUARDIAN],
            threshold: 2,
            canceller_code: expected_canceller_code(SAFE, DELAY, GUARDIAN),
            avatar: SAFE,
            target: SAFE,
        }
    }
}

impl Parts {
    /// A pad as it stands once handed over: the Delay enabled, the burn address its only owner.
    pub fn pad(pad: &vigil_core::vault::PadVault) -> Self {
        Self {
            safe: pad.safe,
            delay: pad.delay,
            modules: vec![pad.delay],
            owners: vec![vigil_core::vault::PAD_OWNER],
            threshold: 1,
            canceller_code: Vec::new(),
            avatar: pad.safe,
            target: pad.safe,
            ..Self::default()
        }
    }

    pub fn chain_on(&self, chain_id: u64, head: u64) -> FixtureChain {
        FixtureChain::new()
            .with_head(chain_id, head)
            .with_code(chain_id, self.safe, 0, self.safe_code.clone().into())
            .with_storage(chain_id, self.safe, B256::ZERO, self.singleton.into_word())
            .with_code(chain_id, self.delay, 0, self.delay_code.clone().into())
            .with_code(chain_id, CANCELLER, 0, self.canceller_code.clone().into())
            .with_call(
                chain_id,
                self.safe,
                getModulesPaginatedCall {
                    start: SENTINEL,
                    pageSize: alloy_primitives::U256::from(10),
                }
                .abi_encode()
                .into(),
                getModulesPaginatedCall::abi_encode_returns(&getModulesPaginatedReturn {
                    array: self.modules.clone(),
                    next: SENTINEL,
                })
                .into(),
            )
            .with_call(
                chain_id,
                self.safe,
                getOwnersCall {}.abi_encode().into(),
                getOwnersCall::abi_encode_returns(&self.owners).into(),
            )
            .with_call(
                chain_id,
                self.safe,
                getThresholdCall {}.abi_encode().into(),
                address_word_u64(self.threshold),
            )
            .with_call(
                chain_id,
                self.delay,
                avatarCall {}.abi_encode().into(),
                address_word(self.avatar),
            )
            .with_call(
                chain_id,
                self.delay,
                targetCall {}.abi_encode().into(),
                address_word(self.target),
            )
    }
}

pub fn chain(head: u64) -> FixtureChain {
    Parts::default().chain_on(CHAIN, head)
}
