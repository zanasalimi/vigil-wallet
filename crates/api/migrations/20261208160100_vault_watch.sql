-- Public watch set for Safes with a Delay module. No device, token or address of a person is
-- attached; an entry lives for 30 days unless it is added again.
CREATE TABLE vault_watch (
    chain_id     BIGINT      NOT NULL CHECK (chain_id > 0),
    safe         BYTEA       NOT NULL CHECK (octet_length(safe) = 20),
    delay_module BYTEA       NOT NULL CHECK (octet_length(delay_module) = 20),
    expires_at   TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (chain_id, safe, delay_module)
);

CREATE INDEX vault_watch_expires_at ON vault_watch (expires_at);
