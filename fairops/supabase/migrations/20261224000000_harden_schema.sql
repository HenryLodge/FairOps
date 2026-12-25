-- Harden the FairOps schema: value checks, uniqueness, indexes, row-level security.
--
-- How to run: paste the whole file into the Supabase SQL Editor and run it.
-- It is one transaction, so it applies completely or not at all, and it is safe
-- to run more than once. It never deletes or changes your rows. If existing rows
-- break a rule, it stops with a message listing every problem and a few row ids.
--
-- Keep the end state in step with supabase/schema.sql.

BEGIN;

-- Give up rather than queue behind a long-running query and block the app.
SET LOCAL lock_timeout = '10s';

-- Databases older than the first migration may lack this column.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS default_booth_fee BIGINT;

-- Hold off writes so rows cannot change between the check below and the constraints.
LOCK TABLE public.events, public.vendors, public.layouts,
           public.copilot_messages, public.profiles
  IN ACCESS EXCLUSIVE MODE;

-- 1. Check existing rows and report every problem at once.
DO $$
DECLARE
  rule     RECORD;
  bad      BIGINT;
  examples TEXT;
  problems TEXT := '';
BEGIN
  FOR rule IN
    SELECT * FROM (VALUES
      ('vendors', 'vendor_type must be food, game, merch or ride',
        $q$vendor_type NOT IN ('food', 'game', 'merch', 'ride')$q$),
      ('vendors', 'status must be pending, approved or rejected, and not null',
        $q$status IS NULL OR status NOT IN ('pending', 'approved', 'rejected')$q$),
      ('vendors', 'payment_status must be unpaid, escrowed, confirmed or refunded, and not null',
        $q$payment_status IS NULL OR payment_status NOT IN ('unpaid', 'escrowed', 'confirmed', 'refunded')$q$),
      ('vendors', 'space_needed must be at least 1',
        $q$space_needed < 1$q$),
      ('vendors', 'booth_fee must be null or greater than 0',
        $q$booth_fee <= 0$q$),
      ('vendors', 'only one application per user per event (event_id, user_id)',
        $q$(event_id, user_id) IN (SELECT event_id, user_id FROM public.vendors
             WHERE user_id IS NOT NULL GROUP BY event_id, user_id HAVING count(*) > 1)$q$),
      ('events', 'default_booth_fee must be null or greater than 0',
        $q$default_booth_fee <= 0$q$),
      ('events', 'expected_attendance must be null or at least 0',
        $q$expected_attendance < 0$q$),
      ('layouts', 'is_active must not be null',
        $q$is_active IS NULL$q$),
      ('layouts', 'only one active layout per event',
        $q$is_active AND event_id IN (SELECT event_id FROM public.layouts
             WHERE is_active GROUP BY event_id HAVING count(*) > 1)$q$),
      ('copilot_messages', 'role must be user or assistant',
        $q$role NOT IN ('user', 'assistant')$q$)
    ) AS r(tbl, description, bad_when)
  LOOP
    EXECUTE format(
      'SELECT count(*), array_to_string((array_agg(id::text ORDER BY id))[1:5], '', '')
         FROM public.%I WHERE %s', rule.tbl, rule.bad_when)
      INTO bad, examples;
    IF bad > 0 THEN
      problems := problems || format(E'\n- %s: %s. %s row(s) break this, e.g. id %s',
                                     rule.tbl, rule.description, bad, examples);
    END IF;
  END LOOP;

  IF problems <> '' THEN
    RAISE EXCEPTION 'FairOps migration stopped, nothing was changed. Fix these rows, then run it again:%', problems
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- 2. Allowed values. Dropped and re-added so a rerun always ends with these definitions.
ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_expected_attendance_check,
  DROP CONSTRAINT IF EXISTS events_default_booth_fee_check,
  ADD CONSTRAINT events_expected_attendance_check
    CHECK (expected_attendance IS NULL OR expected_attendance >= 0),
  ADD CONSTRAINT events_default_booth_fee_check
    CHECK (default_booth_fee IS NULL OR default_booth_fee > 0);

ALTER TABLE public.vendors
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN payment_status SET NOT NULL,
  DROP CONSTRAINT IF EXISTS vendors_vendor_type_check,
  DROP CONSTRAINT IF EXISTS vendors_status_check,
  DROP CONSTRAINT IF EXISTS vendors_payment_status_check,
  DROP CONSTRAINT IF EXISTS vendors_space_needed_check,
  DROP CONSTRAINT IF EXISTS vendors_booth_fee_check,
  ADD CONSTRAINT vendors_vendor_type_check
    CHECK (vendor_type IN ('food', 'game', 'merch', 'ride')),
  ADD CONSTRAINT vendors_status_check
    CHECK (status IN ('pending', 'approved', 'rejected')),
  ADD CONSTRAINT vendors_payment_status_check
    CHECK (payment_status IN ('unpaid', 'escrowed', 'confirmed', 'refunded')),
  ADD CONSTRAINT vendors_space_needed_check
    CHECK (space_needed >= 1),
  ADD CONSTRAINT vendors_booth_fee_check
    CHECK (booth_fee IS NULL OR booth_fee > 0);

ALTER TABLE public.layouts
  ALTER COLUMN is_active SET NOT NULL;

ALTER TABLE public.copilot_messages
  DROP CONSTRAINT IF EXISTS copilot_messages_role_check,
  ADD CONSTRAINT copilot_messages_role_check
    CHECK (role IN ('user', 'assistant'));

-- 3. Uniqueness. The API matches on these two names, so do not rename them.
-- Rows with a null user_id never conflict with each other.
CREATE UNIQUE INDEX IF NOT EXISTS vendors_one_application_per_event
  ON public.vendors (event_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS layouts_one_active_per_event
  ON public.layouts (event_id) WHERE is_active;

-- 4. Indexes for the queries the app runs.
CREATE INDEX IF NOT EXISTS idx_events_organizer_created
  ON public.events (organizer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendors_user_created
  ON public.vendors (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendors_event_created
  ON public.vendors (event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_copilot_messages_event_created
  ON public.copilot_messages (event_id, created_at);
-- Not covered by layouts_one_active_per_event, which skips inactive layouts:
-- deleting an event has to find those too.
CREATE INDEX IF NOT EXISTS idx_layouts_event
  ON public.layouts (event_id);

-- The UNIQUE constraint on auth0_sub already provides this index.
DROP INDEX IF EXISTS public.idx_profiles_auth0_sub;

-- 5. Lock the tables to the server.
-- There are deliberately no policies. The browser never talks to Supabase: only
-- the Next.js server does, with the service_role key, which bypasses row-level
-- security. Users are Auth0 users, so auth.uid() would not identify them and a
-- policy could not tell them apart. With RLS on and no policies, the anon and
-- authenticated roles see and change nothing, even if a grant is added by mistake.
-- Permission checks live in the API routes. Supabase's "RLS enabled, no policy"
-- notice is expected.
ALTER TABLE public.events           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.layouts          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copilot_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles         ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.events, public.vendors, public.layouts,
              public.copilot_messages, public.profiles
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.events, public.vendors, public.layouts,
             public.copilot_messages, public.profiles
  TO service_role;

COMMIT;
