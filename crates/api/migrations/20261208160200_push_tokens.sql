-- Broadcast wake targets. A token is stored with its provider and the day it was last
-- registered, and with nothing that links it to a person, a persona or an address.
CREATE TABLE push_tokens (
    provider      TEXT NOT NULL CHECK (provider IN ('expo', 'fcm', 'apns')),
    token         TEXT NOT NULL CHECK (octet_length(token) BETWEEN 1 AND 512),
    registered_on DATE NOT NULL,
    PRIMARY KEY (provider, token)
);

CREATE INDEX push_tokens_registered_on ON push_tokens (registered_on);
