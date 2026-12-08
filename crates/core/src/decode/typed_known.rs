//! Schemas the decoder understands. A primary type only matches when its declared fields are
//! exactly the published ones, so a lookalike type with a familiar name falls through to the
//! generic, flagged path instead of being summarised as something it is not.
use alloy_primitives::{Address, U256, address};
use serde_json::Value;

use super::MULTISEND_CALL_ONLY;
use super::calldata::{decode_calldata, describe_call};
use super::personal::decode_personal_message;
use super::summary::{ReasonCode, Refusal, Severity, Summary};
use super::text::{amount_or_unlimited, is_far_future, is_unlimited, resembles};
use super::typed_data::{Request, flatten, matches_shape, parse_address, parse_bytes, parse_uint};

const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
const SEAPORT: [Address; 4] = [
    address!("00000000006c3852cbEf3e08E8dF289169EdE581"),
    address!("00000000000001ad428e4906aE43D8F9852d0dD6"),
    address!("00000000000000ADc04C56Bf30aC9d3c0aAF14dC"),
    address!("0000000000000068F116a894984e2DB1123eB395"),
];

const PERMIT_DETAILS: &[(&str, &str)] = &[
    ("token", "address"),
    ("amount", "uint160"),
    ("expiration", "uint48"),
    ("nonce", "uint48"),
];
const TOKEN_PERMISSIONS: &[(&str, &str)] = &[("token", "address"), ("amount", "uint256")];
const OFFER_ITEM: &[(&str, &str)] = &[
    ("itemType", "uint8"),
    ("token", "address"),
    ("identifierOrCriteria", "uint256"),
    ("startAmount", "uint256"),
    ("endAmount", "uint256"),
];
const CONSIDERATION_ITEM: &[(&str, &str)] = &[
    ("itemType", "uint8"),
    ("token", "address"),
    ("identifierOrCriteria", "uint256"),
    ("startAmount", "uint256"),
    ("endAmount", "uint256"),
    ("recipient", "address"),
];

fn malformed<T>() -> Result<T, Refusal> {
    Err(Refusal::malformed())
}

fn field<'a>(v: &'a Value, name: &str) -> Result<&'a Value, Refusal> {
    v.get(name).ok_or_else(Refusal::malformed)
}

fn addr(v: &Value, name: &str) -> Result<Address, Refusal> {
    parse_address(field(v, name)?).ok_or_else(Refusal::malformed)
}

fn uint(v: &Value, name: &str, bits: usize) -> Result<U256, Refusal> {
    parse_uint(field(v, name)?)
        .filter(|n| n.bit_len() <= bits)
        .ok_or_else(Refusal::malformed)
}

fn small(v: &Value, name: &str, bits: usize) -> Result<u64, Refusal> {
    u64::try_from(uint(v, name, bits)?).or_else(|_| malformed())
}

/// Returns `Ok(true)` when the primary type is one of the known schemas and was described.
pub(super) fn describe(req: &Request<'_>, out: &mut Summary) -> Result<bool, Refusal> {
    let t = &req.types;
    let primary = req.primary;

    if primary == "Permit"
        && t.has_shape(
            "Permit",
            &[
                ("owner", "address"),
                ("spender", "address"),
                ("value", "uint256"),
                ("nonce", "uint256"),
                ("deadline", "uint256"),
            ],
        )
    {
        eip2612(req, out)?;
    } else if primary == "Permit"
        && t.has_shape(
            "Permit",
            &[
                ("holder", "address"),
                ("spender", "address"),
                ("nonce", "uint256"),
                ("expiry", "uint256"),
                ("allowed", "bool"),
            ],
        )
    {
        dai_permit(req, out)?;
    } else if primary == "PermitSingle"
        && t.has_shape(
            "PermitSingle",
            &[
                ("details", "PermitDetails"),
                ("spender", "address"),
                ("sigDeadline", "uint256"),
            ],
        )
        && t.has_shape("PermitDetails", PERMIT_DETAILS)
    {
        permit2_allowance(req, out, false)?;
    } else if primary == "PermitBatch"
        && t.has_shape(
            "PermitBatch",
            &[
                ("details", "PermitDetails[]"),
                ("spender", "address"),
                ("sigDeadline", "uint256"),
            ],
        )
        && t.has_shape("PermitDetails", PERMIT_DETAILS)
    {
        permit2_allowance(req, out, true)?;
    } else if let Some(batch) = permit2_transfer_kind(req) {
        permit2_transfer(req, out, batch)?;
    } else if primary == "OrderComponents" && is_seaport_order(req) {
        seaport(req, out)?;
    } else if primary == "SafeTx" && is_safe_tx(req) {
        safe_tx(req, out)?;
    } else if primary == "SafeMessage" && t.has_shape("SafeMessage", &[("message", "bytes")]) {
        safe_message(req, out)?;
    } else {
        return Ok(false);
    }
    Ok(true)
}

