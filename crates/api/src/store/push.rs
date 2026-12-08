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

    fn from_str(text: &str) -> Option<Self> {
        Some(match text {
            "expo" => Self::Expo,
            "fcm" => Self::Fcm,
            "apns" => Self::Apns,
            _ => return None,
        })
    }
}

/// The operating system of a device, which decides the shape of its wake.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushPlatform {
    Android,
    Ios,
}

impl PushPlatform {
    fn as_str(self) -> &'static str {
        match self {
            Self::Android => "android",
            Self::Ios => "ios",
        }
    }

    fn from_str(text: &str) -> Option<Self> {
        match text {
            "android" => Some(Self::Android),
            "ios" => Some(Self::Ios),
            _ => None,
        }
    }
}

/// A provider and its token, which is all the backend knows about a device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushToken {
    pub provider: PushProvider,
    pub token: String,
    pub platform: Option<PushPlatform>,
}

impl Store {
    /// Registers a token, or refreshes its date and platform.
    pub async fn register_push_token(&self, token: &PushToken, now: u64) -> Result<(), StoreError> {
        sqlx::query!(
            r#"INSERT INTO push_tokens (provider, token, registered_on, platform)
               VALUES ($2, $3, (to_timestamp($1::bigint::double precision) AT TIME ZONE 'UTC')::date, $4)
               ON CONFLICT (provider, token)
               DO UPDATE SET registered_on = EXCLUDED.registered_on,
                             platform = COALESCE(EXCLUDED.platform, push_tokens.platform)"#,
            to_i64(now)?,
            token.provider.as_str(),
            token.token,
            token.platform.map(PushPlatform::as_str)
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

    /// The tokens after `after` in a fixed order, at most `limit`, for a broadcast that walks
    /// the table page by page.
    pub async fn push_tokens_after(
        &self,
        after: Option<&PushToken>,
        limit: usize,
    ) -> Result<Vec<PushToken>, StoreError> {
        let limit = to_i64(u64::try_from(limit).map_err(|_| StoreError::OutOfRange)?)?;
        let (provider, token) = after.map_or(("", ""), |t| (t.provider.as_str(), t.token.as_str()));
        let rows = sqlx::query!(
            r#"SELECT provider, token, platform FROM push_tokens
               WHERE (provider, token) > ($1, $2)
               ORDER BY provider, token
               LIMIT $3"#,
            provider,
            token,
            limit
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|row| {
                Ok(PushToken {
                    provider: PushProvider::from_str(&row.provider)
                        .ok_or(StoreError::OutOfRange)?,
                    token: row.token,
                    platform: row
                        .platform
                        .as_deref()
                        .map(|p| PushPlatform::from_str(p).ok_or(StoreError::OutOfRange))
                        .transpose()?,
                })
            })
            .collect()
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
