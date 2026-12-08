//! Levels and stable reason codes.

/// Declaration order is the display order within a level, and the order is part of the
/// contract: reorder only with a deliberate change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ReasonCode {
    // Danger
    PhishingDomain,
    PhishingAddress,
    HackFlagRed,
    Delegation7702Unknown,
    UnlimitedApprovalRiskySpender,
    ApprovalToEoa,
    PermitFarExpiry,
    PredictedRevert,
    // Caution
    SimulationFailed,
    SimulationUnavailable,
    EnvOpcodeOnValuePath,
    UnknownTokenOutflow,
    SpenderUnknown,
    SpenderUnverified,
    SpenderYoung,
    UnlimitedApproval,
    UpgradeableContract,
    HackFlagCaution,
}

impl ReasonCode {
    #[must_use]
    pub const fn level(self) -> Level {
        match self {
            Self::PhishingDomain
            | Self::PhishingAddress
            | Self::HackFlagRed
            | Self::Delegation7702Unknown
            | Self::UnlimitedApprovalRiskySpender
            | Self::ApprovalToEoa
            | Self::PermitFarExpiry
            | Self::PredictedRevert => Level::Danger,
            Self::SimulationFailed
            | Self::SimulationUnavailable
            | Self::EnvOpcodeOnValuePath
            | Self::UnknownTokenOutflow
            | Self::SpenderUnknown
            | Self::SpenderUnverified
            | Self::SpenderYoung
            | Self::UnlimitedApproval
            | Self::UpgradeableContract
            | Self::HackFlagCaution => Level::Caution,
        }
    }

    /// Wire name; never changes once shipped.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::PhishingDomain => "phishing_domain",
            Self::PhishingAddress => "phishing_address",
            Self::HackFlagRed => "hack_flag_red",
            Self::Delegation7702Unknown => "delegation_7702_unknown",
            Self::UnlimitedApprovalRiskySpender => "unlimited_approval_risky_spender",
            Self::ApprovalToEoa => "approval_to_eoa",
            Self::PermitFarExpiry => "permit_far_expiry",
            Self::PredictedRevert => "predicted_revert",
            Self::SimulationFailed => "simulation_failed",
            Self::SimulationUnavailable => "simulation_unavailable",
            Self::EnvOpcodeOnValuePath => "env_opcode_on_value_path",
            Self::UnknownTokenOutflow => "unknown_token_outflow",
            Self::SpenderUnknown => "spender_unknown",
            Self::SpenderUnverified => "spender_unverified",
            Self::SpenderYoung => "spender_young",
            Self::UnlimitedApproval => "unlimited_approval",
            Self::UpgradeableContract => "upgradeable_contract",
            Self::HackFlagCaution => "hack_flag_caution",
        }
    }
}

/// `Safe < Caution < Danger`, so the overall level is the maximum.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Level {
    Safe,
    Caution,
    Danger,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reason {
    pub code: ReasonCode,
    pub level: Level,
    /// Plain English, specific to this request.
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub level: Level,
    /// Most severe first, then by code order, then in discovery order.
    pub reasons: Vec<Reason>,
}

impl Verdict {
    /// Danger blocks signing.
    #[must_use]
    pub fn is_blocking(&self) -> bool {
        self.level == Level::Danger
    }

    /// Only a predicted revert may be overridden by the user (it costs gas, not funds); any
    /// other danger reason cannot.
    #[must_use]
    pub fn is_overridable(&self) -> bool {
        self.is_blocking()
            && self
                .reasons
                .iter()
                .filter(|r| r.level == Level::Danger)
                .all(|r| r.code == ReasonCode::PredictedRevert)
    }
}
