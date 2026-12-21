import { DIRECTED } from './_intake-entry.mjs';
import {captureIntakeReply} from './_form-auto-replies.mjs';
import { JOURNEY, INITIAL, STARTED, COMPLETED, JOURNEY_EMAIL_TEMPLATES, ensureJourneySchema, createInitialEnquiry, syncJourneyEnquiry, syncJourneyUploads, sendJourneyNotifications } from './_intake-journey.mjs';
import { getDatabase } from '@netlify/database';
import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';
import { getNotificationRecipients } from './_notification-recipients.mjs';

const MAX_TEXT = 6000;
const INTAKE_UPLOAD_STORE = 'intake-uploads';
const INTAKE_DRAFT_DAYS = 30;
const MAX_INTAKE_UPLOAD_BYTES = 5 * 1024 * 1024;
const INTAKE_UPLOAD_KINDS = {
  applicantCv: 'Applicant CV',
  partnerCv: 'Partner CV',
};

const DEFAULT_EMAIL_TEMPLATES = [
  ...JOURNEY_EMAIL_TEMPLATES,
  {
    key: 'assessment_form_internal_notification',
    name: 'Assessment form - internal notification',
    description: 'Internal notification sent when a full assessment form is submitted through the public assessment page.',
    subject: 'New assessment form submitted - {{applicantName}}',
    bodyText: `A new assessment questionnaire has been submitted through the THiS intake form.

Applicant: {{applicantName}}
Email: {{email}}
Phone: {{phone}}
Submitted: {{submitted}}
{{flagLine}}

Key details:

{{summary}}

Please review this in THiS CRM > Enquiries & Intake > Intake Forms.`,
    placeholders: ['applicantName', 'email', 'phone', 'submitted', 'flags', 'flagLine', 'summary'],
  },
  {
    key: 'contact_form_internal_notification',
    name: 'Contact form - internal notification',
    description: 'Internal notification sent when a short contact form is submitted from the website.',
    subject: 'New contact form submitted - {{applicantName}}',
    bodyText: `A new short contact form enquiry has been submitted through the THiS website.

Applicant: {{applicantName}}
Email: {{email}}
Phone: {{phone}}
Submitted: {{submitted}}
{{flagLine}}

Key details:

{{summary}}

Please review this in THiS CRM > Enquiries & Intake > Contact Forms.`,
    placeholders: ['applicantName', 'email', 'phone', 'submitted', 'flags', 'flagLine', 'summary'],
  },
  {
    key: 'assessment_resume_link',
    name: 'Assessment form - continue later',
    description: 'Sent to an applicant when they save a partially completed assessment to finish later.',
    subject: 'Continue your Turner Hopkins assessment',
    bodyText: `Hi {{firstName}},

Your Turner Hopkins immigration assessment has been saved, so you do not need to start again.

Continue your assessment here:
{{resumeUrl}}

Your saved assessment is currently {{progressPercent}}% complete and the secure continuation link will remain available until {{expiresDate}}.

For your privacy, please do not forward this link to anyone else. If you did not request this email, you can simply ignore it.

Kind regards,
Turner Hopkins Immigration Specialists`,
    placeholders: ['firstName', 'applicantName', 'resumeUrl', 'progressPercent', 'expiresDate'],
  },
  {
    key: 'new_intake_adviser_notification',
    name: 'Legacy contact/intake notification',
    description: 'Legacy internal notification retained for older deployments and existing email log records.',
    subject: '{{formKind}} submitted - {{applicantName}}',
    bodyText: `{{intro}}

Applicant: {{applicantName}}
Email: {{email}}
Phone: {{phone}}
Submitted: {{submitted}}
Flags: {{flags}}
Record ID: {{intakeId}}

Summary:
{{summary}}

Please review this in THiS CRM > Enquiries & Intake.`,
    placeholders: ['formKind', 'intro', 'applicantName', 'email', 'phone', 'submitted', 'flags', 'intakeId', 'summary'],
  },
];

const INTAKE_UPLOAD_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export default async function intakeRequestHandler(request) {
  const method = String(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response('', { status: 204, headers: corsHeaders() });
  if (method==='GET' && new URL(request.url).searchParams.get('advisers')==='1') {
    try {
      const advisers=await db().sql`SELECT id,name FROM advisers WHERE active=TRUE ORDER BY name ASC`;
      const response=json({advisers:advisers.map(row=>({id:String(row.id),name:String(row.name || 'Adviser').slice(0,160)}))});
      response.headers.set('Cache-Control','no-store');return response;
    } catch { return json({error:'The adviser list could not be loaded. You can retry or choose I’m not sure.'},503); }
  }
  if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    await ensureIntakeSchema();
    const url = new URL(request.url);
    if (url.searchParams.get('upload') === '1') return await handleIntakeUpload(request, url);
    const draftAction = clean(url.searchParams.get('draft')).toLowerCase();
    if (draftAction) return await handleIntakeDraftAction(request, url, draftAction);
    if (url.searchParams.get('journey') === 'initial') {
      const input = await request.json().catch(() => ({}));
      const row = await createInitialEnquiry(db(), { token:clean(input.token), input:input.payload || {}, normalise:normalisePayload, flags:buildIntakeFlags });
      const draft = await readIntakeDraftByToken(clean(input.token));
      if (!draft || row.status==='Archived') return json({error:'Your initial enquiry has already been received. This continuation link is no longer available. Please contact Turner Hopkins to add information.'},410);
      if (draft && isDraftExpired(draft) && draft.status !== 'Submitted') return json({error:'This continuation link has expired. Your initial enquiry is already with our team. Please contact us if you need to add information.'},410);
      await captureIntakeReply(db(),row.id,{initialOnly:true});
      await sendJourneyNotifications(db(),sendNewIntakeNotificationEmail,{intakeId:row.id});
      return json({ok:true,intakeId:row.id,submitted:row.raw_payload?.initialEnquiryStage===COMPLETED,draft:draft ? publicIntakeDraft(draft,clean(input.token)) : null});
    }

    const body = await request.json().catch(() => ({}));
    const resumeToken = clean(body.resumeToken);
    const payload = normalisePayload(body.payload || body);

    if (!payload.consentToContact || !payload.privacyAcknowledged) {
      return json({ error: 'Consent and privacy acknowledgement are required before submitting the intake form.' }, 400);
    }
    if (!payload.firstName || !payload.lastName || !payload.email) {
      return json({ error: 'First name, last name and email are required.' }, 400);
    }
    if (!isValidEmailAddress(payload.email)) return json({ error: 'Please enter a valid email address.' }, 400);
    if (payload.intakeSubmissionKey) {
      const existingRows = await db().sql`SELECT id, raw_payload FROM intake_enquiries WHERE raw_payload ->> 'intakeSubmissionKey' = ${payload.intakeSubmissionKey} ORDER BY created_at DESC LIMIT 1`;
      const existing = existingRows[0];
      if (existing?.id) { await captureIntakeReply(db(),existing.id); const existingPayload = existing.raw_payload && typeof existing.raw_payload === 'object' ? existing.raw_payload : {}; return json({ ok: true, intakeId: existing.id, uploadToken: clean(existingPayload.intakeUploadToken), expectedUploads: Array.isArray(existingPayload.intakeExpectedUploads) ? existingPayload.intakeExpectedUploads : [], resumed: true }); }
    }

    let linkedDraft = null;
    let storedDraftUploads = {};
    if (resumeToken) {
      linkedDraft = await readIntakeDraftByToken(resumeToken);
      if (!linkedDraft) return json({error:'This continuation link is no longer available. Please contact Turner Hopkins to add information to your enquiry.'},410);
      if (linkedDraft && linkedDraft.status === 'Draft' && !isDraftExpired(linkedDraft)) {
        storedDraftUploads = normaliseStoredUploads(linkedDraft.uploaded_files || {});
      }
    }

    const isJourney = linkedDraft?.raw_payload?.intakeJourney === JOURNEY;
    if (isJourney && linkedDraft.status === 'Submitted') {
      const [record] = await db().sql`SELECT id,raw_payload FROM intake_enquiries WHERE id=${linkedDraft.submitted_intake_id} LIMIT 1`;
      if (!record) return json({error:'This enquiry is no longer available.'},410);
      await captureIntakeReply(db(),record.id);
      await sendJourneyNotifications(db(),sendNewIntakeNotificationEmail,{intakeId:record.id});
      return json({ok:true,intakeId:record.id,uploadToken:record.raw_payload.intakeUploadToken || '',expectedUploads:record.raw_payload.intakeExpectedUploads || [],uploadedKinds:Object.keys(record.raw_payload.intakeUploads || {}),resumed:true});
    }
    if (isJourney && isDraftExpired(linkedDraft)) return json({error:'Your continuation link has expired. Your initial enquiry is still with our team.'},410);

    const requiredUploadKinds = [];
    if (payload.applicantCvExpected) requiredUploadKinds.push('applicantCv');
    if (payload.partnerCvExpected && /^yes/i.test(payload.hasPartner || '')) requiredUploadKinds.push('partnerCv');
    const expectedUploads = requiredUploadKinds.filter((kind) => !storedDraftUploads[kind]?.blobKey);
    payload.intakeExpectedUploads = expectedUploads;
    payload.intakeUploadToken = expectedUploads.length ? crypto.randomUUID() : '';
    payload.intakeUploads = storedDraftUploads;

    const flags = buildIntakeFlags(payload);
    const completedJourney = isJourney ? await syncJourneyEnquiry(db(),linkedDraft,payload,{completed:true,uploads:storedDraftUploads,flags:buildIntakeFlags,expectedUploads,uploadToken:payload.intakeUploadToken}) : null;
    const rows = completedJourney ? [completedJourney] : await db().sql`
      INSERT INTO intake_enquiries (applicant_first_name, applicant_last_name, email, phone, current_location, citizenship, date_of_birth, current_visa_type, current_visa_expiry, target_pathway, urgency, flags, raw_payload)
      VALUES (${payload.firstName}, ${payload.lastName}, ${payload.email}, ${payload.phone}, ${payload.currentLocation}, ${payload.citizenship}, ${nullableDate(payload.dateOfBirth)}, ${payload.currentVisaType}, ${nullableDate(payload.currentVisaExpiry)}, ${payload.targetPathway}, ${payload.urgency}, CAST(${JSON.stringify(flags)} AS jsonb), CAST(${JSON.stringify(payload)} AS jsonb))
      RETURNING id, created_at
    `;

    const intakeId = rows[0]?.id || '';
    if(intakeId)await captureIntakeReply(db(),intakeId);

    if (linkedDraft?.id && intakeId) {
      await db().sql`UPDATE intake_drafts SET status = 'Submitted', submitted_intake_id = ${intakeId}, updated_at = NOW() WHERE id = ${linkedDraft.id}`;
    }

    if (!expectedUploads.length) {
      try {
        if (isJourney) await sendJourneyNotifications(db(),sendNewIntakeNotificationEmail,{intakeId});
        else await markAndSendNewIntakeNotification({ intakeId, payload, flags, createdAt: rows[0]?.created_at });
      } catch (notifyError) {
        console.warn('New intake notification email failed', notifyError?.message || notifyError);
      }
    }

    return json({ ok: true, intakeId, uploadToken: completedJourney?.raw_payload?.intakeUploadToken ?? payload.intakeUploadToken, expectedUploads:completedJourney?.raw_payload?.intakeExpectedUploads ?? expectedUploads, uploadedKinds: Object.keys(completedJourney?.raw_payload?.intakeUploads || storedDraftUploads) });
  } catch (error) {
    console.error(error);
    return json({ error: error?.statusCode ? String(error.message) : 'Intake submission failed', detail: String(error?.message || error) }, error?.statusCode || 500);
  }
}


