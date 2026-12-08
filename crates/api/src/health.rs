//! `GET /health`: whether Postgres and Redis answer, and nothing else about the server.

use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Serialize;

use crate::AppState;

const CHECK_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Serialize)]
pub(crate) struct Health {
    status: Status,
    checks: Checks,
}

#[derive(Serialize)]
struct Checks {
    postgres: Status,
    redis: Status,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Ok,
    Fail,
}

pub(crate) async fn health(State(state): State<AppState>) -> (StatusCode, Json<Health>) {
    let (postgres, redis) = tokio::join!(postgres(&state), redis(&state));
    let healthy = postgres == Status::Ok && redis == Status::Ok;
    let (code, status) = if healthy {
        (StatusCode::OK, Status::Ok)
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, Status::Fail)
    };
    (
        code,
        Json(Health {
            status,
            checks: Checks { postgres, redis },
        }),
    )
}

async fn postgres(state: &AppState) -> Status {
    let ping = async {
        let mut conn = state.pool.acquire().await?;
        sqlx::Connection::ping(&mut *conn).await
    };
    status(tokio::time::timeout(CHECK_TIMEOUT, ping).await)
}

async fn redis(state: &AppState) -> Status {
    let mut redis = state.redis.clone();
    let command = redis::cmd("PING");
    let ping = command.query_async::<String>(&mut redis);
    status(tokio::time::timeout(CHECK_TIMEOUT, ping).await)
}

fn status<T, E>(outcome: Result<Result<T, E>, tokio::time::error::Elapsed>) -> Status {
    match outcome {
        Ok(Ok(_)) => Status::Ok,
        _ => Status::Fail,
    }
}
