use sqlx::PgPool;

use super::{PUSH_TOKEN_TTL_SECS, Store, StoreError, to_i64};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushProvider {
    Expo,
    Fcm,
    Apns,
}

impl PushProvider {
    fn as_str(self) -> &'static str {
        match self {
            Self::Expo => "expo",
            Self::Fcm => "fcm",
            Self::Apns => "apns",
        }
    }
}

/// A provider and its token, which is all the backend knows about a device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushToken {
    pub provider: PushProvider,
    pub token: String,
}

impl Store {
    /// Registers a token, or refreshes its date.
    pub async fn register_push_token(&self, token: &PushToken, now: u64) -> Result<(), StoreError> {
        sqlx::query!(
            r#"INSERT INTO push_tokens (provider, token, registered_on)
               VALUES ($2, $3, (to_timestamp($1::bigint::double precision) AT TIME ZONE 'UTC')::date)
               ON CONFLICT (provider, token)
               DO UPDATE SET registered_on = EXCLUDED.registered_on"#,
            to_i64(now)?,
            token.provider.as_str(),
            token.token
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Removes a token. Removing one that is not registered is not an error.
    pub async fn remove_push_token(&self, token: &PushToken) -> Result<(), StoreError> {
        sqlx::query!(
            "DELETE FROM push_tokens WHERE provider = $1 AND token = $2",
            token.provider.as_str(),
            token.token
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

pub(super) async fn prune(pool: &PgPool, now: u64) -> Result<(), StoreError> {
    sqlx::query!(
        r#"DELETE FROM push_tokens
           WHERE registered_on < (to_timestamp($1::bigint::double precision) AT TIME ZONE 'UTC')::date"#,
        to_i64(now.saturating_sub(PUSH_TOKEN_TTL_SECS))?
    )
    .execute(pool)
    .await?;
    Ok(())
}
