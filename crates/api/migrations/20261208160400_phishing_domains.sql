-- Change log of the phishing block and allow lists. A row is one domain entering or leaving
-- a list; the current list is the newest row per domain, and `seq` is the feed cursor.
CREATE TABLE phishing_domains (
    seq        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    list       TEXT        NOT NULL CHECK (list IN ('block', 'allow')),
    domain     TEXT        NOT NULL CHECK (
                   char_length(domain) BETWEEN 1 AND 253
                   AND domain ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'),
    present    BOOLEAN     NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX phishing_domains_latest ON phishing_domains (list, domain, seq DESC);
CREATE INDEX phishing_domains_changed_at ON phishing_domains (changed_at);

-- When the upstream lists were last fetched. The app's freshness rule reads it.
CREATE TABLE phishing_source (
    only_row   BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
    updated_at TIMESTAMPTZ NOT NULL
);
