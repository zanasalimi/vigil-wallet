#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use vigil_api::db::{self, SchemaError};

#[tokio::test]
async fn api_refuses_a_database_that_was_never_migrated() {
    let backend = common::start().await;
    let pool = common::api_pool(&backend).await;

    assert!(matches!(
        db::check_schema(&pool).await,
        Err(SchemaError::NotMigrated)
    ));
}

#[tokio::test]
async fn migrating_twice_is_harmless_and_the_api_accepts_the_result() {
    let backend = common::start_migrated().await;
    db::migrate(&backend.owner_url).await.unwrap();

    let pool = common::api_pool(&backend).await;
    db::check_schema(&pool).await.unwrap();
}

#[tokio::test]
async fn api_refuses_a_schema_from_a_different_release() {
    let backend = common::start_migrated().await;
    let owner = db::connect_owner(&backend.owner_url).await.unwrap();
    sqlx::raw_sql("UPDATE _sqlx_migrations SET version = version + 1")
        .execute(&owner)
        .await
        .unwrap();

    let pool = common::api_pool(&backend).await;
    assert!(matches!(
        db::check_schema(&pool).await,
        Err(SchemaError::VersionMismatch)
    ));
}

#[tokio::test]
async fn api_role_cannot_change_the_schema_or_its_history() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;

    for statement in [
        "CREATE TABLE intruder (id BIGINT PRIMARY KEY)",
        "DELETE FROM _sqlx_migrations",
        "UPDATE _sqlx_migrations SET success = false",
    ] {
        let error = sqlx::raw_sql(statement).execute(&pool).await.unwrap_err();
        let code = error.as_database_error().unwrap().code().unwrap();
        // 42501 is insufficient_privilege.
        assert_eq!(code, "42501", "{statement}");
    }
}
