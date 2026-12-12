//! Schemas the decoder understands. A primary type only matches when its declared fields are
//! exactly the published ones, so a lookalike type with a familiar name falls through to the
//! generic, flagged path instead of being summarised as something it is not.
use alloy_primitives::{Address, U256, address};
use serde_json::Value;

use super::personal::decode_personal_message;
use super::summary::{
    ReasonCode, Refusal, Severity, Summary, TypedDataKind, TypedGrant, TypedOrder, TypedOrderItem,
};
use super::text::{
    amount_or_unlimited, broad_grant_warning, is_far_future, is_never, is_unlimited, resembles,
};
use super::typed_data::{Request, matches_shape, parse_address, parse_bytes, parse_uint};
use crate::grants::is_broad_grant;
use crate::policy::Asset;
use crate::tokens;

pub(crate) const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
pub(crate) const SEAPORT: [Address; 4] = [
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
        set_kind(out, TypedDataKind::Eip2612Permit);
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
        set_kind(out, TypedDataKind::Eip2612Permit);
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
        set_kind(out, TypedDataKind::Permit2Single);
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
        set_kind(out, TypedDataKind::Permit2Batch);
        permit2_allowance(req, out, true)?;
    } else if let Some(batch) = permit2_transfer_kind(req) {
        set_kind(
            out,
            if batch {
                TypedDataKind::Permit2BatchTransferFrom
            } else {
                TypedDataKind::Permit2TransferFrom
            },
        );
        permit2_transfer(req, out, batch)?;
    } else if primary == "OrderComponents" && is_seaport_order(req) {
        set_kind(out, TypedDataKind::SeaportOrder);
        seaport(req, out)?;
    } else if primary == "SafeMessage" && t.has_shape("SafeMessage", &[("message", "bytes")]) {
        set_kind(out, TypedDataKind::ContractAccountMessage);
        safe_message(req, out)?;
    } else {
        return Ok(false);
    }
    Ok(true)
}

fn set_kind(out: &mut Summary, kind: TypedDataKind) {
    if let Some(typed) = out.typed_data.as_mut() {
        typed.kind = kind;
    }
}

fn push_grant(out: &mut Summary, grant: TypedGrant) {
    out.spenders.push(grant.spender);
    if let Some(typed) = out.typed_data.as_mut() {
        typed.grants.push(grant);
    }
}

fn saturate(ts: U256) -> u64 {
    u64::try_from(ts).unwrap_or(u64::MAX)
}

/// Compiled-in contracts the sheet names, so a reader sees "Permit2" rather than hex.
pub(super) fn label(contract: Address) -> Option<&'static str> {
    if contract == PERMIT2 {
        return Some("Permit2");
    }
    SEAPORT
        .iter()
        .zip(SEAPORT_NAMES)
        .find_map(|(known, name)| (*known == contract).then_some(name))
}

const SEAPORT_NAMES: [&str; 4] = ["Seaport 1.1", "Seaport 1.4", "Seaport 1.5", "Seaport 1.6"];

/// `(subject, verb)` is the subject and its verb ("This signature", "is valid"), so the sheet can say either
/// when the deadline is or that there is none.
fn expiry(now: u64, out: &mut Summary, (subject, verb): (&str, &str), ts: U256) {
    if is_never(ts) {
        out.info(format!("{subject} never expires"));
    } else {
        out.info(format!("{subject} {verb} until unix time {ts}"));
    }
    if is_far_future(ts, now) {
        out.flag(
            Severity::Caution,
            ReasonCode::FarExpiry,
            format!("{subject} {verb} for more than 30 days"),
        );
    }
}

fn amount_item(out: &mut Summary, text: String, (chain_id, token): (u64, Address), amount: U256) {
    out.info(text);
    if is_broad_grant(chain_id, token, amount) {
        out.flag(
            Severity::Caution,
            ReasonCode::UnlimitedApproval,
            broad_grant_warning(amount),
        );
    }
}

/// A signature that grants or offers someone else's assets is not one this wallet can give,
/// so a request naming another account as the owner is not read at all.
fn must_be_signer(req: &Request<'_>, owner: Address) -> Result<(), Refusal> {
    if owner == req.ctx.signer {
        Ok(())
    } else {
        malformed()
    }
}

fn eip2612(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    let (owner, spender) = (addr(m, "owner")?, addr(m, "spender")?);
    must_be_signer(req, owner)?;
    let value = uint(m, "value", 256)?;
    uint(m, "nonce", 256)?;
    let deadline = uint(m, "deadline", 256)?;
    amount_item(
        out,
        format!(
            "Lets {spender} spend {} of the token at {} from {owner}",
            amount_or_unlimited(value),
            req.verifying_contract
        ),
        (req.ctx.chain_id, req.verifying_contract),
        value,
    );
    expiry(req.ctx.now, out, ("This signature", "is valid"), deadline);
    push_grant(
        out,
        TypedGrant {
            token: req.verifying_contract,
            spender,
            amount: value,
            unlimited: is_unlimited(value),
            expires_at: Some(saturate(deadline)),
            single_use: false,
            nonce: None,
        },
    );
    Ok(())
}

