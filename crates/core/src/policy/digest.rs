//! The two digests of the signing flow: the one a signature is made over, and the one the
//! user confirms. The confirmation covers every field of the sheet, so what the user saw is
//! exactly what a signature releases.

use alloy_primitives::{Address, U256};
use sha2::{Digest, Sha256};

use super::types::{
    Amount, ApprovalChange, ApprovalStandard, Asset, DecodedCall, Delegation, Intent, IntentResult,
    OrderItem, PolicyOutcome, Pretext, ReasonCode, Requester, Severity, SignRequest, Signer,
    Simulation, SimulationStatus, Summary, SummaryKind, SummaryLine, TransactionSummary,
    TypedDataKind, TypedDataSummary, TypedField, VaultActionKind,
};
use crate::digest::{self, SigningKind};
use crate::vault::{safe_tx_hash, setup_preview};

const CONFIRM_DOMAIN: &[u8] = b"vigil-confirm-v1";

/// The digest a signature is made over; see [`crate::digest::signing_digest`] for its layout.
/// The payload is the request bytes exactly as given, and the server computes the same value
/// from the bytes it simulated.
pub fn signing_digest(request: &SignRequest) -> [u8; 32] {
    let (kind, payload) = match request {
        SignRequest::Transaction { tx, .. } => (SigningKind::Transaction, tx.clone()),
        SignRequest::PersonalMessage { message, .. } => {
            (SigningKind::PersonalMessage, message.clone())
        }
        SignRequest::TypedData { json, .. } => (SigningKind::TypedData, json.clone()),
        SignRequest::SafeTx { tx, .. } => (SigningKind::SafeTx, safe_tx_hash(tx).to_vec()),
        SignRequest::VaultCreate {
            params,
            nonce,
            max_fee_per_gas,
            max_priority_fee_per_gas,
            ..
        } => (
            SigningKind::VaultCreate,
            // An unusable plan is refused by the policy; the digest only has to differ.
            setup_preview(params, *nonce, *max_fee_per_gas, *max_priority_fee_per_gas)
                .map(|(_, raw)| raw)
                .unwrap_or_default(),
        ),
    };
    digest::signing_digest(kind, request.chain_id(), &payload)
}

/// `SHA-256("vigil-confirm-v1" || digest || SHA-256(encoding of summary and outcome))`.
pub fn confirm_digest(digest: &[u8; 32], summary: &Summary, outcome: &PolicyOutcome) -> [u8; 32] {
    let mut out = Encoder::default();
    out.summary(summary);
    out.outcome(outcome);
    Sha256::new()
        .chain_update(CONFIRM_DOMAIN)
        .chain_update(digest)
        .chain_update(Sha256::digest(&out.bytes))
        .finalize()
        .into()
}

/// Deterministic, length-prefixed encoding. Every variable-size value carries its length and
/// every optional value a presence byte, so two different sheets never share an encoding.
#[derive(Default)]
struct Encoder {
    bytes: Vec<u8>,
}

impl Encoder {
    fn u8(&mut self, value: u8) {
        self.bytes.push(value);
    }

    fn u32(&mut self, value: u32) {
        self.bytes.extend_from_slice(&value.to_be_bytes());
    }

    fn u64(&mut self, value: u64) {
        self.bytes.extend_from_slice(&value.to_be_bytes());
    }

    fn u256(&mut self, value: U256) {
        self.bytes.extend_from_slice(&value.to_be_bytes::<32>());
    }

    fn address(&mut self, value: Address) {
        self.bytes.extend_from_slice(value.as_slice());
    }

    fn len(&mut self, len: usize) {
        // A length past u32 cannot come from a bounded input; saturating keeps it distinct.
        self.u32(u32::try_from(len).unwrap_or(u32::MAX));
    }

    fn blob(&mut self, value: &[u8]) {
        self.len(value.len());
        self.bytes.extend_from_slice(value);
    }

    fn text(&mut self, value: &str) {
        self.blob(value.as_bytes());
    }

    fn option<T>(&mut self, value: Option<&T>, write: impl FnOnce(&mut Self, &T)) {
        match value {
            Some(inner) => {
                self.u8(1);
                write(self, inner);
            }
            None => self.u8(0),
        }
    }

    fn list<T>(&mut self, values: &[T], mut write: impl FnMut(&mut Self, &T)) {
        self.len(values.len());
        for value in values {
            write(self, value);
        }
    }

    fn reason(&mut self, reason: ReasonCode) {
        // The wire name never changes, so the encoding survives registry additions.
        self.text(reason.as_str());
    }

    fn reasons(&mut self, reasons: &[ReasonCode]) {
        self.list(reasons, |e, r| e.reason(*r));
    }

    fn signer(&mut self, signer: Signer) {
        match signer {
            Signer::Derived { index } => {
                self.u8(0);
                self.u32(index);
            }
            Signer::Imported { slot } => {
                self.u8(1);
                self.u8(slot);
            }
        }
    }

