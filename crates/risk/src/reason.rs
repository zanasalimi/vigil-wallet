//! Levels and stable reason codes.

/// Declaration order is the display order within a level, and the order is part of the
/// contract: reorder only with a deliberate change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ReasonCode {
    // Danger
    PhishingDomain,
    PhishingAddress,
    HackFlagRed,
    Eip7702NotAllowed,
    SpenderIsEoa,
    // Caution
    FarExpiry,
    SimulationReverted,
    SimulationFailed,
    VerdictUnavailable,
    EnvOpcodeOnValuePath,
    UnknownTokenOutflow,
    SpenderUnknown,
    UnverifiedContract,
    SpenderYoung,
    UnlimitedApproval,
    UpgradeableContract,
    RiskIncomplete,
    HackFlagCaution,
}

impl ReasonCode {
    #[must_use]
    pub const fn level(self) -> Level {
        match self {
            Self::PhishingDomain
            | Self::PhishingAddress
            | Self::HackFlagRed
            | Self::Eip7702NotAllowed
            | Self::SpenderIsEoa => Level::Danger,
            Self::FarExpiry
            | Self::SimulationReverted
            | Self::SimulationFailed
            | Self::VerdictUnavailable
            | Self::EnvOpcodeOnValuePath
            | Self::UnknownTokenOutflow
            | Self::SpenderUnknown
            | Self::UnverifiedContract
            | Self::SpenderYoung
            | Self::UnlimitedApproval
            | Self::UpgradeableContract
            | Self::RiskIncomplete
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
            Self::Eip7702NotAllowed => "eip7702_not_allowed",
            Self::SpenderIsEoa => "spender_is_eoa",
            Self::FarExpiry => "far_expiry",
            Self::SimulationReverted => "simulation_reverted",
            Self::SimulationFailed => "simulation_failed",
            Self::VerdictUnavailable => "verdict_unavailable",
            Self::EnvOpcodeOnValuePath => "env_opcode_on_value_path",
            Self::UnknownTokenOutflow => "unknown_token_outflow",
            Self::SpenderUnknown => "spender_unknown",
            Self::UnverifiedContract => "unverified_contract",
            Self::SpenderYoung => "spender_young",
            Self::UnlimitedApproval => "unlimited_approval",
            Self::UpgradeableContract => "upgradeable_contract",
            Self::RiskIncomplete => "risk_incomplete",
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

    /// A simulated revert carries a confirmation the user may accept (it costs gas, not
    /// funds). Any danger reason removes that option.
    #[must_use]
    pub fn is_overridable(&self) -> bool {
        !self.is_blocking()
            && self
                .reasons
                .iter()
                .any(|r| r.code == ReasonCode::SimulationReverted)
    }
}
