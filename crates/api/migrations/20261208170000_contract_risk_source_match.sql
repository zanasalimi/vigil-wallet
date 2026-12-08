-- Sourcify distinguishes a full match from a partial one; the risk verdict reports which.
-- NULL means "never read", not "unverified": an unverified contract is stored as 'none'.
ALTER TABLE contract_risk
    ADD COLUMN source_match TEXT CHECK (source_match IN ('full', 'partial', 'none'));