async function handleIntakeDraftAction(request, url, action) {
  if (action === 'email-link') {
    const body=await request.json().catch(()=>({}));
    const token=clean(body.token), row=await readIntakeDraftByToken(token);
    if (!row || row.status!=='Draft' || isDraftExpired(row)) return json({error:'This continuation link is no longer available. Your initial enquiry is already with our team.'},410);
    const emailSent=await sendIntakeResumeEmail(row,token);
    return json({ok:true,emailSent});
  }
  if (action === 'save') {
    const body = await request.json().catch(() => ({}));
    return await saveIntakeDraft(body);
  }
  if (action === 'resume') {
    const body = await request.json().catch(() => ({}));
    return await resumeIntakeDraft(clean(body.token));
  }
  if (action === 'upload') return await handleIntakeDraftUpload(request, url);
  if (action === 'remove-upload') {
    const body = await request.json().catch(() => ({}));
    return await removeIntakeDraftUpload(clean(body.token), clean(body.kind));
  }
  return json({ error: 'Unknown draft action.' }, 400);
}

function createIntakeResumeToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashIntakeResumeToken(token = '') {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function intakeDraftProgress(step = 1) {
  const safeStep = Math.min(8, Math.max(1, Number(step || 1)));
  return Math.max(0, Math.min(100, Math.round(((safeStep - 1) / 7) * 100)));
}

function isDraftExpired(row = {}) {
  const expires = new Date(row.expires_at || row.expiresAt || '');
  return Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now();
}

async function readIntakeDraftByToken(token = '') {
  if (!token) return null;
  const hash = hashIntakeResumeToken(token);
  const rows = await db().sql`SELECT id, resume_token_hash, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, submitted_intake_id, created_at, updated_at FROM intake_drafts WHERE resume_token_hash = ${hash} LIMIT 1`;
  return rows[0] || null;
}

function publicIntakeDraft(row = {}, token = '') {
  return {
    id: row.id || '',
    token,
    status: row.status || 'Draft',
    firstName: row.applicant_first_name || '',
    lastName: row.applicant_last_name || '',
    email: row.email || '',
    currentStep: Number(row.current_step || 2),
    progressPercent: Number(row.progress_percent || 0),
    payload: row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {},
    uploads: normaliseStoredUploads(row.uploaded_files || {}),
    expiresAt: row.expires_at || '',
    resumeEmailSentAt: row.resume_email_sent_at || '',
    submittedIntakeId: row.submitted_intake_id || '',
    updatedAt: row.updated_at || '',
  };
}

async function saveIntakeDraft(input = {}) {
  const payload = normalisePayload(input.payload || {});
  const saveSession=/^[A-Za-z0-9_-]{10,120}$/.test(input.saveSession || '') ? input.saveSession : null;
  const saveSequence=Number.isSafeInteger(input.saveSequence) && input.saveSequence>=0 ? input.saveSequence : 0;
  if (saveSession) Object.assign(payload,{draftSaveSession:saveSession,draftSaveSequence:saveSequence});
  const email = clean(payload.email).toLowerCase();
  if (!payload.firstName || !payload.lastName || !email || !isValidEmailAddress(email)) {
    return json({ error: 'A valid first name, last name and email are required before the assessment can be saved.' }, 400);
  }
  const currentStep = Math.min(8, Math.max(2, Number(input.step || 2)));
  const progressPercent = intakeDraftProgress(currentStep);
  const suppliedToken = clean(input.token);
  let token = suppliedToken;
  let row = suppliedToken ? await readIntakeDraftByToken(suppliedToken) : null;
  if (suppliedToken && !row) return json({error:'This continuation link is no longer available. Please contact Turner Hopkins if you need to add information.'},410);
  if (row && row.status !== 'Draft') return json({ error: 'This saved assessment is no longer available for editing.' }, 409);
  if (row && isDraftExpired(row)) return json({ error: 'This saved assessment link has expired.' }, 410);
  if(row?.raw_payload?.assessmentEntryMode===DIRECTED && (!payload.consentToContact || !payload.privacyAcknowledged)) return json({error:'Please confirm both acknowledgements before saving this assessment.'},400);
  if (!row) {
    token = createIntakeResumeToken();
    const hash = hashIntakeResumeToken(token);
    const rows = await db().sql`
      INSERT INTO intake_drafts (resume_token_hash, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at)
      VALUES (${hash}, ${payload.firstName}, ${payload.lastName}, ${email}, ${currentStep}, ${progressPercent}, CAST(${JSON.stringify(payload)} AS jsonb), '{}'::jsonb, NOW() + INTERVAL '30 days')
      RETURNING id, resume_token_hash, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, submitted_intake_id, created_at, updated_at`;
    row = rows[0];
  } else {
    const rows = await db().sql`
      UPDATE intake_drafts
         SET applicant_first_name = ${payload.firstName}, applicant_last_name = ${payload.lastName}, email = ${email}, current_step = ${currentStep}, progress_percent = ${progressPercent}, raw_payload = raw_payload || CAST(${JSON.stringify(payload)} AS jsonb), expires_at = NOW() + INTERVAL '30 days', updated_at = NOW()
       WHERE id = ${row.id} AND status='Draft' AND expires_at>NOW()
         AND (${saveSession}::text IS NULL OR raw_payload->>'draftSaveSession' IS DISTINCT FROM ${saveSession} OR COALESCE((raw_payload->>'draftSaveSequence')::bigint,0)<=${saveSequence})
       RETURNING id, resume_token_hash, status, applicant_first_name, applicant_last_name, email, current_step, progress_percent, raw_payload, uploaded_files, expires_at, resume_email_sent_at, submitted_intake_id, created_at, updated_at`;
    if (!rows[0]) {
      const latest=await readIntakeDraftByToken(token);
      if (!latest || latest.status!=='Draft') return json({error:'This assessment is no longer available for editing.'},409);
      return json({ok:true,draft:publicIntakeDraft(latest,token),emailSent:false});
    }
    row = rows[0];
  }
  await syncJourneyEnquiry(db(),row,payload,{uploads:normaliseStoredUploads(row.uploaded_files || {}),flags:buildIntakeFlags});
  if (row.raw_payload?.intakeJourney === JOURNEY) await db().sql`UPDATE intake_drafts SET raw_payload=jsonb_set(raw_payload,'{initialEnquiryStage}',to_jsonb(${STARTED}::text)) WHERE id=${row.id}`;
  let emailSent = false;
  if (input.sendResumeEmail) emailSent = await sendIntakeResumeEmail(row, token);
  const refreshed = await readIntakeDraftByToken(token);
  return json({ ok: true, draft: publicIntakeDraft(refreshed || row, token), emailSent });
}

async function resumeIntakeDraft(token = '') {
  if (!token) return json({ error: 'The continuation link is incomplete.' }, 400);
  const row = await readIntakeDraftByToken(token);
  if (!row) return json({ error: 'We could not find that saved assessment.' }, 404);
  if (row.status === 'Submitted') return json({ ok: true, submitted: true, draft: publicIntakeDraft(row, token) });
  if (isDraftExpired(row)) return json({ error: 'This saved assessment link has expired. Please start a new assessment or contact Turner Hopkins.' }, 410);
  return json({ ok: true, draft: publicIntakeDraft(row, token) });
}

async function handleIntakeDraftUpload(request, url) {
  const token = clean(url.searchParams.get('token'));
  const kind = clean(url.searchParams.get('kind'));
  if (!token || !INTAKE_UPLOAD_KINDS[kind]) return json({ error: 'Invalid saved-assessment upload request.' }, 400);
  const draft = await readIntakeDraftByToken(token);
  if (!draft || draft.status !== 'Draft' || isDraftExpired(draft)) return json({ error: 'The saved assessment is no longer available.' }, 410);
  const rawName = clean(url.searchParams.get('fileName')) || 'uploaded-cv.pdf';
  const fileName = sanitiseFileName(decodeURIComponentSafe(rawName));
  const fileType = normaliseUploadMimeType(clean(request.headers.get('content-type')), fileName);
  if (!isAllowedIntakeUpload(fileName, fileType)) return json({ error: 'CV uploads must be PDF, DOC or DOCX files.' }, 400);
  const buffer = Buffer.from(await request.arrayBuffer());
  if (!buffer.length) return json({ error: 'The uploaded file was empty.' }, 400);
  if (buffer.length > MAX_INTAKE_UPLOAD_BYTES) return json({ error: 'CV uploads must be 5 MB or smaller.' }, 400);
  const currentUploads = draft.uploaded_files && typeof draft.uploaded_files === 'object' ? draft.uploaded_files : {};
  const previousKey = clean(currentUploads[kind]?.blobKey);
  const blobKey = `intake-drafts/${draft.id}/${kind}/${crypto.randomUUID()}-${fileName}`;
  const metadata = { kind, label: INTAKE_UPLOAD_KINDS[kind], fileName, fileType, fileSize: buffer.length, blobKey, uploadedAt: new Date().toISOString() };
  const store = getStore({ name: INTAKE_UPLOAD_STORE, consistency: 'strong' });
  await store.set(blobKey, buffer, { metadata: { intakeDraftId: draft.id, kind, fileName, fileType } });
  if (previousKey && previousKey !== blobKey) {
    try { await store.delete(previousKey); } catch (error) { console.warn('Unable to delete replaced intake draft upload', error?.message || error); }
  }
  const uploads = { ...currentUploads, [kind]: metadata };
  await db().sql`UPDATE intake_drafts SET uploaded_files = CAST(${JSON.stringify(uploads)} AS jsonb), expires_at = NOW() + INTERVAL '30 days', updated_at = NOW() WHERE id = ${draft.id}`;
  await syncJourneyUploads(db(),draft,uploads);
  return json({ ok: true, upload: publicUploadMetadata(metadata) });
}

async function removeIntakeDraftUpload(token = '', kind = '') {
  if (!token || !INTAKE_UPLOAD_KINDS[kind]) return json({ error: 'Invalid saved-assessment upload request.' }, 400);
  const draft = await readIntakeDraftByToken(token);
  if (!draft || draft.status !== 'Draft' || isDraftExpired(draft)) return json({ error: 'The saved assessment is no longer available.' }, 410);
  const uploads = draft.uploaded_files && typeof draft.uploaded_files === 'object' ? { ...draft.uploaded_files } : {};
  const previous = uploads[kind];
  delete uploads[kind];
  if (previous?.blobKey) {
    try { await getStore({ name: INTAKE_UPLOAD_STORE, consistency: 'strong' }).delete(previous.blobKey); } catch (error) { console.warn('Unable to delete intake draft upload', error?.message || error); }
  }
  await db().sql`UPDATE intake_drafts SET uploaded_files = CAST(${JSON.stringify(uploads)} AS jsonb), updated_at = NOW() WHERE id = ${draft.id}`;
  await syncJourneyUploads(db(),draft,uploads);
  return json({ ok: true, removedKind: kind });
}

function buildIntakeResumeUrl(token = '') {
  const base = String(process.env.PUBLIC_INTAKE_FORM_URL || 'https://www.turnerhopkinsimmigration.co.nz/assessment').trim() || 'https://www.turnerhopkinsimmigration.co.nz/assessment';
  try {
    const url = new URL(base);
    url.searchParams.set('resume', token);
    return url.toString();
  } catch {
    return `${base}${base.includes('?') ? '&' : '?'}resume=${encodeURIComponent(token)}`;
  }
}

async function sendIntakeResumeEmail(row = {}, token = '') {
  if (!row?.id || !token || !isValidEmailAddress(row.email)) return false;
  const database = db();
  const recent = row.resume_email_sent_at ? Date.now() - new Date(row.resume_email_sent_at).getTime() : Infinity;
  if (Number.isFinite(recent) && recent >= 0 && recent < 45000) return true;
  await ensureEmailNotificationSchema();
  await pruneOldEmailNotifications();
  const resumeUrl = buildIntakeResumeUrl(token);
  const expiresDate = row.expires_at ? new Date(row.expires_at).toLocaleDateString('en-NZ', { timeZone: 'Pacific/Auckland', day: 'numeric', month: 'long', year: 'numeric' }) : '30 days from now';
  const context = {
    firstName: row.applicant_first_name || 'there',
    applicantName: [row.applicant_first_name, row.applicant_last_name].filter(Boolean).join(' ') || 'Applicant',
    resumeUrl,
    progressPercent: Number(row.progress_percent || 0),
    expiresDate,
  };
  const draft = await buildEmailFromTemplate('assessment_resume_link', context, {
    subject: 'Continue your Turner Hopkins assessment',
    bodyText: `Hi ${context.firstName},\n\nYour Turner Hopkins immigration assessment has been saved.\n\nContinue here: ${resumeUrl}\n\nThis secure link remains available until ${expiresDate}.`,
  });
  const config = requireMicrosoftEmailConfig();
  const [log] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('intake_draft', ${row.id}, 'assessment_resume_link', ${config.fromEmail}, ${config.fromName}, ${row.email}, ${draft.subject}, ${draft.bodyText}, ${draft.bodyHtml}, 'Sending', 'THiS assessment form')
    RETURNING id`;
  try {
    const graphToken = await getMicrosoftGraphAccessToken(config);
    const sent = await sendMicrosoftGraphEmail({ config, token: graphToken, toEmail: row.email, subject: draft.subject, bodyText: draft.bodyText, bodyHtml: draft.bodyHtml });
    await database.sql`UPDATE email_notifications SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sent.requestId || ''}, updated_at = NOW() WHERE id = ${log.id}`;
    await database.sql`UPDATE intake_drafts SET resume_email_sent_at = NOW(), updated_at = NOW() WHERE id = ${row.id}`;
    return true;
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await database.sql`UPDATE email_notifications SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW() WHERE id = ${log.id}`;
    throw error;
  }
}

async function handleIntakeUpload(request, url) {
  const intakeId = clean(url.searchParams.get('intakeId'));
  const token = clean(url.searchParams.get('token'));
  const kind = clean(url.searchParams.get('kind'));
  if (!nullableUuidValue(intakeId) || !INTAKE_UPLOAD_KINDS[kind]) return json({ error: 'Invalid intake upload request.' }, 400);
  if (!token) return json({ error: 'The upload token was not supplied.' }, 400);

  const rawName = clean(url.searchParams.get('fileName')) || 'uploaded-cv.pdf';
  const fileName = sanitiseFileName(decodeURIComponentSafe(rawName));
  const headerType = clean(request.headers.get('content-type'));
  const fileType = normaliseUploadMimeType(headerType, fileName);
  if (!isAllowedIntakeUpload(fileName, fileType)) {
    return json({ error: 'CV uploads must be PDF, DOC or DOCX files.' }, 400);
  }

  const arrayBuffer = await request.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (!buffer.length) return json({ error: 'The uploaded file was empty.' }, 400);
  if (buffer.length > MAX_INTAKE_UPLOAD_BYTES) return json({ error: 'CV uploads must be 5 MB or smaller.' }, 400);

  const database = db();
  const rows = await database.sql`SELECT id, flags, raw_payload, created_at FROM intake_enquiries WHERE id = ${intakeId} LIMIT 1`;
  const row = rows[0];
  if (!row) return json({ error: 'The intake record was not found.' }, 404);
  const payload = row.raw_payload && typeof row.raw_payload === 'object' ? row.raw_payload : {};
  if (payload.intakeUploadToken !== token) return json({ error: 'The intake upload token was not accepted.' }, 403);
  const expected = Array.isArray(payload.intakeExpectedUploads) ? payload.intakeExpectedUploads : [];
  if (!expected.includes(kind)) return json({ error: 'That CV upload is not expected for this intake record.' }, 400);
  const existingUpload = payload.intakeUploads?.[kind];
  if (existingUpload?.blobKey) return json({ ok: true, upload: publicUploadMetadata(existingUpload), reused: true });

  const uploadId = crypto.randomUUID();
  const blobKey = `intake/${intakeId}/${kind}/${uploadId}-${fileName}`;
  const metadata = {
    kind,
    label: INTAKE_UPLOAD_KINDS[kind],
    fileName,
    fileType,
    fileSize: buffer.length,
    blobKey,
    uploadedAt: new Date().toISOString(),
  };
  const store = getStore({ name: INTAKE_UPLOAD_STORE, consistency: 'strong' });
  await store.set(blobKey, buffer, { metadata: { intakeId, kind, fileName, fileType } });

  const [updated] = await database.sql`UPDATE intake_enquiries SET raw_payload =
    jsonb_set(raw_payload,'{intakeUploads}',COALESCE(raw_payload->'intakeUploads','{}'::jsonb) || CAST(${JSON.stringify({[kind]:metadata})} AS jsonb)) || CAST(${JSON.stringify({[kind]:metadata})} AS jsonb),
    updated_at=NOW() WHERE id=${intakeId} RETURNING raw_payload`;
  const nextPayload=updated.raw_payload;

  await maybeSendIntakeNotificationAfterUploads({ intakeId, payload: nextPayload, flags: row.flags || buildIntakeFlags(nextPayload), createdAt: row.created_at });
  return json({ ok: true, upload: publicUploadMetadata(metadata) });
}

function normaliseStoredUploads(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([kind]) => Boolean(INTAKE_UPLOAD_KINDS[kind])).map(([kind, item]) => [kind, publicUploadMetadata(item)]));
}

function publicUploadMetadata(item = {}) {
  if (!item || typeof item !== 'object') return {};
  return {
    kind: clean(item.kind),
    label: clean(item.label),
    fileName: clean(item.fileName),
    fileType: clean(item.fileType),
    fileSize: Number(item.fileSize || 0) || 0,
    blobKey: clean(item.blobKey),
    uploadedAt: clean(item.uploadedAt),
  };
}

function sanitiseFileName(value = '') {
  const cleaned = String(value || '').trim().replace(/[\\/]+/g, '-').replace(/[^a-zA-Z0-9._ -]/g, '').replace(/\s+/g, ' ').slice(0, 180);
  return cleaned || 'uploaded-cv.pdf';
}

function decodeURIComponentSafe(value = '') {
  try { return decodeURIComponent(value); } catch { return value; }
}

function normaliseUploadMimeType(value = '', fileName = '') {
  const lower = String(fileName || '').toLowerCase();
  const type = String(value || '').split(';')[0].trim().toLowerCase();
  if (INTAKE_UPLOAD_TYPES.has(type)) return type;
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return type;
}

function isAllowedIntakeUpload(fileName = '', fileType = '') {
  const lower = String(fileName || '').toLowerCase();
  const hasAllowedExtension = lower.endsWith('.pdf') || lower.endsWith('.doc') || lower.endsWith('.docx');
  return hasAllowedExtension && INTAKE_UPLOAD_TYPES.has(fileType);
}

async function maybeSendIntakeNotificationAfterUploads({ intakeId = '', payload = {}, flags = {}, createdAt = '' } = {}) {
  if (payload.intakeJourney === JOURNEY) return await sendJourneyNotifications(db(),sendNewIntakeNotificationEmail,{intakeId});
  const expected = Array.isArray(payload.intakeExpectedUploads) ? payload.intakeExpectedUploads : [];
  if (!expected.length) return false;
  if (payload.intakeNotificationSentAt) return false;
  const uploads = payload.intakeUploads || {};
  const complete = expected.every((kind) => uploads[kind]?.blobKey);
  if (!complete) return false;
  return await markAndSendNewIntakeNotification({ intakeId, payload, flags, createdAt });
}

async function markAndSendNewIntakeNotification({ intakeId = '', payload = {}, flags = {}, createdAt = '' } = {}) {
  const sent = await sendNewIntakeNotificationEmail({ intakeId, payload, flags, createdAt });
  if (sent && nullableUuidValue(intakeId)) {
    await db().sql`UPDATE intake_enquiries SET raw_payload = jsonb_set(raw_payload,'{intakeNotificationSentAt}',to_jsonb(${new Date().toISOString()}::text)), updated_at = NOW() WHERE id = ${intakeId}`;
  }
  return sent;
}

function db() {
  const connectionString = process.env.NETLIFY_DB_URL || process.env.NETLIFY_DATABASE_URL || process.env.DATABASE_URL;
  if (connectionString) return getDatabase({ connectionString });
  return getDatabase();
}

export async function retryJourneyNotifications() {
  await ensureIntakeSchema();
  return await sendJourneyNotifications(db(),sendNewIntakeNotificationEmail);
}

async function ensureIntakeSchema() {
  const database = db();
  await database.sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS intake_enquiries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status TEXT NOT NULL DEFAULT 'New',
      assigned_adviser_id UUID,
      applicant_first_name TEXT,
      applicant_last_name TEXT,
      email TEXT,
      phone TEXT,
      current_location TEXT,
      citizenship TEXT,
      date_of_birth DATE,
      current_visa_type TEXT,
      current_visa_expiry DATE,
      target_pathway TEXT,
      urgency TEXT,
      flags JSONB NOT NULL DEFAULT '{}'::jsonb,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      adviser_assessment_notes TEXT,
      recommended_pathway TEXT,
      consultation_outcome TEXT,
      converted_client_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_enquiries_status ON intake_enquiries(status)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_enquiries_created_at ON intake_enquiries(created_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_enquiries_updated_at ON intake_enquiries(updated_at ASC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_enquiries_assigned_adviser ON intake_enquiries(assigned_adviser_id)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_enquiries_email ON intake_enquiries(LOWER(email))`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS intake_drafts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resume_token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'Draft',
      applicant_first_name TEXT,
      applicant_last_name TEXT,
      email TEXT NOT NULL,
      current_step INTEGER NOT NULL DEFAULT 2,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      uploaded_files JSONB NOT NULL DEFAULT '{}'::jsonb,
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      resume_email_sent_at TIMESTAMPTZ,
      reminder_email_sent_at TIMESTAMPTZ,
      reminder_email_sent_by TEXT,
      submitted_intake_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`ALTER TABLE intake_drafts ADD COLUMN IF NOT EXISTS reminder_email_sent_at TIMESTAMPTZ`;
  await database.sql`ALTER TABLE intake_drafts ADD COLUMN IF NOT EXISTS reminder_email_sent_by TEXT`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_drafts_status_updated ON intake_drafts(status, updated_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_drafts_email ON intake_drafts(LOWER(email))`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_drafts_expires_at ON intake_drafts(expires_at)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_intake_drafts_reminder_sent ON intake_drafts(reminder_email_sent_at) WHERE reminder_email_sent_at IS NOT NULL`;
  await ensureJourneySchema(database);
}

function normalisePayload(input = {}) {
  const formType = clean(input.formType).toLowerCase() === 'contact' ? 'contact' : 'assessment';
  const contactSituation = clean(input.contactSituation || input.targetPathway);
  const contactLocation = clean(input.contactLocation || input.currentLocation || input.currentCountry);
  const payload = {
    formType,
    contactVariant: formType === 'contact' && clean(input.contactVariant).toLowerCase() === 'investor' ? 'investor' : 'standard',
    investorInvestmentRange: formType === 'contact' && clean(input.contactVariant).toLowerCase() === 'investor' ? clean(input.investorInvestmentRange).slice(0, 160) : '',
    investorTimeframe: formType === 'contact' && clean(input.contactVariant).toLowerCase() === 'investor' ? clean(input.investorTimeframe).slice(0, 160) : '',
    investorFamily: formType === 'contact' && clean(input.contactVariant).toLowerCase() === 'investor' ? clean(input.investorFamily).slice(0, 160) : '',
    investorHelp: formType === 'contact' && clean(input.contactVariant).toLowerCase() === 'investor' ? clean(input.investorHelp).slice(0, 240) : '',
    contactSituation,
    contactLocation,
    bestTimeToCall: clean(input.bestTimeToCall),
    firstName: clean(input.firstName),
    lastName: clean(input.lastName),
    email: clean(input.email).toLowerCase(),
    phone: clean(input.phone),
    preferredContactMethod: clean(input.preferredContactMethod) || 'Email',
    citizenship: clean(input.citizenship),
    hasSecondCitizenship: clean(input.hasSecondCitizenship),
    secondCitizenship: clean(input.secondCitizenship),
    dateOfBirth: clean(input.dateOfBirth),
    dateOfBirthAge: calculateAge(input.dateOfBirth),
    consentToContact: Boolean(input.consentToContact),
    privacyAcknowledged: Boolean(input.privacyAcknowledged),
    marketingConsent: Boolean(input.marketingConsent),
    applicantCvExpected: Boolean(input.applicantCvExpected),
    partnerCvExpected: Boolean(input.partnerCvExpected),
    intakeSubmissionKey: clean(input.intakeSubmissionKey).slice(0, 120),
    intakeUploads: normaliseStoredUploads(input.intakeUploads),
    urgency: clean(input.urgency) || 'Standard',
    urgentDeadline: clean(input.urgentDeadline),
    targetPathway: clean(input.targetPathway || input.contactSituation),
    immediateNeed: clean(input.immediateNeed),
    longTermGoal: clean(input.longTermGoal),
    desiredTimeframe: clean(input.desiredTimeframe),
    helpNeeded: clean(input.helpNeeded),
    isInNewZealand: clean(input.isInNewZealand),
    currentVisaType: clean(input.currentVisaType),
    currentVisaExpiry: clean(input.currentVisaExpiry),
    visaConditions: clean(input.visaConditions),
    currentLocation: clean(input.currentLocation || input.contactLocation || input.currentCountry),
    physicalAddress: clean(input.physicalAddress),
    previouslyVisitedNz: clean(input.previouslyVisitedNz),
    previouslyHeldNzVisa: clean(input.previouslyHeldNzVisa),
    plannedTravelDate: clean(input.plannedTravelDate),
    passportExpiry: clean(input.passportExpiry),
    relationshipStatus: clean(input.relationshipStatus),
    hasPartner: clean(input.hasPartner),
    partnerFullName: clean(input.partnerFullName || input.partnerName),
    partnerDateOfBirth: clean(input.partnerDateOfBirth),
    partnerCitizenship: clean(input.partnerCitizenship),
    partnerCurrentCountry: clean(input.partnerCurrentCountry),
    partnerVisaStatus: clean(input.partnerVisaStatus),
    partnerNzStatus: clean(input.partnerNzStatus),
    livingTogether: clean(input.livingTogether),
    relationshipStarted: clean(input.relationshipStarted),
    startedLivingTogether: clean(input.startedLivingTogether),
    partnerIncluded: clean(input.partnerIncluded),
    relationshipBackground: clean(input.relationshipBackground || input.familyDetails),
    partnerCurrentEmploymentStatus: clean(input.partnerCurrentEmploymentStatus),
    partnerOccupation: clean(input.partnerOccupation),
    partnerCurrentEmployer: clean(input.partnerCurrentEmployer),
    partnerEmploymentCountry: clean(input.partnerEmploymentCountry),
    partnerCurrentJobStartDate: clean(input.partnerCurrentJobStartDate),
    partnerHoursPerWeek: clean(input.partnerHoursPerWeek),
    partnerAnnualSalary: clean(input.partnerAnnualSalary),
    partnerSalaryCurrency: clean(input.partnerSalaryCurrency),
    partnerYearsExperience: clean(input.partnerYearsExperience),
    partnerEmploymentDetails: clean(input.partnerEmploymentDetails),
    partnerPreviousWorkHistory: clean(input.partnerPreviousWorkHistory),
    partnerHighestQualification: clean(input.partnerHighestQualification),
    partnerQualificationName: clean(input.partnerQualificationName),
    partnerQualificationInstitution: clean(input.partnerQualificationInstitution),
    partnerQualificationCountry: clean(input.partnerQualificationCountry),
    partnerQualificationYearCompleted: clean(input.partnerQualificationYearCompleted),
    partnerQualificationStudyLength: clean(input.partnerQualificationStudyLength),
    partnerTaughtInEnglish: clean(input.partnerTaughtInEnglish),
    partnerNzqaAssessed: clean(input.partnerNzqaAssessed),
    partnerQualificationRelatedToOccupation: clean(input.partnerQualificationRelatedToOccupation),
    partnerQualificationDetails: clean(input.partnerQualificationDetails),
    hasChildren: clean(input.hasChildren || input.childrenIncluded),
    children: cleanChildren(input.children),
    moreChildrenDetails: clean(input.moreChildrenDetails),
    currentEmploymentStatus: clean(input.currentEmploymentStatus),
    occupation: clean(input.occupation),
    currentEmployer: clean(input.currentEmployer),
    employmentCountry: clean(input.employmentCountry),
    currentJobStartDate: clean(input.currentJobStartDate),
    hoursPerWeek: clean(input.hoursPerWeek),
    annualSalary: clean(input.annualSalary),
    salaryCurrency: clean(input.salaryCurrency),
    yearsExperience: clean(input.yearsExperience),
    hasNzJobOffer: clean(input.hasNzJobOffer),
    employerName: clean(input.employerName),
    jobTitle: clean(input.jobTitle),
    nzJobLocation: clean(input.nzJobLocation),
    payRate: clean(input.payRate),
    nzPayCurrency: clean(input.nzPayCurrency),
    nzJobHours: clean(input.nzJobHours),
    employerAccredited: clean(input.employerAccredited),
    employmentAgreementProvided: clean(input.employmentAgreementProvided),
    proposedStartDate: clean(input.proposedStartDate),
    employmentDetails: clean(input.employmentDetails || input.workDetails),
    previousWorkHistory: clean(input.previousWorkHistory),
    highestQualification: clean(input.highestQualification),
    qualificationName: clean(input.qualificationName),
    qualificationInstitution: clean(input.qualificationInstitution),
    qualificationCountry: clean(input.qualificationCountry),
    qualificationYearCompleted: clean(input.qualificationYearCompleted),
    qualificationStudyLength: clean(input.qualificationStudyLength),
    taughtInEnglish: clean(input.taughtInEnglish),
    nzqaAssessed: clean(input.nzqaAssessed),
    qualificationRelatedToOccupation: clean(input.qualificationRelatedToOccupation),
    qualificationDetails: clean(input.qualificationDetails),
    healthIssues: clean(input.healthIssues),
    dependantHealthIssues: clean(input.dependantHealthIssues),
    healthDetails: clean(input.healthDetails),
    characterIssues: clean(input.characterIssues),
    characterConvictions: clean(input.characterConvictions),
    characterPendingCharges: clean(input.characterPendingCharges),
    deportationRemoval: clean(input.deportationRemoval),
    characterDetails: clean(input.characterDetails),
    visaDeclines: clean(input.visaDeclines),
    immigrationHistoryDetails: clean(input.immigrationHistoryDetails),
    overstayed: clean(input.overstayed),
    falseMisleadingIssue: clean(input.falseMisleadingIssue),
    appealOrDeadline: clean(input.appealOrDeadline),
    countriesLived: clean(input.countriesLived),
    countriesLivedFiveYearsSince17: clean(input.countriesLivedFiveYearsSince17),
    nzTravelHistory: clean(input.nzTravelHistory),
    englishLevel: clean(input.englishLevel),
    englishTestDetails: clean(input.englishTestDetails),
    fundsAvailableSupport: clean(input.fundsAvailableSupport),
    availableFunds: clean(input.availableFunds),
    fundsCurrency: clean(input.fundsCurrency),
    sourceOfFunds: clean(input.sourceOfFunds),
    investmentInterest: clean(input.investmentInterest),
    investmentFunds: clean(input.investmentFunds),
    investmentCurrency: clean(input.investmentCurrency),
    fundsHeldByYou: clean(input.fundsHeldByYou),
    fundsTransferableNz: clean(input.fundsTransferableNz),
    fundsDetails: clean(input.fundsDetails),
    additionalInfo: clean(input.additionalInfo),
    submittedVia: formType === 'contact' ? 'THiS contact form' : clean(input.submittedVia) || 'THiS guided intake journey',
    intakeVersion: formType === 'contact' ? 'v0.12.15-contact' : clean(input.intakeVersion) || 'v0.13.26-guided',
  };
  return payload;
}

function buildIntakeFlags(payload = {}) {
  const visaDays = daysUntil(payload.currentVisaExpiry);
  const urgentDays = daysUntil(payload.urgentDeadline);
  const healthReview = /^yes/i.test(payload.healthIssues || '') || /^yes/i.test(payload.dependantHealthIssues || '');
  const characterReview = [payload.characterIssues, payload.characterConvictions, payload.characterPendingCharges, payload.deportationRemoval, payload.visaDeclines, payload.overstayed, payload.falseMisleadingIssue, payload.appealOrDeadline].some((value) => /^yes/i.test(value || ''));
  const hasChildrenWithCustodyIssue = Array.isArray(payload.children) && payload.children.some((child) => /^yes/i.test(child.custodyIssues || ''));
  return {
    urgent: payload.urgency === 'Urgent' || (visaDays !== null && visaDays <= 45) || (urgentDays !== null && urgentDays <= 45),
    visaExpirySoon: visaDays !== null && visaDays <= 60,
    health: healthReview,
    character: characterReview,
    employment: /^yes|in progress/i.test(payload.hasNzJobOffer || '') || Boolean(payload.employerName || payload.jobTitle || payload.currentEmployer || payload.occupation),
    partnership: /^yes/i.test(payload.hasPartner || '') || /partner|family|married|de facto|relationship/i.test(`${payload.targetPathway} ${payload.relationshipStatus}`),
    family: /^yes/i.test(payload.hasChildren || '') || hasChildrenWithCustodyIssue,
    funds: Boolean(payload.availableFunds || payload.investmentFunds || payload.sourceOfFunds || payload.fundsDetails),
    investor: /investor|investment|business/i.test(`${payload.targetPathway} ${payload.investmentInterest} ${payload.fundsDetails}`),
  };
}

function cleanChildren(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 4).map((child) => ({
    id: clean(child?.id),
    fullName: clean(child?.fullName),
    dateOfBirth: clean(child?.dateOfBirth),
    citizenship: clean(child?.citizenship),
    currentCountry: clean(child?.currentCountry),
    dependent: clean(child?.dependent),
    includedInApplication: clean(child?.includedInApplication),
    custodyIssues: clean(child?.custodyIssues),
  })).filter((child) => [child.fullName, child.dateOfBirth, child.citizenship, child.currentCountry, child.dependent, child.includedInApplication, child.custodyIssues].some((item) => clean(item)));
}

