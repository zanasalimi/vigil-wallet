-- Global facts about contracts, published to the signed feed. A flag names a contract, never
-- a user: nothing here may hold an address that belongs to a person.
CREATE TABLE flags (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chain_id     BIGINT      NOT NULL CHECK (chain_id > 0),
    address      BYTEA       NOT NULL CHECK (octet_length(address) = 20),
    kind         TEXT        NOT NULL CHECK (kind IN (
                     'proxy_upgrade', 'ownership_change', 'transfer_burst', 'hacked_list',
                     'vault_tx_queued', 'vault_config_change', 'vault_no_expiry')),
    severity     TEXT        NOT NULL CHECK (severity IN ('caution', 'red')),
    block_number BIGINT      NOT NULL CHECK (block_number >= 0),
    tx_hash      BYTEA       CHECK (tx_hash IS NULL OR octet_length(tx_hash) = 32),
    log_index    BIGINT      CHECK (log_index IS NULL OR log_index >= 0),
    published_at TIMESTAMPTZ NOT NULL,
    -- The severity is a function of the kind; the constraint keeps the two from drifting.
    CONSTRAINT flags_severity_matches_kind CHECK (
        (kind IN ('proxy_upgrade', 'ownership_change')) = (severity = 'caution')),
    -- Two rows with the same key describe the same on-chain fact. Hacked-list flags have no
    -- transaction, so NULLs must compare equal.
    CONSTRAINT flags_one_per_fact UNIQUE NULLS NOT DISTINCT
        (chain_id, address, kind, tx_hash, log_index)
);

CREATE INDEX flags_published_at ON flags (published_at);

-- The last block the watcher fully processed on each chain. The feed reports it as "watcher
-- last seen", and the watcher resumes from it.
CREATE TABLE watcher_cursors (
    chain_id     BIGINT PRIMARY KEY CHECK (chain_id > 0),
    block_number BIGINT NOT NULL CHECK (block_number >= 0),
    block_hash   BYTEA  NOT NULL CHECK (octet_length(block_hash) = 32)
);
