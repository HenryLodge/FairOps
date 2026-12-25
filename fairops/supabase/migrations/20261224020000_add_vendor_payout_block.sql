-- Let the app finish an escrow payout that was interrupted, without paying twice.
--
-- While a release or refund is in progress, payment_tx holds its signature and
-- this column holds the last Solana block it can land in. After that block, a
-- payout that is not on the chain never will be. Null when no payout is in progress.
--
-- How to run: paste the whole file into the Supabase SQL Editor and run it,
-- BEFORE deploying the app code that uses it. Safe to run more than once. It
-- changes no existing rows.
--
-- Keep the end state in step with supabase/schema.sql.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS payout_last_valid_block BIGINT;

COMMIT;