function clean(value) {
  return String(value || '').trim().slice(0, MAX_TEXT);
}

function nullableDate(value) {
  const text = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return text;
}

function calculateAge(value) {
  const iso = nullableDate(value);
  if (!iso) return '';
  const dob = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dob.getTime())) return '';
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const monthDiff = today.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) age -= 1;
  return age >= 0 && age < 130 ? String(age) : '';
}

function daysUntil(value) {
  const iso = nullableDate(value);
  if (!iso) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return Math.ceil((date.getTime() - today.getTime()) / 86400000);
}


async function sendNewIntakeNotificationEmail({ intakeId = '', payload = {}, flags = {}, createdAt = '' } = {}) {
  const config = requireMicrosoftEmailConfig();
  const database = db();
  const notificationKey = payload.formType === 'contact' ? 'contact_form_internal_notification' : 'assessment_form_internal_notification';
  const toEmails = await getNotificationRecipients(database, notificationKey);
  if (!toEmails.length) return null;

  await ensureEmailNotificationSchema();
  await pruneOldEmailNotifications();
  const isContact = payload.formType === 'contact';
  const fallbackSubject = `${isContact ? 'New contact form submitted' : 'New intake questionnaire submitted'} - ${[payload.firstName, payload.lastName].filter(Boolean).join(' ') || 'Unnamed enquiry'}`;
  const fallbackBody = buildNewIntakeNotificationBody({ intakeId, payload, flags, createdAt });
  const summary = (payload.assessmentEntryMode===DIRECTED ? `Directed assessment\nInvited by: ${payload.invitedByAdviserName || 'Not sure'}\n\n` : '') + buildIntakeSummaryText(payload);
  const directed=payload.assessmentEntryMode===DIRECTED;
  const journeyTemplate = payload.intakeJourney === JOURNEY ? JOURNEY_EMAIL_TEMPLATES.find(item => item.key === (directed ? (payload.initialEnquiryStage === INITIAL ? 'directed_assessment_started_internal_notification' : 'directed_assessment_submitted_internal_notification') : (payload.initialEnquiryStage === INITIAL ? 'initial_enquiry_internal_notification' : 'assessment_completed_internal_notification'))) : null;
  const templateKey = journeyTemplate?.key || (isContact ? 'contact_form_internal_notification' : 'assessment_form_internal_notification');
  const flagText = reviewFlagLabels(flags).join(', ');
  const templateDraft = await buildEmailFromTemplate(templateKey, {
    formKind: isContact ? 'New contact form' : 'New intake questionnaire',
    intro: isContact ? 'A new short contact form enquiry has been submitted through the THiS website.' : 'A new assessment questionnaire has been submitted through the THiS intake form.',
    applicantName: fullName(payload) || 'Not recorded',
    email: payload.email || 'Not recorded',
    phone: payload.phone || 'Not recorded',
    submitted: createdAt ? formatNzDateTime(createdAt) : 'Just now',
    flags: flagText || 'None',
    flagLine: flagText ? `Review flags: ${flagText}` : '',
    intakeId,
    invitedByAdviser:payload.invitedByAdviserName || 'Not sure',
    summary,
  }, { subject: journeyTemplate ? journeyTemplate.subject.replace('{{applicantName}}',fullName(payload)||'Applicant') : fallbackSubject, bodyText: journeyTemplate ? `${payload.initialEnquiryStage}.\n\n${summary}\n\nReview the existing enquiry in THiS CRM > Enquiries & Intake > Intake.` : fallbackBody });
  const subject = templateDraft.subject;
  const bodyText = templateDraft.bodyText;
  const bodyHtml = templateDraft.bodyHtml;
  const toEmailLog = toEmails.join(', ');
  const [created] = await database.sql`
    INSERT INTO email_notifications (related_record_type, related_record_id, intake_id, template_key, from_email, from_name, to_email, subject, body_text, body_html, status, sent_by)
    VALUES ('intake', ${nullableUuidValue(intakeId)}, ${nullableUuidValue(intakeId)}, ${templateKey}, ${config.fromEmail}, ${config.fromName}, ${toEmailLog}, ${subject}, ${bodyText}, ${bodyHtml}, 'Sending', 'THiS CRM intake form')
    RETURNING id`;

  try {
    const token = await getMicrosoftGraphAccessToken(config);
    const sendResult = await sendMicrosoftGraphEmail({ config, token, toEmail: toEmails, subject, bodyText, bodyHtml });
    await database.sql`
      UPDATE email_notifications
         SET status = 'Sent', sent_at = NOW(), provider_request_id = ${sendResult.requestId || ''}, updated_at = NOW()
       WHERE id = ${created.id}`;
    return true;
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await database.sql`
      UPDATE email_notifications
         SET status = 'Failed', failed_at = NOW(), failure_message = ${message}, updated_at = NOW()
       WHERE id = ${created.id}`;
    return false;
  }
}