fn expiry(now: u64, out: &mut Summary, label: &str, ts: U256) {
    out.info(format!("{label} until unix time {ts}"));
    if is_far_future(ts, now) {
        out.flag(
            Severity::Caution,
            ReasonCode::FarExpiry,
            format!("{label} for more than 30 days"),
        );
    }
}

fn amount_item(out: &mut Summary, text: String, amount: U256, bits: usize) {
    out.info(text);
    if is_unlimited(amount, bits) {
        out.flag(
            Severity::Caution,
            ReasonCode::UnlimitedApproval,
            "The amount is effectively unlimited",
        );
    }
}

fn eip2612(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    let (owner, spender) = (addr(m, "owner")?, addr(m, "spender")?);
    let value = uint(m, "value", 256)?;
    uint(m, "nonce", 256)?;
    let deadline = uint(m, "deadline", 256)?;
    amount_item(
        out,
        format!(
            "Lets {spender} spend {} of the token at {} from {owner}",
            amount_or_unlimited(value, 256),
            req.verifying_contract
        ),
        value,
        256,
    );
    expiry(req.ctx.now, out, "This signature is valid", deadline);
    Ok(())
}

fn dai_permit(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    let (holder, spender) = (addr(m, "holder")?, addr(m, "spender")?);
    uint(m, "nonce", 256)?;
    let expiry_ts = uint(m, "expiry", 256)?;
    let allowed = field(m, "allowed")?
        .as_bool()
        .ok_or_else(Refusal::malformed)?;
    if allowed {
        out.info(format!(
            "Lets {spender} spend any amount of the token at {} from {holder}",
            req.verifying_contract
        ));
        out.flag(
            Severity::Caution,
            ReasonCode::UnlimitedApproval,
            "This permit grants an unlimited allowance",
        );
    } else {
        out.info(format!(
            "Removes the allowance of {spender} on the token at {}",
            req.verifying_contract
        ));
    }
    expiry(req.ctx.now, out, "This signature is valid", expiry_ts);
    Ok(())
}

fn permit2_domain(req: &Request<'_>, out: &mut Summary) {
    check_verifying_contract(req.verifying_contract, &[PERMIT2], "Permit2", out);
}

/// A request shaped like a known protocol's must be addressed to that protocol. An address
/// that only imitates a known one, by sharing its start and end, is the worse case: it is
/// made to pass a glance at the first and last characters.
fn check_verifying_contract(actual: Address, known: &[Address], name: &str, out: &mut Summary) {
    if known.contains(&actual) {
        return;
    }
    if let Some(real) = known.iter().find(|k| resembles(**k, actual)) {
        out.flag(
            Severity::Red,
            ReasonCode::VerifyingContractLookalike,
            format!("This {name} request is addressed to {actual}, which imitates the real contract {real} but is a different address"),
        );
    } else {
        out.flag(
            Severity::Caution,
            ReasonCode::UnknownVerifyingContract,
            format!("This looks like a {name} request but is addressed to {actual}, which is not a known {name} contract"),
        );
    }
}

fn permit_details_item(
    now: u64,
    out: &mut Summary,
    spender: Address,
    d: &Value,
) -> Result<(), Refusal> {
    let token = addr(d, "token")?;
    let amount = uint(d, "amount", 160)?;
    let expiration = uint(d, "expiration", 48)?;
    uint(d, "nonce", 48)?;
    amount_item(
        out,
        format!(
            "Lets {spender} spend {} of token {token} through Permit2",
            amount_or_unlimited(amount, 160)
        ),
        amount,
        160,
    );
    expiry(now, out, "The allowance lasts", expiration);
    Ok(())
}

fn permit2_allowance(req: &Request<'_>, out: &mut Summary, batch: bool) -> Result<(), Refusal> {
    let m = req.message;
    permit2_domain(req, out);
    let spender = addr(m, "spender")?;
    let sig_deadline = uint(m, "sigDeadline", 256)?;
    if batch {
        for d in field(m, "details")?
            .as_array()
            .ok_or_else(Refusal::malformed)?
        {
            permit_details_item(req.ctx.now, out, spender, d)?;
        }
    } else {
        permit_details_item(req.ctx.now, out, spender, field(m, "details")?)?;
    }
    expiry(req.ctx.now, out, "This signature is valid", sig_deadline);
    Ok(())
}