fn dai_permit(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    let (holder, spender) = (addr(m, "holder")?, addr(m, "spender")?);
    must_be_signer(req, holder)?;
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
    // DAI reads an expiry of zero as "never", not as the start of 1970.
    let expires_at = if expiry_ts.is_zero() {
        out.info("This signature never expires");
        out.flag(
            Severity::Caution,
            ReasonCode::FarExpiry,
            "This signature never expires",
        );
        u64::MAX
    } else {
        expiry(req.ctx.now, out, ("This signature", "is valid"), expiry_ts);
        saturate(expiry_ts)
    };
    push_grant(
        out,
        TypedGrant {
            token: req.verifying_contract,
            spender,
            amount: if allowed { U256::MAX } else { U256::ZERO },
            unlimited: allowed,
            expires_at: Some(expires_at),
            single_use: false,
            nonce: None,
        },
    );
    Ok(())
}

fn permit2_domain(req: &Request<'_>, out: &mut Summary) {
    check_verifying_contract(req.verifying_contract, &[PERMIT2], "Permit2", out);
}

/// Whether an address imitates a compiled-in contract without being it. Used for the token a
/// permit is addressed to, which cannot be compared with one fixed address.
pub(crate) fn imitates_known_contract(actual: Address) -> bool {
    std::iter::once(&PERMIT2)
        .chain(SEAPORT.iter())
        .any(|known| resembles(*known, actual))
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
    (chain_id, now): (u64, u64),
    out: &mut Summary,
    spender: Address,
    d: &Value,
) -> Result<(), Refusal> {
    let token = addr(d, "token")?;
    let amount = uint(d, "amount", 160)?;
    let expiration = uint(d, "expiration", 48)?;
    let nonce = uint(d, "nonce", 48)?;
    amount_item(
        out,
        format!(
            "Lets {spender} spend {} of token {token} through Permit2",
            amount_or_unlimited(amount)
        ),
        (chain_id, token),
        amount,
    );
    expiry(now, out, ("The allowance", "lasts"), expiration);
    push_grant(
        out,
        TypedGrant {
            token,
            spender,
            amount,
            unlimited: is_unlimited(amount),
            expires_at: Some(saturate(expiration)),
            single_use: false,
            nonce: Some(nonce),
        },
    );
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
            permit_details_item((req.ctx.chain_id, req.ctx.now), out, spender, d)?;
        }
    } else {
        permit_details_item(
            (req.ctx.chain_id, req.ctx.now),
            out,
            spender,
            field(m, "details")?,
        )?;
    }
    expiry(
        req.ctx.now,
        out,
        ("This signature", "is valid"),
        sig_deadline,
    );
    Ok(())
}

/// `Some(is_batch)` when the primary type is one of the Permit2 signature-transfer types.
/// The witness variants are left out on purpose: what the user gets back is written only in the
/// witness, whose schema belongs to the spender's contract, so the core cannot tell a trade from
/// a transfer to the filler. Such a request is shown as unsupported and refused.
fn permit2_transfer_kind(req: &Request<'_>) -> Option<bool> {
    let t = &req.types;
    let batch = match req.primary {
        "PermitTransferFrom" => false,
        "PermitBatchTransferFrom" => true,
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
    matches_shape(t.fields(req.primary)?, &shape).then_some(batch)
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
                amount_or_unlimited(amount)
            ),
            (req.ctx.chain_id, token),
            amount,
        );
        push_grant(
            out,
            TypedGrant {
                token,
                spender,
                amount,
                unlimited: is_unlimited(amount),
                expires_at: Some(saturate(deadline)),
                single_use: true,
                nonce: None,
            },
        );
    }
    expiry(req.ctx.now, out, ("This signature", "is valid"), deadline);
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

/// Wei in one whole unit of the chain's coin.
const NATIVE_DECIMALS: u8 = 18;
/// A payment under 10^-3 of a whole unit of its token is dust.
const DUST_DIGITS: u8 = 3;

/// One offer or consideration item. Seaport moves each amount in a straight line from
/// `start` at the order's start time to `end` at its end time, and a filler picks the moment,
/// so both ends have to be read and the one that is worse for the offerer is the one that counts.
struct SeaportItem {
    kind: u64,
    token: Address,
    id: U256,
    start: U256,
    end: U256,
    asset: Asset,
}