function buildNewIntakeNotificationBody({ intakeId = '', payload = {}, flags = {}, createdAt = '' } = {}) {
  const yesFlags = reviewFlagLabels(flags).join(', ') || 'None';
  const submitted = createdAt ? formatNzDateTime(createdAt) : 'Just now';
  const sections = intakeSummarySections(payload);
  const lines = [
    payload.formType === 'contact' ? 'A new short contact form enquiry has been submitted through the THiS website.' : 'A new assessment questionnaire has been submitted through the THiS intake form.',
    '',
    `Applicant: ${fullName(payload) || 'Not recorded'}`,
    `Email: ${payload.email || 'Not recorded'}`,
    `Mobile: ${payload.phone || 'Not recorded'}`,
    `${payload.formType === 'contact' ? 'Situation' : 'Immigration goal'}: ${payload.targetPathway || payload.contactSituation || 'Not recorded'}`,
    `Current location: ${payload.currentLocation || payload.contactLocation || 'Not recorded'}`,
    `Physical address: ${payload.physicalAddress || 'Not recorded'}`,
    ...(payload.formType === 'contact' ? [] : [`Urgency: ${payload.urgency || 'Standard'}${payload.urgentDeadline ? ` - ${payload.urgentDeadline}` : ''}`]),
    ...(yesFlags !== 'None' ? [`Review flags: ${yesFlags}`] : []),
    `Submitted: ${submitted}`,
    '',
    payload.formType === 'contact' ? 'Contact enquiry details' : 'Assessment questionnaire details',
    '----------------------------',
  ];

  sections.forEach((section) => {
    lines.push('', section.title.toUpperCase());
    section.rows.forEach(([label, value]) => {
      lines.push(`${label}: ${formatSummaryValue(value) || 'Not answered'}`);
    });
    (section.panels || []).forEach((panel) => {
      lines.push('', `  ${panel.title}`);
      panel.rows.forEach(([label, value]) => {
        lines.push(`  ${label}: ${formatSummaryValue(value) || 'Not answered'}`);
      });
    });
  });

  const crmUrl = String(process.env.URL || process.env.DEPLOY_URL || '').trim();
  lines.push('', 'Please review this enquiry in THiS CRM > Intake.', crmUrl ? `${crmUrl}/` : 'Open THiS CRM and go to Intake.');
  return lines.join('\n');
}

