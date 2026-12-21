-- Additive only: no historical form submissions are enqueued.
CREATE TABLE IF NOT EXISTS form_auto_reply_settings (
  id TEXT PRIMARY KEY CHECK (id='main'),
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);
INSERT INTO form_auto_reply_settings(id,settings_json,updated_by) VALUES('main',
  '{"leavePeriods":[{"id":"summer-2026-2027","label":"Summer office break 2026/27","startDate":"2026-12-23","startTime":"12:00","returnDate":"2027-01-11","message":"Emails will be monitored, but responses will be delayed."}]}',
  'Initial office leave schedule') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS form_auto_reply_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type TEXT NOT NULL,
  record_id UUID NOT NULL,
  kind TEXT NOT NULL,
  to_email TEXT NOT NULL,
  context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Preparing','Sending','Sent','Failed','Unknown','Skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  email_log_id UUID,
  provider_request_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(record_type,record_id,kind)
);
CREATE INDEX IF NOT EXISTS form_auto_reply_pending ON form_auto_reply_jobs(next_attempt_at) WHERE status IN ('Pending','Failed','Preparing','Sending');
