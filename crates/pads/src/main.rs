//! `vigil-pads`: deploys the pad vaults on Base Sepolia and hands them over.
//!
//! Reads `VIGIL_PADS_KEY_FILE` (path of the deployer key) and `VIGIL_PADS_RPC_URL` (an HTTPS
//! JSON-RPC endpoint for Base Sepolia). Neither value is printed.

#![forbid(unsafe_code)]
#![allow(
    clippy::print_stdout,
    clippy::print_stderr,
    reason = "a command line tool reports on the terminal"
)]

use std::path::PathBuf;
use std::process::ExitCode;

use url::Url;
use vigil_api::chain::{RpcChain, RpcSettings};
use vigil_core::vault::BASE_SEPOLIA;
use vigil_pads::{PadsError, RpcNode, deploy, read_key};

fn setting(name: &str) -> Result<std::ffi::OsString, String> {
    std::env::var_os(name).ok_or_else(|| format!("{name} is not set"))
}

async fn run() -> Result<(), String> {
    let path = PathBuf::from(setting("VIGIL_PADS_KEY_FILE")?);
    let url = setting("VIGIL_PADS_RPC_URL")?
        .into_string()
        .ok()
        .and_then(|text| Url::parse(&text).ok())
        .filter(|url| url.scheme() == "https")
        .ok_or("VIGIL_PADS_RPC_URL must be an https URL")?;
    // The key is read before any network use, so a missing or wrong file stops the run early.
    let key = read_key(&path).map_err(|e| e.to_string())?;
    let chain = RpcChain::with_endpoints([(BASE_SEPOLIA, url.clone())], RpcSettings::default())
        .map_err(|e| e.to_string())?;
    let node = RpcNode::new(url, key.clone());
    deploy(&node, &chain, &key)
        .await
        .map_err(|e: PadsError| e.to_string())
}

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => {
            println!("All pads are deployed, handed over and verified on chain.");
            ExitCode::SUCCESS
        }
        Err(reason) => {
            eprintln!("pads-deploy failed: {reason}");
            ExitCode::FAILURE
        }
    }
}
