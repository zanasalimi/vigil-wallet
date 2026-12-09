-- Registration accepts only Expo tokens, which the push service can route. Raw FCM and APNs
-- tokens were accepted earlier but could never be delivered, so they are dropped here rather
-- than left to fail the constraint.
DELETE FROM push_tokens WHERE provider <> 'expo';

ALTER TABLE push_tokens DROP CONSTRAINT push_tokens_provider_check;
ALTER TABLE push_tokens ADD CONSTRAINT push_tokens_provider_check CHECK (provider = 'expo');