function buildNewIntakeNotificationHtml({ intakeId = '', payload = {}, flags = {}, createdAt = '' } = {}) {
  const yesFlags = reviewFlagLabels(flags);
  const sections = intakeSummarySections(payload);
  const submitted = createdAt ? formatNzDateTime(createdAt) : 'Just now';
  const crmUrl = String(process.env.URL || process.env.DEPLOY_URL || '').trim();
  const summaryRows = [
    ['Applicant', fullName(payload)],
    ['Email', payload.email],
    ['Mobile', payload.phone],
    ['Preferred contact', payload.preferredContactMethod],
    [payload.formType === 'contact' ? 'Situation' : 'Immigration goal', payload.targetPathway || payload.contactSituation],
    ['Current location', payload.currentLocation || payload.contactLocation],
    ['Physical address', payload.physicalAddress],
    ['Urgency', `${payload.urgency || 'Standard'}${payload.urgentDeadline ? ` - ${payload.urgentDeadline}` : ''}`],
    ...(yesFlags.length ? [['Review flags', yesFlags.join(', ')]] : []),
    ['Submitted', submitted],
  ];

  return `<div style="font-family:Aptos,Arial,sans-serif;font-size:11pt;line-height:1.35;color:#1f2933;">
    <h2 style="margin:0 0 8px;color:#003736;font-size:20px;">${payload.formType === 'contact' ? 'New THiS contact enquiry' : 'New THiS intake questionnaire'}</h2>
    <p style="margin:0 0 14px;">${payload.formType === 'contact' ? 'A new short contact form enquiry has been submitted through the THiS website. Key details are below.' : 'A new assessment questionnaire has been submitted through the THiS intake form. Key details and the full questionnaire summary are below.'}</p>
    ${summaryTable(summaryRows)}
    ${yesFlags.length ? `<p style="margin:12px 0 6px;"><strong>Review flags</strong></p><p style="margin:0 0 14px;">${yesFlags.map((flag) => `<span style="display:inline-block;margin:0 6px 6px 0;padding:5px 9px;border:1px solid #b9d8ce;border-radius:999px;background:#f4fbf8;color:#003736;font-weight:700;font-size:10pt;">${escapeHtml(flag)}</span>`).join('')}</p>` : ''}
    <h3 style="margin:18px 0 8px;color:#003736;font-size:16px;">${payload.formType === 'contact' ? 'Contact enquiry summary' : 'Full questionnaire summary'}</h3>
    ${sections.map(summarySectionHtml).join('')}
    <p style="margin:18px 0 4px;"><strong>Please review this enquiry in THiS CRM &gt; Intake.</strong></p>
    ${crmUrl ? `<p style="margin:0;"><a href="${escapeHtml(crmUrl)}">Open THiS CRM</a></p>` : ''}
  </div>`;
}

