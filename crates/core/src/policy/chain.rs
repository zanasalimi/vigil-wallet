//! The chains Vigil signs for. Any other chain ID is refused with `unknown_chain`.

/// Chain ID, display name and the symbol of the native coin.
const CHAINS: &[(u64, &str, &str)] = &[
    (11_155_111, "Sepolia", "ETH"),
    (84_532, "Base Sepolia", "ETH"),
    (421_614, "Arbitrum Sepolia", "ETH"),
    (11_155_420, "OP Sepolia", "ETH"),
    (80_002, "Polygon Amoy", "POL"),
    (1, "Ethereum", "ETH"),
    (8_453, "Base", "ETH"),
    (42_161, "Arbitrum One", "ETH"),
    (10, "OP Mainnet", "ETH"),
    (137, "Polygon", "POL"),
];

#[derive(Debug, Clone, Copy)]
pub(crate) struct Chain {
    pub name: &'static str,
    pub native_symbol: &'static str,
}

#[cfg(feature = "signer")]
pub(crate) fn ids() -> impl Iterator<Item = u64> {
    CHAINS.iter().map(|(id, ..)| *id)
}

pub(crate) fn lookup(chain_id: u64) -> Option<Chain> {
    CHAINS
        .iter()
        .find(|(id, ..)| *id == chain_id)
        .map(|(_, name, symbol)| Chain {
            name,
            native_symbol: symbol,
        })
}
