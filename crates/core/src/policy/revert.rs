//! Readable text for the revert data a simulation returns.

use crate::decode::abi::Args;
use crate::input::display::sanitize;

const ERROR_SELECTOR: [u8; 4] = [0x08, 0xc3, 0x79, 0xa0];
const PANIC_SELECTOR: [u8; 4] = [0x4e, 0x48, 0x7b, 0x71];
/// Longest reason shown.
const MAX_CHARS: usize = 120;

/// The text of `Error(string)` or the code of `Panic(uint256)`, sanitised. `None` for any
/// other revert data, which the sheet then reports without a reason.
pub(crate) fn reason(data: &[u8]) -> Option<String> {
    let (selector, body) = (data.get(..4)?, data.get(4..)?);
    let args = Args::new(body);
    if selector == ERROR_SELECTOR {
        let text = core::str::from_utf8(args.bytes(0)?).ok()?;
        let shown = sanitize(text, MAX_CHARS).text;
        return (!shown.is_empty()).then_some(shown);
    }
    if selector == PANIC_SELECTOR {
        return Some(format!("Panic code {:#x}", args.uint(0)?));
    }
    None
}
