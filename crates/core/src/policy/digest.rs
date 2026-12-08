//! The two digests of the signing flow: the one a signature is made over, and the one the
//! user confirms. The confirmation covers every field of the sheet, so what the user saw is
//! exactly what a signature releases.

use alloy_primitives::{Address, U256};
use sha2::{Digest, Sha256};

use super::types::{
    Amount, ApprovalChange, ApprovalStandard, Asset, PolicyOutcome, ReasonCode, Requester,
    Severity, SignRequest, Signer, Simulation, SimulationStatus, Summary, SummaryKind, SummaryLine,
    TransactionSummary,
};

const SIGN_DOMAIN: &[u8] = b"vigil-sign-v1";
const CONFIRM_DOMAIN: &[u8] = b"vigil-confirm-v1";

const KIND_TRANSACTION: u8 = 0x01;
const KIND_PERSONAL_MESSAGE: u8 = 0x02;
const KIND_TYPED_DATA: u8 = 0x03;

/// `SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian || payload)`, where the
/// payload is the request bytes exactly as given. The server computes the same value from
/// the bytes it simulated.
pub fn signing_digest(request: &SignRequest) -> [u8; 32] {
    let (kind, payload) = match request {
        SignRequest::Transaction { tx, .. } => (KIND_TRANSACTION, tx),
        SignRequest::PersonalMessage { message, .. } => (KIND_PERSONAL_MESSAGE, message),
        SignRequest::TypedData { json, .. } => (KIND_TYPED_DATA, json),
    };
    Sha256::new()
        .chain_update(SIGN_DOMAIN)
        .chain_update([kind])
        .chain_update(request.chain_id().to_be_bytes())
        .chain_update(payload)
        .finalize()
        .into()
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
        }
    }
}
