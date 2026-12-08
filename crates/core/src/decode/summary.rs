pub use crate::reason::ReasonCode;

/// How loudly the app should present a finding. Ordered so that `max` gives the overall level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Severity {
    Info,
    Caution,
    Red,
}

/// One plain-language line of a summary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub severity: Severity,
    pub reason: Option<ReasonCode>,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SummaryKind {
    Transaction,
    PersonalMessage,
    TypedData,
    Authorization,
}

/// What the user is about to sign, in order of appearance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub kind: SummaryKind,
    pub items: Vec<Item>,
}

impl Summary {
    pub(crate) fn new(kind: SummaryKind) -> Self {
        Self {
            kind,
            items: Vec::new(),
        }
    }

    pub(crate) fn info(&mut self, text: impl Into<String>) {
        self.items.push(Item {
            severity: Severity::Info,
            reason: None,
            text: text.into(),
        });
    }

    pub(crate) fn flag(&mut self, severity: Severity, reason: ReasonCode, text: impl Into<String>) {
        self.items.push(Item {
            severity,
            reason: Some(reason),
            text: text.into(),
        });
    }

    /// Most severe item; `Info` for an empty summary.
    pub fn severity(&self) -> Severity {
        self.items
            .iter()
            .map(|i| i.severity)
            .max()
            .unwrap_or(Severity::Info)
    }

    /// Distinct reasons in order of first appearance.
    pub fn reasons(&self) -> Vec<ReasonCode> {
        let mut out: Vec<ReasonCode> = Vec::new();
        for reason in self.items.iter().filter_map(|i| i.reason) {
            if !out.contains(&reason) {
                out.push(reason);
            }
        }
        out
    }

    pub fn refusal_reasons(&self) -> Vec<ReasonCode> {
        self.reasons()
            .into_iter()
            .filter(|r| r.is_refusal())
            .collect()
    }
}

/// The request must not be signed. Nothing here is user data, so it is safe to log.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("signing request refused")]
pub struct Refusal {
    pub reasons: Vec<ReasonCode>,
}

impl Refusal {
    pub(crate) fn new(reason: ReasonCode) -> Self {
        Self {
            reasons: vec![reason],
        }
    }

    pub(crate) fn malformed() -> Self {
        Self::new(ReasonCode::MalformedInput)
    }
}