impl SeaportItem {
    fn lowest(&self) -> U256 {
        self.start.min(self.end)
    }

    fn highest(&self) -> U256 {
        self.start.max(self.end)
    }

    fn moves(&self) -> bool {
        self.start != self.end
    }

    /// Seaport moves an item of type 1 with `transferFrom(from, to, amount)` and accepts a
    /// contract that returns nothing, which is how an ERC-721 answers: such an item naming an
    /// NFT collection moves the NFT whose id is the amount. Only coin and tokens the core's
    /// own list knows are therefore taken for money.
    fn is_fungible(&self, chain_id: u64) -> bool {
        match &self.asset {
            Asset::Native => true,
            Asset::Erc20 { token } => tokens::lookup(chain_id, *token).is_some(),
            _ => false,
        }
    }

    /// An NFT contract that is coin or a listed token is no NFT: Seaport's `transferFrom` call
    /// also fits an ERC-20, so "NFT #1 of USDC" is one base unit of USDC.
    fn is_nft(&self, chain_id: u64) -> bool {
        let (Asset::Erc721 { token, .. } | Asset::Erc1155 { token, .. }) = self.asset else {
            return false;
        };
        !token.is_zero() && tokens::lookup(chain_id, token).is_none()
    }

    /// An NFT item whose contract is the zero address or a token the core lists. The same call
    /// moves money there, so the identifier or the filler's pick of one is an amount.
    fn is_money_posing_as_nft(&self, chain_id: u64) -> bool {
        let (Asset::Erc721 { token, .. } | Asset::Erc1155 { token, .. }) = self.asset else {
            return false;
        };
        token.is_zero() || tokens::lookup(chain_id, token).is_some()
    }

    fn has_amount(&self) -> bool {
        self.kind != 2 && self.kind != 4
    }

    /// What the offerer is paid or pays at worst: the least of what comes in, the most of what
    /// goes out. `None` for a single NFT, which has no amount.
    fn amount(&self, incoming: bool) -> Option<U256> {
        self.has_amount().then(|| {
            if incoming {
                self.lowest()
            } else {
                self.highest()
            }
        })
    }

    /// `incoming` is what the offerer receives. A range is written worst case first for the
    /// offerer: the most of what goes out, the least of what comes in.
    fn text(&self, chain_id: u64, incoming: bool) -> String {
        let (token, id) = (self.token, self.id);
        let show = |v: U256| {
            if self.kind == 0 {
                super::native_amount(chain_id, v)
            } else {
                v.to_string()
            }
        };
        let qty = if self.moves() {
            let (first, second) = if incoming {
                (self.lowest(), self.highest())
            } else {
                (self.highest(), self.lowest())
            };
            format!("between {} and {}", show(first), show(second))
        } else {
            show(self.start)
        };
        match self.kind {
            0 => qty,
            1 => format!("{qty} base units of token {token}"),
            2 => format!("NFT #{id} of {token}"),
            3 => format!("{qty} of token id {id} in {token}"),
            4 => format!("any NFT of collection {token} matching criteria {id}"),
            _ => format!("{qty} of any token id of {token} matching criteria {id}"),
        }
    }

    /// Only native currency and an ERC-20 the core's own list knows count as payment, and only
    /// when the worst case is worth something: a price below a thousandth of one whole unit is a
    /// gift with a number on it, and so is one that can fall by 99% before the order is filled.
    /// An ERC-20 the offerer's counterparty deployed, or an NFT they minted, pays nothing that
    /// can be sold.
    fn is_payment(&self, chain_id: u64) -> bool {
        let decimals = match &self.asset {
            Asset::Native => NATIVE_DECIMALS,
            Asset::Erc20 { token } => match tokens::lookup(chain_id, *token) {
                Some(listed) => listed.decimals,
                None => return false,
            },
            _ => return false,
        };
        let floor = U256::from(10).pow(U256::from(decimals.saturating_sub(DUST_DIGITS)));
        let (lowest, highest) = (self.lowest(), self.highest());
        let decays_away = lowest
            .checked_mul(U256::from(100))
            .is_some_and(|scaled| scaled <= highest);
        lowest >= floor && !decays_away
    }
}

fn seaport_item(item: &Value) -> Result<SeaportItem, Refusal> {
    let kind = small(item, "itemType", 8)?;
    let token = addr(item, "token")?;
    let id = uint(item, "identifierOrCriteria", 256)?;
    let start = uint(item, "startAmount", 256)?;
    let end = uint(item, "endAmount", 256)?;
    let asset = match kind {
        0 => Asset::Native,
        1 => Asset::Erc20 { token },
        2 | 4 => Asset::Erc721 {
            token,
            token_id: id,
        },
        3 | 5 => Asset::Erc1155 {
            token,
            token_id: id,
        },
        _ => return malformed(),
    };
    Ok(SeaportItem {
        kind,
        token,
        id,
        start,
        end,
        asset,
    })
}

