-- Let each escrow payment back only one application.
--
-- vendors.escrow_tx keeps the signature of the vendor's original payment.
-- payment_tx cannot do this: approving or rejecting replaces it with the
-- signature of the release or refund.
--
-- How to run: paste the whole file into the Supabase SQL Editor and run it,
-- BEFORE deploying the app code that writes escrow_tx. Safe to run more than once.
-- It fills the new column for payments still in escrow and changes nothing else.
--
-- Keep the end state in step with supabase/schema.sql.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS escrow_tx TEXT;

LOCK TABLE public.vendors IN ACCESS EXCLUSIVE MODE;

-- While a payment is in escrow, payment_tx still holds the original signature.
-- For applications already approved or rejected it has been replaced, so theirs
-- stay null. The API refuses payments older than a day, so those cannot be reused.
DO $$
DECLARE
  bad TEXT;
BEGIN
  SELECT string_agg(ids, '; ') INTO bad FROM (
    SELECT string_agg(id::text, ', ' ORDER BY id) AS ids
      FROM public.vendors
     WHERE payment_status = 'escrowed' AND payment_tx IS NOT NULL
     GROUP BY payment_tx HAVING count(*) > 1
  ) AS shared;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'FairOps migration stopped, nothing was changed. These vendors rows share one escrow payment: %. Work out which one was really paid before approving or rejecting any of them, then run this again.', bad
      USING ERRCODE = 'unique_violation';
  END IF;
END
$$;

UPDATE public.vendors
   SET escrow_tx = payment_tx
 WHERE escrow_tx IS NULL AND payment_status = 'escrowed' AND payment_tx IS NOT NULL;

-- The API matches on this name, so do not rename it.
CREATE UNIQUE INDEX IF NOT EXISTS vendors_one_application_per_payment
  ON public.vendors (escrow_tx);

COMMIT;
