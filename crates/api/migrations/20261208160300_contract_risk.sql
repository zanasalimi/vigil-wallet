-- Global risk facts per contract, shared by every user of the backend.
CREATE TABLE contract_risk (
    chain_id         BIGINT      NOT NULL CHECK (chain_id > 0),
    address          BYTEA       NOT NULL CHECK (octet_length(address) = 20),
    first_seen_block BIGINT      CHECK (first_seen_block >= 0),
    source_verified  BOOLEAN,
    upgradeable      BOOLEAN,
    checked_at       TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (chain_id, address)
);