function buildIntakeSummaryText(payload = {}) {
  const sections = intakeSummarySections(payload);
  if (!sections.length) return 'No summary details recorded.';

  const blocks = sections.map((section) => {
    const lines = [section.title];

    (section.rows || []).forEach(([label, value]) => {
      const formatted = formatSummaryValue(value);
      if (formatted) lines.push(`${label}: ${formatted}`);
    });

    (section.panels || []).forEach((panel) => {
      const panelLines = [];
      (panel.rows || []).forEach(([label, value]) => {
        const formatted = formatSummaryValue(value);
        if (formatted) panelLines.push(`${label}: ${formatted}`);
      });
      if (panelLines.length) lines.push('', panel.title, ...panelLines);
    });

    return lines.filter((line) => String(line || '').trim()).join('\n');
  }).filter((block) => block.trim().length);

  return blocks.join('\n\n') || 'No summary details recorded.';
}

function intakeSummarySections(payload = {}) {
  if (payload.formType === 'contact') {
    return [{
      title: 'Contact enquiry',
      rows: rows(payload, ['contactSituation', 'firstName', 'lastName', 'email', 'phone', 'contactLocation', 'bestTimeToCall', 'helpNeeded', ...(payload.contactVariant === 'investor' ? ['investorInvestmentRange', 'investorTimeframe', 'investorFamily', 'investorHelp'] : [])]),
    }];
  }
  const sections = [
    { title: 'Your details', rows: rows(payload, ['firstName', 'lastName', 'email', 'phone', 'preferredContactMethod', 'citizenship', 'dateOfBirth', 'dateOfBirthAge', 'physicalAddress', 'applicantCv']) },
    { title: 'Immigration goal', rows: rows(payload, ['targetPathway', 'immediateNeed', 'longTermGoal', 'desiredTimeframe', 'urgency', 'urgentDeadline', 'helpNeeded']) },
    { title: 'Current visa situation', rows: rows(payload, ['isInNewZealand', 'currentLocation', 'currentVisaType', 'currentVisaExpiry', 'visaConditions', 'previouslyVisitedNz', 'previouslyHeldNzVisa', 'plannedTravelDate', 'passportExpiry']) },
    {
      title: 'Work and employment',
      rows: rows(payload, ['currentEmploymentStatus', 'occupation', 'currentEmployer', 'employmentCountry', 'currentJobStartDate', 'hoursPerWeek', 'annualSalary', 'salaryCurrency', 'yearsExperience', 'employmentDetails']),
      panels: [
        { title: 'Previous work history', rows: rows(payload, ['previousWorkHistory']) },
        { title: 'New Zealand job offer', rows: rows(payload, ['hasNzJobOffer', 'employerName', 'jobTitle', 'nzJobLocation', 'payRate', 'nzPayCurrency', 'nzJobHours', 'employerAccredited', 'employmentAgreementProvided', 'proposedStartDate']) },
      ],
    },
    { title: 'Qualifications', rows: rows(payload, ['highestQualification', 'qualificationName', 'qualificationInstitution', 'qualificationCountry', 'qualificationYearCompleted', 'qualificationStudyLength', 'taughtInEnglish', 'nzqaAssessed', 'qualificationRelatedToOccupation', 'qualificationDetails']) },
    {
      title: 'Partner details',
      rows: rows(payload, ['relationshipStatus', 'hasPartner']),
      panels: [
        { title: 'Partner identity and relationship', rows: rows(payload, ['partnerFullName', 'partnerDateOfBirth', 'partnerCitizenship', 'partnerCurrentCountry', 'partnerVisaStatus', 'partnerNzStatus', 'livingTogether', 'relationshipStarted', 'startedLivingTogether', 'partnerIncluded', 'relationshipBackground', 'partnerCv']) },
        { title: 'Partner work and experience', rows: rows(payload, ['partnerCurrentEmploymentStatus', 'partnerOccupation', 'partnerCurrentEmployer', 'partnerEmploymentCountry', 'partnerCurrentJobStartDate', 'partnerHoursPerWeek', 'partnerAnnualSalary', 'partnerSalaryCurrency', 'partnerYearsExperience', 'partnerEmploymentDetails', 'partnerPreviousWorkHistory']) },
        { title: 'Partner qualifications', rows: rows(payload, ['partnerHighestQualification', 'partnerQualificationName', 'partnerQualificationInstitution', 'partnerQualificationCountry', 'partnerQualificationYearCompleted', 'partnerQualificationStudyLength', 'partnerTaughtInEnglish', 'partnerNzqaAssessed', 'partnerQualificationRelatedToOccupation', 'partnerQualificationDetails']) },
      ],
    },
    { title: 'Children', rows: rows(payload, ['hasChildren', 'children', 'moreChildrenDetails']) },
    { title: 'Health and character', rows: rows(payload, ['healthIssues', 'dependantHealthIssues', 'healthDetails', 'characterConvictions', 'characterPendingCharges', 'deportationRemoval', 'characterDetails']) },
    { title: 'Immigration history', rows: rows(payload, ['visaDeclines', 'overstayed', 'falseMisleadingIssue', 'appealOrDeadline', 'immigrationHistoryDetails', 'countriesLived', 'countriesLivedFiveYearsSince17', 'nzTravelHistory']) },
    { title: 'Funds and investment', rows: rows(payload, ['fundsAvailableSupport', 'availableFunds', 'fundsCurrency', 'sourceOfFunds', 'investmentInterest']), panels: [{ title: 'Investment background', rows: rows(payload, ['investmentFunds', 'investmentCurrency', 'fundsHeldByYou', 'fundsTransferableNz', 'fundsDetails']) }] },
    { title: 'Final comments and consent', rows: rows(payload, ['additionalInfo', 'marketingConsent']) },
  ];
  return sections.map((section) => ({ ...section, panels: (section.panels || []).filter((panel) => panel.rows.length) })).filter((section) => section.rows.length || (section.panels || []).length);
}

function rows(payload = {}, keys = []) {
  return keys.map((key) => [labelForKey(key), payload[key]]).filter(([, value]) => hasSummaryValue(value));
}

function summarySectionHtml(section = {}) {
  return `<div style="border:1px solid #d9e6e1;border-radius:14px;margin:0 0 12px;overflow:hidden;">
    <h4 style="margin:0;padding:10px 12px;background:#003736;color:#ffffff;font-size:13px;letter-spacing:.02em;">${escapeHtml(section.title)}</h4>
    ${summaryTable(section.rows, false)}
    ${(section.panels || []).map((panel) => `<div style="padding:10px 12px 0;"><strong style="color:#003736;">${escapeHtml(panel.title)}</strong></div>${summaryTable(panel.rows, false)}`).join('')}
  </div>`;
}