    fn requester(&mut self, requester: &Requester) {
        match requester {
            Requester::Wallet => self.u8(0),
            Requester::Dapp { domain } => {
                self.u8(1);
                self.text(domain);
            }
        }
    }

    fn asset(&mut self, asset: &Asset) {
        match asset {
            Asset::Native => self.u8(0),
            Asset::Erc20 { token } => {
                self.u8(1);
                self.address(*token);
            }
            Asset::Erc721 { token, token_id } => {
                self.u8(2);
                self.address(*token);
                self.u256(*token_id);
            }
            Asset::Erc1155 { token, token_id } => {
                self.u8(3);
                self.address(*token);
                self.u256(*token_id);
            }
        }
    }

    fn amount(&mut self, amount: &Amount) {
        self.asset(&amount.asset);
        self.text(&amount.raw);
        self.option(amount.display.as_ref(), |e, d| e.text(d));
        self.u8(u8::from(amount.metadata_verified));
    }

    fn line(&mut self, line: &SummaryLine) {
        self.u8(match line.severity {
            Severity::Info => 0,
            Severity::Caution => 1,
            Severity::Red => 2,
        });
        self.option(line.reason.as_ref(), |e, r| e.reason(*r));
        self.text(&line.text);
    }

    fn transaction(&mut self, tx: &TransactionSummary) {
        self.option(tx.to.as_ref(), |e, to| e.address(*to));
        self.option(tx.to_name.as_ref(), |e, name| e.text(name));
        self.amount(&tx.value);
        self.option(tx.transfer.as_ref(), |e, t| {
            e.address(t.recipient);
            e.amount(&t.amount);
        });
        self.blob(&tx.data);
        self.u64(tx.nonce);
        self.u64(tx.gas_limit);
        self.u256(tx.max_fee_per_gas);
        self.option(tx.max_priority_fee_per_gas.as_ref(), |e, fee| e.u256(*fee));
        self.amount(&tx.fee_cap);
        self.option(tx.l1_fee_estimate.as_ref(), |e, fee| e.amount(fee));
    }

    fn approval(&mut self, approval: &ApprovalChange) {
        self.u8(match approval.standard {
            ApprovalStandard::Erc20 => 0,
            ApprovalStandard::Erc721 => 1,
            ApprovalStandard::Erc721All => 2,
            ApprovalStandard::Erc1155All => 3,
            ApprovalStandard::Permit2 => 4,
        });
        self.address(approval.token);
        self.address(approval.spender);
        self.option(approval.token_id.as_ref(), |e, id| e.u256(*id));
        self.option(approval.amount.as_ref(), |e, a| e.amount(a));
        self.u8(u8::from(approval.unlimited));
        self.u8(u8::from(approval.granted));
    }

    fn simulation(&mut self, simulation: &Simulation) {
        match &simulation.status {
            SimulationStatus::Success => self.u8(0),
            SimulationStatus::Reverted { reason } => {
                self.u8(1);
                self.option(reason.as_ref(), |e, r| e.text(r));
            }
            SimulationStatus::Failed => self.u8(2),
        }
        self.list(&simulation.deltas, Self::amount);
        self.list(&simulation.approvals, Self::approval);
        self.u64(simulation.gas_used);
        self.u64(simulation.block_number);
        self.u64(simulation.expires_at);
    }

    fn field(&mut self, field: &TypedField) {
        self.text(&field.path);
        self.text(&field.value);
    }

    fn intent(&mut self, intent: &Intent) {
        match intent {
            Intent::Send {
                asset,
                recipient,
                amount,
            } => {
                self.u8(0);
                self.asset(asset);
                self.address(*recipient);
                self.u256(*amount);
            }
            Intent::Swap {
                sell,
                sell_amount,
                buy,
                buy_min,
            } => {
                self.u8(1);
                self.asset(sell);
                self.u256(*sell_amount);
                self.asset(buy);
                self.option(buy_min.as_ref(), |e, m| e.u256(*m));
            }
            Intent::Approve { asset, amount } => {
                self.u8(2);
                self.asset(asset);
                self.option(amount.as_ref(), |e, a| e.u256(*a));
            }
            Intent::SignIn => self.u8(3),
            Intent::NotSure => self.u8(4),
            Intent::Derived => self.u8(5),
            Intent::Decoy(pretext) => {
                self.u8(6);
                self.u8(match pretext {
                    Pretext::Claim => 0,
                    Pretext::SignIn => 1,
                    Pretext::Send => 2,
                    Pretext::Validate => 3,
                });
            }
        }
    }

    fn intent_status(&mut self, status: &IntentResult) {
        self.u8(match status {
            IntentResult::Matched => 0,
            IntentResult::Mismatch => 1,
            IntentResult::Unsure => 2,
            IntentResult::NotCompared => 3,
            IntentResult::Acknowledged => 4,
            IntentResult::Described => 5,
        });
    }

