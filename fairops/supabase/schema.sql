-- FairOps schema for a new project.
-- Run this in the Supabase SQL Editor (Dashboard → SQL Editor → New query).
-- Creates: events, vendors, layouts, copilot_messages, profiles
--
-- Already have a FairOps database? Run the files in supabase/migrations/ in
-- order instead: this file does not change tables that already exist.
-- Running the migrations after this file is also fine.

-- 1. Events (booth fees are in lamports)
CREATE TABLE IF NOT EXISTS events (
  id                  UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  organizer_id        TEXT NOT NULL,
  name                TEXT NOT NULL,
  date                DATE NOT NULL,
  location            TEXT NOT NULL,
  expected_attendance INTEGER,
  venue_width         INTEGER,
  venue_height        INTEGER,
  description         TEXT,
  organizer_wallet    TEXT,
  default_booth_fee   BIGINT,
  venue_lat           DOUBLE PRECISION,
  venue_lng           DOUBLE PRECISION,
  venue_bounds        JSONB,
  venue_metrics       JSONB,
  drawn_shapes        JSONB,
  attractions         JSONB DEFAULT '{}',
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT events_expected_attendance_check
    CHECK (expected_attendance IS NULL OR expected_attendance >= 0),
  CONSTRAINT events_default_booth_fee_check
    CHECK (default_booth_fee IS NULL OR default_booth_fee > 0)
);

-- 2. Vendors (applications + payment state per event)
CREATE TABLE IF NOT EXISTS vendors (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id         TEXT,
  booth_name      TEXT NOT NULL,
  vendor_type     TEXT NOT NULL,
  description     TEXT,
  space_needed    INTEGER DEFAULT 1,
  power_needed    BOOLEAN DEFAULT FALSE,
  status          TEXT NOT NULL DEFAULT 'pending',
  booth_fee       BIGINT,
  payment_status  TEXT NOT NULL DEFAULT 'unpaid',
  payment_tx      TEXT,
  wallet_address  TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  -- The vendor's original payment. payment_tx is replaced on release or refund.
  escrow_tx       TEXT,
  -- Last Solana block an unfinished release or refund can land in. Null when none is in progress.
  payout_last_valid_block BIGINT,
  CONSTRAINT vendors_vendor_type_check
    CHECK (vendor_type IN ('food', 'game', 'merch', 'ride')),
  CONSTRAINT vendors_status_check
    CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT vendors_payment_status_check
    CHECK (payment_status IN ('unpaid', 'escrowed', 'confirmed', 'refunded')),
  CONSTRAINT vendors_space_needed_check
    CHECK (space_needed >= 1),
  CONSTRAINT vendors_booth_fee_check
    CHECK (booth_fee IS NULL OR booth_fee > 0)
);

-- 3. AI-generated layouts
CREATE TABLE IF NOT EXISTS layouts (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id     UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  layout_data  JSONB NOT NULL,
  reasoning    TEXT,
  is_active    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Copilot chat history
CREATE TABLE IF NOT EXISTS copilot_messages (
  id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id   UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT copilot_messages_role_check
    CHECK (role IN ('user', 'assistant'))
);

-- 5. Profiles (account setup: role choice + optional info; links Auth0 user to role when JWT has none)
CREATE TABLE IF NOT EXISTS profiles (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  auth0_sub     TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN ('organizer', 'vendor')),
  display_name  TEXT,
  org_name      TEXT,
  business_name TEXT,
  completed_at  TIMESTAMPTZ DEFAULT NOW(),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Uniqueness. The API matches on these names, so do not rename them.
-- Rows with a null user_id or escrow_tx never conflict with each other.
CREATE UNIQUE INDEX IF NOT EXISTS vendors_one_application_per_event
  ON vendors (event_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS vendors_one_application_per_payment
  ON vendors (escrow_tx);
CREATE UNIQUE INDEX IF NOT EXISTS layouts_one_active_per_event
  ON layouts (event_id) WHERE is_active;

-- 7. Indexes for the queries the app runs
CREATE INDEX IF NOT EXISTS idx_events_organizer_created
  ON events (organizer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendors_user_created
  ON vendors (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendors_event_created
  ON vendors (event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_copilot_messages_event_created
  ON copilot_messages (event_id, created_at);
-- Not covered by layouts_one_active_per_event, which skips inactive layouts:
-- deleting an event has to find those too.
CREATE INDEX IF NOT EXISTS idx_layouts_event
  ON layouts (event_id);

-- 8. Lock the tables to the server.
-- There are deliberately no policies. The browser never talks to Supabase: only
-- the Next.js server does, with the service_role key, which bypasses row-level
-- security. Users are Auth0 users, so auth.uid() would not identify them and a
-- policy could not tell them apart. With RLS on and no policies, the anon and
-- authenticated roles see and change nothing, even if a grant is added by mistake.
-- Permission checks live in the API routes. Supabase's "RLS enabled, no policy"
-- notice is expected.
ALTER TABLE events           ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors          ENABLE ROW LEVEL SECURITY;
ALTER TABLE layouts          ENABLE ROW LEVEL SECURITY;
ALTER TABLE copilot_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles         ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON events, vendors, layouts, copilot_messages, profiles
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON events, vendors, layouts, copilot_messages, profiles
  TO service_role;