/// `Some(is_batch)` when the primary type is one of the Permit2 signature-transfer types,
/// with or without a witness.
fn permit2_transfer_kind(req: &Request<'_>) -> Option<bool> {
    let t = &req.types;
    let (batch, witness) = match req.primary {
        "PermitTransferFrom" => (false, false),
        "PermitBatchTransferFrom" => (true, false),
        "PermitWitnessTransferFrom" => (false, true),
        "PermitBatchWitnessTransferFrom" => (true, true),
        _ => return None,
    };
    if !t.has_shape("TokenPermissions", TOKEN_PERMISSIONS) {
        return None;
    }
    let permitted = if batch {
        "TokenPermissions[]"
    } else {
        "TokenPermissions"
    };
    let shape = [
        ("permitted", permitted),
        ("spender", "address"),
        ("nonce", "uint256"),
        ("deadline", "uint256"),
    ];
    let fields = t.fields(req.primary)?;
    let head = if witness {
        let (last, head) = fields.split_last()?;
        (last.name == "witness" && t.fields(&last.ty).is_some()).then_some(head)?
    } else {
        fields
    };
    matches_shape(head, &shape).then_some(batch)
}

fn permit2_transfer(req: &Request<'_>, out: &mut Summary, batch: bool) -> Result<(), Refusal> {
    let m = req.message;
    permit2_domain(req, out);
    let spender = addr(m, "spender")?;
    uint(m, "nonce", 256)?;
    let deadline = uint(m, "deadline", 256)?;
    let permitted = field(m, "permitted")?;
    let entries: Vec<&Value> = if batch {
        field(m, "permitted")?
            .as_array()
            .ok_or_else(Refusal::malformed)?
            .iter()
            .collect()
    } else {
        vec![permitted]
    };
    for p in entries {
        let token = addr(p, "token")?;
        let amount = uint(p, "amount", 256)?;
        amount_item(
            out,
            format!(
                "Lets {spender} pull up to {} of token {token} from you, once",
                amount_or_unlimited(amount, 256)
            ),
            amount,
            256,
        );
    }
    expiry(req.ctx.now, out, "This signature is valid", deadline);
    if req.primary.contains("Witness") {
        out.flag(
            Severity::Caution,
            ReasonCode::WitnessPayload,
            "This request carries extra signed data (a witness); the spender's contract decides what it means. Fields are listed below",
        );
        let witness_ty = req
            .types
            .fields(req.primary)
            .and_then(<[_]>::last)
            .map(|f| f.ty.as_str())
            .ok_or_else(Refusal::malformed)?;
        let mut lines = Vec::new();
        flatten(
            &req.types,
            witness_ty,
            field(m, "witness")?,
            "witness",
            0,
            &mut lines,
        )?;
        for line in lines {
            out.info(line);
        }
    }
    Ok(())
}

fn is_seaport_order(req: &Request<'_>) -> bool {
    let t = &req.types;
    t.has_shape(
        "OrderComponents",
        &[
            ("offerer", "address"),
            ("zone", "address"),
            ("offer", "OfferItem[]"),
            ("consideration", "ConsiderationItem[]"),
            ("orderType", "uint8"),
            ("startTime", "uint256"),
            ("endTime", "uint256"),
            ("zoneHash", "bytes32"),
            ("salt", "uint256"),
            ("conduitKey", "bytes32"),
            ("counter", "uint256"),
        ],
    ) && t.has_shape("OfferItem", OFFER_ITEM)
        && t.has_shape("ConsiderationItem", CONSIDERATION_ITEM)
}

/// Fungible consideration at or below these amounts is dust: a thousandth of a cent for a
/// six-decimal stablecoin, a millionth of a coin for the native asset. An order that asks
/// for no more than this for what it gives away is a gift in all but name.
const NEAR_ZERO_NATIVE_WEI: u64 = 1_000_000_000_000;
const NEAR_ZERO_TOKEN_UNITS: u64 = 1_000;

struct SeaportItem {
    text: String,
    /// False for fungible amounts that are zero or dust, even at the best price of the
    /// auction for the filler. NFTs carry value whatever the amount.
    has_value: bool,
}

fn seaport_item(item: &Value) -> Result<SeaportItem, Refusal> {
    let kind = small(item, "itemType", 8)?;
    let token = addr(item, "token")?;
    let id = uint(item, "identifierOrCriteria", 256)?;
    let start = uint(item, "startAmount", 256)?;
    let end = uint(item, "endAmount", 256)?;
    let qty = if start == end {
        start.to_string()
    } else {
        format!("{start} to {end}")
    };
    // A Dutch auction can fall to its end amount, and the filler picks the time.
    let lowest = start.min(end);
    let (text, nft) = match kind {
        0 => (format!("{qty} wei of native currency"), false),
        1 => (format!("{qty} base units of token {token}"), false),
        2 => (format!("NFT #{id} of {token}"), true),
        3 => (format!("{qty} of token id {id} in {token}"), true),
        4 => (
            format!("any NFT of collection {token} matching criteria {id}"),
            true,
        ),
        5 => (
            format!("{qty} of any token id of {token} matching criteria {id}"),
            true,
        ),
        _ => return malformed(),
    };
    let dust = match kind {
        0 => lowest <= U256::from(NEAR_ZERO_NATIVE_WEI),
        1 => lowest <= U256::from(NEAR_ZERO_TOKEN_UNITS),
        _ => false,
    };
    Ok(SeaportItem {
        text,
        has_value: nft || !dust,
    })
}

