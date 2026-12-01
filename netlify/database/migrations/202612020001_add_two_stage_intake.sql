-- Additive; existing enquiries and drafts are retained unchanged.
ALTER TABLE intake_enquiries ADD COLUMN IF NOT EXISTS initial_submission_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_intake_initial_submission
  ON intake_enquiries(initial_submission_key) WHERE initial_submission_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS intake_journey_notifications (
  intake_id UUID NOT NULL REFERENCES intake_enquiries(id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Pending',
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(intake_id,event_name)
);