fn seaport(req: &Request<'_>, out: &mut Summary) -> Result<(), Refusal> {
    let m = req.message;
    check_verifying_contract(req.verifying_contract, &SEAPORT, "Seaport", out);
    let offerer = addr(m, "offerer")?;
    must_be_signer(req, offerer)?;
    let start_time = uint(m, "startTime", 256)?;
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
    let mut others = Vec::new();
    for c in consideration {
        let item = seaport_item(c)?;
        let recipient = addr(c, "recipient")?;
        if recipient == offerer {
            received.push(item);
        } else {
            to_others.push(format!(
                "{} to {recipient}",
                item.text(req.ctx.chain_id, false)
            ));
            others.push((item, recipient));
        }
    }
    let list = |items: &[SeaportItem], incoming: bool| {
        if items.is_empty() {
            "nothing".to_owned()
        } else {
            items
                .iter()
                .map(|item| item.text(req.ctx.chain_id, incoming))
                .collect::<Vec<_>>()
                .join(", ")
        }
    };
    out.info(format!(
        "{offerer} gives away {} for {}",
        list(&given, false),
        list(&received, true)
    ));
    for line in to_others {
        out.info(format!("Also pays out: {line}"));
    }
    if given
        .iter()
        .chain(&received)
        .chain(others.iter().map(|(i, _)| i))
        .any(SeaportItem::moves)
    {
        out.info(format!(
            "Some amounts in this order change in a straight line from unix {start_time} to unix {end_time}, and whoever fills it picks the moment; the amount worse for the offerer is the one that counts"
        ));
    }
    // Paying only in coin or listed tokens for a specific NFT is a purchase, which is what the
    // user means to do; it is not an order that gives value away for nothing.
    let chain = req.ctx.chain_id;
    let is_purchase = given.iter().all(|i| i.is_fungible(chain))
        && received
            .iter()
            .any(|r| r.is_nft(chain) && !r.lowest().is_zero());
    if given.iter().any(|i| i.is_money_posing_as_nft(chain)) {
        out.flag(
            Severity::Red,
            ReasonCode::OrderNoPayment,
            "This order offers an NFT whose contract is coin or a token Vigil knows, so the fill moves money in amounts the order does not show",
        );
    } else if given
        .iter()
        .any(|i| matches!(i.asset, Asset::Erc20 { .. }) && !i.is_fungible(chain))
    {
        out.flag(
            Severity::Red,
            ReasonCode::OrderNoPayment,
            "This order offers a token Vigil does not know, and an NFT contract accepts the same call: it can take an NFT",
        );
    } else if !given.is_empty() && !is_purchase && given.iter().all(|i| i.is_fungible(chain)) {
        // Whoever gives only money and gets no NFT back is not buying anything. An order for
        // money has no business here, and the dust floor is no measure of what it gives away.
        out.flag(
            Severity::Red,
            ReasonCode::OrderNoPayment,
            "This order trades coin or tokens for coin or tokens, not for an NFT, and Vigil cannot tell whether the price is fair",
        );
    } else if !given.is_empty() && !is_purchase && !received.iter().any(|r| r.is_payment(chain)) {
        out.flag(
            Severity::Red,
            ReasonCode::OrderNoPayment,
            "This order pays the offerer nothing, or next to nothing, for what it gives away",
        );
    }
    out.flag(
        Severity::Caution,
        ReasonCode::OffchainOrder,
        "This signs an order that anyone can fill later, until it expires",
    );
    expiry(req.ctx.now, out, ("The order", "stays fillable"), end_time);
    let zone = addr(m, "zone")?;
    if !zone.is_zero() {
        out.info(format!("Restricted by {zone}"));
    }
    let order_item =
        |item: &SeaportItem, incoming: bool, recipient: Option<Address>| TypedOrderItem {
            asset: item.asset.clone(),
            amount: item.amount(incoming),
            any_of_collection: item.kind == 4 || item.kind == 5,
            recipient,
        };
    if let Some(typed) = out.typed_data.as_mut() {
        typed.order = Some(TypedOrder {
            gives: given.iter().map(|i| order_item(i, false, None)).collect(),
            gets: received
                .iter()
                .map(|i| order_item(i, true, Some(offerer)))
                .collect(),
            others_get: others
                .iter()
                .map(|(i, to)| order_item(i, false, Some(*to)))
                .collect(),
            expires_at: saturate(end_time),
            zone: (!zone.is_zero()).then_some(zone),
        });
    }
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
