import { DIRECTED, resolveAssessmentEntry } from './_intake-entry.mjs';
import crypto from 'node:crypto';

export const JOURNEY = 'two-stage';
export const INITIAL = 'Initial enquiry received';
export const STARTED = 'Further assessment started';
export const COMPLETED = 'Further assessment completed';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const asObject = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : null;

export const JOURNEY_EMAIL_TEMPLATES = [
  {key:'directed_assessment_started_internal_notification',name:'Directed assessment started',description:'An applicant reports an adviser invitation and starts a full assessment.',subject:'Directed assessment started - {{applicantName}}',bodyText:'A directed assessment is in progress.\nInvited by: {{invitedByAdviser}}\nApplicant: {{applicantName}}\nEmail: {{email}}\n{{flagLine}}\n\n{{summary}}\n\nReview this in THiS CRM > Enquiries & Intake > Intake.',placeholders:['applicantName','email','flagLine','summary','invitedByAdviser']},
  {key:'directed_assessment_submitted_internal_notification',name:'Directed assessment submitted',description:'An adviser-directed assessment has been submitted.',subject:'Directed assessment submitted - {{applicantName}}',bodyText:'A directed assessment has been submitted.\nInvited by: {{invitedByAdviser}}\nApplicant: {{applicantName}}\nEmail: {{email}}\n{{flagLine}}\n\n{{summary}}\n\nReview the same record in THiS CRM > Enquiries & Intake > Intake.',placeholders:['applicantName','email','flagLine','summary','invitedByAdviser']},
  { key: 'initial_enquiry_internal_notification', name: 'Initial enquiry received', description: 'First contact received before the optional assessment.', subject: 'Initial enquiry received - {{applicantName}}', bodyText: 'A new initial enquiry has been received. The optional assessment may follow.\n\nApplicant: {{applicantName}}\nEmail: {{email}}\nPhone: {{phone}}\n{{flagLine}}\n\n{{summary}}\n\nReview this in THiS CRM > Enquiries & Intake > Intake.', placeholders: ['applicantName','email','phone','flagLine','summary'] },
  { key: 'assessment_completed_internal_notification', name: 'Further assessment completed', description: 'Optional assessment completed on an existing enquiry.', subject: 'Further assessment completed - {{applicantName}}', bodyText: 'The optional assessment has been completed on an existing enquiry.\n\nApplicant: {{applicantName}}\nEmail: {{email}}\nPhone: {{phone}}\n{{flagLine}}\n\n{{summary}}\n\nReview the updated record in THiS CRM > Enquiries & Intake > Intake.', placeholders: ['applicantName','email','phone','flagLine','summary'] },
];

