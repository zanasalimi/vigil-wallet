use vigil_core::signing as core;

/// Which key signs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Signer {
    /// `m/44'/60'/0'/0/index`, index below 2^31.
    Derived { index: u32 },
    /// 0 to 7, as listed by `Session::imported_keys`.
    Imported { slot: u8 },
}

impl From<Signer> for core::Signer {
    fn from(signer: Signer) -> Self {
        match signer {
            Signer::Derived { index } => Self::Derived { index },
            Signer::Imported { slot } => Self::Imported { slot },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SignRequest {
    /// Unsigned EIP-2718 or EIP-155 legacy encoding.
    Transaction {
        signer: Signer,
        chain_id: u64,
        tx: Vec<u8>,
    },
    PersonalMessage {
        signer: Signer,
        chain_id: u64,
        message: Vec<u8>,
    },
    /// EIP-712 JSON.
    TypedData {
        signer: Signer,
        chain_id: u64,
        json: Vec<u8>,
    },
}

impl SignRequest {
    pub(super) fn as_core(&self) -> core::SignRequest<'_> {
        match self {
            Self::Transaction {
                signer,
                chain_id,
                tx,
            } => core::SignRequest::Transaction {
                signer: (*signer).into(),
                chain_id: *chain_id,
                tx,
            },
            Self::PersonalMessage {
                signer,
                chain_id,
                message,
            } => core::SignRequest::PersonalMessage {
                signer: (*signer).into(),
                chain_id: *chain_id,
                message,
            },
            Self::TypedData {
                signer,
                chain_id,
                json,
            } => core::SignRequest::TypedData {
                signer: (*signer).into(),
                chain_id: *chain_id,
                json,
            },
        }
    }
}