    fn delegation(&mut self, delegation: &Delegation) {
        self.address(delegation.delegate);
        self.u256(delegation.chain_id);
        self.u64(delegation.nonce);
        self.u8(u8::from(delegation.clears));
    }

    fn call(&mut self, call: &DecodedCall) {
        self.u8(call.depth);
        self.option(call.to.as_ref(), |e, to| e.address(*to));
        self.bytes.extend_from_slice(&call.selector);
        self.option(call.name.as_ref(), |e, n| e.text(n));
        self.list(&call.args, Self::field);
    }

    fn order_item(&mut self, item: &OrderItem) {
        self.asset(&item.asset);
        self.option(item.amount.as_ref(), |e, a| e.amount(a));
        self.u8(u8::from(item.any_of_collection));
        self.option(item.recipient.as_ref(), |e, r| e.address(*r));
    }

    fn typed_data(&mut self, typed: &TypedDataSummary) {
        self.u8(match typed.kind {
            TypedDataKind::Eip2612Permit => 0,
            TypedDataKind::Permit2Single => 1,
            TypedDataKind::Permit2Batch => 2,
            TypedDataKind::Permit2TransferFrom => 3,
            TypedDataKind::Permit2BatchTransferFrom => 4,
            TypedDataKind::SeaportOrder => 5,
            TypedDataKind::ContractAccountMessage => 6,
        });
        self.text(&typed.primary_type);
        self.option(typed.domain.name.as_ref(), |e, n| e.text(n));
        self.option(typed.domain.version.as_ref(), |e, v| e.text(v));
        self.text(&typed.domain.chain_id);
        self.text(&typed.domain.verifying_contract);
        self.option(typed.domain.verifying_contract_label.as_ref(), |e, l| {
            e.text(l);
        });
        self.list(&typed.grants, |e, g| {
            e.address(g.token);
            e.address(g.spender);
            e.amount(&g.amount);
            e.u8(u8::from(g.unlimited));
            e.option(g.expires_at.as_ref(), |e, t| e.u64(*t));
            e.u8(u8::from(g.single_use));
        });
        self.option(typed.order.as_ref(), |e, o| {
            e.list(&o.gives, Self::order_item);
            e.list(&o.gets, Self::order_item);
            e.list(&o.others_get, Self::order_item);
            e.u64(o.expires_at);
            e.option(o.zone.as_ref(), |e, z| e.address(*z));
        });
        self.list(&typed.fields, Self::field);
    }

    fn summary(&mut self, summary: &Summary) {
        self.u8(match summary.kind {
            SummaryKind::Transaction => 0,
            SummaryKind::PersonalMessage => 1,
            SummaryKind::TypedData => 2,
        });
        self.requester(&summary.requester);
        self.signer(summary.signer);
        self.address(summary.from);
        self.u64(summary.chain_id);
        self.text(&summary.chain_name);
        self.option(summary.transaction.as_ref(), Self::transaction);
        self.option(summary.message.as_ref(), |e, m| e.text(m));
        self.list(&summary.lines, Self::line);
        self.option(summary.simulation.as_ref(), Self::simulation);
        self.option(summary.typed_data.as_ref(), Self::typed_data);
        self.list(&summary.delegations, Self::delegation);
        self.list(&summary.calls, Self::call);
        self.option(summary.intent.as_ref(), Self::intent);
        self.option(summary.intent_status.as_ref(), Self::intent_status);
        self.option(summary.vault.as_ref(), |e, v| {
            e.address(v.safe);
            e.u8(match v.kind {
                VaultActionKind::Create => 0,
                VaultActionKind::ReplaceGuardian => 1,
                VaultActionKind::Transfer => 2,
                VaultActionKind::Other => 3,
                VaultActionKind::Queue => 4,
            });
        });
        self.option(summary.operator_grant.as_ref(), |e, g| {
            e.address(g.operator);
            e.text(&g.operator_label);
            e.u8(u8::from(g.operator_verified));
            e.address(g.collection);
            e.text(&g.collection_label);
            e.u8(u8::from(g.all_items));
            e.text(&g.lasts);
            e.u8(u8::from(g.leaves_nothing_now));
        });
    }

    fn outcome(&mut self, outcome: &PolicyOutcome) {
        match outcome {
            PolicyOutcome::Allowed => self.u8(0),
            PolicyOutcome::Caution { reasons } => {
                self.u8(1);
                self.reasons(reasons);
            }
            PolicyOutcome::Blocked { reasons } => {
                self.u8(2);
                self.reasons(reasons);
            }
            PolicyOutcome::Guarded { reasons } => {
                self.u8(3);
                self.reasons(reasons);
            }
        }
    }
}