export async function ensureJourneySchema(db) {
  await db.sql`ALTER TABLE intake_enquiries ADD COLUMN IF NOT EXISTS initial_submission_key TEXT`;
  await db.sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_intake_initial_submission ON intake_enquiries(initial_submission_key) WHERE initial_submission_key IS NOT NULL`;
  await db.sql`CREATE TABLE IF NOT EXISTS intake_journey_notifications (
    intake_id UUID NOT NULL REFERENCES intake_enquiries(id) ON DELETE CASCADE,
    event_name TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'Pending',
    claimed_at TIMESTAMPTZ, sent_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY(intake_id,event_name))`;
}

// The only client-supplied authority is a cryptographically random continuation token.
// Its hash is also the idempotency key; knowing an enquiry UUID grants no write access.
export async function createInitialEnquiry(db, { token, input, normalise, flags }) {
  if (!tokenPattern.test(token || '')) throw Object.assign(new Error('Please reload the form and try again.'), { statusCode: 400 });
  const existingKey=tokenHash(token);
  const [existingRecord]=await db.sql`SELECT id,raw_payload,status,created_at FROM intake_enquiries WHERE initial_submission_key=${existingKey} LIMIT 1`;
  if(existingRecord)return existingRecord;
  const entry=await resolveAssessmentEntry(db,input);
  const directed=entry.assessmentEntryMode===DIRECTED;
  const allowed = ['firstName','lastName','email','phone','preferredContactMethod','citizenship','currentLocation','targetPathway','isInNewZealand','currentVisaType','currentVisaExpiry','urgency','urgentDeadline','helpNeeded','longTermGoal','immediateNeed','consentToContact','privacyAcknowledged'];
  const basic = Object.fromEntries(allowed.filter(key => Object.hasOwn(input,key)).map(key => [key,input[key]]));
  const payload = normalise({ ...basic, formType:'assessment', submittedVia:'THiS two-stage enquiry', intakeVersion:'v0.18.23' });
  if (!payload.firstName || !payload.lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) || input.consentToContact !== true || input.privacyAcknowledged !== true || !payload.targetPathway || (!directed && !payload.helpNeeded)) {
    throw Object.assign(new Error('Please add your name, valid email, immigration goal and a brief description, and confirm both acknowledgements.'), { statusCode: 400 });
  }
  if (payload.isInNewZealand !== 'Yes') { payload.currentVisaType=''; payload.currentVisaExpiry=''; }
  Object.assign(payload, { intakeJourney:JOURNEY, initialEnquiryStage:directed?STARTED:INITIAL, initialEnquiryReceivedAt:new Date().toISOString(), assessmentProgressPercent:directed?14:0, initialEnquiry:basic, ...entry });
  const key = tokenHash(token);
  const rows = await db.sql`
    WITH enquiry AS (
      INSERT INTO intake_enquiries(applicant_first_name,applicant_last_name,email,phone,current_location,citizenship,current_visa_type,current_visa_expiry,target_pathway,urgency,flags,raw_payload,initial_submission_key)
      VALUES(${payload.firstName},${payload.lastName},${payload.email},${payload.phone},${payload.currentLocation},${payload.citizenship},${payload.currentVisaType},${date(payload.currentVisaExpiry)},${payload.targetPathway},${payload.urgency},CAST(${JSON.stringify(flags(payload))} AS jsonb),CAST(${JSON.stringify(payload)} AS jsonb),${key})
      ON CONFLICT(initial_submission_key) WHERE initial_submission_key IS NOT NULL DO NOTHING
      RETURNING id,raw_payload,status,created_at
    ), draft AS (
      INSERT INTO intake_drafts(resume_token_hash,applicant_first_name,applicant_last_name,email,current_step,progress_percent,raw_payload,submitted_intake_id,expires_at)
      SELECT ${key},${payload.firstName},${payload.lastName},${payload.email},2,${directed?14:0},enquiry.raw_payload,enquiry.id,NOW()+INTERVAL '30 days' FROM enquiry
      ON CONFLICT(resume_token_hash) DO NOTHING RETURNING id
    ), event AS (
      INSERT INTO intake_journey_notifications(intake_id,event_name) SELECT id,${INITIAL} FROM enquiry
      ON CONFLICT DO NOTHING
    ) SELECT id,raw_payload,status,created_at FROM enquiry`;
  if (rows[0]) return rows[0];
  // A retry must never recreate a deleted/expired draft or revive a rotated token.
  const existing=await db.sql`SELECT id,raw_payload,status,created_at FROM intake_enquiries WHERE initial_submission_key=${key} LIMIT 1`;
  return existing[0];
}

export async function syncJourneyEnquiry(db, draft, payload, { completed=false, uploads, flags, expectedUploads=[], uploadToken='' } = {}) {
  if (asObject(draft.raw_payload).intakeJourney !== JOURNEY || !draft.submitted_intake_id) return null;
  const stage = completed ? COMPLETED : STARTED;
  const patch = { ...payload, formType:'assessment', submittedVia:'THiS two-stage enquiry', intakeJourney:JOURNEY, initialEnquiryStage:stage, assessmentProgressPercent:completed?100:Number(draft.progress_percent||0), assessmentCurrentStep:Number(draft.current_step||2), assessmentLastActiveAt:new Date().toISOString() };
  if (completed) Object.assign(patch, { assessmentCompletedAt:new Date().toISOString(), intakeExpectedUploads:expectedUploads, intakeUploadToken:uploadToken });
  if (uploads) patch.intakeUploads=uploads;
  const rows = await db.sql`UPDATE intake_enquiries SET
    applicant_first_name=${payload.firstName},applicant_last_name=${payload.lastName},email=${payload.email},phone=${payload.phone},
    current_location=${payload.currentLocation},citizenship=${payload.citizenship},date_of_birth=${date(payload.dateOfBirth)},
    current_visa_type=${payload.currentVisaType},current_visa_expiry=${date(payload.currentVisaExpiry)},target_pathway=${payload.targetPathway},urgency=${payload.urgency},
    raw_payload=raw_payload || CAST(${JSON.stringify(patch)} AS jsonb), flags=CAST(${JSON.stringify(flags(payload))} AS jsonb),updated_at=NOW()
    WHERE id=${draft.submitted_intake_id} AND status<>'Archived'
      AND raw_payload->>'assessmentCompletedAt' IS NULL
      AND (${payload.draftSaveSession || null}::text IS NULL OR raw_payload->>'draftSaveSession' IS DISTINCT FROM ${payload.draftSaveSession || null} OR COALESCE((raw_payload->>'draftSaveSequence')::bigint,0)<=${payload.draftSaveSequence || 0})
    RETURNING id,raw_payload,flags,created_at`;
  const row=rows[0];
  if (!row) {
    if (!completed && payload.draftSaveSession) {
      const [latest]=await db.sql`SELECT id,raw_payload,flags,created_at FROM intake_enquiries WHERE id=${draft.submitted_intake_id} AND status<>'Archived' AND raw_payload->>'assessmentCompletedAt' IS NULL`;
      if (latest) return latest;
    }
    if (completed) {
      const [existing]=await db.sql`SELECT id,raw_payload,flags,created_at FROM intake_enquiries WHERE id=${draft.submitted_intake_id} AND status<>'Archived' AND raw_payload->>'assessmentCompletedAt' IS NOT NULL`;
      if (existing) return existing;
    }
    throw Object.assign(new Error('This enquiry is no longer available for editing. Please contact Turner Hopkins.'),{statusCode:409});
  }
  if (completed) await db.sql`INSERT INTO intake_journey_notifications(intake_id,event_name) VALUES(${row.id},${COMPLETED}) ON CONFLICT DO NOTHING`;
  return row;
}

export async function queueCompletionNotification(db, intakeId) {
  await db.sql`INSERT INTO intake_journey_notifications(intake_id,event_name) VALUES(${intakeId},${COMPLETED}) ON CONFLICT DO NOTHING`;
}

// Staff status/assignment/notes are never changed by public autosaves.
export async function syncJourneyUploads(db,draft,uploads) {
  if (asObject(draft.raw_payload).intakeJourney !== JOURNEY || !draft.submitted_intake_id) return;
  await db.sql`UPDATE intake_enquiries SET raw_payload=jsonb_set(raw_payload,'{intakeUploads}',CAST(${JSON.stringify(uploads)} AS jsonb)),updated_at=NOW()
    WHERE id=${draft.submitted_intake_id} AND status<>'Archived' AND raw_payload->>'assessmentCompletedAt' IS NULL`;
}

export async function sendJourneyNotifications(db,send,{intakeId=null,limit=10}={}) {
  const candidates=await db.sql`SELECT n.intake_id,n.event_name FROM intake_journey_notifications n JOIN intake_enquiries e ON e.id=n.intake_id
    WHERE (n.state IN ('Pending','Failed') OR (n.state='Sending' AND n.claimed_at<NOW()-INTERVAL '10 minutes'))
      AND (${intakeId}::uuid IS NULL OR n.intake_id=${intakeId}) AND e.status<>'Archived'
    ORDER BY n.updated_at ASC LIMIT ${limit}`;
  let sent=0;
  for (const event of candidates) {
    const claim=await db.sql`UPDATE intake_journey_notifications SET state='Sending',claimed_at=NOW(),updated_at=NOW()
      WHERE intake_id=${event.intake_id} AND event_name=${event.event_name}
      AND (state IN ('Pending','Failed') OR (state='Sending' AND claimed_at<NOW()-INTERVAL '10 minutes')) RETURNING intake_id`;
    if (!claim.length) continue;
    let state='Failed';
    try {
      const [row]=await db.sql`SELECT id,raw_payload,flags,created_at,status FROM intake_enquiries WHERE id=${event.intake_id}`;
      if (!row || row.status==='Archived') state='Skipped';
      else {
        let payload=row.raw_payload;
        if (event.event_name===COMPLETED && (payload.intakeExpectedUploads||[]).some(kind=>!payload.intakeUploads?.[kind]?.blobKey)) state='Pending';
        else {
          if (event.event_name===INITIAL) payload={...payload.initialEnquiry,formType:'assessment',intakeJourney:JOURNEY,initialEnquiryStage:INITIAL,assessmentEntryMode:payload.assessmentEntryMode,invitedByAdviserId:payload.invitedByAdviserId,invitedByAdviserName:payload.invitedByAdviserName};
          const result=await send({intakeId:row.id,payload,flags:row.flags,createdAt:row.created_at});
          state=result===null?'Skipped':result?'Sent':'Failed';
        }
      }
    } catch (error) { console.warn('Enquiry notification will be retried',error?.message||'Delivery failed'); }
    await db.sql`UPDATE intake_journey_notifications SET state=${state},sent_at=CASE WHEN ${state}='Sent' THEN NOW() ELSE sent_at END,updated_at=NOW() WHERE intake_id=${event.intake_id} AND event_name=${event.event_name}`;
    if (state==='Sent') sent++;
  }
  return sent;
}
