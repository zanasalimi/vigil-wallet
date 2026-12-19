//! Names for the contracts people most often approve, so the sheet can say "Uniswap" instead
//! of a hex string. Each address comes from the project's own deployment documents or
//! repository and is pinned to the chain it was published for; a contract that is not listed
//! here, or that is listed for another chain, is shown by its address. Nothing a dapp or the
//! app sends can add to this list.

use std::str::FromStr;

use alloy_primitives::Address;

use super::typed_known;

const ETHEREUM: u64 = 1;
const OPTIMISM: u64 = 10;
const POLYGON: u64 = 137;
const BASE: u64 = 8_453;
const ARBITRUM: u64 = 42_161;
const SEPOLIA: u64 = 11_155_111;
const BASE_SEPOLIA: u64 = 84_532;

const UNISWAP_ROUTER: &str = "Uniswap Universal Router";
const UNISWAP_SWAP_ROUTER: &str = "Uniswap SwapRouter02";
const COW: &str = "CoW Protocol";
const AAVE: &str = "Aave V3 Pool";
const ZERO_X: &str = "0x AllowanceHolder";

/// `(chain id, address, name)`. An address stays out unless an official source states it for
/// that chain. 1inch is not listed because no official page could be read for its router.
const ENTRIES: &[(u64, &str, &str)] = &[
    // Uniswap Universal Router, every version the project's repository lists per chain:
    // https://github.com/Uniswap/universal-router/tree/main/deploy-addresses
    // The V2 router is also on https://developers.uniswap.org/contracts/v3/reference/deployments/
    // (a Base Sepolia router differs between the two, so that chain is left out).
    (
        ETHEREUM,
        "0xEf1c6E67703c7BD7107eed8303Fbe6EC2554BF6B",
        UNISWAP_ROUTER,
    ),
    (
        ETHEREUM,
        "0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD",
        UNISWAP_ROUTER,
    ),
    (
        ETHEREUM,
        "0x66a9893cc07d91d95644aedd05d03f95e1dba8af",
        UNISWAP_ROUTER,
    ),
    (
        ETHEREUM,
        "0x4C82D1fBFe28C977cBB58D8C7FF8FCF9F70a2cCA",
        UNISWAP_ROUTER,
    ),
    (
        ETHEREUM,
        "0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85",
        UNISWAP_ROUTER,
    ),
    (
        ETHEREUM,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0x6fF5693b99212Da76ad316178A184AB56D299b43",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0xFdf682F51FE81Aa4898F0AE2163d8A55c127fbC7",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40",
        UNISWAP_ROUTER,
    ),
    (
        BASE,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x4C60051384bd2d3C01bfc845Cf5F4b44bcbE9de5",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x5E325eDA8064b456f4781070C0738d849c824258",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0xa51afafe0263b40edaef0df8781ea9aa03e381a3",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x8B844f885672f333Bc0042cB669255f93a4C1E6b",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x2d01411773c8C24805306E89A41F7855C3c4Fe65",
        UNISWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0xb555edF5dcF85f42cEeF1f3630a52A108E55A654",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0xCb1355ff08Ab38bBCE60111F1bb2B784bE25D7e8",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0x851116d9223fabed8e56c0e6b8ad0c31d98b3507",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0x8B844f885672f333Bc0042cB669255f93a4C1E6b",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0xC09255D86DB563cBc11C2fCf4a0C512e160111B4",
        UNISWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x4C60051384bd2d3C01bfc845Cf5F4b44bcbE9de5",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x643770E279d5D0733F21d6DC03A8efbABf3255B4",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0xec7BE89e9d109e7e3Fec59c222CF297125FEFda2",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x1095692A6237d83C6a72F3F5eFEdb9A670C49223",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x8B844f885672f333Bc0042cB669255f93a4C1E6b",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0xDc264714F68d84CF29BC605589405E78bDBE7C9f",
        UNISWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD",
        UNISWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b",
        UNISWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x7DfD4F31be6814D2906BDE155c3e1B146EAc1468",
        UNISWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3",
        UNISWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8",
        UNISWAP_ROUTER,
    ),
    // Uniswap SwapRouter02, from the per-chain deployment pages of the Uniswap developer docs:
    // https://developers.uniswap.org/contracts/v3/reference/deployments/ethereum-deployments
    // https://developers.uniswap.org/contracts/v3/reference/deployments/base-deployments
    // https://developers.uniswap.org/contracts/v3/reference/deployments/arbitrum-deployments
    // https://developers.uniswap.org/contracts/v3/reference/deployments/optimism-deployments
    // https://developers.uniswap.org/contracts/v3/reference/deployments/polygon-deployments
    (
        ETHEREUM,
        "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        SEPOLIA,
        "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        BASE,
        "0x2626664c2603336E57B271c5C0b26F421741e481",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        BASE_SEPOLIA,
        "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        ARBITRUM,
        "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        OPTIMISM,
        "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        UNISWAP_SWAP_ROUTER,
    ),
    (
        POLYGON,
        "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
        UNISWAP_SWAP_ROUTER,
    ),
    // CoW Protocol GPv2VaultRelayer, the contract users approve; it is listed for each of
    // these chains (Base Sepolia is not): https://docs.cow.fi/cow-protocol/reference/contracts/core
    (ETHEREUM, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    (BASE, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    (ARBITRUM, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    (OPTIMISM, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    (POLYGON, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    (SEPOLIA, "0xC92E8bdf79f0507f65a392b0ab4667716BFE0110", COW),
    // Aave V3 Pool, from the Aave DAO's address book (the `POOL` constant of each market):
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Ethereum.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Base.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Arbitrum.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Optimism.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Polygon.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Sepolia.sol
    // https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3BaseSepolia.sol
    (ETHEREUM, "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2", AAVE),
    (BASE, "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5", AAVE),
    (ARBITRUM, "0x794a61358D6845594F94dc1DB02A252b5b4814aD", AAVE),
    (OPTIMISM, "0x794a61358D6845594F94dc1DB02A252b5b4814aD", AAVE),
    (POLYGON, "0x794a61358D6845594F94dc1DB02A252b5b4814aD", AAVE),
    (SEPOLIA, "0x6Ae43d3271ff6888e7Fc43Fd7321a503ff738951", AAVE),
    (
        BASE_SEPOLIA,
        "0x8bAB6d1b75f19e9eD9fCe8b9BD338844fF79aE27",
        AAVE,
    ),
    // 0x AllowanceHolder, the spender of a 0x swap, one address on every chain that has the
    // Cancun upgrade; the Settler contracts are left out because the project says they change:
    // https://github.com/0xProject/0x-settler/blob/master/README.md
    (
        ETHEREUM,
        "0x0000000000001fF3684f28c67538d4D072C22734",
        ZERO_X,
    ),
    (BASE, "0x0000000000001fF3684f28c67538d4D072C22734", ZERO_X),
    (
        ARBITRUM,
        "0x0000000000001fF3684f28c67538d4D072C22734",
        ZERO_X,
    ),
    (
        OPTIMISM,
        "0x0000000000001fF3684f28c67538d4D072C22734",
        ZERO_X,
    ),
    (
        POLYGON,
        "0x0000000000001fF3684f28c67538d4D072C22734",
        ZERO_X,
    ),
    (
        SEPOLIA,
        "0x0000000000001fF3684f28c67538d4D072C22734",
        ZERO_X,
    ),
];

/// The registry's name for `contract` on `chain_id`, if it has one.
pub(crate) fn name(chain_id: u64, contract: Address) -> Option<&'static str> {
    typed_known::label(contract).or_else(|| {
        ENTRIES
            .iter()
            .find(|(chain, hex, _)| {
                *chain == chain_id && Address::from_str(hex).is_ok_and(|a| a == contract)
            })
            .map(|(.., name)| *name)
    })
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    #[test]
    fn every_address_parses_and_a_mixed_case_one_has_a_valid_checksum() {
        for (chain, hex, name) in ENTRIES {
            let parsed = Address::from_str(hex).unwrap_or_else(|_| panic!("{name} {hex}"));
            let lower = hex.to_ascii_lowercase();
            if *hex != lower {
                assert_eq!(
                    parsed.to_checksum(None),
                    *hex,
                    "{name} on chain {chain} has a bad checksum"
                );
            }
        }
    }

    #[test]
    fn no_address_is_listed_twice_for_a_chain() {
        for (i, (chain, hex, _)) in ENTRIES.iter().enumerate() {
            let a = Address::from_str(hex).unwrap();
            for (other_chain, other_hex, _) in &ENTRIES[i + 1..] {
                assert!(
                    !(chain == other_chain && a == Address::from_str(other_hex).unwrap()),
                    "{hex} twice on {chain}"
                );
            }
        }
    }

    #[test]
    fn an_address_is_named_only_on_the_chain_it_was_published_for() {
        let router = address!("66a9893cc07d91d95644aedd05d03f95e1dba8af");
        assert_eq!(name(ETHEREUM, router), Some(UNISWAP_ROUTER));
        assert_eq!(name(BASE, router), None);
        let cow = address!("C92E8bdf79f0507f65a392b0ab4667716BFE0110");
        assert_eq!(name(OPTIMISM, cow), Some(COW));
        assert_eq!(name(BASE_SEPOLIA, cow), None);
        assert_eq!(
            name(
                ETHEREUM,
                address!("00000000000000000000000000000000000b0b00")
            ),
            None
        );
    }

    #[test]
    fn the_older_registry_still_answers_on_any_chain() {
        let permit2 = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
        assert_eq!(name(1, permit2), Some("Permit2"));
        assert_eq!(name(999, permit2), Some("Permit2"));
    }
}
