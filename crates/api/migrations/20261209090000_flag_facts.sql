-- What each flag says beyond its kind: counts for a drain, the old and new implementation of
-- an upgrade, the item a vault queued. Public facts about contracts, never about a user.
--
-- A flag published before this column existed has no facts to give and would reach the app as
-- a flag it cannot explain, so the feed is rebuilt instead: the watcher republishes the
-- hacked list at once and finds anything new from the chain.
DELETE FROM flags;

ALTER TABLE flags
    ADD COLUMN facts JSONB NOT NULL
        CHECK (jsonb_typeof(facts) = 'object' AND octet_length(facts::text) <= 1024);