function summaryTable(items = [], outer = true) {
  if (!items.length) return '<p style="margin:8px 12px;color:#64748b;">No answers recorded.</p>';
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;${outer ? 'margin:10px 0 14px;' : ''}">
    ${items.map(([label, value]) => `<tr><td style="border:1px solid #d9e6e1;padding:7px 9px;background:#f4fbf8;font-weight:700;width:34%;vertical-align:top;color:#475569;">${escapeHtml(label)}</td><td style="border:1px solid #d9e6e1;padding:7px 9px;vertical-align:top;white-space:pre-line;">${escapeHtml(formatSummaryValue(value) || 'Not answered')}</td></tr>`).join('')}
  </table>`;
}

function fullName(payload = {}) {
  return [payload.firstName, payload.lastName].filter(Boolean).join(' ').trim();
}

function hasSummaryValue(value) {
  if (Array.isArray(value)) return value.some(hasSummaryValue);
  if (value && typeof value === 'object') return Object.values(value).some(hasSummaryValue);
  return String(value || '').trim().length > 0;
}

function formatSummaryValue(value) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.map((entry, index) => {
      if (entry && typeof entry === 'object') {
        const parts = [
          entry.fullName,
          entry.dateOfBirth ? `Date of birth: ${entry.dateOfBirth}` : '',
          entry.citizenship ? `Citizenship: ${entry.citizenship}` : '',
          entry.currentCountry ? `Current country: ${entry.currentCountry}` : '',
          entry.dependent ? `Dependent: ${entry.dependent}` : '',
          entry.includedInApplication ? `Included: ${entry.includedInApplication}` : '',
          entry.custodyIssues ? `Custody / guardianship issue: ${entry.custodyIssues}` : '',
        ].filter(Boolean);
        return `${index + 1}. ${parts.join(' Â· ')}`;
      }
      return `${index + 1}. ${entry}`;
    }).join('\n');
  }
  if (value && typeof value === 'object') {
    if (value.fileName) return `${value.fileName}${value.fileSize ? ` (${formatFileSize(value.fileSize)})` : ''}`;
    return Object.entries(value).filter(([, item]) => hasSummaryValue(item)).map(([key, item]) => `${labelForKey(key)}: ${formatSummaryValue(item)}`).join('\n');
  }
  return String(value || '');
}

function reviewFlagLabels(flags = {}) {
  const labels = {
    urgent: 'Urgent timing',
    visaExpirySoon: 'Visa expiry',
    health: 'Health review',
    character: 'Character review',
    employment: 'Employment details',
    partnership: 'Partnership/family',
    family: 'Children/family',
    funds: 'Funds/investment',
    investor: 'Investor interest',
  };
  return Object.entries(flags || {}).filter(([, value]) => Boolean(value)).map(([key]) => labels[key] || key);
}

function formatNzDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  return date.toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland' });
}

function labelForKey(key = '') {
  return INTAKE_LABELS[key] || String(key || '').replace(/([A-Z])/g, ' $1').replace(/^./, (char) => char.toUpperCase());
}

const INTAKE_LABELS = {
  investorInvestmentRange: 'Investment range (NZD)', investorTimeframe: 'Investment / moving timeframe', investorFamily: 'People included', investorHelp: 'Investor help requested', formType: 'Form type', contactSituation: 'Your situation', contactLocation: 'Location', bestTimeToCall: 'Best time to call', firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Mobile phone', preferredContactMethod: 'Preferred contact', citizenship: 'Country of citizenship', dateOfBirth: 'Date of birth', dateOfBirthAge: 'Age', consentToContact: 'Consent to contact', privacyAcknowledged: 'Questionnaire acknowledgement', marketingConsent: 'Marketing email consent', urgency: 'Urgency', urgentDeadline: 'Important deadline', targetPathway: 'Main goal', immediateNeed: 'Immediate need', longTermGoal: 'Long-term goal', desiredTimeframe: 'Desired timeframe', helpNeeded: 'Help needed', isInNewZealand: 'Currently in New Zealand', currentVisaType: 'Current visa type', currentVisaExpiry: 'Current visa expiry', visaConditions: 'Visa conditions', currentLocation: 'Current country / location', physicalAddress: 'Current physical address', previouslyVisitedNz: 'Previously visited New Zealand', previouslyHeldNzVisa: 'Previously held a New Zealand visa', plannedTravelDate: 'Planned travel date (if known)', passportExpiry: 'Passport expiry', relationshipStatus: 'Relationship status', hasPartner: 'Partner included', partnerFullName: 'Partner full name', partnerDateOfBirth: 'Partner date of birth', partnerCitizenship: 'Partner citizenship', partnerCurrentCountry: 'Partner current country', partnerVisaStatus: 'Partner visa status', partnerNzStatus: 'Partner NZ status', livingTogether: 'Living together', relationshipStarted: 'Relationship started', startedLivingTogether: 'Started living together', partnerIncluded: 'Partner included in application', relationshipBackground: 'Relationship / family background', partnerCurrentEmploymentStatus: 'Partner employment status', partnerOccupation: 'Partner occupation', partnerCurrentEmployer: 'Partner employer / business', partnerEmploymentCountry: 'Partner employment country', partnerCurrentJobStartDate: 'Partner current job start date', partnerHoursPerWeek: 'Partner hours per week', partnerAnnualSalary: 'Partner salary / pay rate', partnerSalaryCurrency: 'Partner salary currency', partnerYearsExperience: 'Partner years of relevant experience', partnerEmploymentDetails: 'Partner current employment details', partnerPreviousWorkHistory: 'Partner previous work history', partnerHighestQualification: 'Partner highest qualification', partnerQualificationName: 'Partner qualification name', partnerQualificationInstitution: 'Partner institution', partnerQualificationCountry: 'Partner qualification country', partnerQualificationYearCompleted: 'Partner year completed', partnerQualificationStudyLength: 'Partner length of study', partnerTaughtInEnglish: 'Partner taught in English', partnerNzqaAssessed: 'Partner NZQA assessed', partnerQualificationRelatedToOccupation: 'Partner qualification related to occupation', partnerQualificationDetails: 'Partner other qualifications/training', hasChildren: 'Children', children: 'Children details', moreChildrenDetails: 'More children / family details', currentEmploymentStatus: 'Current employment status', occupation: 'Occupation / profession', currentEmployer: 'Current employer / business', employmentCountry: 'Employment country', currentJobStartDate: 'Current job start date', hoursPerWeek: 'Hours per week', annualSalary: 'Salary / pay rate', salaryCurrency: 'Salary currency', yearsExperience: 'Years of relevant experience', hasNzJobOffer: 'New Zealand job offer', employerName: 'Employer name', jobTitle: 'Job title', nzJobLocation: 'NZ job location', payRate: 'Pay rate', nzPayCurrency: 'NZ pay currency', nzJobHours: 'NZ job hours', employerAccredited: 'Employer accredited', employmentAgreementProvided: 'Employment agreement provided', proposedStartDate: 'Proposed start date', employmentDetails: 'Current employment details', previousWorkHistory: 'Previous work history', highestQualification: 'Highest qualification', qualificationName: 'Qualification name', qualificationInstitution: 'Institution', qualificationCountry: 'Qualification country', qualificationYearCompleted: 'Year completed', qualificationStudyLength: 'Length of study', taughtInEnglish: 'Taught in English', nzqaAssessed: 'NZQA assessed', qualificationRelatedToOccupation: 'Qualification related to occupation', qualificationDetails: 'Other qualifications/training', healthIssues: 'Health issues', dependantHealthIssues: 'Dependant health issues', healthDetails: 'Health details', characterIssues: 'Character issues', characterConvictions: 'Convictions', characterPendingCharges: 'Pending charges', deportationRemoval: 'Deportation/removal', characterDetails: 'Character details', visaDeclines: 'Visa declines', immigrationHistoryDetails: 'Immigration history details', overstayed: 'Overstayed', falseMisleadingIssue: 'False/misleading information issue', appealOrDeadline: 'Appeal or deadline', countriesLived: 'Countries spent 12 months or more in', countriesLivedFiveYearsSince17: 'Countries spent five years or more in since age 17', nzTravelHistory: 'NZ travel history', englishLevel: 'English level', englishTestDetails: 'English test details', fundsAvailableSupport: 'Funds available to support move', availableFunds: 'Available funds', fundsCurrency: 'Funds currency', sourceOfFunds: 'Source of funds', investmentInterest: 'Investment interest', investmentFunds: 'Investment funds', investmentCurrency: 'Investment currency', fundsHeldByYou: 'Funds held by applicant', fundsTransferableNz: 'Funds transferable to NZ', fundsDetails: 'Funds / investment details', additionalInfo: 'Additional information', applicantCv: 'Applicant CV', partnerCv: 'Partner CV'
};

function formatFileSize(value = 0) {
  const bytes = Number(value || 0);
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


async function ensureEmailNotificationSchema() {
  const database = db();
  await database.sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS email_notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      related_record_type TEXT NOT NULL DEFAULT 'test',
      related_record_id UUID,
      client_id UUID,
      intake_id UUID,
      template_key TEXT NOT NULL DEFAULT 'test',
      from_email TEXT,
      from_name TEXT,
      to_email TEXT NOT NULL,
      cc TEXT,
      bcc TEXT,
      subject TEXT NOT NULL,
      body_text TEXT,
      body_html TEXT,
      status TEXT NOT NULL DEFAULT 'Draft',
      sent_by TEXT,
      sent_at TIMESTAMPTZ,
      failed_at TIMESTAMPTZ,
      failure_message TEXT,
      provider TEXT NOT NULL DEFAULT 'microsoft_graph',
      provider_request_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_email_notifications_created_at ON email_notifications(created_at DESC)`;
  await database.sql`CREATE INDEX IF NOT EXISTS idx_email_notifications_status ON email_notifications(status)`;
  await ensureEmailTemplateSchema(database);
}

async function pruneOldEmailNotifications() {
  await db().sql`DELETE FROM email_notifications WHERE created_at < NOW() - INTERVAL '60 days'`;
}


async function ensureEmailTemplateSchema(database = db()) {
  await database.sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  await database.sql`
    CREATE TABLE IF NOT EXISTS email_templates (
      template_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT,
      placeholders JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by TEXT
    )`;
  await database.sql`ALTER TABLE email_templates ADD COLUMN IF NOT EXISTS body_html TEXT`;
  for (const template of DEFAULT_EMAIL_TEMPLATES) {
    await database.sql`
      INSERT INTO email_templates (template_key, name, description, subject, body_text, body_html, placeholders, updated_by)
      VALUES (${template.key}, ${template.name}, ${template.description}, ${template.subject}, ${template.bodyText}, ${template.bodyHtml || null}, CAST(${JSON.stringify(template.placeholders || [])} AS jsonb), 'System default')
      ON CONFLICT (template_key) DO NOTHING`;
  }
}