fn seaport(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    check_verifying_contract(req.verifying_contract, &SEAPORT, "Seaport", out);
    let offerer = addr(m, "offerer")?;
    let end_time = uint(m, "endTime", 256)?;
    let give = field(m, "offer")?
        .as_array()
        .ok_or_else(Refusal::malformed)?;
    let consideration = field(m, "consideration")?
        .as_array()
        .ok_or_else(Refusal::malformed)?;

    let given = give
        .iter()
        .map(seaport_item)
        .collect::<Result<Vec<_>, _>>()?;
    let mut received = Vec::new();
    let mut to_others = Vec::new();
    for c in consideration {
        let item = seaport_item(c)?;
        let recipient = addr(c, "recipient")?;
        if recipient == offerer {
            received.push(item);
        } else {
            to_others.push(format!("{} to {recipient}", item.text));
        }
    }
    let list = |items: &[SeaportItem]| {
        if items.is_empty() {
            "nothing".to_owned()
        } else {
            items
                .iter()
                .map(|i| i.text.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        }
    };
    out.info(format!(
        "{offerer} gives away {} for {}",
        list(&given),
        list(&received)
    ));
    for line in to_others {
        out.info(format!("Also pays out: {line}"));
    }
    if !given.is_empty() && !received.iter().any(|r| r.has_value) {
        out.flag(
            Severity::Red,
            ReasonCode::NearZeroConsideration,
            "The offerer receives nothing, or next to nothing, for what they give away",
        );
    }
    out.flag(
        Severity::Caution,
        ReasonCode::OffchainOrder,
        "This signs an order that anyone can fill later, until it expires",
    );
    expiry(req.ctx.now, out, "The order stays fillable", end_time);
    Ok(())
}

/// A Safe asking for a message signature. The Safe checks owners' signatures through
/// EIP-1271, so this one is only valid for that contract and is not an ordinary account's
/// signature, which the sheet has to say. The text must be readable for the same reason a
/// `personal_sign` message must.
fn safe_message(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let bytes = parse_bytes(field(req.message, "message")?).ok_or_else(Refusal::malformed)?;
    let summary = decode_personal_message(&bytes)?;
    out.info(format!(
        "Signs a message for the Safe at {}, which checks it as a contract signature",
        req.verifying_contract
    ));
    out.flag(
        Severity::Caution,
        ReasonCode::ContractSignature,
        "This signature is valid only for that Safe, which accepts it through EIP-1271",
    );
    for item in summary.items {
        out.items.push(item);
    }
    Ok(())
}

const SAFE_TX: &[(&str, &str)] = &[
    ("to", "address"),
    ("value", "uint256"),
    ("data", "bytes"),
    ("operation", "uint8"),
    ("safeTxGas", "uint256"),
    ("baseGas", "uint256"),
    ("gasPrice", "uint256"),
    ("gasToken", "address"),
    ("refundReceiver", "address"),
    ("nonce", "uint256"),
];

fn is_safe_tx(req: &Request<'_>) -> bool {
    req.types.has_shape("SafeTx", SAFE_TX)
}

fn safe_tx(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    let (to, value) = (addr(m, "to")?, uint(m, "value", 256)?);
    let data = parse_bytes(field(m, "data")?).ok_or_else(Refusal::malformed)?;
    let operation = small(m, "operation", 8)?;
    let nonce = uint(m, "nonce", 256)?;
    for gas in ["safeTxGas", "baseGas", "gasPrice"] {
        uint(m, gas, 256)?;
    }
    addr(m, "gasToken")?;
    addr(m, "refundReceiver")?;

    out.info(format!(
        "Safe {} transaction number {nonce}",
        req.verifying_contract
    ));
    if !value.is_zero() {
        out.info(format!("Sends {value} wei to {to}"));
    }
    match operation {
        0 => {}
        1 if MULTISEND_CALL_ONLY.contains(&to) => {
            out.info("Batch through the official MultiSendCallOnly contract; each step is listed below");
        }
        1 => out.flag(
            Severity::Red,
            ReasonCode::SafeDelegatecall,
            format!("Delegate call to {to}: that code runs inside your Safe with full authority over it and can take everything"),
        ),
        _ => return malformed(),
    }
    describe_call(req.ctx, &decode_calldata(&data), Some(to), out);
    Ok(())
}
