-- Which kind of wake to send: a data-only message for Android, the fixed placeholder for iOS.
-- Tokens registered before the app reported it keep NULL and get the placeholder, which is
-- never silent, so an old install is woken in the way that cannot be missed.
ALTER TABLE push_tokens
    ADD COLUMN platform TEXT CHECK (platform IN ('android', 'ios'));