function hasMeaningfulTemplateHtml(html = '') {
  const text = String(html || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
  return Boolean(text);
}

async function getEmailTemplate(templateKey = '') {
  await ensureEmailTemplateSchema();
  const fallback = DEFAULT_EMAIL_TEMPLATES.find((template) => template.key === templateKey) || DEFAULT_EMAIL_TEMPLATES[0];
  const rows = await db().sql`SELECT template_key, subject, body_text, body_html FROM email_templates WHERE template_key = ${templateKey} LIMIT 1`;
  const rowBodyHtml = rows[0]?.body_html || '';
  const fallbackBodyHtml = fallback.bodyHtml || '';
  return {
    subject: rows[0]?.subject || fallback.subject,
    bodyText: rows[0]?.body_text || fallback.bodyText,
    bodyHtml: hasMeaningfulTemplateHtml(rowBodyHtml) ? rowBodyHtml : (hasMeaningfulTemplateHtml(fallbackBodyHtml) ? fallbackBodyHtml : ''),
  };
}

async function buildEmailFromTemplate(templateKey, context = {}, fallback = {}) {
  const template = await getEmailTemplate(templateKey);
  const subject = renderTemplateText(template.subject || fallback.subject || '', context).trim() || fallback.subject || '';
  const rawHtml = template.bodyHtml || fallback.bodyHtml || '';
  const renderedHtml = cleanHtmlForTemplate(renderTemplateText(rawHtml, context), 60000);
  const rawBodyText = renderTemplateText(template.bodyText || fallback.bodyText || stripHtmlToText(renderedHtml), context).trim() || fallback.bodyText || stripHtmlToText(renderedHtml);
  const bodyText = isInternalNotificationTemplate(templateKey) ? cleanInternalNotificationBodyText(rawBodyText, context) : rawBodyText;
  const editableBodyHtml = renderedHtml ? editableTemplateBodyHtml(isInternalNotificationTemplate(templateKey) ? cleanInternalNotificationHtml(renderedHtml, context) : renderedHtml) : editableTemplateTextHtml(bodyText);
  const bodyHtml = isInternalNotificationTemplate(templateKey)
    ? brandedInternalNotificationEmailHtml({ templateKey, subject, context, bodyHtml: editableBodyHtml })
    : editableBodyHtml;
  return { subject, bodyText, bodyHtml };
}

function isInternalNotificationTemplate(templateKey = '') {
  return ['assessment_form_internal_notification', 'contact_form_internal_notification', 'new_intake_adviser_notification'].includes(String(templateKey || '').trim());
}

function cleanInternalNotificationBodyText(value = '', context = {}) {
  let text = String(value || '');
  text = text.split('\n').filter((line) => {
    const trimmed = line.trim();
    if (/^(Record ID|Intake ID|Form ID)\s*:/i.test(trimmed)) return false;
    if (/^Flags\s*:\s*(None|Not recorded)?\s*$/i.test(trimmed)) return false;
    if (/^Review flags\s*:\s*(None|Not recorded)?\s*$/i.test(trimmed)) return false;
    return true;
  }).join('\n');
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

function cleanInternalNotificationHtml(value = '', context = {}) {
  let html = String(value || '');
  html = html.replace(/<p[^>]*>\s*(Record ID|Intake ID|Form ID)\s*:[\s\S]*?<\/p>/gi, '');
  html = html.replace(/<p[^>]*>\s*(Flags|Review flags)\s*:\s*(None|Not recorded)?\s*<\/p>/gi, '');
  html = html.replace(/(?:Record ID|Intake ID|Form ID)\s*:[^<\n]*(?:<br\s*\/?>)?/gi, '');
  html = html.replace(/(?:Flags|Review flags)\s*:\s*(?:None|Not recorded)?\s*(?:<br\s*\/?>)?/gi, '');
  return html;
}

function editableTemplateBodyHtml(bodyHtml = '') {
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.35; color: #1f2933;">${cleanHtmlForTemplate(bodyHtml, 60000)}</div>`;
}

function editableTemplateTextHtml(bodyText = '') {
  return `<div style="font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.35; color: #1f2933;">${String(bodyText || '')
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p style="margin:0 0 10px 0; padding:0; line-height:1.35; mso-margin-top-alt:0; mso-margin-bottom-alt:10px;">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;
}

function brandedInternalNotificationEmailHtml({ templateKey = '', subject = '', context = {}, bodyHtml = '' } = {}) {
  const isContact = templateKey === 'contact_form_internal_notification';
  const title = isContact ? 'New contact form enquiry' : 'New assessment form submitted';
  const tag = isContact ? 'Contact form' : 'Assessment form';
  const applicantName = context.applicantName || 'Not recorded';
  const email = context.email || 'Not recorded';
  const submitted = context.submitted || '';
  const flags = context.flags || 'None';
  const hasFlags = Boolean(flags && !/^none$/i.test(String(flags).trim()));
  const crmUrl = String(process.env.URL || process.env.DEPLOY_URL || '').trim();
  const openCrm = crmUrl ? `<a href="${escapeHtml(crmUrl)}" style="display:inline-block; padding:10px 14px; border-radius:999px; background:#003736; color:#ffffff; text-decoration:none; font-weight:700;">Open THiS CRM</a>` : '';
  return `
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%; margin:0; padding:0; background:#f4fbf8;">
  <tr>
    <td style="padding:22px 12px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%; max-width:760px; margin:0 auto; background:#ffffff; border:1px solid #cce5dc; border-radius:18px; overflow:hidden;">
        <tr>
          <td style="padding:20px 24px; background:#003736; color:#ffffff;">
            <div style="font-family:Arial,sans-serif; font-size:11px; line-height:1.4; letter-spacing:.08em; text-transform:uppercase; color:#9be7c5; font-weight:700;">THiS CRM internal notification</div>
            <div style="font-family:Arial,sans-serif; font-size:22px; line-height:1.25; color:#ffffff; font-weight:700; margin-top:6px;">${escapeHtml(title)}</div>
            <div style="font-family:Arial,sans-serif; font-size:13px; line-height:1.35; color:#dff7ec; margin-top:6px;">${escapeHtml(subject || tag)}</div>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 24px 4px 24px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%; border-collapse:separate; border-spacing:0 8px; font-family:Arial,sans-serif;">
              <tr>
                <td style="width:34%; padding:9px 12px; background:#f4fbf8; border-radius:12px 0 0 12px; color:#53657d; font-size:12px; font-weight:700; text-transform:uppercase;">Applicant</td>
                <td style="padding:9px 12px; background:#f4fbf8; border-radius:0 12px 12px 0; color:#003736; font-size:14px; font-weight:700;">${escapeHtml(applicantName)}</td>
              </tr>
              <tr>
                <td style="width:34%; padding:9px 12px; background:#f4fbf8; border-radius:12px 0 0 12px; color:#53657d; font-size:12px; font-weight:700; text-transform:uppercase;">Email</td>
                <td style="padding:9px 12px; background:#f4fbf8; border-radius:0 12px 12px 0; color:#003736; font-size:14px; font-weight:700;">${escapeHtml(email)}</td>
              </tr>
              ${submitted ? `<tr><td style="width:34%; padding:9px 12px; background:#f4fbf8; border-radius:12px 0 0 12px; color:#53657d; font-size:12px; font-weight:700; text-transform:uppercase;">Submitted</td><td style="padding:9px 12px; background:#f4fbf8; border-radius:0 12px 12px 0; color:#003736; font-size:14px; font-weight:700;">${escapeHtml(submitted)}</td></tr>` : ''}
              ${hasFlags ? `<tr><td style="width:34%; padding:9px 12px; background:#f4fbf8; border-radius:12px 0 0 12px; color:#53657d; font-size:12px; font-weight:700; text-transform:uppercase;">Review flags</td><td style="padding:9px 12px; background:#f4fbf8; border-radius:0 12px 12px 0; color:#003736; font-size:14px; font-weight:700;">${escapeHtml(flags)}</td></tr>` : ''}
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:10px 24px 20px 24px;">
            <div style="border-top:1px solid #d8ebe4; padding-top:16px;">${cleanHtmlForTemplate(bodyHtml, 60000)}</div>
            ${openCrm ? `<div style="margin-top:18px;">${openCrm}</div>` : ''}
          </td>
        </tr>
        <tr>
          <td style="padding:14px 24px; background:#003736; color:#dff7ec; font-family:Arial,sans-serif; font-size:12px; line-height:1.45;">
            <strong style="color:#ffffff;">Turner Hopkins Immigration Specialists</strong><br>Generated by THiS CRM. Internal use only.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`.trim();
}

function cleanHtmlForTemplate(value = '', limit = 60000) {
  let html = String(value || '').slice(0, limit);
  html = html.replace(/<\s*(script|style|iframe|object|embed|meta|link)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  html = html.replace(/<\s*\/?\s*(script|style|iframe|object|embed|meta|link)[^>]*>/gi, '');
  html = html.replace(/\son\w+\s*=\s*(["']).*?\1/gi, '');
  html = html.replace(/\son\w+\s*=\s*[^\s>]+/gi, '');
  html = html.replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, ' $1="#"');
  html = html.replace(/\sstyle\s*=\s*(["'])(.*?)\1/gi, (_, quote, style) => {
    const cleaned = cleanInlineStyle(style);
    return cleaned ? ` style="${cleaned}"` : '';
  });
  return html.trim();
}

function cleanInlineStyle(style = '') {
  const allowed = new Set(['color', 'background-color', 'font-weight', 'font-style', 'text-decoration', 'text-align', 'margin', 'margin-bottom', 'margin-top', 'padding', 'line-height', 'font-size', 'font-family']);
  return String(style || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [property, ...rest] = part.split(':');
      const name = String(property || '').trim().toLowerCase();
      const value = rest.join(':').trim();
      if (!allowed.has(name)) return '';
      if (/expression\s*\(|javascript:/i.test(value)) return '';
      return `${name}: ${value}`;
    })
    .filter(Boolean)
    .join('; ');
}

function stripHtmlToText(html = '') {
  return String(html || '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h1|h2|h3|h4)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderTemplateText(value = '', context = {}) {
  return String(value || '').replace(/{{\s*([a-zA-Z0-9_.-]+)\s*}}/g, (_, key) => {
    const replacement = String(key || '').split('.').reduce((current, part) => (current && Object.prototype.hasOwnProperty.call(current, part) ? current[part] : ''), context);
    return replacement == null ? '' : String(replacement);
  });
}



function requireMicrosoftEmailConfig() {
  const tenantId = String(process.env.MICROSOFT_TENANT_ID || '').trim();
  const clientId = String(process.env.MICROSOFT_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.MICROSOFT_CLIENT_SECRET || '').trim();
  const fromEmail = String(process.env.MICROSOFT_NOTIFICATION_FROM_EMAIL || 'THiS@turnerhopkins.co.nz').trim();
  const fromName = String(process.env.MICROSOFT_NOTIFICATION_FROM_NAME || 'Turner Hopkins Immigration Specialists').trim();
  const missing = [];
  if (!tenantId) missing.push('MICROSOFT_TENANT_ID');
  if (!clientId) missing.push('MICROSOFT_CLIENT_ID');
  if (!clientSecret) missing.push('MICROSOFT_CLIENT_SECRET');
  if (!fromEmail) missing.push('MICROSOFT_NOTIFICATION_FROM_EMAIL');
  if (missing.length) throw new Error(`Missing Microsoft email environment variables: ${missing.join(', ')}`);
  return { tenantId, clientId, clientSecret, fromEmail, fromName };
}

async function getMicrosoftGraphAccessToken(config) {
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const tokenPayload = await response.json().catch(() => ({}));
  if (!response.ok || !tokenPayload.access_token) {
    throw new Error(tokenPayload.error_description || tokenPayload.error || `Microsoft token request failed with status ${response.status}`);
  }
  return tokenPayload.access_token;
}

async function sendMicrosoftGraphEmail({ config, token, toEmail, ccEmail = '', subject, bodyText, bodyHtml }) {
  const toRecipients = normaliseEmailRecipientList(toEmail);
  const ccRecipients = normaliseEmailRecipientList(ccEmail);
  if (!toRecipients.length) throw new Error('At least one valid recipient is required.');
  const message = {
    subject,
    body: {
      contentType: 'HTML',
      content: bodyHtml || textToHtml(bodyText),
    },
    toRecipients,
  };
  if (ccRecipients.length) message.ccRecipients = ccRecipients;

  const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.fromEmail)}/sendMail`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      prefer: 'outlook.timezone="Pacific/Auckland"',
    },
    body: JSON.stringify({ message, saveToSentItems: true }),
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text;
    try {
      const json = JSON.parse(text);
      detail = json?.error?.message || json?.error_description || text;
    } catch {}
    throw new Error(detail || `Microsoft Graph sendMail failed with status ${response.status}`);
  }
  return { requestId: response.headers.get('request-id') || response.headers.get('client-request-id') || '' };
}

function normaliseEmailRecipientList(value = '') {
  const list = Array.isArray(value) ? value : String(value || '').split(/[;,]/);
  return list
    .map((address) => String(address || '').trim())
    .filter(isValidEmailAddress)
    .map((address) => ({ emailAddress: { address } }));
}

function buildEmailSignatureSpacer(height = 18) {
  return `<div style="height:${height}px; line-height:${height}px; font-size:${height}px; mso-line-height-rule:exactly;">&nbsp;</div>`;
}

function textToHtml(value = '') {
  return `<div style="font-family: Aptos, Arial, sans-serif; font-size: 11pt; line-height:1.25; color:#1f2933;">${String(value || '')
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 8px 0;">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;
}

function escapeHtml(value = '') {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isValidEmailAddress(value = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function nullableUuidValue(value = '') {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '').trim()) ? String(value).trim() : null;
}

function securityHeaders() {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

function corsHeaders(extra = {}) {
  return {
    ...securityHeaders(),
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extra,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(),
  });
}
